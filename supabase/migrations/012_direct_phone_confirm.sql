-- 012_direct_phone_confirm.sql
-- Adds direct server-side mobile number confirmation (without generating OTP)
-- while keeping DB-backed verification tokens, coupon eligibility checks,
-- restaurant isolation, and atomic locking intact.

DROP FUNCTION IF EXISTS public.confirm_loyalty_phone(TEXT, TEXT, NUMERIC);
CREATE OR REPLACE FUNCTION public.confirm_loyalty_phone(
  p_qr_token TEXT,
  p_phone TEXT,
  p_subtotal NUMERIC DEFAULT 0
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_qr RECORD;
  v_phone TEXT;
  v_raw_token TEXT;
  v_token_hash TEXT;
  v_token_expires TIMESTAMPTZ;
  v_subtotal NUMERIC(10, 2);
  v_best public.customer_coupons%ROWTYPE;
  v_discount_amount NUMERIC(10, 2) := 0;
  v_active_coupons JSONB;
BEGIN
  SELECT
    q.id AS qr_session_id,
    q.is_active AS qr_active,
    q.expires_at,
    t.is_active AS table_active,
    r.id AS restaurant_id,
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

  v_phone := public.normalize_loyalty_phone(p_phone);

  v_raw_token := encode(extensions.gen_random_bytes(24), 'hex');
  v_token_hash := encode(extensions.digest(v_raw_token, 'sha256'), 'hex');
  v_token_expires := NOW() + INTERVAL '60 minutes';

  UPDATE public.loyalty_phone_verifications
  SET revoked_at = NOW()
  WHERE restaurant_id = v_qr.restaurant_id
    AND qr_session_id = v_qr.qr_session_id
    AND phone = v_phone
    AND revoked_at IS NULL;

  INSERT INTO public.loyalty_phone_verifications (
    restaurant_id,
    qr_session_id,
    phone,
    token_hash,
    expires_at
  )
  VALUES (
    v_qr.restaurant_id,
    v_qr.qr_session_id,
    v_phone,
    v_token_hash,
    v_token_expires
  );

  v_subtotal := ROUND(GREATEST(COALESCE(p_subtotal, 0), 0), 2);
  PERFORM public.expire_overdue_customer_coupons(v_qr.restaurant_id, v_phone);

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'couponCode', c.coupon_code,
    'discountPercent', c.discount_percent,
    'minOrderAmount', c.min_order_amount,
    'originalOrderAmount', c.original_order_amount,
    'status', c.status,
    'createdAt', c.created_at,
    'expiresAt', c.expires_at
  ) ORDER BY c.discount_percent DESC, c.expires_at ASC), '[]'::jsonb)
  INTO v_active_coupons
  FROM public.customer_coupons c
  WHERE c.restaurant_id = v_qr.restaurant_id
    AND c.customer_phone = v_phone
    AND c.status = 'active'
    AND c.reserved_order_id IS NULL
    AND c.expires_at > NOW();

  SELECT *
  INTO v_best
  FROM public.customer_coupons c
  WHERE c.restaurant_id = v_qr.restaurant_id
    AND c.customer_phone = v_phone
    AND c.status = 'active'
    AND c.reserved_order_id IS NULL
    AND c.expires_at > NOW()
    AND c.min_order_amount <= v_subtotal
  ORDER BY c.discount_percent DESC, c.expires_at ASC, c.created_at ASC, c.id ASC
  LIMIT 1;

  IF FOUND THEN
    v_discount_amount := LEAST(
      v_subtotal,
      ROUND((v_subtotal * v_best.discount_percent) / 100.0, 2)
    );
  END IF;

  RETURN jsonb_build_object(
    'confirmed', TRUE,
    'verified', TRUE,
    'normalizedPhone', v_phone,
    'verificationToken', v_raw_token,
    'expiresAt', v_token_expires,
    'loyalty', jsonb_build_object(
      'normalizedPhone', v_phone,
      'subtotal', v_subtotal,
      'discountAmount', v_discount_amount,
      'bestCoupon', CASE
        WHEN v_best.id IS NOT NULL THEN jsonb_build_object(
          'id', v_best.id,
          'couponCode', v_best.coupon_code,
          'discountPercent', v_best.discount_percent,
          'minOrderAmount', v_best.min_order_amount,
          'originalOrderAmount', v_best.original_order_amount,
          'status', v_best.status,
          'createdAt', v_best.created_at,
          'expiresAt', v_best.expires_at
        )
        ELSE NULL
      END,
      'activeCoupons', v_active_coupons
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_loyalty_phone(TEXT, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.confirm_loyalty_phone(TEXT, TEXT, NUMERIC) TO anon, authenticated, service_role;
