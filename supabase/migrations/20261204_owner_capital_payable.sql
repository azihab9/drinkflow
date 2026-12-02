-- Treat owner-funded business expenses as a repayable owner advance, not a personal cash balance.
begin;

create table if not exists public.owner_capital_repayments (
  id uuid primary key default gen_random_uuid(),
  repayment_date date not null default current_date,
  amount numeric(14,2) not null check (amount > 0),
  payment_method text not null check (payment_method in ('cash','transfer','qris')),
  description text not null,
  cash_transaction_id uuid references public.cash_transactions(id),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.owner_capital_repayments enable row level security;
drop policy if exists "Owner reads capital repayments" on public.owner_capital_repayments;
create policy "Owner reads capital repayments"
on public.owner_capital_repayments
for select to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
));
grant select on public.owner_capital_repayments to authenticated;

-- Backfill earlier owner-paid expenses that already have a personal cash source.
insert into public.owner_capital_contributions
  (contribution_date, amount, contribution_type, description, source_type, source_id, cash_account_id)
select
  e.expense_date,
  e.amount,
  'expense_paid_personally',
  'Modal pemilik: ' || coalesce(nullif(trim(e.description),''),'pengeluaran usaha'),
  'expense',
  e.id,
  e.cash_account_id
from public.expenses e
join public.cash_accounts a on a.id = e.cash_account_id
where a.code = 'personal'
on conflict (source_type, source_id) do nothing;

-- Personal-funded expenses are not constrained by a fictitious personal cash balance.
-- Business-funded expenses still require and validate the MATCHABOY cash balance.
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
    (expense_date, category_id, amount, payment_method, description, receipt_url, cash_account_id)
  values
    (p_expense_date, p_category_id, p_amount, p_payment_method, p_description, p_receipt_url, p_cash_account_id)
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

  -- Existing trigger records a personal-funded expense as owner capital payable.
  return v_expense_id;
end;
$$;

-- Only MATCHABOY's actual cash is returned as a cash balance.
create or replace function public.get_cash_account_balances()
returns table (
  id uuid,
  code text,
  name text,
  opening_balance numeric,
  opening_balance_date date,
  opening_balance_set boolean,
  current_balance numeric,
  transaction_count bigint
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles
    where profiles.id = auth.uid() and profiles.role = 'owner' and profiles.is_active = true
  ) then
    raise exception 'Hanya Owner aktif yang dapat melihat saldo kas.';
  end if;

  return query
  select a.id, a.code, a.name, a.opening_balance, a.opening_balance_date, a.opening_balance_set,
    a.opening_balance + coalesce(sum(
      case when t.transaction_type in ('income','transfer_in') then t.amount else -t.amount end
    ),0) as current_balance,
    count(t.id) as transaction_count
  from public.cash_accounts a
  left join public.cash_transactions t
    on t.account_id = a.id and t.transaction_date >= a.opening_balance_date
  where a.is_active = true and a.code = 'business'
  group by a.id, a.code, a.name, a.opening_balance, a.opening_balance_date, a.opening_balance_set;
end;
$$;

-- Cash-flow summary excludes owner-paid expenses because they did not use business cash.
create or replace function public.get_cash_month_summary(p_month_start date)
returns table (total_in numeric, total_out numeric, transaction_count bigint)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles
    where profiles.id = auth.uid() and profiles.role = 'owner' and profiles.is_active = true
  ) then
    raise exception 'Hanya Owner aktif yang dapat melihat ringkasan kas.';
  end if;

  return query
  select
    coalesce(sum(case when t.transaction_type in ('income','transfer_in') then t.amount else 0 end),0),
    coalesce(sum(case when t.transaction_type in ('expense','transfer_out') then t.amount else 0 end),0),
    count(*)
  from public.cash_transactions t
  join public.cash_accounts a on a.id = t.account_id
  where a.code = 'business'
    and t.transaction_date >= p_month_start
    and t.transaction_date < (p_month_start + interval '1 month')::date;
end;
$$;

create or replace function public.repay_owner_capital(
  p_repayment_date date,
  p_amount numeric,
  p_payment_method text,
  p_description text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_business public.cash_accounts%rowtype;
  v_cash_balance numeric(14,2);
  v_total_contributed numeric(14,2);
  v_total_repaid numeric(14,2);
  v_outstanding numeric(14,2);
  v_repayment_id uuid;
  v_cash_tx_id uuid;
  v_description text;
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Unauthorized user access';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal pengembalian harus lebih dari nol.';
  end if;

  if p_payment_method is null or p_payment_method not in ('cash','transfer','qris') then
    raise exception 'Metode pembayaran tidak valid.';
  end if;

  select * into v_business
  from public.cash_accounts
  where code = 'business' and is_active and opening_balance_set
  for update;

  if not found then
    raise exception 'Atur saldo awal Kas MATCHABOY terlebih dahulu.';
  end if;

  select v_business.opening_balance + coalesce(sum(
    case when transaction_type in ('income','transfer_in') then amount else -amount end
  ),0)
  into v_cash_balance
  from public.cash_transactions
  where account_id = v_business.id
    and transaction_date >= v_business.opening_balance_date;

  select coalesce(sum(amount),0) into v_total_contributed
  from public.owner_capital_contributions;

  select coalesce(sum(amount),0) into v_total_repaid
  from public.owner_capital_repayments;

  v_outstanding := greatest(v_total_contributed - v_total_repaid, 0);

  if p_amount > v_outstanding then
    raise exception 'Nominal melebihi modal pemilik yang masih harus dikembalikan: %', v_outstanding;
  end if;

  if p_amount > v_cash_balance then
    raise exception 'Saldo Kas MATCHABOY tidak mencukupi untuk pengembalian modal.';
  end if;

  v_description := coalesce(nullif(trim(p_description),''), 'Pengembalian modal pemilik');

  insert into public.owner_capital_repayments
    (repayment_date, amount, payment_method, description, created_by)
  values
    (coalesce(p_repayment_date,current_date), p_amount, p_payment_method, v_description, auth.uid())
  returning id into v_repayment_id;

  insert into public.cash_transactions
    (account_id, transaction_date, transaction_type, amount, category, description,
     payment_method, source_type, source_id, created_by)
  values
    (v_business.id, coalesce(p_repayment_date,current_date), 'expense', p_amount,
     'Pengembalian modal pemilik', v_description, p_payment_method,
     'owner_capital_repayment', v_repayment_id, auth.uid())
  returning id into v_cash_tx_id;

  update public.owner_capital_repayments
  set cash_transaction_id = v_cash_tx_id
  where id = v_repayment_id;

  return jsonb_build_object(
    'success', true,
    'repayment_id', v_repayment_id,
    'amount_repaid', p_amount,
    'remaining_owner_capital', v_outstanding - p_amount,
    'cash_transaction_id', v_cash_tx_id
  );
end;
$$;

grant execute on function public.record_expense_with_cash(date,uuid,numeric,text,text,text,uuid) to authenticated;
grant execute on function public.get_cash_account_balances() to authenticated;
grant execute on function public.get_cash_month_summary(date) to authenticated;
grant execute on function public.repay_owner_capital(date,numeric,text,text) to authenticated;

commit;
