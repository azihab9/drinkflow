-- DrinkFlow cash-source ledger (additive migration)
-- Existing business data is preserved. Historical transactions are NOT backfilled automatically.
begin;

create table if not exists public.cash_accounts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  opening_balance numeric(14,2) not null default 0 check (opening_balance >= 0),
  opening_balance_date date not null default current_date,
  opening_balance_set boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.cash_accounts (code, name)
values ('personal', 'Dana Pribadi'), ('business', 'Kas MATCHABOY')
on conflict (code) do nothing;

create table if not exists public.cash_transactions (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.cash_accounts(id),
  transaction_date date not null default current_date,
  transaction_type text not null check (transaction_type in ('income','expense','transfer_in','transfer_out')),
  amount numeric(14,2) not null check (amount > 0),
  category text not null,
  description text not null,
  payment_method text,
  source_type text,
  source_id uuid,
  transfer_group_id uuid,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

create index if not exists cash_transactions_account_date_idx
  on public.cash_transactions(account_id, transaction_date desc, created_at desc);
create unique index if not exists cash_transactions_source_once_idx
  on public.cash_transactions(source_type, source_id, transaction_type)
  where source_type is not null and source_id is not null;

alter table public.expenses
  add column if not exists cash_account_id uuid references public.cash_accounts(id),
  add column if not exists cash_transaction_id uuid references public.cash_transactions(id);

alter table public.payroll_items
  add column if not exists payment_account_id uuid references public.cash_accounts(id);

alter table public.cash_accounts enable row level security;
alter table public.cash_transactions enable row level security;

drop policy if exists "Owner manages cash accounts" on public.cash_accounts;
create policy "Owner manages cash accounts" on public.cash_accounts
for all to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
))
with check (exists (
  select 1 from public.profiles p
  where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
));

drop policy if exists "Owner manages cash transactions" on public.cash_transactions;
create policy "Owner manages cash transactions" on public.cash_transactions
for all to authenticated
using (exists (
  select 1 from public.profiles p
  where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
))
with check (exists (
  select 1 from public.profiles p
  where p.id = auth.uid() and p.role = 'owner' and p.is_active = true
));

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
  v_opening numeric(14,2);
  v_movement numeric(14,2);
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
  select opening_balance into v_opening
  from public.cash_accounts
  where id = p_cash_account_id and is_active and opening_balance_set
  for update;
  if not found then raise exception 'Atur saldo awal sumber dana terlebih dahulu di menu Finance.'; end if;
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

create or replace function public.transfer_cash_between_accounts(
  p_from_account_id uuid,
  p_to_account_id uuid,
  p_amount numeric,
  p_transaction_date date,
  p_description text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_group_id uuid := gen_random_uuid();
  v_opening numeric(14,2);
  v_movement numeric(14,2);
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'owner' and is_active = true
  ) then
    raise exception 'Hanya Owner aktif yang dapat memindahkan dana.';
  end if;
  if p_from_account_id = p_to_account_id then
    raise exception 'Sumber dan tujuan dana harus berbeda.';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal transfer harus lebih dari nol.';
  end if;
  select opening_balance into v_opening
  from public.cash_accounts
  where id = p_from_account_id and is_active and opening_balance_set
  for update;
  if not found then raise exception 'Atur saldo awal rekening sumber terlebih dahulu di menu Finance.'; end if;
  if not exists (select 1 from public.cash_accounts where id = p_to_account_id and is_active and opening_balance_set) then
    raise exception 'Rekening tujuan tidak aktif.';
  end if;
  select coalesce(sum(case when transaction_type in ('income','transfer_in') then amount else -amount end),0)
  into v_movement
  from public.cash_transactions
  where account_id = p_from_account_id
    and transaction_date >= (select opening_balance_date from public.cash_accounts where id = p_from_account_id);
  if p_amount > coalesce(v_opening,0) + coalesce(v_movement,0) then
    raise exception 'Saldo sumber dana tidak mencukupi untuk transfer.';
  end if;

  insert into public.cash_transactions
    (account_id, transaction_date, transaction_type, amount, category, description, source_type, transfer_group_id, created_by)
  values
    (p_from_account_id, p_transaction_date, 'transfer_out', p_amount, 'Transfer antar dana', p_description, 'cash_transfer', v_group_id, auth.uid()),
    (p_to_account_id, p_transaction_date, 'transfer_in', p_amount, 'Transfer antar dana', p_description, 'cash_transfer', v_group_id, auth.uid());

  return v_group_id;
end;
$$;

create or replace function public.capture_completed_sale_cash()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account_id uuid;
  v_amount numeric(14,2);
begin
  if new.order_status = 'completed' and (tg_op = 'INSERT' or old.order_status is distinct from 'completed') then
    select id into v_account_id from public.cash_accounts where code = 'business' and is_active and opening_balance_set limit 1;
    v_amount := coalesce(new.net_amount, new.total_amount, 0);
    if v_account_id is not null and v_amount > 0 then
      insert into public.cash_transactions
        (account_id, transaction_date, transaction_type, amount, category, description, payment_method, source_type, source_id)
      values
        (v_account_id, coalesce(new.ordered_at::date, new.created_at::date, current_date), 'income', v_amount, 'Penjualan POS', 'Penerimaan penjualan ' || coalesce(new.order_number, new.id::text), new.payment_method, 'order', new.id)
      on conflict (source_type, source_id, transaction_type) where source_type is not null and source_id is not null do nothing;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_capture_completed_sale_cash on public.orders;
create trigger trg_capture_completed_sale_cash
after insert or update of order_status on public.orders
for each row execute function public.capture_completed_sale_cash();

create or replace function public.capture_paid_payroll_cash()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account_id uuid;
begin
  if new.paid_at is not null and old.paid_at is null then
    if new.payment_account_id is not null then
      select id into v_account_id
      from public.cash_accounts
      where id = new.payment_account_id and is_active and opening_balance_set;
    else
      select id into v_account_id
      from public.cash_accounts
      where code = 'business' and is_active and opening_balance_set
      limit 1;
    end if;
    if v_account_id is null then
      raise exception 'Atur saldo awal sumber dana payroll terlebih dahulu di menu Finance.';
    end if;
    if coalesce(new.net_amount,0) > 0 then
      insert into public.cash_transactions
        (account_id, transaction_date, transaction_type, amount, category, description, payment_method, source_type, source_id)
      values
        (v_account_id, new.paid_at::date, 'expense', new.net_amount, 'Gaji karyawan', 'Pembayaran payroll item ' || new.id::text, new.payment_method, 'payroll_item', new.id)
      on conflict (source_type, source_id, transaction_type) where source_type is not null and source_id is not null do nothing;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_capture_paid_payroll_cash on public.payroll_items;
create trigger trg_capture_paid_payroll_cash
after update of paid_at on public.payroll_items
for each row execute function public.capture_paid_payroll_cash();

create or replace function public.record_cash_income(
  p_account_id uuid,
  p_transaction_date date,
  p_amount numeric,
  p_category text,
  p_description text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'owner' and is_active = true
  ) then
    raise exception 'Hanya Owner aktif yang dapat mencatat pemasukan.';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Nominal pemasukan harus lebih dari nol.';
  end if;
  if not exists (select 1 from public.cash_accounts where id = p_account_id and is_active and opening_balance_set) then
    raise exception 'Atur saldo awal sumber dana terlebih dahulu di menu Finance.';
  end if;
  insert into public.cash_transactions
    (account_id, transaction_date, transaction_type, amount, category, description, source_type, created_by)
  values
    (p_account_id, p_transaction_date, 'income', p_amount, coalesce(nullif(trim(p_category),''),'Pemasukan manual'), trim(p_description), 'manual_income', auth.uid())
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.set_cash_account_opening_balance(
  p_account_id uuid,
  p_opening_balance numeric,
  p_opening_balance_date date
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'owner' and is_active = true
  ) then
    raise exception 'Hanya Owner aktif yang dapat mengatur saldo awal.';
  end if;
  if p_opening_balance is null or p_opening_balance < 0 then
    raise exception 'Saldo awal tidak boleh negatif.';
  end if;
  if exists (
    select 1 from public.cash_accounts
    where id = p_account_id and opening_balance_set = true
  ) and exists (select 1 from public.cash_transactions where account_id = p_account_id) then
    raise exception 'Saldo awal sudah terkunci karena akun memiliki transaksi. Gunakan transaksi koreksi.';
  end if;
  update public.cash_accounts
  set opening_balance = p_opening_balance,
      opening_balance_date = p_opening_balance_date,
      opening_balance_set = true,
      updated_at = now()
  where id = p_account_id and is_active;
  if not found then raise exception 'Akun kas tidak ditemukan atau tidak aktif.'; end if;
end;
$$;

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
  where a.is_active = true
  group by a.id, a.code, a.name, a.opening_balance, a.opening_balance_date, a.opening_balance_set
  order by a.code;
end;
$$;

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
    coalesce(sum(case when transaction_type in ('income','transfer_in') then amount else 0 end),0),
    coalesce(sum(case when transaction_type in ('expense','transfer_out') then amount else 0 end),0),
    count(*)
  from public.cash_transactions
  where transaction_date >= p_month_start
    and transaction_date < (p_month_start + interval '1 month')::date;
end;
$$;

grant select, insert, update, delete on public.cash_accounts to authenticated;
grant select, insert, update, delete on public.cash_transactions to authenticated;
grant execute on function public.record_expense_with_cash(date,uuid,numeric,text,text,text,uuid) to authenticated;
grant execute on function public.transfer_cash_between_accounts(uuid,uuid,numeric,date,text) to authenticated; 
grant execute on function public.record_cash_income(uuid,date,numeric,text,text) to authenticated; 
grant execute on function public.set_cash_account_opening_balance(uuid,numeric,date) to authenticated; 
grant execute on function public.get_cash_account_balances() to authenticated;
grant execute on function public.get_cash_month_summary(date) to authenticated;

commit;
