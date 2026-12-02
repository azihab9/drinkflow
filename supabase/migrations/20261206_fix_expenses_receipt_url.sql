-- Complete legacy expenses schema required by record_expense_with_cash().
begin;

alter table public.expenses
  add column if not exists receipt_url text;

notify pgrst, 'reload schema';

commit;
