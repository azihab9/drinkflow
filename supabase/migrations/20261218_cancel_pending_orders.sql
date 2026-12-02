-- Allow Owner to cancel pending orders only.
create or replace function public.cancel_sale_order(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order record;
begin
  if auth.uid() is null or not public.is_owner() then
    raise exception 'Only Owner can cancel an order';
  end if;

  select id, order_number, order_status
  into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if v_order.order_status <> 'pending' then
    raise exception 'Only pending orders can be cancelled';
  end if;

  update public.orders
  set order_status = 'cancelled'
  where id = p_order_id and order_status = 'pending'
  returning id, order_number, order_status
  into v_order;

  if not found then
    raise exception 'Order cancellation failed';
  end if;

  return jsonb_build_object(
    'success', true,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'order_status', v_order.order_status
  );
end;
$$;

grant execute on function public.cancel_sale_order(uuid) to authenticated;
comment on function public.cancel_sale_order(uuid) is
'Allows an Owner to cancel pending orders. Completed orders cannot be cancelled through this function.';
