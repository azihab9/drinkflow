-- Preserve compatibility with older expenses schemas where category is NOT NULL.
-- The normalized category_id and legacy category text are both populated.
begin;

create or replace function public.record_expense_with_cash(
  p_expense_date date,
  p_category_id uuid,
  p_amount numeric,
  p_payment_method text,
  p_description text,
  p_receipt_url text,
  p_cash_account_id uuid
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_expense_id uuid;
  v_cash_tx_id uuid;
  v_account_code text;
  v_opening numeric(14,2);
  v_movement numeric(14,2);
  v_opening_date date;
  v_category_name text;
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'owner' and is_active = true
  ) then
    raise exception 'Hanya Owner aktif yang dapat mencatat pengeluaran.';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal pengeluaran harus lebih dari nol.';
  end if;

  if p_payment_method is null or p_payment_method not in ('cash','qris','transfer') then
    raise exception 'Metode pembayaran tidak valid.';
  end if;

  select name into v_category_name
  from public.expense_categories
  where id = p_category_id and is_active = true;

  if not found then
    raise exception 'Kategori pengeluaran tidak ditemukan atau tidak aktif.';
  end if;

  select code, opening_balance, opening_balance_date
  into v_account_code, v_opening, v_opening_date
  from public.cash_accounts
  where id = p_cash_account_id and is_active
  for update;

  if not found then
    raise exception 'Sumber dana tidak ditemukan atau tidak aktif.';
  end if;

  if v_account_code = 'business' then
    if not exists (
      select 1 from public.cash_accounts
      where id = p_cash_account_id and opening_balance_set
    ) then
      raise exception 'Atur saldo awal Kas MATCHABOY di menu Finance terlebih dahulu.';
    end if;

    select coalesce(sum(
      case when transaction_type in ('income','transfer_in') then amount else -amount end
    ),0)
    into v_movement
    from public.cash_transactions
    where account_id = p_cash_account_id
      and transaction_date >= v_opening_date;

    if p_amount > coalesce(v_opening,0) + coalesce(v_movement,0) then
      raise exception 'Saldo Kas MATCHABOY tidak mencukupi.';
    end if;
  elsif v_account_code <> 'personal' then
    raise exception 'Sumber dana tidak valid.';
  end if;

  insert into public.expenses
    (expense_date, category_id, category, amount, payment_method, description, receipt_url, cash_account_id)
  values
    (p_expense_date, p_category_id, v_category_name, p_amount, p_payment_method,
     p_description, p_receipt_url, p_cash_account_id)
  returning id into v_expense_id;

  insert into public.cash_transactions
    (account_id, transaction_date, transaction_type, amount, category, description,
     payment_method, source_type, source_id, created_by)
  values
    (p_cash_account_id, p_expense_date, 'expense', p_amount,
     case when v_account_code = 'personal' then 'Pengeluaran dibayar pemilik' else 'Pengeluaran' end,
     p_description, p_payment_method, 'expense', v_expense_id, auth.uid())
  returning id into v_cash_tx_id;

  update public.expenses
  set cash_transaction_id = v_cash_tx_id
  where id = v_expense_id;

  return v_expense_id;
end;
$$;

grant execute on function public.record_expense_with_cash(date,uuid,numeric,text,text,text,uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
