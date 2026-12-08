-- Record online courier payouts as MATCHABOY operating expenses.
-- Revenue remains product-only in reporting; courier cost is recorded only when owner confirms payment.

begin;

alter table public.orders
  add column if not exists courier_expense_id uuid references public.expenses(id) on delete restrict,
  add column if not exists courier_paid_at timestamptz;

create index if not exists orders_courier_expense_id_idx
  on public.orders(courier_expense_id)
  where courier_expense_id is not null;

insert into public.expense_categories (name, is_active)
values ('Ongkir Online', true)
on conflict (name) do update set is_active = true;

create or replace function public.record_online_delivery_expense(p_order_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_account_id uuid;
  v_category_id uuid;
  v_expense_id uuid;
  v_cash_tx_id uuid;
  v_opening numeric(14,2);
  v_movement numeric(14,2);
  v_amount numeric(14,2);
  v_date date;
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'owner' and is_active = true
  ) then
    raise exception 'Hanya Owner aktif yang dapat mencatat pembayaran kurir.';
  end if;

  select * into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Pesanan tidak ditemukan.';
  end if;
  if coalesce(v_order.is_online_order, false) is not true
     or lower(coalesce(v_order.fulfillment_type, '')) <> 'delivery' then
    raise exception 'Pengeluaran ongkir hanya berlaku untuk pesanan online delivery.';
  end if;
  if v_order.order_status = 'cancelled' then
    raise exception 'Pesanan batal tidak dapat dicatat sebagai biaya kurir.';
  end if;
  if v_order.courier_expense_id is not null then
    return v_order.courier_expense_id;
  end if;

  v_amount := greatest(coalesce(v_order.delivery_fee, 0), 0);
  if v_amount <= 0 then
    raise exception 'Pesanan ini tidak memiliki ongkir.';
  end if;

  select id, opening_balance
  into v_account_id, v_opening
  from public.cash_accounts
  where code = 'business'
    and is_active = true
    and opening_balance_set = true
  limit 1
  for update;

  if v_account_id is null then
    raise exception 'Saldo awal Kas MATCHABOY belum diatur di menu Finance.';
  end if;

  select coalesce(sum(
    case when transaction_type in ('income','transfer_in') then amount else -amount end
  ), 0)
  into v_movement
  from public.cash_transactions
  where account_id = v_account_id
    and transaction_date >= (
      select opening_balance_date from public.cash_accounts where id = v_account_id
    );

  if v_amount > coalesce(v_opening, 0) + coalesce(v_movement, 0) then
    raise exception 'Saldo Kas MATCHABOY tidak mencukupi untuk membayar ongkir.';
  end if;

  select id into v_category_id
  from public.expense_categories
  where name = 'Ongkir Online'
    and is_active = true
  limit 1;

  if v_category_id is null then
    raise exception 'Kategori Ongkir Online belum tersedia.';
  end if;

  v_date := coalesce(
    (now() at time zone 'Asia/Jakarta')::date,
    current_date
  );

  insert into public.expenses
    (expense_date, category_id, description, amount, payment_method, created_by, cash_account_id)
  values
    (v_date, v_category_id,
     'Pembayaran ongkir kurir pesanan ' || coalesce(v_order.order_number, v_order.id::text),
     v_amount, 'cash', auth.uid(), v_account_id)
  returning id into v_expense_id;

  insert into public.cash_transactions
    (account_id, transaction_date, transaction_type, amount, category, description,
     payment_method, source_type, source_id, created_by)
  values
    (v_account_id, v_date, 'expense', v_amount, 'Ongkir Online',
     'Pembayaran ongkir kurir pesanan ' || coalesce(v_order.order_number, v_order.id::text),
     'cash', 'expense', v_expense_id, auth.uid())
  returning id into v_cash_tx_id;

  update public.expenses
  set cash_transaction_id = v_cash_tx_id
  where id = v_expense_id;

  update public.orders
  set courier_expense_id = v_expense_id,
      courier_paid_at = now()
  where id = p_order_id;

  return v_expense_id;
end;
$$;

revoke all on function public.record_online_delivery_expense(uuid) from public, anon;
grant execute on function public.record_online_delivery_expense(uuid) to authenticated;

comment on function public.record_online_delivery_expense(uuid) is
'Records the delivery_fee as an actual MATCHABOY cash operating expense when the owner confirms the courier has been paid. Idempotent per order.';

commit;
