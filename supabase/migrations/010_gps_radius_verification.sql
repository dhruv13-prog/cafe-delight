-- ============================================================================
-- Tadka Table — 010_gps_radius_verification.sql
-- Owner-only GPS radius settings, backend distance verification,
-- authorisation token versioning/invalidation, and order enforcement.
-- ============================================================================

-- 1. Owner-only GPS Settings Table (no manager or customer read access)
CREATE TABLE IF NOT EXISTS public.restaurant_gps_settings (
  restaurant_id UUID PRIMARY KEY REFERENCES public.restaurants(id) ON DELETE CASCADE,
  gps_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  gps_radius_metres INTEGER NOT NULL DEFAULT 100
    CHECK (gps_radius_metres >= 10 AND gps_radius_metres <= 2000),
  restaurant_lat DOUBLE PRECISION NOT NULL DEFAULT 12.97837
    CHECK (restaurant_lat >= -90 AND restaurant_lat <= 90),
  restaurant_lng DOUBLE PRECISION NOT NULL DEFAULT 77.64084
    CHECK (restaurant_lng >= -180 AND restaurant_lng <= 180),
  settings_version INTEGER NOT NULL DEFAULT 1 CHECK (settings_version >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_restaurant_gps_settings_updated_at ON public.restaurant_gps_settings;
CREATE TRIGGER trg_restaurant_gps_settings_updated_at
  BEFORE UPDATE ON public.restaurant_gps_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

INSERT INTO public.restaurant_gps_settings (restaurant_id)
SELECT id FROM public.restaurants
ON CONFLICT (restaurant_id) DO NOTHING;

ALTER TABLE public.restaurant_gps_settings ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner can manage restaurant gps settings" ON public.restaurant_gps_settings;
CREATE POLICY "Owner can manage restaurant gps settings"
  ON public.restaurant_gps_settings FOR ALL
  TO authenticated
  USING (public.is_restaurant_owner(restaurant_id))
  WITH CHECK (public.is_restaurant_owner(restaurant_id));

REVOKE ALL ON public.restaurant_gps_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON public.restaurant_gps_settings TO authenticated;
GRANT ALL PRIVILEGES ON public.restaurant_gps_settings TO service_role;

-- 2. GPS Verification Authorisations (scoped to restaurant, qr_session, and settings_version)
CREATE TABLE IF NOT EXISTS public.gps_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  qr_session_id UUID NOT NULL REFERENCES public.qr_sessions(id) ON DELETE CASCADE,
  auth_token TEXT NOT NULL UNIQUE,
  settings_version INTEGER NOT NULL CHECK (settings_version >= 1),
  distance_metres DOUBLE PRECISION NOT NULL CHECK (distance_metres >= 0),
  customer_lat DOUBLE PRECISION NOT NULL CHECK (customer_lat >= -90 AND customer_lat <= 90),
  customer_lng DOUBLE PRECISION NOT NULL CHECK (customer_lng >= -180 AND customer_lng <= 180),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_gps_verifications_token
  ON public.gps_verifications(auth_token)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_gps_verifications_rest_active
  ON public.gps_verifications(restaurant_id)
  WHERE revoked_at IS NULL;

ALTER TABLE public.gps_verifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owner can read restaurant gps verifications" ON public.gps_verifications;
CREATE POLICY "Owner can read restaurant gps verifications"
  ON public.gps_verifications FOR SELECT
  TO authenticated
  USING (public.is_restaurant_owner(restaurant_id));

REVOKE ALL ON public.gps_verifications FROM PUBLIC, anon;
GRANT SELECT ON public.gps_verifications TO authenticated;
GRANT ALL PRIVILEGES ON public.gps_verifications TO service_role;

-- 3. Haversine Distance Helper (in metres)
CREATE OR REPLACE FUNCTION public.haversine_distance_metres(
  p_lat1 DOUBLE PRECISION,
  p_lng1 DOUBLE PRECISION,
  p_lat2 DOUBLE PRECISION,
  p_lng2 DOUBLE PRECISION
)
RETURNS DOUBLE PRECISION
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT 2.0 * 6371000.0 * ASIN(
    SQRT(
      LEAST(
        1.0,
        GREATEST(
          0.0,
          POWER(SIN(RADIANS(p_lat2 - p_lat1) / 2.0), 2)
          + COS(RADIANS(p_lat1)) * COS(RADIANS(p_lat2))
            * POWER(SIN(RADIANS(p_lng2 - p_lng1) / 2.0), 2)
        )
      )
    )
  );
$$;

-- 4. Owner-only RPC: Load GPS Settings
CREATE OR REPLACE FUNCTION public.owner_get_gps_settings()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid UUID := auth.uid();
  v_restaurant_id UUID;
  v_row public.restaurant_gps_settings%ROWTYPE;
BEGIN
  IF v_caller_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Owner sign-in is required.';
  END IF;

  SELECT rs.restaurant_id
  INTO v_restaurant_id
  FROM public.restaurant_staff rs
  WHERE rs.user_id = v_caller_uid
    AND rs.role = 'owner'
    AND rs.is_active = TRUE
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Only an active restaurant owner can view GPS settings.';
  END IF;

  INSERT INTO public.restaurant_gps_settings (restaurant_id)
  VALUES (v_restaurant_id)
  ON CONFLICT (restaurant_id) DO NOTHING;

  SELECT *
  INTO v_row
  FROM public.restaurant_gps_settings
  WHERE restaurant_id = v_restaurant_id;

  RETURN jsonb_build_object(
    'gpsEnabled', v_row.gps_enabled,
    'gpsRadiusMetres', v_row.gps_radius_metres,
    'updatedAt', v_row.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.owner_get_gps_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_get_gps_settings() TO authenticated, service_role;

-- 5. Owner-only RPC: Save GPS Settings + Invalidate Outdated Authorisations
CREATE OR REPLACE FUNCTION public.owner_save_gps_settings(
  p_gps_enabled BOOLEAN,
  p_gps_radius_metres INTEGER,
  p_latitude DOUBLE PRECISION DEFAULT NULL,
  p_longitude DOUBLE PRECISION DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid UUID := auth.uid();
  v_restaurant_id UUID;
  v_row public.restaurant_gps_settings%ROWTYPE;
BEGIN
  IF v_caller_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Owner sign-in is required.';
  END IF;

  SELECT rs.restaurant_id
  INTO v_restaurant_id
  FROM public.restaurant_staff rs
  WHERE rs.user_id = v_caller_uid
    AND rs.role = 'owner'
    AND rs.is_active = TRUE
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'FORBIDDEN: Only an active restaurant owner can modify GPS settings.';
  END IF;

  IF p_gps_enabled IS NULL THEN
    RAISE EXCEPTION 'INVALID_INPUT: gpsEnabled is required.';
  END IF;

  IF p_gps_radius_metres IS NULL OR p_gps_radius_metres < 10 OR p_gps_radius_metres > 2000 THEN
    RAISE EXCEPTION 'INVALID_INPUT: Radius must be between 10 and 2000 metres.';
  END IF;

  IF (p_latitude IS NOT NULL AND p_longitude IS NULL) OR (p_latitude IS NULL AND p_longitude IS NOT NULL) THEN
    RAISE EXCEPTION 'INVALID_COORDINATES: Both latitude and longitude must be provided together.';
  END IF;

  IF p_latitude IS NOT NULL THEN
    IF p_latitude = 'NaN'::double precision OR p_longitude = 'NaN'::double precision
       OR p_latitude < -90 OR p_latitude > 90
       OR p_longitude < -180 OR p_longitude > 180 THEN
      RAISE EXCEPTION 'INVALID_COORDINATES: Coordinates out of range.';
    END IF;
  END IF;

  INSERT INTO public.restaurant_gps_settings (
    restaurant_id,
    gps_enabled,
    gps_radius_metres,
    restaurant_lat,
    restaurant_lng,
    settings_version
  )
  VALUES (
    v_restaurant_id,
    p_gps_enabled,
    p_gps_radius_metres,
    COALESCE(p_latitude, 12.97837),
    COALESCE(p_longitude, 77.64084),
    1
  )
  ON CONFLICT (restaurant_id) DO UPDATE
    SET gps_enabled = EXCLUDED.gps_enabled,
        gps_radius_metres = EXCLUDED.gps_radius_metres,
        restaurant_lat = COALESCE(p_latitude, public.restaurant_gps_settings.restaurant_lat),
        restaurant_lng = COALESCE(p_longitude, public.restaurant_gps_settings.restaurant_lng),
        settings_version = public.restaurant_gps_settings.settings_version + 1,
        updated_at = NOW()
  RETURNING * INTO v_row;

  -- Invalidate all prior GPS authorisations so updated settings apply immediately
  UPDATE public.gps_verifications
  SET revoked_at = NOW()
  WHERE restaurant_id = v_restaurant_id
    AND revoked_at IS NULL;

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
    v_restaurant_id,
    v_caller_uid,
    'owner',
    'gps.settings_updated',
    'restaurant_gps_settings',
    v_restaurant_id::text,
    jsonb_build_object(
      'gps_enabled', v_row.gps_enabled,
      'gps_radius_metres', v_row.gps_radius_metres,
      'settings_version', v_row.settings_version
    )
  );

  RETURN jsonb_build_object(
    'gpsEnabled', v_row.gps_enabled,
    'gpsRadiusMetres', v_row.gps_radius_metres,
    'settingsVersion', v_row.settings_version,
    'updatedAt', v_row.updated_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.owner_save_gps_settings(BOOLEAN, INTEGER, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_save_gps_settings(BOOLEAN, INTEGER, DOUBLE PRECISION, DOUBLE PRECISION) TO authenticated, service_role;

-- 6. Public RPC: Backend GPS Distance Verification (does not expose owner settings)
CREATE OR REPLACE FUNCTION public.verify_qr_gps_location(
  p_token TEXT,
  p_latitude DOUBLE PRECISION,
  p_longitude DOUBLE PRECISION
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
  v_auth_token TEXT;
BEGIN
  IF p_latitude IS NULL OR p_longitude IS NULL
     OR p_latitude = 'NaN'::double precision OR p_longitude = 'NaN'::double precision
     OR p_latitude < -90 OR p_latitude > 90
     OR p_longitude < -180 OR p_longitude > 180 THEN
    RAISE EXCEPTION 'INVALID_COORDINATES: Valid GPS coordinates are required.';
  END IF;

  SELECT
    q.id AS qr_session_id,
    q.restaurant_id,
    q.is_active AS qr_active,
    q.expires_at,
    t.is_active AS table_active,
    r.is_active AS restaurant_active
  INTO v_qr
  FROM public.qr_sessions q
  JOIN public.tables t ON t.id = q.table_id
  JOIN public.restaurants r ON r.id = q.restaurant_id
  WHERE q.token = p_token;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'INVALID_QR: Invalid QR code token.';
  END IF;

  IF NOT v_qr.qr_active OR (v_qr.expires_at IS NOT NULL AND v_qr.expires_at < NOW()) THEN
    RAISE EXCEPTION 'EXPIRED_QR: This QR code is no longer active.';
  END IF;

  IF NOT v_qr.restaurant_active OR NOT v_qr.table_active THEN
    RAISE EXCEPTION 'TABLE_UNAVAILABLE: This table is currently unavailable.';
  END IF;

  SELECT *
  INTO v_gps
  FROM public.restaurant_gps_settings
  WHERE restaurant_id = v_qr.restaurant_id;

  IF NOT FOUND OR NOT v_gps.gps_enabled THEN
    RETURN jsonb_build_object(
      'gpsRequired', FALSE,
      'authorized', TRUE,
      'gpsAuthToken', NULL
    );
  END IF;

  v_distance := public.haversine_distance_metres(
    p_latitude,
    p_longitude,
    v_gps.restaurant_lat,
    v_gps.restaurant_lng
  );

  IF v_distance > v_gps.gps_radius_metres THEN
    RAISE EXCEPTION 'GPS_OUT_OF_RANGE: You are outside the allowed ordering area.';
  END IF;

  v_auth_token := encode(extensions.gen_random_bytes(24), 'hex');

  INSERT INTO public.gps_verifications (
    restaurant_id,
    qr_session_id,
    auth_token,
    settings_version,
    distance_metres,
    customer_lat,
    customer_lng,
    expires_at
  )
  VALUES (
    v_qr.restaurant_id,
    v_qr.qr_session_id,
    v_auth_token,
    v_gps.settings_version,
    v_distance,
    p_latitude,
    p_longitude,
    NOW() + INTERVAL '2 hours'
  );

  RETURN jsonb_build_object(
    'gpsRequired', TRUE,
    'authorized', TRUE,
    'gpsAuthToken', v_auth_token
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_qr_gps_location(TEXT, DOUBLE PRECISION, DOUBLE PRECISION) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_qr_gps_location(TEXT, DOUBLE PRECISION, DOUBLE PRECISION) TO anon, authenticated, service_role;

-- 7. Enforce GPS radius inside create_qr_order when GPS is ON
DROP FUNCTION IF EXISTS public.create_qr_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB);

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
  p_customer_lng DOUBLE PRECISION DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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

  -- 3. Backend GPS Radius Enforcement when GPS is ON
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

  -- 4. Lock settings row to safely increment order sequence and read tax config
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

  -- 5. Compute authoritative subtotal from database menu_items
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

  -- 6. Insert Order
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

  -- 7. Insert Order Items using server-verified prices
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

  -- 8. Initial Order Status History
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

  -- 9. Payment Record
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

  -- 10. Mark table occupied
  UPDATE public.tables
  SET occupancy_status = 'occupied'
  WHERE id = v_qr.table_id;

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

GRANT EXECUTE ON FUNCTION public.create_qr_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, DOUBLE PRECISION, DOUBLE PRECISION) TO anon, authenticated, service_role;
