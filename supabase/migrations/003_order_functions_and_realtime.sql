-- ============================================================================
-- Tadka Table — 003_order_functions_and_realtime.sql
-- Transaction-safe PostgreSQL RPCs & Realtime Publication
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Transactional QR Order Creation (Server-Verified Prices & Totals)
-- ----------------------------------------------------------------------------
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
    SELECT id, order_number, status, total
    INTO v_existing_order
    FROM public.orders
    WHERE restaurant_id = v_qr.restaurant_id
      AND idempotency_key = trim(p_idempotency_key);

    IF FOUND THEN
      RETURN jsonb_build_object(
        'order_id', v_existing_order.id,
        'order_number', v_existing_order.order_number,
        'status', v_existing_order.status,
        'total', v_existing_order.total,
        'deduplicated', TRUE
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
  RETURNING id INTO v_order_id;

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

  RETURN jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'new',
    'subtotal', v_subtotal,
    'tax_amount', v_tax_amount,
    'service_charge_amount', v_service_charge,
    'total', v_total,
    'deduplicated', FALSE
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Transactional Order Status Transition + History + Audit Log
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.transition_order_status(
  p_restaurant_id UUID,
  p_order_id UUID,
  p_to_status TEXT,
  p_actor_id UUID,
  p_actor_role TEXT,
  p_note TEXT DEFAULT NULL
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.orders;
  v_prev_status TEXT;
  v_allowed BOOLEAN := FALSE;
BEGIN
  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
    AND restaurant_id = p_restaurant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Order does not exist for this restaurant.';
  END IF;

  IF v_order.status = p_to_status THEN
    RETURN v_order;
  END IF;

  v_prev_status := v_order.status;

  -- Enforce valid kitchen workflow transitions while allowing managers/owners to cancel active orders
  v_allowed := CASE
    WHEN p_to_status = 'cancelled' AND v_prev_status IN ('new', 'accepted', 'preparing', 'ready') THEN TRUE
    WHEN v_prev_status = 'new' AND p_to_status = 'accepted' THEN TRUE
    WHEN v_prev_status = 'accepted' AND p_to_status IN ('preparing', 'new') THEN TRUE
    WHEN v_prev_status = 'preparing' AND p_to_status IN ('ready', 'accepted') THEN TRUE
    WHEN v_prev_status = 'ready' AND p_to_status IN ('served', 'preparing') THEN TRUE
    WHEN v_prev_status = 'served' AND p_to_status IN ('completed', 'ready') THEN TRUE
    WHEN p_actor_role = 'owner' AND p_to_status IN ('new', 'accepted', 'preparing', 'ready', 'served', 'completed', 'cancelled') THEN TRUE
    ELSE FALSE
  END;

  IF NOT v_allowed THEN
    RAISE EXCEPTION 'INVALID_TRANSITION: Cannot move order from % to %.', v_prev_status, p_to_status;
  END IF;

  UPDATE public.orders
  SET
    status = p_to_status,
    cancellation_reason = CASE
      WHEN p_to_status = 'cancelled' THEN COALESCE(NULLIF(trim(p_note), ''), cancellation_reason, 'Cancelled by kitchen manager')
      ELSE cancellation_reason
    END
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  INSERT INTO public.order_status_history (
    restaurant_id,
    order_id,
    from_status,
    to_status,
    changed_by,
    note
  )
  VALUES (
    p_restaurant_id,
    v_order.id,
    v_prev_status,
    p_to_status,
    p_actor_id,
    NULLIF(trim(COALESCE(p_note, '')), '')
  );

  INSERT INTO public.audit_logs (
    restaurant_id,
    actor_user_id,
    actor_role,
    action,
    entity_type,
    entity_id,
    metadata
  )
  VALUES (
    p_restaurant_id,
    p_actor_id,
    p_actor_role,
    'order.status_updated',
    'order',
    v_order.id::text,
    jsonb_build_object('to_status', p_to_status, 'note', p_note)
  );

  RETURN v_order;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Enable Supabase Realtime on Live Operational Tables
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.orders;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.order_items;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.waiter_requests;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.menu_items;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
    BEGIN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.tables;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END
$$;
