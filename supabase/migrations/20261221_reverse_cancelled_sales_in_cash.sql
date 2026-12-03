-- Reverse business-cash receipts when a completed order is cancelled.
-- Keep the original income row for auditability and add a matching expense reversal.
-- QRIS is not business cash; remove its owner allocation/repayment so it can be
-- allocated again if the order is legitimately completed later.
begin;

create or replace function public.reverse_completed_sale_when_cancelled()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_income record;
begin
  if old.order_status = 'completed' and new.order_status = 'cancelled' then
    if lower(coalesce(new.payment_method, '')) = 'qris' then
      delete from public.owner_capital_repayments
      where order_id = new.id
        and lower(coalesce(payment_method, '')) = 'qris';

      delete from public.owner_qris_allocations
      where order_id = new.id;
    else
      select t.account_id, t.amount, t.transaction_date, t.payment_method
      into v_income
      from public.cash_transactions t
      where t.source_type = 'order'
        and t.source_id = new.id
        and t.transaction_type = 'income'
      order by t.created_at desc
      limit 1;

      if found and coalesce(v_income.amount, 0) > 0 then
        insert into public.cash_transactions
          (account_id, transaction_date, transaction_type, amount, category,
           description, payment_method, source_type, source_id)
        values
          (v_income.account_id, coalesce(new.ordered_at::date, new.created_at::date, current_date),
           'expense', v_income.amount, 'Pembatalan penjualan',
           'Koreksi pembatalan transaksi ' || coalesce(new.order_number, new.id::text),
           new.payment_method, 'order_cancellation', new.id)
        on conflict (source_type, source_id, transaction_type)
          where source_type is not null and source_id is not null
        do nothing;
      end if;
    end if;

  elsif old.order_status = 'cancelled' and new.order_status = 'completed' then
    -- The original income entry is retained; remove its prior cancellation reversal.
    delete from public.cash_transactions
    where source_type = 'order_cancellation'
      and source_id = new.id
      and transaction_type = 'expense';
  end if;

  return new;
end;
$$;

drop trigger if exists orders_reverse_completed_sale_on_cancel on public.orders;
create trigger orders_reverse_completed_sale_on_cancel
after update of order_status on public.orders
for each row
when (old.order_status is distinct from new.order_status)
execute function public.reverse_completed_sale_when_cancelled();

-- Repair historical cancelled cash sales without deleting the original audit row.
insert into public.cash_transactions
  (account_id, transaction_date, transaction_type, amount, category,
   description, payment_method, source_type, source_id)
select
  income.account_id,
  coalesce(o.ordered_at::date, o.created_at::date, current_date),
  'expense',
  income.amount,
  'Pembatalan penjualan',
  'Koreksi pembatalan transaksi ' || coalesce(o.order_number, o.id::text),
  o.payment_method,
  'order_cancellation',
  o.id
from public.orders o
join lateral (
  select t.account_id, t.amount
  from public.cash_transactions t
  where t.source_type = 'order'
    and t.source_id = o.id
    and t.transaction_type = 'income'
  order by t.created_at desc
  limit 1
) income on true
where o.order_status = 'cancelled'
  and lower(coalesce(o.payment_method, '')) <> 'qris'
  and income.amount > 0
on conflict (source_type, source_id, transaction_type)
  where source_type is not null and source_id is not null
do nothing;

-- Remove stale reversals if an order has already been re-completed.
delete from public.cash_transactions t
using public.orders o
where t.source_type = 'order_cancellation'
  and t.source_id = o.id
  and t.transaction_type = 'expense'
  and o.order_status = 'completed';

-- Cancelled QRIS orders must not continue reducing the owner's outstanding capital.
delete from public.owner_capital_repayments r
using public.orders o
where r.order_id = o.id
  and lower(coalesce(r.payment_method, '')) = 'qris'
  and lower(coalesce(o.payment_method, '')) = 'qris'
  and o.order_status = 'cancelled';

delete from public.owner_qris_allocations a
using public.orders o
where a.order_id = o.id
  and lower(coalesce(o.payment_method, '')) = 'qris'
  and o.order_status = 'cancelled';

commit;
