-- Route online bank-transfer payments to the owner's account allocation,
-- matching the already-established QRIS flow. Offline POS payment routing is unchanged.
begin;

alter table public.owner_qris_allocations
  add column if not exists payment_method text not null default 'qris';

alter table public.owner_qris_allocations
  drop constraint if exists owner_qris_allocations_payment_method_check;
alter table public.owner_qris_allocations
  add constraint owner_qris_allocations_payment_method_check
  check (payment_method in ('qris','transfer'));

create or replace function public.allocate_transfer_sale_to_owner(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.orders%rowtype;
  v_date date;
  v_total numeric(14,2);
  v_contributed numeric(14,2);
  v_repaid numeric(14,2);
  v_outstanding numeric(14,2);
  v_capital_repayment numeric(14,2);
  v_owner_profit numeric(14,2);
  v_allocation_inserted uuid;
begin
  select * into v_order from public.orders where id = p_order_id for update;
  if not found
     or v_order.order_status <> 'completed'
     or coalesce(v_order.is_online_order,false) is not true
     or lower(coalesce(v_order.payment_method,'')) <> 'transfer' then
    return;
  end if;

  v_date := coalesce(
    (v_order.ordered_at at time zone 'Asia/Jakarta')::date,
    (v_order.created_at at time zone 'Asia/Jakarta')::date,
    current_date
  );
  v_total := greatest(coalesce(v_order.net_amount, v_order.total_amount, 0), 0);
  if v_total <= 0 then return; end if;

  perform pg_advisory_xact_lock(hashtextextended('drinkflow:qris-owner-capital-allocation', 0));
  if exists (select 1 from public.owner_qris_allocations a where a.order_id = p_order_id) then
    return;
  end if;

  select coalesce(sum(c.amount),0) into v_contributed
  from public.owner_capital_contributions c where c.contribution_date <= v_date;
  select coalesce(sum(r.amount),0) into v_repaid
  from public.owner_capital_repayments r where r.repayment_date <= v_date;
  v_outstanding := greatest(v_contributed-v_repaid,0);
  v_capital_repayment := least(v_total,v_outstanding);
  v_owner_profit := v_total-v_capital_repayment;

  insert into public.owner_qris_allocations
    (order_id, transaction_date, total_amount, capital_repayment_amount, owner_profit_amount, payment_method)
  values (p_order_id,v_date,v_total,v_capital_repayment,v_owner_profit,'transfer')
  on conflict (order_id) do nothing
  returning order_id into v_allocation_inserted;
  if v_allocation_inserted is null then return; end if;

  if v_capital_repayment > 0 then
    insert into public.owner_capital_repayments
      (repayment_date,amount,payment_method,description,cash_transaction_id,order_id,created_by)
    values
      (v_date,v_capital_repayment,'transfer',
       'Pengembalian modal otomatis dari transfer online ' || coalesce(v_order.order_number,v_order.id::text),
       null,p_order_id,auth.uid())
    on conflict (order_id) where order_id is not null do nothing;
  end if;
end;
$$;

revoke all on function public.allocate_transfer_sale_to_owner(uuid) from public, anon, authenticated;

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

      -- Cash received by the cashier includes the customer's delivery fee.
      -- The courier fee is separately recorded as an operating expense when paid.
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

-- Reclassify any completed online bank transfers already captured as business cash.
delete from public.cash_transactions t
using public.cash_accounts a, public.orders o
where t.account_id = a.id
  and a.code = 'business'
  and t.source_type = 'order'
  and t.source_id = o.id
  and t.transaction_type = 'income'
  and coalesce(o.is_online_order,false) is true
  and lower(coalesce(o.payment_method,'')) = 'transfer'
  and o.order_status = 'completed';

do $$
declare
  v_order record;
begin
  for v_order in
    select o.id
    from public.orders o
    where coalesce(o.is_online_order,false) is true
      and lower(coalesce(o.payment_method,'')) = 'transfer'
      and o.order_status = 'completed'
    order by o.ordered_at asc nulls first, o.created_at asc, o.id
  loop
    perform public.allocate_transfer_sale_to_owner(v_order.id);
  end loop;
end;
$$;

comment on table public.owner_qris_allocations is
'Owner-account allocations for QRIS and online bank-transfer receipts. The table retains its legacy name; payment_method identifies the channel.';

commit;
