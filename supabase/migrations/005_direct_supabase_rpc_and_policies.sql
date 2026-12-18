-- ============================================================================
-- Tadka Table — 005_direct_supabase_rpc_and_policies.sql
-- Enables secure direct-to-Supabase public QR ordering & live table tracking
-- (Works seamlessly both via Render Express API and direct Vercel -> Supabase)
-- ============================================================================

-- 1. Grant anon/authenticated execute on transactional order creation RPC
GRANT EXECUTE ON FUNCTION public.create_qr_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB)
  TO anon, authenticated;

GRANT EXECUTE ON FUNCTION public.transition_order_status(UUID, UUID, TEXT, UUID, TEXT, TEXT)
  TO authenticated;

-- 2. Public QR Resolver RPC (validates token + restaurant + table without exposing other tables)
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
      'tableId', o.table_id,
      'tableNumber', v_qr.table_number,
      'tableToken', v_qr.token,
      'customerName', o.customer_name,
      'orderType', o.order_type,
      'status', o.status,
      'priority', o.priority,
      'subtotal', o.subtotal,
      'taxAmount', o.tax_amount,
      'serviceChargeAmount', o.service_charge_amount,
      'discountAmount', o.discount_amount,
      'total', o.total,
      'paymentMethod', o.payment_method,
      'paymentStatus', o.payment_status,
      'estimatedMinutes', o.estimated_minutes,
      'kitchenNote', o.kitchen_note,
      'cancellationReason', o.cancellation_reason,
      'createdAt', o.created_at,
      'updatedAt', o.updated_at,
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

GRANT EXECUTE ON FUNCTION public.resolve_qr_menu(TEXT, TEXT, UUID) TO anon, authenticated;

-- 3. Public Waiter / Bill Request RPC (scoped strictly by QR token)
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

GRANT EXECUTE ON FUNCTION public.create_qr_waiter_request(TEXT, TEXT, TEXT) TO anon, authenticated;
