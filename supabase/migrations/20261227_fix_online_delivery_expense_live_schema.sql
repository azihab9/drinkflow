-- Align online courier expense recording with the live expenses schema.
-- The current expenses table has no created_by column; audit attribution remains
-- on cash_transactions.created_by. Keep the owner, test-order, delivery,
-- completion, balance, and idempotency guards from the deployed function.

BEGIN;

CREATE OR REPLACE FUNCTION public.record_online_delivery_expense(p_order_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_order public.orders%rowtype;
  v_account_id uuid;
  v_category_id uuid;
  v_expense_id uuid;
  v_cash_tx_id uuid;
  v_opening numeric(14,2);
  v_movement numeric(14,2);
  v_amount numeric(14,2);
  v_date date;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND role = 'owner'
      AND is_active = true
  ) THEN
    RAISE EXCEPTION 'Hanya Owner aktif yang dapat mencatat pembayaran kurir.';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pesanan tidak ditemukan.';
  END IF;

  IF COALESCE(v_order.is_test, false) THEN
    RAISE EXCEPTION 'Pesanan TEST tidak boleh dicatat sebagai pengeluaran kurir.';
  END IF;

  IF COALESCE(v_order.is_online_order, false) IS NOT TRUE
     OR LOWER(COALESCE(v_order.fulfillment_type, '')) <> 'delivery' THEN
    RAISE EXCEPTION 'Pengeluaran ongkir hanya berlaku untuk pesanan online delivery.';
  END IF;

  IF v_order.order_status <> 'completed' THEN
    RAISE EXCEPTION 'Pembayaran kurir hanya dapat dicatat setelah pesanan selesai.';
  END IF;

  IF v_order.courier_expense_id IS NOT NULL THEN
    RETURN v_order.courier_expense_id;
  END IF;

  v_amount := GREATEST(COALESCE(v_order.delivery_fee, 0), 0);

  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Pesanan ini tidak memiliki ongkir.';
  END IF;

  SELECT id, opening_balance
  INTO v_account_id, v_opening
  FROM public.cash_accounts
  WHERE code = 'business'
    AND is_active = true
    AND opening_balance_set = true
  LIMIT 1
  FOR UPDATE;

  IF v_account_id IS NULL THEN
    RAISE EXCEPTION 'Saldo awal Kas MATCHABOY belum diatur di menu Finance.';
  END IF;

  SELECT COALESCE(SUM(
    CASE
      WHEN transaction_type IN ('income', 'transfer_in') THEN amount
      ELSE -amount
    END
  ), 0)
  INTO v_movement
  FROM public.cash_transactions
  WHERE account_id = v_account_id
    AND transaction_date >= (
      SELECT opening_balance_date
      FROM public.cash_accounts
      WHERE id = v_account_id
    );

  IF v_amount > COALESCE(v_opening, 0) + COALESCE(v_movement, 0) THEN
    RAISE EXCEPTION 'Saldo Kas MATCHABOY tidak mencukupi untuk membayar ongkir.';
  END IF;

  SELECT id INTO v_category_id
  FROM public.expense_categories
  WHERE name = 'Ongkir Online'
    AND is_active = true
  LIMIT 1;

  IF v_category_id IS NULL THEN
    RAISE EXCEPTION 'Kategori Ongkir Online belum tersedia.';
  END IF;

  v_date := (NOW() AT TIME ZONE 'Asia/Jakarta')::date;

  INSERT INTO public.expenses (
    expense_date,
    category,
    category_id,
    description,
    amount,
    payment_method,
    cash_account_id
  )
  VALUES (
    v_date,
    'Ongkir Online',
    v_category_id,
    'Pembayaran ongkir kurir pesanan ' ||
      COALESCE(v_order.order_number, v_order.id::text),
    v_amount,
    'cash',
    v_account_id
  )
  RETURNING id INTO v_expense_id;

  INSERT INTO public.cash_transactions (
    account_id,
    transaction_date,
    transaction_type,
    amount,
    category,
    description,
    payment_method,
    source_type,
    source_id,
    created_by
  )
  VALUES (
    v_account_id,
    v_date,
    'expense',
    v_amount,
    'Ongkir Online',
    'Pembayaran ongkir kurir pesanan ' ||
      COALESCE(v_order.order_number, v_order.id::text),
    'cash',
    'expense',
    v_expense_id,
    auth.uid()
  )
  RETURNING id INTO v_cash_tx_id;

  UPDATE public.expenses
  SET cash_transaction_id = v_cash_tx_id
  WHERE id = v_expense_id;

  UPDATE public.orders
  SET courier_expense_id = v_expense_id,
      courier_paid_at = NOW()
  WHERE id = p_order_id;

  RETURN v_expense_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.record_online_delivery_expense(uuid)
FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.record_online_delivery_expense(uuid)
TO authenticated;

COMMENT ON FUNCTION public.record_online_delivery_expense(uuid) IS
'Records delivery_fee as a MATCHABOY cash operating expense only after owner confirmation. Uses the current expenses schema, blocks test orders, and is idempotent per order.';

COMMIT;
