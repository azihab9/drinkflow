-- Backfill cash ledger from DrinkFlow launch date: 1 December 2026.
-- Preserves existing opening-balance amounts and all source records.
-- Existing expenses are imported only when their cash account was explicitly selected.

begin;

-- The ledger began with the web app launch, not the day the opening balance form was first saved.
update public.cash_accounts
set opening_balance_date = date '2026-12-01',
    updated_at = now()
where opening_balance_set = true
  and opening_balance_date > date '2026-12-01';

-- Import completed POS sales from launch day onward.
-- Use net_amount (after channel fee) because that is the amount received by the business.
insert into public.cash_transactions
  (account_id, transaction_date, transaction_type, amount, category, description,
   payment_method, source_type, source_id)
select
  a.id,
  (o.ordered_at at time zone 'Asia/Jakarta')::date,
  'income',
  coalesce(o.net_amount, o.total_amount),
  'Penjualan POS',
  'Penerimaan penjualan ' || coalesce(o.order_number, o.id::text),
  o.payment_method,
  'order',
  o.id
from public.orders o
join public.cash_accounts a
  on a.code = 'business'
 and a.is_active = true
 and a.opening_balance_set = true
where o.order_status = 'completed'
  and (o.ordered_at at time zone 'Asia/Jakarta')::date >= date '2026-12-01'
  and coalesce(o.net_amount, o.total_amount, 0) > 0
on conflict (source_type, source_id, transaction_type)
  where source_type is not null and source_id is not null
do nothing;

-- Import payroll payments made from launch day onward.
insert into public.cash_transactions
  (account_id, transaction_date, transaction_type, amount, category, description,
   payment_method, source_type, source_id)
select
  coalesce(pi.payment_account_id, business_account.id),
  (pi.paid_at at time zone 'Asia/Jakarta')::date,
  'expense',
  pi.net_amount,
  'Gaji karyawan',
  'Pembayaran payroll item ' || pi.id::text,
  pi.payment_method,
  'payroll_item',
  pi.id
from public.payroll_items pi
left join public.cash_accounts business_account
  on business_account.code = 'business'
 and business_account.is_active = true
 and business_account.opening_balance_set = true
join public.cash_accounts target_account
  on target_account.id = coalesce(pi.payment_account_id, business_account.id)
 and target_account.is_active = true
 and target_account.opening_balance_set = true
where pi.paid_at is not null
  and (pi.paid_at at time zone 'Asia/Jakarta')::date >= date '2026-12-01'
  and coalesce(pi.net_amount, 0) > 0
on conflict (source_type, source_id, transaction_type)
  where source_type is not null and source_id is not null
do nothing;

-- Import expenses only if the source account is already known.
-- Expenses without cash_account_id remain untouched and must be classified manually.
insert into public.cash_transactions
  (account_id, transaction_date, transaction_type, amount, category, description,
   payment_method, source_type, source_id)
select
  e.cash_account_id,
  e.expense_date,
  'expense',
  e.amount,
  'Pengeluaran',
  e.description,
  e.payment_method,
  'expense',
  e.id
from public.expenses e
join public.cash_accounts a
  on a.id = e.cash_account_id
 and a.is_active = true
 and a.opening_balance_set = true
where e.expense_date >= date '2026-12-01'
  and e.cash_transaction_id is null
  and e.cash_account_id is not null
  and coalesce(e.amount, 0) > 0
on conflict (source_type, source_id, transaction_type)
  where source_type is not null and source_id is not null
do nothing;

-- Link imported expense ledger rows back to their expense records.
update public.expenses e
set cash_transaction_id = t.id
from public.cash_transactions t
where t.source_type = 'expense'
  and t.source_id = e.id
  and e.cash_transaction_id is null;

commit;
