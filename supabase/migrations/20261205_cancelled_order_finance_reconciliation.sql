-- Make cancellation of completed POS orders explicitly reconcile their payment record.
-- Completed orders can only be cancelled through this path when their payment is not
-- retained as an unrefunded receipt for the cancelled order (not received, refunded,
-- or reassigned to a replacement order).
begin;

drop function if exists public.cancel_sale_order(uuid, text);

create or replace function public.cancel_sale_order(
  p_order_id uuid,
  p_reason text,
  p_remove_payment_record boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order record;
  v_reason text := nullif(trim(coalesce(p_reason, '')), '');
  v_removed_cash_rows integer := 0;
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

  select id, order_number, order_status, payment_method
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

  if v_order.order_status = 'completed' and coalesce(p_remove_payment_record, false) = false then
    raise exception 'Pembayaran order selesai masih harus dipertahankan. Refund atau alihkan pembayaran ke order pengganti terlebih dahulu, lalu konfirmasi koreksi pembayaran.';
  end if;

  if v_order.order_status = 'completed' then
    -- Remove only ledger/allocation entries tied to this exact order.
    -- Do not delete the order or its cancellation audit record.
    delete from public.cash_transactions
    where source_type = 'order'
      and source_id = v_order.id
      and transaction_type = 'income';

    get diagnostics v_removed_cash_rows = row_count;

    delete from public.owner_capital_repayments
    where order_id = v_order.id
      and lower(coalesce(payment_method, '')) = 'qris';

    delete from public.owner_qris_allocations
    where order_id = v_order.id;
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
    'payment_record_removed', v_order.order_status = 'completed' and coalesce(p_remove_payment_record, false),
    'cash_rows_removed', v_removed_cash_rows
  );
end;
$$;

grant execute on function public.cancel_sale_order(uuid, text, boolean) to authenticated;

comment on function public.cancel_sale_order(uuid, text, boolean) is
'Cancels pending/completed orders with audit trail. Completed orders require explicit confirmation that their payment is not retained for that order; linked cash income and QRIS owner allocations are then removed.';
commit;
