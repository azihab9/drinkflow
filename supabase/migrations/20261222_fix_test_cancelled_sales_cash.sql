-- Correct two cancelled test orders that never involved real customer payments.
-- Preserve orders and order_cancellations audit records; remove only their fictitious
-- cash movements and any QRIS owner allocations tied to those exact test orders.
-- Future cancellations must not automatically create cash expenses: a refund is
-- a separate real-world cash movement and must be recorded only when it happens.

begin;

-- Stop the old trigger from treating every completed-order cancellation as a refund.
drop trigger if exists orders_reverse_completed_sale_on_cancel on public.orders;
drop function if exists public.reverse_completed_sale_when_cancelled();

-- These two orders were explicitly confirmed as test transactions:
-- no money was received and no money was returned.
delete from public.cash_transactions t
using public.orders o
where t.source_id = o.id
  and t.source_type in ('order', 'order_cancellation')
  and o.order_number in (
    'MBP-20261203-12B1FB62',
    'MBP-20261203-167A04C4'
  );

-- They were test transactions, so they must not affect owner-capital repayment
-- or QRIS allocation totals either.
delete from public.owner_capital_repayments r
using public.orders o
where r.order_id = o.id
  and o.order_number in (
    'MBP-20261203-12B1FB62',
    'MBP-20261203-167A04C4'
  );

delete from public.owner_qris_allocations a
using public.orders o
where a.order_id = o.id
  and o.order_number in (
    'MBP-20261203-12B1FB62',
    'MBP-20261203-167A04C4'
  );

commit;
