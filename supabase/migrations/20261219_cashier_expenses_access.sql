-- Allow active cashiers to record and review expenses without exposing the full Finance workspace.
begin;

drop policy if exists "Cashiers read expense categories" on public.expense_categories;
create policy "Cashiers read expense categories" on public.expense_categories
for select to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = auth.uid() and p.role = 'cashier' and p.is_active = true
));

drop policy if exists "Cashiers read expenses" on public.expenses;
create policy "Cashiers read expenses" on public.expenses
for select to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = auth.uid() and p.role = 'cashier' and p.is_active = true
));

drop policy if exists "Cashiers read business cash account" on public.cash_accounts;
create policy "Cashiers read business cash account" on public.cash_accounts
for select to authenticated
using (
  code = 'business' and is_active = true and opening_balance_set = true
  and exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.role = 'cashier' and p.is_active = true
  )
);

create or replace function public.record_expense_with_cash(
  p_expense_date date, p_category_id uuid, p_amount numeric,
  p_payment_method text, p_description text, p_receipt_url text, p_cash_account_id uuid
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_expense_id uuid;
  v_cash_tx_id uuid;
  v_opening numeric(14,2);
  v_movement numeric(14,2);
  v_role text;
  v_account_code text;
begin
  select role into v_role from public.profiles
  where id = auth.uid() and is_active = true;
  if v_role is null or v_role not in ('owner','cashier') then
    raise exception 'Akun aktif tidak memiliki akses mencatat pengeluaran.';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal pengeluaran harus lebih dari nol.';
  end if;
  select code, opening_balance into v_account_code, v_opening
  from public.cash_accounts
  where id = p_cash_account_id and is_active and opening_balance_set
  for update;
  if not found then
    raise exception 'Atur saldo awal Kas MATCHABOY terlebih dahulu di menu Finance.';
  end if;
  if v_role = 'cashier' and v_account_code <> 'business' then
    raise exception 'Kasir hanya dapat mencatat pengeluaran dari Kas MATCHABOY.';
  end if;
  select coalesce(sum(case when transaction_type in ('income','transfer_in') then amount else -amount end),0)
  into v_movement
  from public.cash_transactions
  where account_id = p_cash_account_id
    and transaction_date >= (select opening_balance_date from public.cash_accounts where id = p_cash_account_id);
  if p_amount > coalesce(v_opening,0) + coalesce(v_movement,0) then
    raise exception 'Saldo sumber dana tidak mencukupi. Perbarui saldo awal atau pilih sumber dana lain.';
  end if;
  insert into public.expenses (expense_date, category_id, amount, payment_method, description, receipt_url, cash_account_id)
  values (p_expense_date, p_category_id, p_amount, p_payment_method, p_description, p_receipt_url, p_cash_account_id)
  returning id into v_expense_id;
  insert into public.cash_transactions
    (account_id, transaction_date, transaction_type, amount, category, description, payment_method, source_type, source_id, created_by)
  values
    (p_cash_account_id, p_expense_date, 'expense', p_amount, 'Pengeluaran', p_description, p_payment_method, 'expense', v_expense_id, auth.uid())
  returning id into v_cash_tx_id;
  update public.expenses set cash_transaction_id = v_cash_tx_id where id = v_expense_id;
  return v_expense_id;
end;
$$;

grant execute on function public.record_expense_with_cash(date,uuid,numeric,text,text,text,uuid) to authenticated;
commit;