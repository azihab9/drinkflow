-- Allow owner/cashier confirmation to record receipt of online cash orders.
-- QRIS and transfer online orders must already be verified as paid.
begin;

create or replace function public.confirm_sale_payment(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_user uuid;
  v_order record;
  v_item_count integer := 0;
begin
  v_user := auth.uid();

  if v_user is null
     or not (public.is_cashier() or public.is_owner()) then
    raise exception 'Unauthorized user access';
  end if;

  select
    id,
    order_number,
    order_status,
    total_amount,
    platform_fee,
    net_amount,
    payment_method,
    payment_status,
    is_online_order
  into v_order
  from public.orders
  where id = p_order_id
  for update;

  if not found then
    raise exception 'Order not found';
  end if;

  if v_order.order_status <> 'pending' then
    raise exception 'Order is not pending or payment already confirmed';
  end if;

  select count(*)
  into v_item_count
  from public.order_items
  where order_id = p_order_id;

  if v_item_count = 0 then
    raise exception 'Order has no items';
  end if;

  -- Cash is collected at pickup/delivery. The authorized staff confirmation
  -- is the point at which the system records that cash was actually received.
  -- QRIS and transfer must be verified by their own payment-verification flow.
  if coalesce(v_order.is_online_order, false) then
    if lower(coalesce(v_order.payment_method, '')) = 'cash' then
      update public.orders
      set
        payment_status = 'paid',
        order_status = 'completed'
      where id = p_order_id
        and order_status = 'pending'
      returning
        id, order_number, order_status, total_amount, platform_fee,
        net_amount, payment_status
      into v_order;
    else
      if coalesce(v_order.payment_status, '') <> 'paid' then
        raise exception 'Pembayaran online belum terverifikasi. Verifikasi QRIS/transfer terlebih dahulu.';
      end if;

      update public.orders
      set order_status = 'completed'
      where id = p_order_id
        and order_status = 'pending'
      returning
        id, order_number, order_status, total_amount, platform_fee,
        net_amount, payment_status
      into v_order;
    end if;
  else
    update public.orders
    set order_status = 'completed'
    where id = p_order_id
      and order_status = 'pending'
    returning
      id, order_number, order_status, total_amount, platform_fee,
      net_amount, payment_status
    into v_order;
  end if;

  if not found then
    raise exception 'Order status update failed';
  end if;

  return jsonb_build_object(
    'success', true,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'order_status', v_order.order_status,
    'payment_status', v_order.payment_status,
    'total_amount', v_order.total_amount,
    'platform_fee', v_order.platform_fee,
    'net_amount', v_order.net_amount,
    'stock_movements', 0,
    'inventory_mode', 'disabled_until_hpp_ready'
  );
end;
$function$;

comment on function public.confirm_sale_payment(uuid) is
'Owner/cashier confirmation: online cash is marked paid at actual cash receipt confirmation; online QRIS/transfer must already be verified paid. Completion remains protected by trg_guard_online_order_completion and cash capture remains idempotent.';

commit;
