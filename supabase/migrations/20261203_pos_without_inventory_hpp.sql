-- Temporarily decouple POS payment confirmation from inventory and recipe HPP.
-- Sales can complete without active recipes or available ingredient stock.
-- Inventory and recipe data remain intact; purchasing and stock adjustments are unchanged.

begin;

create or replace function public.confirm_sale_payment(p_order_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
  v_order record;
  v_item_count integer := 0;
begin
  -- Authorization remains unchanged.
  v_user := auth.uid();

  if v_user is null
     or not (public.is_cashier() or public.is_owner()) then
    raise exception 'Unauthorized user access';
  end if;

  -- Lock order and require pending status to prevent duplicate confirmation.
  select
    id,
    order_number,
    order_status,
    total_amount,
    platform_fee,
    net_amount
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

  -- Ensure the order contains at least one item.
  select count(*)
  into v_item_count
  from public.order_items
  where order_id = p_order_id;

  if v_item_count = 0 then
    raise exception 'Order has no items';
  end if;

  -- Inventory/HPP are intentionally not processed yet:
  -- no recipe requirement, HPP snapshot, stock validation, or stock deduction.

  update public.orders
  set order_status = 'completed'
  where id = p_order_id
    and order_status = 'pending'
  returning
    id,
    order_number,
    order_status,
    total_amount,
    platform_fee,
    net_amount
  into v_order;

  if not found then
    raise exception 'Order status update failed';
  end if;

  -- The existing trg_capture_completed_sale_cash trigger records the sale
  -- in the business cash ledger when the order becomes completed.
  return jsonb_build_object(
    'success', true,
    'order_id', v_order.id,
    'order_number', v_order.order_number,
    'order_status', v_order.order_status,
    'total_amount', v_order.total_amount,
    'platform_fee', v_order.platform_fee,
    'net_amount', v_order.net_amount,
    'stock_movements', 0,
    'inventory_mode', 'disabled_until_hpp_ready'
  );
end;
$$;

grant execute on function public.confirm_sale_payment(uuid) to authenticated;

comment on function public.confirm_sale_payment(uuid) is
'Confirms POS payment without recipe HPP calculation or inventory deduction until DrinkFlow inventory/HPP is activated.';

commit;
