-- 013_allow_table_delete_and_seed_table6.sql
-- Allows owners to freely delete tables and their QR sessions even if past orders exist,
-- while preserving complete order/revenue/receipt/coupon history via table_number snapshot
-- and ON DELETE SET NULL on orders.table_id.

-- 1. Snapshot table_number directly on orders so deleted tables keep historical table numbers intact
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS table_number INTEGER;

UPDATE public.orders o
SET table_number = t.table_number
FROM public.tables t
WHERE o.table_id = t.id
  AND o.table_number IS NULL;

-- 2. Allow deleting tables even when historical orders reference them
ALTER TABLE public.orders
  ALTER COLUMN table_id DROP NOT NULL;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_table_id_fkey;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_table_id_fkey
  FOREIGN KEY (table_id) REFERENCES public.tables(id) ON DELETE SET NULL;

-- 3. Update create_qr_order to record table_number snapshot on every new order
DROP FUNCTION IF EXISTS public.create_qr_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT, UUID);

CREATE OR REPLACE FUNCTION public.create_qr_order(
  p_qr_token TEXT,
  p_customer_name TEXT,
  p_order_type TEXT,
  p_payment_method TEXT,
  p_kitchen_note TEXT,
  p_idempotency_key TEXT,
  p_items JSONB,
  p_gps_auth_token TEXT DEFAULT NULL,
  p_customer_lat DOUBLE PRECISION DEFAULT NULL,
  p_customer_lng DOUBLE PRECISION DEFAULT NULL,
  p_customer_phone TEXT DEFAULT NULL,
  p_loyalty_verification_token TEXT DEFAULT NULL,
  p_expected_coupon_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_qr RECORD;
  v_gps public.restaurant_gps_settings%ROWTYPE;
  v_distance DOUBLE PRECISION;
  v_verif_id UUID;
  v_settings RECORD;
  v_existing_order RECORD;
  v_order_row public.orders%ROWTYPE;
  v_order_id UUID;
  v_order_seq BIGINT;
  v_order_number TEXT;
  v_subtotal NUMERIC(10, 2) := 0;
  v_tax_amount NUMERIC(10, 2) := 0;
  v_service_charge NUMERIC(10, 2) := 0;
  v_discount_amount NUMERIC(10, 2) := 0;
  v_total NUMERIC(10, 2) := 0;
  v_max_prep INTEGER := 12;
  v_item JSONB;
  v_menu RECORD;
  v_qty INTEGER;
  v_cust_delta NUMERIC(10, 2);
  v_selected_custs JSONB;
  v_cust_id TEXT;
  v_choice JSONB;
  v_unit_price NUMERIC(10, 2);
  v_line_total NUMERIC(10, 2);
  v_payment_status TEXT;
  v_order_json JSONB;
  v_verified_phone TEXT := NULL;
  v_phone_token_hash TEXT;
  v_phone_verif_id UUID;
  v_coupon public.customer_coupons%ROWTYPE;
  v_coupon_applied BOOLEAN := FALSE;
BEGIN
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'CART_EMPTY: Order must contain at least one item.';
  END IF;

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
        'tableId', COALESCE(v_existing_order.table_id::text, ''),
        'tableNumber', COALESCE(v_existing_order.table_number, v_qr.table_number),
        'tableToken', p_qr_token,
        'customerName', v_existing_order.customer_name,
        'orderType', v_existing_order.order_type,
        'status', v_existing_order.status,
        'priority', v_existing_order.priority,
        'subtotal', v_existing_order.subtotal,
        'taxAmount', v_existing_order.tax_amount,
        'serviceChargeAmount', v_existing_order.service_charge_amount,
        'discountAmount', v_existing_order.discount_amount,
        'couponCode', v_existing_order.coupon_code,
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
        'discount_amount', v_existing_order.discount_amount,
        'total', v_existing_order.total,
        'deduplicated', TRUE,
        'restaurantUuid', v_qr.restaurant_id,
        'order', v_order_json
      );
    END IF;
  END IF;

  IF p_customer_phone IS NOT NULL AND length(trim(p_customer_phone)) > 0 THEN
    v_verified_phone := public.normalize_loyalty_phone(p_customer_phone);

    IF p_loyalty_verification_token IS NULL OR length(trim(p_loyalty_verification_token)) = 0 THEN
      RAISE EXCEPTION 'PHONE_VERIFICATION_REQUIRED: Please confirm your mobile number before placing the order.';
    END IF;

    v_phone_token_hash := encode(extensions.digest(trim(p_loyalty_verification_token), 'sha256'), 'hex');

    SELECT v.id
    INTO v_phone_verif_id
    FROM public.loyalty_phone_verifications v
    WHERE v.token_hash = v_phone_token_hash
      AND v.restaurant_id = v_qr.restaurant_id
      AND v.qr_session_id = v_qr.qr_session_id
      AND v.phone = v_verified_phone
      AND v.revoked_at IS NULL
      AND v.expires_at > NOW()
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'PHONE_VERIFICATION_REQUIRED: Mobile number confirmation expired or mismatched. Please confirm again.';
    END IF;
  ELSIF p_expected_coupon_id IS NOT NULL THEN
    RAISE EXCEPTION 'PHONE_VERIFICATION_REQUIRED: Confirmed mobile number is required to apply a loyalty coupon.';
  END IF;

  SELECT *
  INTO v_gps
  FROM public.restaurant_gps_settings
  WHERE restaurant_id = v_qr.restaurant_id;

  IF FOUND AND v_gps.gps_enabled THEN
    IF p_customer_lat IS NOT NULL AND p_customer_lng IS NOT NULL THEN
      IF p_customer_lat = 'NaN'::double precision OR p_customer_lng = 'NaN'::double precision
         OR p_customer_lat < -90 OR p_customer_lat > 90
         OR p_customer_lng < -180 OR p_customer_lng > 180 THEN
        RAISE EXCEPTION 'INVALID_COORDINATES: Valid GPS coordinates are required.';
      END IF;

      v_distance := public.haversine_distance_metres(
        p_customer_lat,
        p_customer_lng,
        v_gps.restaurant_lat,
        v_gps.restaurant_lng
      );

      IF v_distance > v_gps.gps_radius_metres THEN
        RAISE EXCEPTION 'GPS_OUT_OF_RANGE: You are outside the allowed ordering area.';
      END IF;
    ELSIF p_gps_auth_token IS NOT NULL AND length(trim(p_gps_auth_token)) > 0 THEN
      SELECT gv.id
      INTO v_verif_id
      FROM public.gps_verifications gv
      WHERE gv.auth_token = trim(p_gps_auth_token)
        AND gv.restaurant_id = v_qr.restaurant_id
        AND gv.qr_session_id = v_qr.qr_session_id
        AND gv.revoked_at IS NULL
        AND gv.expires_at > NOW()
        AND gv.settings_version = v_gps.settings_version
        AND gv.distance_metres <= v_gps.gps_radius_metres
      LIMIT 1;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'GPS_AUTHORIZATION_INVALID: Location verification required.';
      END IF;
    ELSE
      RAISE EXCEPTION 'GPS_VERIFICATION_REQUIRED: Location verification required.';
    END IF;
  END IF;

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

  IF v_verified_phone IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(
      ('x' || substr(md5(v_qr.restaurant_id::text || ':' || v_verified_phone), 1, 16))::bit(64)::bigint
    );

    PERFORM public.expire_overdue_customer_coupons(v_qr.restaurant_id, v_verified_phone);

    IF p_expected_coupon_id IS NOT NULL THEN
      SELECT *
      INTO v_coupon
      FROM public.customer_coupons c
      WHERE c.id = p_expected_coupon_id
        AND c.restaurant_id = v_qr.restaurant_id
        AND c.customer_phone = v_verified_phone
        AND c.status = 'active'
        AND c.reserved_order_id IS NULL
        AND c.expires_at > NOW()
        AND c.min_order_amount <= v_subtotal
      FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'COUPON_UNAVAILABLE: Loyalty coupon is expired, already redeemed/in-use, or order does not meet minimum.';
      END IF;
      v_coupon_applied := TRUE;
    ELSE
      SELECT *
      INTO v_coupon
      FROM public.customer_coupons c
      WHERE c.restaurant_id = v_qr.restaurant_id
        AND c.customer_phone = v_verified_phone
        AND c.status = 'active'
        AND c.reserved_order_id IS NULL
        AND c.expires_at > NOW()
        AND c.min_order_amount <= v_subtotal
      ORDER BY c.discount_percent DESC, c.expires_at ASC, c.created_at ASC, c.id ASC
      LIMIT 1
      FOR UPDATE;

      IF FOUND THEN
        v_coupon_applied := TRUE;
      END IF;
    END IF;

    IF v_coupon_applied THEN
      v_discount_amount := LEAST(
        v_subtotal,
        ROUND((v_subtotal * v_coupon.discount_percent) / 100.0, 2)
      );
    END IF;
  END IF;

  v_tax_amount := ROUND((v_subtotal * COALESCE(v_settings.tax_rate_percent, 5)) / 100.0, 2);
  v_service_charge := ROUND((v_subtotal * COALESCE(v_settings.service_charge_percent, 0)) / 100.0, 2);
  v_total := GREATEST(v_subtotal - v_discount_amount, 0) + v_tax_amount + v_service_charge;
  v_payment_status := CASE WHEN p_payment_method = 'Cash' THEN 'Pending' ELSE 'Paid' END;

  INSERT INTO public.orders (
    restaurant_id,
    table_id,
    table_number,
    qr_session_id,
    order_number,
    idempotency_key,
    customer_name,
    customer_phone,
    coupon_id,
    coupon_code,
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
    v_qr.table_number,
    v_qr.qr_session_id,
    v_order_number,
    NULLIF(trim(COALESCE(p_idempotency_key, '')), ''),
    COALESCE(NULLIF(trim(p_customer_name), ''), 'Table ' || lpad(v_qr.table_number::text, 2, '0') || ' Guest'),
    v_verified_phone,
    CASE WHEN v_coupon_applied THEN v_coupon.id ELSE NULL END,
    CASE WHEN v_coupon_applied THEN v_coupon.coupon_code ELSE NULL END,
    COALESCE(NULLIF(p_order_type, ''), 'Dine-In'),
    'new',
    'normal',
    v_subtotal,
    v_tax_amount,
    v_service_charge,
    v_discount_amount,
    v_total,
    COALESCE(NULLIF(p_payment_method, ''), 'UPI'),
    v_payment_status,
    v_max_prep,
    NULLIF(trim(COALESCE(p_kitchen_note, '')), '')
  )
  RETURNING * INTO v_order_row;

  v_order_id := v_order_row.id;

  IF v_coupon_applied THEN
    UPDATE public.customer_coupons
    SET reserved_order_id = v_order_id,
        updated_at = NOW()
    WHERE id = v_coupon.id
      AND reserved_order_id IS NULL
      AND status = 'active';

    IF NOT FOUND THEN
      RAISE EXCEPTION 'COUPON_UNAVAILABLE: Loyalty coupon is no longer available.';
    END IF;
  END IF;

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

  UPDATE public.tables
  SET occupancy_status = 'occupied'
  WHERE id = v_qr.table_id;

  v_order_json := jsonb_build_object(
    'id', v_order_row.id,
    'restaurantId', v_qr.restaurant_slug,
    'orderNumber', v_order_row.order_number,
    'tableId', COALESCE(v_order_row.table_id::text, ''),
    'tableNumber', COALESCE(v_order_row.table_number, v_qr.table_number),
    'tableToken', p_qr_token,
    'customerName', v_order_row.customer_name,
    'orderType', v_order_row.order_type,
    'status', v_order_row.status,
    'priority', v_order_row.priority,
    'subtotal', v_order_row.subtotal,
    'taxAmount', v_order_row.tax_amount,
    'serviceChargeAmount', v_order_row.service_charge_amount,
    'discountAmount', v_order_row.discount_amount,
    'couponCode', v_order_row.coupon_code,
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
    'discount_amount', v_discount_amount,
    'coupon_code', CASE WHEN v_coupon_applied THEN v_coupon.coupon_code ELSE NULL END,
    'tax_amount', v_tax_amount,
    'service_charge_amount', v_service_charge,
    'total', v_total,
    'deduplicated', FALSE,
    'restaurantUuid', v_qr.restaurant_id,
    'order', v_order_json
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_qr_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_qr_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, DOUBLE PRECISION, DOUBLE PRECISION, TEXT, TEXT, UUID) TO anon, authenticated, service_role;

-- 4. Update resolve_qr_menu to preserve table_number snapshot on orders
CREATE OR REPLACE FUNCTION public.resolve_qr_menu(
  p_token TEXT,
  p_query_r TEXT DEFAULT NULL,
  p_query_t UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_qr RECORD;
  v_settings RECORD;
  v_categories JSONB;
  v_menu_items JSONB;
  v_orders JSONB;
BEGIN
  SELECT
    q.id AS qr_session_id,
    q.token,
    q.is_active AS qr_active,
    q.expires_at,
    q.scan_count,
    t.id AS table_id,
    t.table_number,
    t.label AS table_label,
    t.capacity AS table_capacity,
    t.zone AS table_zone,
    t.occupancy_status,
    t.is_active AS table_active,
    r.id AS restaurant_id,
    r.slug AS restaurant_slug,
    r.name AS restaurant_name,
    r.brand_subtitle,
    r.tagline,
    r.address,
    r.phone,
    r.email,
    r.opening_hours,
    r.logo_url,
    r.is_active AS restaurant_active
  INTO v_qr
  FROM public.qr_sessions q
  JOIN public.tables t ON t.id = q.table_id
  JOIN public.restaurants r ON r.id = q.restaurant_id
  WHERE q.token = p_token;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_QR: Please scan the QR code placed on your restaurant table or ask the staff for assistance.';
  END IF;

  IF NOT v_qr.qr_active OR (v_qr.expires_at IS NOT NULL AND v_qr.expires_at < NOW()) THEN
    RAISE EXCEPTION 'INVALID_QR: Please scan the QR code placed on your restaurant table or ask the staff for assistance.';
  END IF;

  IF p_query_r IS NOT NULL AND length(trim(p_query_r)) > 0
     AND p_query_r <> v_qr.restaurant_slug AND p_query_r <> v_qr.restaurant_id::text THEN
    RAISE EXCEPTION 'INVALID_QR: Please scan the QR code placed on your restaurant table or ask the staff for assistance.';
  END IF;

  IF p_query_t IS NOT NULL AND p_query_t <> v_qr.table_id THEN
    RAISE EXCEPTION 'INVALID_QR: Please scan the QR code placed on your restaurant table or ask the staff for assistance.';
  END IF;

  IF NOT v_qr.restaurant_active OR NOT v_qr.table_active THEN
    RAISE EXCEPTION 'TABLE_UNAVAILABLE: This table is currently unavailable. Please contact restaurant staff.';
  END IF;

  UPDATE public.qr_sessions
  SET last_scanned_at = NOW(),
      scan_count = v_qr.scan_count + 1
  WHERE id = v_qr.qr_session_id;

  SELECT tax_rate_percent, service_charge_percent, currency_symbol, gst_number, wifi_password
  INTO v_settings
  FROM public.restaurant_settings
  WHERE restaurant_id = v_qr.restaurant_id;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object('id', c.id, 'name', c.name, 'sortOrder', c.sort_order)
    ORDER BY c.sort_order ASC
  ), '[]'::jsonb)
  INTO v_categories
  FROM public.menu_categories c
  WHERE c.restaurant_id = v_qr.restaurant_id AND c.is_active = TRUE;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'name', m.name,
      'category', c.name,
      'description', m.description,
      'price', m.price,
      'image', m.image_url,
      'isBestseller', m.is_bestseller,
      'isRecommended', m.is_recommended,
      'isSpecialOffer', m.is_special_offer,
      'offerLabel', m.offer_label,
      'isVeg', m.is_veg,
      'prepTimeMinutes', m.prep_time_minutes,
      'available', m.is_available,
      'calories', m.calories,
      'customizations', m.customizations
    )
    ORDER BY m.created_at ASC
  ), '[]'::jsonb)
  INTO v_menu_items
  FROM public.menu_items m
  JOIN public.menu_categories c ON c.id = m.category_id
  WHERE m.restaurant_id = v_qr.restaurant_id;

  SELECT COALESCE(jsonb_agg(ord_obj ORDER BY (ord_obj ->> 'createdAt') DESC), '[]'::jsonb)
  INTO v_orders
  FROM (
    SELECT jsonb_build_object(
      'id', o.id,
      'restaurantId', v_qr.restaurant_slug,
      'orderNumber', o.order_number,
      'tableId', COALESCE(o.table_id::text, ''),
      'tableNumber', COALESCE(o.table_number, v_qr.table_number),
      'tableToken', v_qr.token,
      'customerName', o.customer_name,
      'orderType', o.order_type,
      'status', o.status,
      'priority', o.priority,
      'subtotal', o.subtotal,
      'taxAmount', o.tax_amount,
      'serviceChargeAmount', o.service_charge_amount,
      'discountAmount', o.discount_amount,
      'couponCode', o.coupon_code,
      'total', o.total,
      'paymentMethod', o.payment_method,
      'paymentStatus', o.payment_status,
      'estimatedMinutes', o.estimated_minutes,
      'kitchenNote', o.kitchen_note,
      'cancellationReason', o.cancellation_reason,
      'createdAt', o.created_at,
      'updatedAt', o.updated_at,
      'earnedCoupon', (
        SELECT jsonb_build_object(
          'discountPercent', cc.discount_percent,
          'minOrderAmount', cc.min_order_amount,
          'status', cc.status,
          'expiresAt', cc.expires_at
        )
        FROM public.customer_coupons cc
        WHERE cc.original_order_id = o.id
        LIMIT 1
      ),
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
        WHERE oi.order_id = o.id
      ), '[]'::jsonb)
    ) AS ord_obj
    FROM public.orders o
    WHERE o.restaurant_id = v_qr.restaurant_id
      AND o.table_id = v_qr.table_id
    ORDER BY o.created_at DESC
    LIMIT 20
  ) sub;

  RETURN jsonb_build_object(
    'settings', jsonb_build_object(
      'restaurantId', v_qr.restaurant_slug,
      'restaurantUuid', v_qr.restaurant_id,
      'name', v_qr.restaurant_name,
      'brandSubtitle', v_qr.brand_subtitle,
      'tagline', v_qr.tagline,
      'address', v_qr.address,
      'phone', v_qr.phone,
      'email', v_qr.email,
      'openingHours', v_qr.opening_hours,
      'taxRatePercent', COALESCE(v_settings.tax_rate_percent, 5),
      'serviceChargePercent', COALESCE(v_settings.service_charge_percent, 0),
      'currencySymbol', COALESCE(v_settings.currency_symbol, '₹'),
      'gstNumber', COALESCE(v_settings.gst_number, ''),
      'wifiPassword', COALESCE(v_settings.wifi_password, '')
    ),
    'table', jsonb_build_object(
      'id', v_qr.table_id,
      'restaurantId', v_qr.restaurant_slug,
      'number', v_qr.table_number,
      'token', v_qr.token,
      'label', v_qr.table_label,
      'capacity', v_qr.table_capacity,
      'zone', v_qr.table_zone,
      'status', v_qr.occupancy_status,
      'isActive', v_qr.table_active,
      'qrSessionId', v_qr.qr_session_id
    ),
    'categories', v_categories,
    'menuItems', v_menu_items,
    'orders', v_orders
  );
END;
$$;
