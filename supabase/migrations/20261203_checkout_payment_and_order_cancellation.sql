-- Allow a cashier or owner to cancel pending and completed POS orders.
-- Completed-order cancellation changes the sales status and records an audit reason.
-- It does not issue a refund or alter cash-ledger entries automatically.

begin;

create table if not exists public.order_cancellations (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null unique references public.orders(id) on delete restrict,
  order_number text,
  previous_status text not null,
  reason text not null check (length(trim(reason)) > 0),
  cancelled_by uuid not null references auth.users(id),
  cancelled_at timestamptz not null default now()
);

alter table public.order_cancellations enable row level security;

drop policy if exists "Active staff can read order cancellations" on public.order_cancellations;
create policy "Active staff can read order cancellations"
on public.order_cancellations
for select
to authenticated
using (
  exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.is_active = true
      and p.role in ('owner', 'cashier')
  )
);

create or replace function public.cancel_sale_order(
  p_order_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order record;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if auth.uid() is null or not exists (
    select 1
    from public.profiles p
    where p.id = auth.uid()
      and p.is_active = true
      and p.role in ('owner', 'cashier')
  ) then
    raise exception 'Hanya kasir atau Owner aktif yang dapat membatalkan pesanan.';
  end if;

  if v_reason is null then
    raise exception 'Alasan pembatalan wajib diisi.';
  end if;

  select id, order_number, order_status
  into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if v_order.order_status not in ('pending', 'completed') then
    raise exception 'Hanya pesanan pending atau selesai yang dapat dibatalkan.';
  end if;

  insert into public.order_cancellations
    (order_id, order_number, previous_status, reason, cancelled_by)
  values
    (v_order.id, v_order.order_number, v_order.order_status, v_reason, auth.uid());

  update public.orders
  set order_status = 'cancelled'
  where id = p_order_id
    and order_status in ('pending', 'completed');

  if not found then
    raise exception 'Order cancellation failed';
  end if;

  return jsonb_build_object(
    'success', true,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'previous_status', v_order.order_status,
    'order_status', 'cancelled',
    'reason', v_reason,
    'payment_was_confirmed', v_order.order_status = 'completed'
  );
end;
$$;

grant execute on function public.cancel_sale_order(uuid, text) to authenticated;

comment on table public.order_cancellations is
'Audit trail for cancelled DrinkFlow orders. Cancellation does not automatically refund the customer or reverse received cash.';

comment on function public.cancel_sale_order(uuid, text) is
'Allows active cashier or owner to cancel pending/completed orders with a mandatory reason; records an audit trail.';

commit;
