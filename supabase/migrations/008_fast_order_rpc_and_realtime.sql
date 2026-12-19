-- ============================================================================
-- Tadka Table — 008_fast_order_rpc_and_realtime.sql
-- Return complete order/waiter payload directly from RPCs so customer placement
-- skips extra round-trips and broadcasts to Kitchen Dashboard immediately.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.create_qr_order(
  p_qr_token TEXT,
  p_customer_name TEXT,
  p_order_type TEXT,
  p_payment_method TEXT,
  p_kitchen_note TEXT,
  p_idempotency_key TEXT,
  p_items JSONB
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_qr RECORD;
  v_settings RECORD;
  v_existing_order RECORD;
  v_order_row public.orders%ROWTYPE;
  v_order_id UUID;
  v_order_seq BIGINT;
  v_order_number TEXT;
  v_subtotal NUMERIC(10,2) := 0;
  v_tax_amount NUMERIC(10,2) := 0;
  v_service_charge NUMERIC(10,2) := 0;
  v_total NUMERIC(10,2) := 0;
  v_max_prep INTEGER := 12;
  v_item JSONB;
  v_menu RECORD;
  v_qty INTEGER;
  v_cust_delta NUMERIC(10,2);
  v_selected_custs JSONB;
  v_cust_id TEXT;
  v_choice JSONB;
  v_unit_price NUMERIC(10,2);
  v_line_total NUMERIC(10,2);
  v_payment_status TEXT;
  v_order_json JSONB;
BEGIN
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'CART_EMPTY: Order must contain at least one item.';
  END IF;

  -- 1. Validate QR session + table + restaurant
  SELECT
    q.id AS qr_session_id,
    q.is_active AS qr_active,
    q.expires_at,
    t.id AS table_id,
    t.table_number,
    t.is_active AS table_active,
    r.id AS restaurant_id,
    r.slug AS restaurant_slug,
    r.name AS restaurant_name,
    r.is_active AS restaurant_active
  INTO v_qr
  FROM public.qr_sessions q
  JOIN public.tables t ON t.id = q.table_id
  JOIN public.restaurants r ON r.id = q.restaurant_id
  WHERE q.token = p_qr_token;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_QR: Invalid QR code token.';
  END IF;

  IF NOT v_qr.qr_active OR (v_qr.expires_at IS NOT NULL AND v_qr.expires_at < NOW()) THEN
    RAISE EXCEPTION 'EXPIRED_QR: This QR code is no longer active.';
  END IF;

  IF NOT v_qr.restaurant_active OR NOT v_qr.table_active THEN
    RAISE EXCEPTION 'TABLE_UNAVAILABLE: This table is currently unavailable.';
  END IF;

  -- 2. Prevent duplicate order submission via idempotency key
  IF p_idempotency_key IS NOT NULL AND length(trim(p_idempotency_key)) > 0 THEN
    SELECT *
    INTO v_existing_order
    FROM public.orders
    WHERE restaurant_id = v_qr.restaurant_id
      AND idempotency_key = trim(p_idempotency_key);

    IF FOUND THEN
      v_order_json := jsonb_build_object(
        'id', v_existing_order.id,
        'restaurantId', v_qr.restaurant_slug,
        'orderNumber', v_existing_order.order_number,
        'tableId', v_existing_order.table_id,
        'tableNumber', v_qr.table_number,
        'tableToken', p_qr_token,
        'customerName', v_existing_order.customer_name,
        'orderType', v_existing_order.order_type,
        'status', v_existing_order.status,
        'priority', v_existing_order.priority,
        'subtotal', v_existing_order.subtotal,
        'taxAmount', v_existing_order.tax_amount,
        'serviceChargeAmount', v_existing_order.service_charge_amount,
        'discountAmount', v_existing_order.discount_amount,
        'total', v_existing_order.total,
        'paymentMethod', v_existing_order.payment_method,
        'paymentStatus', v_existing_order.payment_status,
        'estimatedMinutes', v_existing_order.estimated_minutes,
        'kitchenNote', v_existing_order.kitchen_note,
        'cancellationReason', v_existing_order.cancellation_reason,
        'createdAt', v_existing_order.created_at,
        'updatedAt', v_existing_order.updated_at,
        'items', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', oi.id,
            'menuItemId', oi.menu_item_id,
            'name', oi.item_name,
            'quantity', oi.quantity,
            'unitPrice', oi.unit_price,
            'selectedCustomizations', oi.selected_customizations,
            'specialInstructions', oi.special_instructions,
            'isPrepared', oi.is_prepared
          ))
          FROM public.order_items oi
          WHERE oi.order_id = v_existing_order.id
        ), '[]'::jsonb),
        'statusHistory', COALESCE((
          SELECT jsonb_agg(jsonb_build_object(
            'id', osh.id,
            'fromStatus', osh.from_status,
            'toStatus', osh.to_status,
            'note', osh.note,
            'createdAt', osh.created_at
          ) ORDER BY osh.created_at ASC)
          FROM public.order_status_history osh
          WHERE osh.order_id = v_existing_order.id
        ), '[]'::jsonb)
      );

      RETURN jsonb_build_object(
        'order_id', v_existing_order.id,
        'order_number', v_existing_order.order_number,
        'status', v_existing_order.status,
        'total', v_existing_order.total,
        'deduplicated', TRUE,
        'restaurantUuid', v_qr.restaurant_id,
        'order', v_order_json
      );
    END IF;
  END IF;

  -- 3. Lock settings row to safely increment order sequence and read tax config
  SELECT *
  INTO v_settings
  FROM public.restaurant_settings
  WHERE restaurant_id = v_qr.restaurant_id
  FOR UPDATE;

  v_order_seq := COALESCE(v_settings.order_seq, 1000) + 1;
  UPDATE public.restaurant_settings
  SET order_seq = v_order_seq
  WHERE restaurant_id = v_qr.restaurant_id;

  v_order_number := upper(left(regexp_replace(v_qr.restaurant_slug, '[^a-zA-Z]', '', 'g'), 2)) || '-' || v_order_seq::TEXT;
  IF length(v_order_number) < 4 THEN
    v_order_number := 'TT-' || v_order_seq::TEXT;
  END IF;

  -- 4. Compute authoritative subtotal from database menu_items
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := COALESCE((v_item ->> 'quantity')::INTEGER, 0);
    IF v_qty <= 0 OR v_qty > 50 THEN
      RAISE EXCEPTION 'INVALID_QUANTITY: Quantity must be between 1 and 50.';
    END IF;

    SELECT id, name, price, is_available, prep_time_minutes, customizations
    INTO v_menu
    FROM public.menu_items
    WHERE id = (v_item ->> 'menuItemId')::UUID
      AND restaurant_id = v_qr.restaurant_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ITEM_NOT_FOUND: Menu item does not belong to this restaurant.';
    END IF;

    IF NOT v_menu.is_available THEN
      RAISE EXCEPTION 'ITEM_UNAVAILABLE: % is currently sold out.', v_menu.name;
    END IF;

    v_cust_delta := 0;
    v_selected_custs := '[]'::jsonb;

    IF v_item ? 'customizationIds' AND jsonb_typeof(v_item -> 'customizationIds') = 'array' THEN
      FOR v_cust_id IN SELECT jsonb_array_elements_text(v_item -> 'customizationIds')
      LOOP
        FOR v_choice IN SELECT * FROM jsonb_array_elements(v_menu.customizations)
        LOOP
          IF v_choice ->> 'id' = v_cust_id THEN
            v_cust_delta := v_cust_delta + COALESCE((v_choice ->> 'priceDelta')::NUMERIC, 0);
            v_selected_custs := v_selected_custs || jsonb_build_array(v_choice);
          END IF;
        END LOOP;
      END LOOP;
    END IF;

    v_unit_price := v_menu.price + v_cust_delta;
    v_line_total := v_unit_price * v_qty;
    v_subtotal := v_subtotal + v_line_total;
    IF v_menu.prep_time_minutes > v_max_prep THEN
      v_max_prep := v_menu.prep_time_minutes;
    END IF;
  END LOOP;

  v_tax_amount := ROUND((v_subtotal * COALESCE(v_settings.tax_rate_percent, 5)) / 100.0, 2);
  v_service_charge := ROUND((v_subtotal * COALESCE(v_settings.service_charge_percent, 0)) / 100.0, 2);
  v_total := v_subtotal + v_tax_amount + v_service_charge;
  v_payment_status := CASE WHEN p_payment_method = 'Cash' THEN 'Pending' ELSE 'Paid' END;

  -- 5. Insert Order
  INSERT INTO public.orders (
    restaurant_id,
    table_id,
    qr_session_id,
    order_number,
    idempotency_key,
    customer_name,
    order_type,
    status,
    priority,
    subtotal,
    tax_amount,
    service_charge_amount,
    discount_amount,
    total,
    payment_method,
    payment_status,
    estimated_minutes,
    kitchen_note
  )
  VALUES (
    v_qr.restaurant_id,
    v_qr.table_id,
    v_qr.qr_session_id,
    v_order_number,
    NULLIF(trim(COALESCE(p_idempotency_key, '')), ''),
    COALESCE(NULLIF(trim(p_customer_name), ''), 'Table ' || lpad(v_qr.table_number::text, 2, '0') || ' Guest'),
    COALESCE(NULLIF(p_order_type, ''), 'Dine-In'),
    'new',
    'normal',
    v_subtotal,
    v_tax_amount,
    v_service_charge,
    0,
    v_total,
    COALESCE(NULLIF(p_payment_method, ''), 'UPI'),
    v_payment_status,
    v_max_prep,
    NULLIF(trim(COALESCE(p_kitchen_note, '')), '')
  )
  RETURNING * INTO v_order_row;

  v_order_id := v_order_row.id;

  -- 6. Insert Order Items using server-verified prices
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item ->> 'quantity')::INTEGER;
    SELECT id, name, price, customizations
    INTO v_menu
    FROM public.menu_items
    WHERE id = (v_item ->> 'menuItemId')::UUID
      AND restaurant_id = v_qr.restaurant_id;

    v_cust_delta := 0;
    v_selected_custs := '[]'::jsonb;

    IF v_item ? 'customizationIds' AND jsonb_typeof(v_item -> 'customizationIds') = 'array' THEN
      FOR v_cust_id IN SELECT jsonb_array_elements_text(v_item -> 'customizationIds')
      LOOP
        FOR v_choice IN SELECT * FROM jsonb_array_elements(v_menu.customizations)
        LOOP
          IF v_choice ->> 'id' = v_cust_id THEN
            v_cust_delta := v_cust_delta + COALESCE((v_choice ->> 'priceDelta')::NUMERIC, 0);
            v_selected_custs := v_selected_custs || jsonb_build_array(v_choice);
          END IF;
        END LOOP;
      END LOOP;
    END IF;

    v_unit_price := v_menu.price + v_cust_delta;
    v_line_total := v_unit_price * v_qty;

    INSERT INTO public.order_items (
      restaurant_id,
      order_id,
      menu_item_id,
      item_name,
      quantity,
      unit_price,
      line_total,
      selected_customizations,
      special_instructions,
      is_prepared
    )
    VALUES (
      v_qr.restaurant_id,
      v_order_id,
      v_menu.id,
      v_menu.name,
      v_qty,
      v_unit_price,
      v_line_total,
      v_selected_custs,
      NULLIF(trim(COALESCE(v_item ->> 'specialInstructions', '')), ''),
      FALSE
    );
  END LOOP;

  -- 7. Initial Order Status History
  INSERT INTO public.order_status_history (
    restaurant_id,
    order_id,
    from_status,
    to_status,
    note
  )
  VALUES (
    v_qr.restaurant_id,
    v_order_id,
    NULL,
    'new',
    'Order placed via QR table session'
  );

  -- 8. Payment Record
  INSERT INTO public.payments (
    restaurant_id,
    order_id,
    amount,
    method,
    status,
    paid_at
  )
  VALUES (
    v_qr.restaurant_id,
    v_order_id,
    v_total,
    COALESCE(NULLIF(p_payment_method, ''), 'UPI'),
    v_payment_status,
    CASE WHEN v_payment_status = 'Paid' THEN NOW() ELSE NULL END
  );

  -- 9. Mark table occupied
  UPDATE public.tables
  SET occupancy_status = 'occupied'
  WHERE id = v_qr.table_id;

  -- Build full order payload so client & Kitchen broadcast need zero extra round-trips
  v_order_json := jsonb_build_object(
    'id', v_order_row.id,
    'restaurantId', v_qr.restaurant_slug,
    'orderNumber', v_order_row.order_number,
    'tableId', v_order_row.table_id,
    'tableNumber', v_qr.table_number,
    'tableToken', p_qr_token,
    'customerName', v_order_row.customer_name,
    'orderType', v_order_row.order_type,
    'status', v_order_row.status,
    'priority', v_order_row.priority,
    'subtotal', v_order_row.subtotal,
    'taxAmount', v_order_row.tax_amount,
    'serviceChargeAmount', v_order_row.service_charge_amount,
    'discountAmount', v_order_row.discount_amount,
    'total', v_order_row.total,
    'paymentMethod', v_order_row.payment_method,
    'paymentStatus', v_order_row.payment_status,
    'estimatedMinutes', v_order_row.estimated_minutes,
    'kitchenNote', v_order_row.kitchen_note,
    'cancellationReason', v_order_row.cancellation_reason,
    'createdAt', v_order_row.created_at,
    'updatedAt', v_order_row.updated_at,
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', oi.id,
        'menuItemId', oi.menu_item_id,
        'name', oi.item_name,
        'quantity', oi.quantity,
        'unitPrice', oi.unit_price,
        'selectedCustomizations', oi.selected_customizations,
        'specialInstructions', oi.special_instructions,
        'isPrepared', oi.is_prepared
      ))
      FROM public.order_items oi
      WHERE oi.order_id = v_order_id
    ), '[]'::jsonb),
    'statusHistory', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', osh.id,
        'fromStatus', osh.from_status,
        'toStatus', osh.to_status,
        'note', osh.note,
        'createdAt', osh.created_at
      ) ORDER BY osh.created_at ASC)
      FROM public.order_status_history osh
      WHERE osh.order_id = v_order_id
    ), '[]'::jsonb)
  );

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'new',
    'subtotal', v_subtotal,
    'tax_amount', v_tax_amount,
    'service_charge_amount', v_service_charge,
    'total', v_total,
    'deduplicated', FALSE,
    'restaurantUuid', v_qr.restaurant_id,
    'order', v_order_json
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.create_qr_waiter_request(
  p_token TEXT,
  p_request_type TEXT,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_qr RECORD;
  v_req RECORD;
BEGIN
  SELECT q.id AS qr_session_id, q.restaurant_id, q.table_id, q.is_active AS qr_active,
         t.table_number, t.is_active AS table_active, r.is_active AS restaurant_active
  INTO v_qr
  FROM public.qr_sessions q
  JOIN public.tables t ON t.id = q.table_id
  JOIN public.restaurants r ON r.id = q.restaurant_id
  WHERE q.token = p_token;

  IF NOT FOUND OR NOT v_qr.qr_active THEN
    RAISE EXCEPTION 'INVALID_QR: Invalid QR token.';
  END IF;

  IF NOT v_qr.restaurant_active OR NOT v_qr.table_active THEN
    RAISE EXCEPTION 'TABLE_UNAVAILABLE: Table is currently unavailable.';
  END IF;

  INSERT INTO public.waiter_requests (
    restaurant_id,
    table_id,
    qr_session_id,
    request_type,
    reason,
    status
  )
  VALUES (
    v_qr.restaurant_id,
    v_qr.table_id,
    v_qr.qr_session_id,
    COALESCE(NULLIF(trim(p_request_type), ''), 'waiter'),
    trim(p_reason),
    'pending'
  )
  RETURNING id, table_id, request_type, reason, status, created_at
  INTO v_req;

  RETURN jsonb_build_object(
    'id', v_req.id,
    'restaurantUuid', v_qr.restaurant_id,
    'tableId', v_req.table_id,
    'tableNumber', v_qr.table_number,
    'tableToken', p_token,
    'requestType', v_req.request_type,
    'reason', v_req.reason,
    'status', v_req.status,
    'createdAt', v_req.created_at
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.create_qr_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_qr_waiter_request(TEXT, TEXT, TEXT) TO anon, authenticated;
