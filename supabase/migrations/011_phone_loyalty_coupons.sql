-- 011_phone_loyalty_coupons.sql
-- Automatic Phone-Number-Based Next-Order Loyalty Coupon System.
-- Enforces server/DB-side OTP verification, 15-day expiration, atomic single-use
-- reservation/redemption, strict restaurant isolation, and owner-only analytics.

-- 1. Extend orders for verified customer mobile & loyalty coupon linkage
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS customer_phone TEXT,
  ADD COLUMN IF NOT EXISTS coupon_id UUID,
  ADD COLUMN IF NOT EXISTS coupon_code TEXT;

ALTER TABLE public.orders
  DROP CONSTRAINT IF EXISTS orders_payment_status_check;

ALTER TABLE public.orders
  ADD CONSTRAINT orders_payment_status_check
  CHECK (payment_status IN ('Paid', 'Pending', 'Refunded', 'Failed'));

-- 2. Customer loyalty coupons table
CREATE TABLE IF NOT EXISTS public.customer_coupons (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  coupon_code TEXT NOT NULL UNIQUE,
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  customer_phone TEXT NOT NULL,
  original_order_id UUID NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  original_order_amount NUMERIC(10, 2) NOT NULL CHECK (original_order_amount >= 500),
  discount_percent NUMERIC(5, 2) NOT NULL CHECK (discount_percent IN (5, 10)),
  min_order_amount NUMERIC(10, 2) NOT NULL CHECK (min_order_amount IN (500, 1000)),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'redeemed', 'expired')),
  reserved_order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  redeemed_order_id UUID REFERENCES public.orders(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  redeemed_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'orders_coupon_id_fkey'
      AND conrelid = 'public.orders'::regclass
  ) THEN
    ALTER TABLE public.orders
      ADD CONSTRAINT orders_coupon_id_fkey
      FOREIGN KEY (coupon_id) REFERENCES public.customer_coupons(id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_coupons_reserved_order
  ON public.customer_coupons (reserved_order_id)
  WHERE reserved_order_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_customer_coupons_redeemed_order
  ON public.customer_coupons (redeemed_order_id)
  WHERE redeemed_order_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_customer_coupons_lookup
  ON public.customer_coupons (restaurant_id, customer_phone, status, expires_at);

CREATE INDEX IF NOT EXISTS idx_customer_coupons_analytics
  ON public.customer_coupons (restaurant_id, status, created_at DESC);

-- 3. Server-side OTP verification challenges and verified session tokens
CREATE TABLE IF NOT EXISTS public.loyalty_phone_otps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  qr_session_id UUID NOT NULL REFERENCES public.qr_sessions(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  otp_salt TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_loyalty_phone_otps_lookup
  ON public.loyalty_phone_otps (restaurant_id, qr_session_id, phone, created_at DESC);

CREATE TABLE IF NOT EXISTS public.loyalty_phone_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  qr_session_id UUID NOT NULL REFERENCES public.qr_sessions(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_loyalty_phone_verifications_lookup
  ON public.loyalty_phone_verifications (restaurant_id, qr_session_id, phone, expires_at DESC);

-- Keep updated_at current on customer_coupons
DROP TRIGGER IF EXISTS trg_customer_coupons_updated_at ON public.customer_coupons;
CREATE TRIGGER trg_customer_coupons_updated_at
  BEFORE UPDATE ON public.customer_coupons
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 4. Strict Row-Level Security: only restaurant owners may read coupons; managers & customers cannot modify/read table directly
ALTER TABLE public.customer_coupons ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_phone_otps ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_phone_verifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS customer_coupons_owner_select ON public.customer_coupons;
CREATE POLICY customer_coupons_owner_select
  ON public.customer_coupons FOR SELECT TO authenticated
  USING (public.is_restaurant_owner(restaurant_id));

REVOKE ALL ON public.customer_coupons FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.customer_coupons TO authenticated;
GRANT ALL ON public.customer_coupons TO service_role;

REVOKE ALL ON public.loyalty_phone_otps FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.loyalty_phone_otps TO service_role;

REVOKE ALL ON public.loyalty_phone_verifications FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.loyalty_phone_verifications TO service_role;

-- 5. Phone normalization helper
CREATE OR REPLACE FUNCTION public.normalize_loyalty_phone(p_phone TEXT)
RETURNS TEXT
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_digits TEXT;
BEGIN
  v_digits := regexp_replace(COALESCE(trim(p_phone), ''), '[^0-9]', '', 'g');

  -- Strip leading international 00 prefix if present
  IF length(v_digits) > 12 AND left(v_digits, 2) = '00' THEN
    v_digits := substr(v_digits, 3);
  END IF;

  -- Indian 11-digit with leading 0 (e.g. 09876543210) -> +919876543210
  IF length(v_digits) = 11 AND left(v_digits, 1) = '0' THEN
    v_digits := '91' || substr(v_digits, 2);
  END IF;

  -- Standard 10-digit Indian mobile -> +91XXXXXXXXXX
  IF length(v_digits) = 10 THEN
    RETURN '+91' || v_digits;
  END IF;

  IF length(v_digits) < 10 OR length(v_digits) > 15 THEN
    RAISE EXCEPTION 'INVALID_PHONE: Enter a valid 10 to 15 digit mobile number.';
  END IF;

  RETURN '+' || v_digits;
END;
$$;

REVOKE ALL ON FUNCTION public.normalize_loyalty_phone(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.normalize_loyalty_phone(TEXT) TO anon, authenticated, service_role;

-- 6. Server-side expiration sweep (does not expire currently reserved pending orders until cancellation/failure)
CREATE OR REPLACE FUNCTION public.expire_overdue_customer_coupons(
  p_restaurant_id UUID DEFAULT NULL,
  p_phone TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER := 0;
BEGIN
  UPDATE public.customer_coupons
  SET status = 'expired',
      updated_at = NOW()
  WHERE status = 'active'
    AND reserved_order_id IS NULL
    AND expires_at <= NOW()
    AND (p_restaurant_id IS NULL OR restaurant_id = p_restaurant_id)
    AND (p_phone IS NULL OR customer_phone = p_phone);

  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_overdue_customer_coupons(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.expire_overdue_customer_coupons(UUID, TEXT) TO service_role;

-- 7. Automatic coupon generation upon qualifying completed order
CREATE OR REPLACE FUNCTION public.loyalty_issue_coupon_for_order(p_order_id UUID)
RETURNS public.customer_coupons
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_existing public.customer_coupons%ROWTYPE;
  v_coupon public.customer_coupons%ROWTYPE;
  v_eligible_amount NUMERIC(10, 2);
  v_discount_percent NUMERIC(5, 2);
  v_min_order_amount NUMERIC(10, 2);
  v_code TEXT;
  v_created_at TIMESTAMPTZ;
BEGIN
  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  IF v_order.customer_phone IS NULL OR length(trim(v_order.customer_phone)) = 0 THEN
    RETURN NULL;
  END IF;

  IF v_order.status <> 'completed' THEN
    RETURN NULL;
  END IF;

  IF v_order.payment_status IN ('Refunded', 'Failed') THEN
    RETURN NULL;
  END IF;

  IF v_order.payment_method <> 'Cash' AND v_order.payment_status <> 'Paid' THEN
    RETURN NULL;
  END IF;

  -- Idempotency: one coupon max per completed order
  SELECT *
  INTO v_existing
  FROM public.customer_coupons
  WHERE original_order_id = v_order.id;

  IF FOUND THEN
    RETURN v_existing;
  END IF;

  -- Calculate qualifying food subtotal excluding taxes and additional charges
  v_eligible_amount := ROUND(GREATEST(v_order.subtotal - COALESCE(v_order.discount_amount, 0), 0), 2);

  IF v_eligible_amount < 500 THEN
    RETURN NULL;
  ELSIF v_eligible_amount < 1000 THEN
    v_discount_percent := 5;
    v_min_order_amount := 500;
  ELSE
    v_discount_percent := 10;
    v_min_order_amount := 1000;
  END IF;

  v_created_at := NOW();

  LOOP
    v_code := 'TT-' || upper(encode(extensions.gen_random_bytes(4), 'hex'));
    EXIT WHEN NOT EXISTS (
      SELECT 1 FROM public.customer_coupons WHERE coupon_code = v_code
    );
  END LOOP;

  INSERT INTO public.customer_coupons (
    coupon_code,
    restaurant_id,
    customer_phone,
    original_order_id,
    original_order_amount,
    discount_percent,
    min_order_amount,
    status,
    created_at,
    expires_at
  )
  VALUES (
    v_code,
    v_order.restaurant_id,
    v_order.customer_phone,
    v_order.id,
    v_eligible_amount,
    v_discount_percent,
    v_min_order_amount,
    'active',
    v_created_at,
    v_created_at + INTERVAL '15 days'
  )
  ON CONFLICT (original_order_id) DO NOTHING
  RETURNING * INTO v_coupon;

  IF v_coupon.id IS NULL THEN
    SELECT * INTO v_coupon
    FROM public.customer_coupons
    WHERE original_order_id = v_order.id;
  END IF;

  RETURN v_coupon;
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_issue_coupon_for_order(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loyalty_issue_coupon_for_order(UUID) TO service_role;

-- 8. Redeem reserved coupon & generate new reward when order completes
CREATE OR REPLACE FUNCTION public.loyalty_finalize_coupon_on_order_completion(p_order_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_order public.orders%ROWTYPE;
BEGIN
  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_order.status <> 'completed' THEN
    RETURN;
  END IF;

  IF v_order.payment_status IN ('Refunded', 'Failed') THEN
    RETURN;
  END IF;

  IF v_order.payment_method <> 'Cash' AND v_order.payment_status <> 'Paid' THEN
    RETURN;
  END IF;

  -- Mark reserved coupon as redeemed only upon successful completion/payment state
  IF v_order.coupon_id IS NOT NULL THEN
    UPDATE public.customer_coupons
    SET status = 'redeemed',
        redeemed_order_id = v_order.id,
        redeemed_at = NOW(),
        reserved_order_id = NULL,
        updated_at = NOW()
    WHERE id = v_order.coupon_id
      AND restaurant_id = v_order.restaurant_id
      AND status = 'active'
      AND (reserved_order_id = v_order.id OR reserved_order_id IS NULL);
  END IF;

  -- Issue next-order coupon for this completed order if eligible
  PERFORM public.loyalty_issue_coupon_for_order(v_order.id);
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_finalize_coupon_on_order_completion(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loyalty_finalize_coupon_on_order_completion(UUID) TO service_role;

-- 9. Release reserved coupon if order is cancelled or payment fails, preserving original expires_at
CREATE OR REPLACE FUNCTION public.loyalty_release_coupon_on_order_failure(p_order_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_coupon public.customer_coupons%ROWTYPE;
BEGIN
  SELECT *
  INTO v_coupon
  FROM public.customer_coupons
  WHERE reserved_order_id = p_order_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_coupon.status = 'redeemed' THEN
    RETURN;
  END IF;

  UPDATE public.customer_coupons
  SET reserved_order_id = NULL,
      status = CASE WHEN expires_at <= NOW() THEN 'expired' ELSE 'active' END,
      updated_at = NOW()
  WHERE id = v_coupon.id;
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_release_coupon_on_order_failure(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.loyalty_release_coupon_on_order_failure(UUID) TO service_role;

-- 10. Public OTP request & verification RPCs
DROP FUNCTION IF EXISTS public.request_loyalty_phone_otp(TEXT, TEXT, BOOLEAN);
CREATE OR REPLACE FUNCTION public.request_loyalty_phone_otp(
  p_qr_token TEXT,
  p_phone TEXT,
  p_return_preview BOOLEAN DEFAULT TRUE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_qr RECORD;
  v_phone TEXT;
  v_raw_num BIGINT;
  v_otp TEXT;
  v_salt TEXT;
  v_hash TEXT;
  v_expires_at TIMESTAMPTZ;
  v_challenge_id UUID;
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

  -- Generate cryptographically random 6-digit OTP
  SELECT (('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint & 2147483647)
  INTO v_raw_num;
  v_otp := lpad((v_raw_num % 1000000)::TEXT, 6, '0');
  v_salt := encode(extensions.gen_random_bytes(16), 'hex');
  v_hash := encode(extensions.digest(v_salt || ':' || v_otp, 'sha256'), 'hex');
  v_expires_at := NOW() + INTERVAL '10 minutes';

  -- Supersede previous unverified challenges for same QR session + phone
  UPDATE public.loyalty_phone_otps
  SET expires_at = NOW()
  WHERE restaurant_id = v_qr.restaurant_id
    AND qr_session_id = v_qr.qr_session_id
    AND phone = v_phone
    AND verified_at IS NULL
    AND expires_at > NOW();

  INSERT INTO public.loyalty_phone_otps (
    restaurant_id,
    qr_session_id,
    phone,
    otp_salt,
    otp_hash,
    expires_at
  )
  VALUES (
    v_qr.restaurant_id,
    v_qr.qr_session_id,
    v_phone,
    v_salt,
    v_hash,
    v_expires_at
  )
  RETURNING id INTO v_challenge_id;

  RETURN jsonb_build_object(
    'challengeId', v_challenge_id,
    'normalizedPhone', v_phone,
    'expiresAt', v_expires_at,
    'deliveryChannel', CASE WHEN p_return_preview THEN 'in_app_otp' ELSE 'sms' END,
    'otpPreview', CASE WHEN p_return_preview THEN v_otp ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_loyalty_phone_otp(TEXT, TEXT, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.request_loyalty_phone_otp(TEXT, TEXT, BOOLEAN) TO anon, authenticated, service_role;

DROP FUNCTION IF EXISTS public.verify_loyalty_phone_otp(TEXT, TEXT, TEXT);
CREATE OR REPLACE FUNCTION public.verify_loyalty_phone_otp(
  p_qr_token TEXT,
  p_phone TEXT,
  p_otp TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_qr RECORD;
  v_phone TEXT;
  v_challenge public.loyalty_phone_otps%ROWTYPE;
  v_clean_otp TEXT;
  v_candidate_hash TEXT;
  v_raw_token TEXT;
  v_token_hash TEXT;
  v_token_expires TIMESTAMPTZ;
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
  v_clean_otp := regexp_replace(COALESCE(trim(p_otp), ''), '[^0-9]', '', 'g');

  IF length(v_clean_otp) <> 6 THEN
    RAISE EXCEPTION 'INVALID_OTP: Enter the 6-digit verification code.';
  END IF;

  SELECT *
  INTO v_challenge
  FROM public.loyalty_phone_otps
  WHERE restaurant_id = v_qr.restaurant_id
    AND qr_session_id = v_qr.qr_session_id
    AND phone = v_phone
    AND verified_at IS NULL
  ORDER BY created_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'OTP_NOT_FOUND: Please request a new verification code.';
  END IF;

  IF v_challenge.expires_at <= NOW() THEN
    RAISE EXCEPTION 'OTP_EXPIRED: Verification code expired. Please request a new code.';
  END IF;

  IF v_challenge.attempts >= v_challenge.max_attempts THEN
    RAISE EXCEPTION 'OTP_ATTEMPTS_EXCEEDED: Too many incorrect attempts. Please request a new code.';
  END IF;

  v_candidate_hash := encode(extensions.digest(v_challenge.otp_salt || ':' || v_clean_otp, 'sha256'), 'hex');

  IF v_candidate_hash <> v_challenge.otp_hash THEN
    UPDATE public.loyalty_phone_otps
    SET attempts = attempts + 1
    WHERE id = v_challenge.id;
    RAISE EXCEPTION 'INVALID_OTP: Incorrect verification code.';
  END IF;

  UPDATE public.loyalty_phone_otps
  SET verified_at = NOW(),
      attempts = attempts + 1
  WHERE id = v_challenge.id;

  -- Issue verified mobile session token bound to restaurant, qr_session, and normalized phone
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

  PERFORM public.expire_overdue_customer_coupons(v_qr.restaurant_id, v_phone);

  RETURN jsonb_build_object(
    'verified', TRUE,
    'normalizedPhone', v_phone,
    'verificationToken', v_raw_token,
    'expiresAt', v_token_expires
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_loyalty_phone_otp(TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_loyalty_phone_otp(TEXT, TEXT, TEXT) TO anon, authenticated, service_role;

-- 11. Check active coupons & auto-select best eligible coupon for verified customer mobile
DROP FUNCTION IF EXISTS public.check_loyalty_coupons(TEXT, TEXT, TEXT, NUMERIC);
CREATE OR REPLACE FUNCTION public.check_loyalty_coupons(
  p_qr_token TEXT,
  p_phone TEXT,
  p_verification_token TEXT,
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
  v_token_hash TEXT;
  v_verif_id UUID;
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

  IF p_verification_token IS NULL OR length(trim(p_verification_token)) = 0 THEN
    RAISE EXCEPTION 'PHONE_VERIFICATION_REQUIRED: Please verify your mobile number via OTP first.';
  END IF;

  v_token_hash := encode(extensions.digest(trim(p_verification_token), 'sha256'), 'hex');

  SELECT v.id
  INTO v_verif_id
  FROM public.loyalty_phone_verifications v
  WHERE v.token_hash = v_token_hash
    AND v.restaurant_id = v_qr.restaurant_id
    AND v.qr_session_id = v_qr.qr_session_id
    AND v.phone = v_phone
    AND v.revoked_at IS NULL
    AND v.expires_at > NOW()
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PHONE_VERIFICATION_REQUIRED: Mobile verification expired or mismatched. Please verify again.';
  END IF;

  v_subtotal := ROUND(GREATEST(COALESCE(p_subtotal, 0), 0), 2);

  -- Server-side automatic expiry sweep before evaluating coupons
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
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_loyalty_coupons(TEXT, TEXT, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.check_loyalty_coupons(TEXT, TEXT, TEXT, NUMERIC) TO anon, authenticated, service_role;

-- 12. Replace create_qr_order cleanly (drop old 10-arg signature first so PostgREST has zero ambiguity)
DROP FUNCTION IF EXISTS public.create_qr_order(TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, JSONB, TEXT, DOUBLE PRECISION, DOUBLE PRECISION);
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

  -- Verify mobile number ownership via server-side OTP verification token when phone is supplied
  IF p_customer_phone IS NOT NULL AND length(trim(p_customer_phone)) > 0 THEN
    v_verified_phone := public.normalize_loyalty_phone(p_customer_phone);

    IF p_loyalty_verification_token IS NULL OR length(trim(p_loyalty_verification_token)) = 0 THEN
      RAISE EXCEPTION 'PHONE_VERIFICATION_REQUIRED: Please verify your mobile number via OTP before placing the order.';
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
      RAISE EXCEPTION 'PHONE_VERIFICATION_REQUIRED: Mobile number verification expired or mismatched. Please verify again.';
    END IF;
  ELSIF p_expected_coupon_id IS NOT NULL THEN
    RAISE EXCEPTION 'PHONE_VERIFICATION_REQUIRED: Verified mobile number is required to apply a loyalty coupon.';
  END IF;

  -- Existing GPS enforcement check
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

  -- Serialize coupon lookup + reservation per (restaurant_id, verified_phone) to prevent concurrent double-use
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

  -- Reserve coupon atomically until order successfully completes (released if cancelled/failed)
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

-- 13. Update transition_order_status to finalize coupon redemption/issuance on completion & release on cancellation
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
SET search_path = public, extensions
AS $$
DECLARE
  v_order public.orders;
  v_prev_status TEXT;
  v_allowed BOOLEAN := FALSE;
  v_caller_uid UUID := auth.uid();
  v_staff_role TEXT;
  v_effective_actor_id UUID;
  v_effective_role TEXT;
BEGIN
  IF v_caller_uid IS NOT NULL THEN
    SELECT rs.role
    INTO v_staff_role
    FROM public.restaurant_staff rs
    WHERE rs.restaurant_id = p_restaurant_id
      AND rs.user_id = v_caller_uid
      AND rs.is_active = TRUE
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Active restaurant staff membership is required.';
    END IF;

    v_effective_actor_id := v_caller_uid;
    v_effective_role := v_staff_role;
  ELSE
    IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin')
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Authentication required.';
    END IF;

    v_effective_actor_id := p_actor_id;
    v_effective_role := p_actor_role;
  END IF;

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
    IF p_to_status = 'completed' THEN
      PERFORM public.loyalty_finalize_coupon_on_order_completion(v_order.id);
    ELSIF p_to_status = 'cancelled' THEN
      PERFORM public.loyalty_release_coupon_on_order_failure(v_order.id);
    END IF;
    RETURN v_order;
  END IF;

  v_prev_status := v_order.status;

  v_allowed := CASE
    WHEN p_to_status = 'cancelled' AND v_prev_status IN ('new', 'accepted', 'preparing', 'ready') THEN TRUE
    WHEN v_prev_status = 'new' AND p_to_status = 'accepted' THEN TRUE
    WHEN v_prev_status = 'accepted' AND p_to_status IN ('preparing', 'new') THEN TRUE
    WHEN v_prev_status = 'preparing' AND p_to_status IN ('ready', 'accepted') THEN TRUE
    WHEN v_prev_status = 'ready' AND p_to_status IN ('served', 'preparing') THEN TRUE
    WHEN v_prev_status = 'served' AND p_to_status IN ('completed', 'ready') THEN TRUE
    WHEN v_effective_role = 'owner' AND p_to_status IN ('new', 'accepted', 'preparing', 'ready', 'served', 'completed', 'cancelled') THEN TRUE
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
    v_effective_actor_id,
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
    v_effective_actor_id,
    v_effective_role,
    'order.status_updated',
    'order',
    v_order.id::text,
    jsonb_build_object('to_status', p_to_status, 'note', p_note)
  );

  IF p_to_status = 'completed' THEN
    PERFORM public.loyalty_finalize_coupon_on_order_completion(v_order.id);
  ELSIF p_to_status = 'cancelled' THEN
    PERFORM public.loyalty_release_coupon_on_order_failure(v_order.id);
  END IF;

  RETURN v_order;
END;
$$;

-- 14. Atomic owner payment status update so failed/refunded payments release coupons and paid completed orders finalize them
CREATE OR REPLACE FUNCTION public.update_order_payment_status_atomic(
  p_restaurant_id UUID,
  p_order_id UUID,
  p_payment_status TEXT,
  p_actor_id UUID DEFAULT NULL,
  p_actor_role TEXT DEFAULT NULL
)
RETURNS public.orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller_uid UUID := auth.uid();
  v_order public.orders%ROWTYPE;
BEGIN
  IF p_payment_status NOT IN ('Paid', 'Pending', 'Refunded', 'Failed') THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_STATUS: Unsupported payment status.';
  END IF;

  IF v_caller_uid IS NOT NULL THEN
    IF NOT public.is_restaurant_owner(p_restaurant_id) THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Only an active restaurant owner can update payment status.';
    END IF;
  ELSE
    IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin')
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Authentication required.';
    END IF;
  END IF;

  SELECT *
  INTO v_order
  FROM public.orders
  WHERE id = p_order_id
    AND restaurant_id = p_restaurant_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ORDER_NOT_FOUND: Order does not exist for this restaurant.';
  END IF;

  UPDATE public.orders
  SET payment_status = p_payment_status
  WHERE id = v_order.id
  RETURNING * INTO v_order;

  UPDATE public.payments
  SET status = p_payment_status,
      paid_at = CASE WHEN p_payment_status = 'Paid' THEN NOW() ELSE NULL END
  WHERE order_id = v_order.id
    AND restaurant_id = p_restaurant_id;

  IF p_payment_status IN ('Refunded', 'Failed') THEN
    PERFORM public.loyalty_release_coupon_on_order_failure(v_order.id);
  ELSIF p_payment_status = 'Paid' AND v_order.status = 'completed' THEN
    PERFORM public.loyalty_finalize_coupon_on_order_completion(v_order.id);
  END IF;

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
    COALESCE(v_caller_uid, p_actor_id),
    COALESCE(p_actor_role, 'owner'),
    'order.payment_updated',
    'order',
    v_order.id::text,
    jsonb_build_object('paymentStatus', p_payment_status)
  );

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.update_order_payment_status_atomic(UUID, UUID, TEXT, UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_order_payment_status_atomic(UUID, UUID, TEXT, UUID, TEXT) TO authenticated, service_role;

-- 15. Owner-only coupon analytics RPC (managers cannot view)
CREATE OR REPLACE FUNCTION public.owner_get_coupon_analytics(p_restaurant_id UUID DEFAULT NULL)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_uid UUID := auth.uid();
  v_restaurant_id UUID;
  v_generated BIGINT := 0;
  v_active BIGINT := 0;
  v_redeemed BIGINT := 0;
  v_expired BIGINT := 0;
  v_total_discount NUMERIC(12, 2) := 0;
BEGIN
  IF v_caller_uid IS NOT NULL THEN
    SELECT rs.restaurant_id
    INTO v_restaurant_id
    FROM public.restaurant_staff rs
    WHERE rs.user_id = v_caller_uid
      AND rs.role = 'owner'
      AND rs.is_active = TRUE
      AND (p_restaurant_id IS NULL OR rs.restaurant_id = p_restaurant_id)
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Only an active restaurant owner can view coupon analytics.';
    END IF;
  ELSE
    IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin')
       AND COALESCE(current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
      RAISE EXCEPTION 'UNAUTHORIZED: Authentication required.';
    END IF;

    IF p_restaurant_id IS NULL THEN
      RAISE EXCEPTION 'RESTAURANT_REQUIRED: Restaurant ID is required.';
    END IF;
    v_restaurant_id := p_restaurant_id;
  END IF;

  PERFORM public.expire_overdue_customer_coupons(v_restaurant_id, NULL);

  SELECT
    COUNT(*)::BIGINT,
    COUNT(*) FILTER (WHERE c.status = 'active')::BIGINT,
    COUNT(*) FILTER (WHERE c.status = 'redeemed')::BIGINT,
    COUNT(*) FILTER (WHERE c.status = 'expired')::BIGINT
  INTO v_generated, v_active, v_redeemed, v_expired
  FROM public.customer_coupons c
  WHERE c.restaurant_id = v_restaurant_id;

  SELECT COALESCE(SUM(o.discount_amount), 0)::NUMERIC(12, 2)
  INTO v_total_discount
  FROM public.customer_coupons c
  JOIN public.orders o ON o.id = c.redeemed_order_id
  WHERE c.restaurant_id = v_restaurant_id
    AND c.status = 'redeemed'
    AND o.status <> 'cancelled';

  RETURN jsonb_build_object(
    'couponsGenerated', v_generated,
    'couponsActive', v_active,
    'couponsRedeemed', v_redeemed,
    'couponsExpired', v_expired,
    'totalDiscountGranted', ROUND(v_total_discount, 2)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.owner_get_coupon_analytics(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_get_coupon_analytics(UUID) TO authenticated, service_role;

-- 16. Include couponCode and safe earnedCoupon summary in resolve_qr_menu without exposing customer phone numbers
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
