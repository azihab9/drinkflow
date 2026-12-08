-- Isolate explicitly marked online-order tests from finance and courier cash.
begin;

alter table public.orders
  add column if not exists is_test boolean not null default false;

create index if not exists orders_is_test_created_at_idx
  on public.orders(is_test, created_at desc);

create or replace function public.mark_test_order()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_notes text;
begin
  v_notes := coalesce(to_jsonb(new)->>'notes', '');
  if left(upper(ltrim(v_notes)), 6) = '[TEST]' then
    new.is_test := true;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_mark_test_order on public.orders;
create trigger trg_mark_test_order
before insert on public.orders
for each row execute function public.mark_test_order();

-- A test order can be completed for workflow testing, but it must never create
-- a business-cash receipt or QRIS owner allocation.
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
  if coalesce(new.is_test, false) then
    return new;
  end if;

  if new.order_status = 'completed'
     and (tg_op = 'INSERT' or old.order_status is distinct from 'completed') then
    if lower(coalesce(new.payment_method,'')) = 'qris' then
      perform public.allocate_qris_sale_to_owner(new.id);
    elsif coalesce(new.is_online_order,false) is true
       and lower(coalesce(new.payment_method,'')) = 'transfer' then
      perform public.allocate_transfer_sale_to_owner(new.id);
    else
      select id into v_account_id
      from public.cash_accounts
      where code = 'business' and is_active and opening_balance_set
      limit 1;

      v_amount := coalesce(new.net_amount, new.total_amount, 0);
      if v_account_id is not null and v_amount > 0 then
        insert into public.cash_transactions
          (account_id,transaction_date,transaction_type,amount,category,description,payment_method,source_type,source_id)
        values
          (v_account_id,coalesce(new.ordered_at::date,new.created_at::date,current_date),
           'income',v_amount,'Penjualan POS',
           'Penerimaan penjualan ' || coalesce(new.order_number,new.id::text),
           new.payment_method,'order',new.id)
        on conflict (source_type,source_id,transaction_type)
          where source_type is not null and source_id is not null
        do nothing;
      end if;
    end if;
  end if;
  return new;
end;
$$;

-- Guard courier-expense recording even if an owner clicks an old/test order action.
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
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then raise exception 'Pesanan tidak ditemukan.'; end if;
  if coalesce(v_order.is_test,false) then
    raise exception 'Pesanan TEST tidak boleh dicatat sebagai pengeluaran kurir.';
  end if;
  if coalesce(v_order.is_online_order, false) is not true
     or lower(coalesce(v_order.fulfillment_type, '')) <> 'delivery' then
    raise exception 'Pengeluaran ongkir hanya berlaku untuk pesanan online delivery.';
  end if;
  if v_order.order_status <> 'completed' then
    raise exception 'Pembayaran kurir hanya dapat dicatat setelah pesanan selesai.';
  end if;
  if v_order.courier_expense_id is not null then return v_order.courier_expense_id; end if;
  v_amount := greatest(coalesce(v_order.delivery_fee, 0), 0);
  if v_amount <= 0 then raise exception 'Pesanan ini tidak memiliki ongkir.'; end if;
  select id, opening_balance into v_account_id, v_opening
  from public.cash_accounts
  where code = 'business' and is_active = true and opening_balance_set = true
  limit 1 for update;
  if v_account_id is null then
    raise exception 'Saldo awal Kas MATCHABOY belum diatur di menu Finance.';
  end if;
  select coalesce(sum(case when transaction_type in ('income','transfer_in') then amount else -amount end), 0)
  into v_movement
  from public.cash_transactions
  where account_id = v_account_id
    and transaction_date >= (select opening_balance_date from public.cash_accounts where id = v_account_id);
  if v_amount > coalesce(v_opening, 0) + coalesce(v_movement, 0) then
    raise exception 'Saldo Kas MATCHABOY tidak mencukupi untuk membayar ongkir.';
  end if;
  select id into v_category_id from public.expense_categories
  where name = 'Ongkir Online' and is_active = true limit 1;
  if v_category_id is null then raise exception 'Kategori Ongkir Online belum tersedia.'; end if;
  v_date := (now() at time zone 'Asia/Jakarta')::date;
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
  update public.expenses set cash_transaction_id = v_cash_tx_id where id = v_expense_id;
  update public.orders set courier_expense_id = v_expense_id, courier_paid_at = now() where id = p_order_id;
  return v_expense_id;
end;
$$;

revoke all on function public.record_online_delivery_expense(uuid) from public, anon;
grant execute on function public.record_online_delivery_expense(uuid) to authenticated;

comment on column public.orders.is_test is
'True only for explicitly marked internal test orders. Test orders must be excluded from financial reports and cash/owner allocations.';

commit;
