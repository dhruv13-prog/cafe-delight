-- ============================================================================
-- TADKA TABLE / CAFE DELIGHT - COMBINED SUPABASE SETUP SCRIPT (001 to 005)
-- Paste & Run this entire file in Supabase Dashboard -> SQL Editor
-- ============================================================================


-- >>> BEGIN 001_initial_schema.sql <<<

-- ============================================================================
-- Tadka Table — 001_initial_schema.sql
-- Production PostgreSQL Schema for Multi-Restaurant QR Ordering & Management
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- Shared updated_at trigger
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 1. Restaurants
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.restaurants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  brand_subtitle TEXT NOT NULL DEFAULT 'Artisan Kitchen & Specialty Roastery',
  tagline TEXT NOT NULL DEFAULT 'Freshly prepared. Beautifully served.',
  address TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL,
  opening_hours TEXT NOT NULL,
  logo_url TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_restaurants_updated_at
  BEFORE UPDATE ON public.restaurants
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 2. Profiles (mirrors auth.users)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  avatar_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', split_part(COALESCE(NEW.email, 'staff'), '@', 1)),
    COALESCE(NEW.email, NEW.id::text || '@local.invalid')
  )
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- ----------------------------------------------------------------------------
-- 3. Restaurant Staff (Role-based access per restaurant)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.restaurant_staff (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'manager')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_restaurant_staff_user ON public.restaurant_staff(user_id);
CREATE INDEX IF NOT EXISTS idx_restaurant_staff_rest ON public.restaurant_staff(restaurant_id, role);

CREATE TRIGGER trg_restaurant_staff_updated_at
  BEFORE UPDATE ON public.restaurant_staff
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Restaurant Settings
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.restaurant_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL UNIQUE REFERENCES public.restaurants(id) ON DELETE CASCADE,
  tax_rate_percent NUMERIC(5,2) NOT NULL DEFAULT 5.00 CHECK (tax_rate_percent >= 0 AND tax_rate_percent <= 35),
  service_charge_percent NUMERIC(5,2) NOT NULL DEFAULT 0.00 CHECK (service_charge_percent >= 0 AND service_charge_percent <= 25),
  currency_symbol TEXT NOT NULL DEFAULT '₹',
  gst_number TEXT NOT NULL DEFAULT '',
  wifi_password TEXT NOT NULL DEFAULT '',
  qr_base_url TEXT,
  order_seq BIGINT NOT NULL DEFAULT 1046,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_restaurant_settings_updated_at
  BEFORE UPDATE ON public.restaurant_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 5. Tables
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.tables (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  table_number INTEGER NOT NULL CHECK (table_number > 0),
  label TEXT NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 4 CHECK (capacity > 0 AND capacity <= 50),
  zone TEXT NOT NULL DEFAULT 'Main Dining',
  occupancy_status TEXT NOT NULL DEFAULT 'available' CHECK (occupancy_status IN ('available', 'occupied', 'reserved')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, table_number)
);

CREATE INDEX IF NOT EXISTS idx_tables_restaurant ON public.tables(restaurant_id, is_active);

CREATE TRIGGER trg_tables_updated_at
  BEFORE UPDATE ON public.tables
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 6. QR Sessions (Secure token registry for table QR codes)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.qr_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  table_id UUID NOT NULL REFERENCES public.tables(id) ON DELETE CASCADE,
  token TEXT NOT NULL UNIQUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  expires_at TIMESTAMPTZ,
  last_scanned_at TIMESTAMPTZ,
  scan_count INTEGER NOT NULL DEFAULT 0,
  created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_qr_sessions_token ON public.qr_sessions(token) WHERE is_active = TRUE;
CREATE INDEX IF NOT EXISTS idx_qr_sessions_table ON public.qr_sessions(table_id, is_active);

-- ----------------------------------------------------------------------------
-- 7. Menu Categories
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.menu_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, name)
);

CREATE INDEX IF NOT EXISTS idx_menu_categories_rest ON public.menu_categories(restaurant_id, sort_order);

CREATE TRIGGER trg_menu_categories_updated_at
  BEFORE UPDATE ON public.menu_categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 8. Menu Items
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.menu_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.menu_categories(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price NUMERIC(10,2) NOT NULL CHECK (price >= 0),
  image_url TEXT NOT NULL DEFAULT '/images/burger-truffle.jpg',
  is_bestseller BOOLEAN NOT NULL DEFAULT FALSE,
  is_recommended BOOLEAN NOT NULL DEFAULT FALSE,
  is_special_offer BOOLEAN NOT NULL DEFAULT FALSE,
  offer_label TEXT,
  is_veg BOOLEAN NOT NULL DEFAULT TRUE,
  prep_time_minutes INTEGER NOT NULL DEFAULT 12 CHECK (prep_time_minutes > 0),
  is_available BOOLEAN NOT NULL DEFAULT TRUE,
  calories INTEGER CHECK (calories IS NULL OR calories >= 0),
  customizations JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_menu_items_rest_cat ON public.menu_items(restaurant_id, category_id, is_available);

CREATE TRIGGER trg_menu_items_updated_at
  BEFORE UPDATE ON public.menu_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 9. Orders
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  table_id UUID NOT NULL REFERENCES public.tables(id) ON DELETE RESTRICT,
  qr_session_id UUID REFERENCES public.qr_sessions(id) ON DELETE SET NULL,
  order_number TEXT NOT NULL,
  idempotency_key TEXT,
  customer_name TEXT NOT NULL DEFAULT 'Table Guest',
  order_type TEXT NOT NULL DEFAULT 'Dine-In' CHECK (order_type IN ('Dine-In', 'Takeaway')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (
    status IN ('new', 'accepted', 'preparing', 'ready', 'served', 'completed', 'cancelled')
  ),
  priority TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('normal', 'rush')),
  subtotal NUMERIC(10,2) NOT NULL CHECK (subtotal >= 0),
  tax_amount NUMERIC(10,2) NOT NULL CHECK (tax_amount >= 0),
  service_charge_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (service_charge_amount >= 0),
  discount_amount NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  total NUMERIC(10,2) NOT NULL CHECK (total >= 0),
  payment_method TEXT NOT NULL DEFAULT 'UPI' CHECK (payment_method IN ('UPI', 'Card', 'Cash', 'Apple Pay')),
  payment_status TEXT NOT NULL DEFAULT 'Pending' CHECK (payment_status IN ('Paid', 'Pending', 'Refunded')),
  estimated_minutes INTEGER NOT NULL DEFAULT 15 CHECK (estimated_minutes > 0),
  kitchen_note TEXT,
  cancellation_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (restaurant_id, order_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency
  ON public.orders(restaurant_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_orders_rest_status ON public.orders(restaurant_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_table_created ON public.orders(table_id, created_at DESC);

CREATE TRIGGER trg_orders_updated_at
  BEFORE UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 10. Order Items
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  menu_item_id UUID REFERENCES public.menu_items(id) ON DELETE SET NULL,
  item_name TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0),
  line_total NUMERIC(10,2) NOT NULL CHECK (line_total >= 0),
  selected_customizations JSONB NOT NULL DEFAULT '[]'::jsonb,
  special_instructions TEXT,
  is_prepared BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_items_order ON public.order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_rest_menu ON public.order_items(restaurant_id, menu_item_id);

-- ----------------------------------------------------------------------------
-- 11. Order Status History
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.order_status_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_history_order ON public.order_status_history(order_id, created_at);

-- ----------------------------------------------------------------------------
-- 12. Waiter Requests
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.waiter_requests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  table_id UUID NOT NULL REFERENCES public.tables(id) ON DELETE CASCADE,
  qr_session_id UUID REFERENCES public.qr_sessions(id) ON DELETE SET NULL,
  request_type TEXT NOT NULL DEFAULT 'waiter' CHECK (request_type IN ('waiter', 'bill', 'water', 'cutlery', 'other')),
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'acknowledged', 'resolved')),
  acknowledged_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_waiter_requests_rest_status ON public.waiter_requests(restaurant_id, status, created_at DESC);

CREATE TRIGGER trg_waiter_requests_updated_at
  BEFORE UPDATE ON public.waiter_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 13. Payments
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  order_id UUID NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
  amount NUMERIC(10,2) NOT NULL CHECK (amount >= 0),
  method TEXT NOT NULL CHECK (method IN ('UPI', 'Card', 'Cash', 'Apple Pay')),
  status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Paid', 'Refunded', 'Failed')),
  transaction_ref TEXT,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_payments_rest_status ON public.payments(restaurant_id, status);

CREATE TRIGGER trg_payments_updated_at
  BEFORE UPDATE ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 14. Audit Logs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id UUID NOT NULL REFERENCES public.restaurants(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_rest_created ON public.audit_logs(restaurant_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 15. Supabase Storage Bucket for Menu Images
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'menu-images',
  'menu-images',
  TRUE,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO NOTHING;


-- >>> END 001_initial_schema.sql <<<


-- >>> BEGIN 002_rls_policies.sql <<<

-- ============================================================================
-- Tadka Table — 002_rls_policies.sql
-- Row Level Security Policies enforcing multi-restaurant & role isolation
-- ============================================================================

-- Helper functions (SECURITY DEFINER so they do not recurse on restaurant_staff RLS)
CREATE OR REPLACE FUNCTION public.is_restaurant_staff(p_restaurant_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.restaurant_staff rs
    WHERE rs.restaurant_id = p_restaurant_id
      AND rs.user_id = auth.uid()
      AND rs.is_active = TRUE
  );
$$;

CREATE OR REPLACE FUNCTION public.is_restaurant_owner(p_restaurant_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.restaurant_staff rs
    WHERE rs.restaurant_id = p_restaurant_id
      AND rs.user_id = auth.uid()
      AND rs.role = 'owner'
      AND rs.is_active = TRUE
  );
$$;

-- Enable RLS across all tables
ALTER TABLE public.restaurants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_staff ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.restaurant_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tables ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.qr_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waiter_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- 1. Restaurants
CREATE POLICY "Staff can read assigned restaurant"
  ON public.restaurants FOR SELECT
  USING (public.is_restaurant_staff(id));

CREATE POLICY "Owner can update assigned restaurant"
  ON public.restaurants FOR UPDATE
  USING (public.is_restaurant_owner(id))
  WITH CHECK (public.is_restaurant_owner(id));

-- 2. Profiles
CREATE POLICY "Users can read own profile"
  ON public.profiles FOR SELECT
  USING (id = auth.uid());

CREATE POLICY "Owners can read restaurant staff profiles"
  ON public.profiles FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.restaurant_staff target
      WHERE target.user_id = public.profiles.id
        AND public.is_restaurant_owner(target.restaurant_id)
    )
  );

CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- 3. Restaurant Staff
CREATE POLICY "Staff can read own membership"
  ON public.restaurant_staff FOR SELECT
  USING (user_id = auth.uid() OR public.is_restaurant_owner(restaurant_id));

CREATE POLICY "Owner can manage restaurant staff"
  ON public.restaurant_staff FOR ALL
  USING (public.is_restaurant_owner(restaurant_id))
  WITH CHECK (public.is_restaurant_owner(restaurant_id));

-- 4. Restaurant Settings (Owner-only write; Staff read)
CREATE POLICY "Staff can read restaurant settings"
  ON public.restaurant_settings FOR SELECT
  USING (public.is_restaurant_staff(restaurant_id));

CREATE POLICY "Owner can manage restaurant settings"
  ON public.restaurant_settings FOR ALL
  USING (public.is_restaurant_owner(restaurant_id))
  WITH CHECK (public.is_restaurant_owner(restaurant_id));

-- 5. Tables
CREATE POLICY "Staff can read restaurant tables"
  ON public.tables FOR SELECT
  USING (public.is_restaurant_staff(restaurant_id));

CREATE POLICY "Owner can manage restaurant tables"
  ON public.tables FOR ALL
  USING (public.is_restaurant_owner(restaurant_id))
  WITH CHECK (public.is_restaurant_owner(restaurant_id));

-- 6. QR Sessions
CREATE POLICY "Staff can read qr sessions"
  ON public.qr_sessions FOR SELECT
  USING (public.is_restaurant_staff(restaurant_id));

CREATE POLICY "Owner can manage qr sessions"
  ON public.qr_sessions FOR ALL
  USING (public.is_restaurant_owner(restaurant_id))
  WITH CHECK (public.is_restaurant_owner(restaurant_id));

-- 7. Menu Categories
CREATE POLICY "Staff can read menu categories"
  ON public.menu_categories FOR SELECT
  USING (public.is_restaurant_staff(restaurant_id));

CREATE POLICY "Owner can manage menu categories"
  ON public.menu_categories FOR ALL
  USING (public.is_restaurant_owner(restaurant_id))
  WITH CHECK (public.is_restaurant_owner(restaurant_id));

-- 8. Menu Items (Staff read + manager availability toggle; Owner full control)
CREATE POLICY "Staff can read menu items"
  ON public.menu_items FOR SELECT
  USING (public.is_restaurant_staff(restaurant_id));

CREATE POLICY "Staff can toggle menu item availability"
  ON public.menu_items FOR UPDATE
  USING (public.is_restaurant_staff(restaurant_id))
  WITH CHECK (public.is_restaurant_staff(restaurant_id));

CREATE POLICY "Owner can manage menu items"
  ON public.menu_items FOR ALL
  USING (public.is_restaurant_owner(restaurant_id))
  WITH CHECK (public.is_restaurant_owner(restaurant_id));

-- 9. Orders (Staff read & update assigned restaurant only)
CREATE POLICY "Staff can read restaurant orders"
  ON public.orders FOR SELECT
  USING (public.is_restaurant_staff(restaurant_id));

CREATE POLICY "Staff can update restaurant orders"
  ON public.orders FOR UPDATE
  USING (public.is_restaurant_staff(restaurant_id))
  WITH CHECK (public.is_restaurant_staff(restaurant_id));

-- 10. Order Items
CREATE POLICY "Staff can read restaurant order items"
  ON public.order_items FOR SELECT
  USING (public.is_restaurant_staff(restaurant_id));

CREATE POLICY "Staff can update restaurant order items"
  ON public.order_items FOR UPDATE
  USING (public.is_restaurant_staff(restaurant_id))
  WITH CHECK (public.is_restaurant_staff(restaurant_id));

-- 11. Order Status History
CREATE POLICY "Staff can read order status history"
  ON public.order_status_history FOR SELECT
  USING (public.is_restaurant_staff(restaurant_id));

CREATE POLICY "Staff can append order status history"
  ON public.order_status_history FOR INSERT
  WITH CHECK (public.is_restaurant_staff(restaurant_id));

-- 12. Waiter Requests
CREATE POLICY "Staff can read waiter requests"
  ON public.waiter_requests FOR SELECT
  USING (public.is_restaurant_staff(restaurant_id));

CREATE POLICY "Staff can update waiter requests"
  ON public.waiter_requests FOR UPDATE
  USING (public.is_restaurant_staff(restaurant_id))
  WITH CHECK (public.is_restaurant_staff(restaurant_id));

-- 13. Payments
CREATE POLICY "Staff can read payments"
  ON public.payments FOR SELECT
  USING (public.is_restaurant_staff(restaurant_id));

CREATE POLICY "Owner can manage payments"
  ON public.payments FOR ALL
  USING (public.is_restaurant_owner(restaurant_id))
  WITH CHECK (public.is_restaurant_owner(restaurant_id));

-- 14. Audit Logs (Owner-only read)
CREATE POLICY "Owner can read audit logs"
  ON public.audit_logs FOR SELECT
  USING (public.is_restaurant_owner(restaurant_id));

-- 15. Storage Policies for menu-images
CREATE POLICY "Public can view menu images"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'menu-images');

CREATE POLICY "Authenticated staff can upload menu images"
  ON storage.objects FOR INSERT
  WITH CHECK (bucket_id = 'menu-images' AND auth.role() = 'authenticated');


-- >>> END 002_rls_policies.sql <<<


-- >>> BEGIN 003_order_functions_and_realtime.sql <<<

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


-- >>> END 003_order_functions_and_realtime.sql <<<


-- >>> BEGIN 004_seed_cafe_delight.sql <<<

-- ============================================================================
-- Tadka Table — 004_seed_cafe_delight.sql
-- Idempotent Seed for Demo / First Production Restaurant: Cafe Delight
-- ============================================================================

DO $$
DECLARE
  v_rest_id UUID := '11111111-1111-4111-8111-111111111111';
  v_cat_burgers UUID := '22222222-2222-4222-8222-000000000001';
  v_cat_pizza UUID := '22222222-2222-4222-8222-000000000002';
  v_cat_starters UUID := '22222222-2222-4222-8222-000000000003';
  v_cat_mains UUID := '22222222-2222-4222-8222-000000000004';
  v_cat_sandwiches UUID := '22222222-2222-4222-8222-000000000005';
  v_cat_desserts UUID := '22222222-2222-4222-8222-000000000006';
  v_cat_beverages UUID := '22222222-2222-4222-8222-000000000007';

  v_t1 UUID := '33333333-3333-4333-8333-000000000001';
  v_t2 UUID := '33333333-3333-4333-8333-000000000002';
  v_t3 UUID := '33333333-3333-4333-8333-000000000003';
  v_t4 UUID := '33333333-3333-4333-8333-000000000004';
  v_t5 UUID := '33333333-3333-4333-8333-000000000005';
  v_t6 UUID := '33333333-3333-4333-8333-000000000006';
BEGIN
  -- 1. Restaurant
  INSERT INTO public.restaurants (
    id, slug, name, brand_subtitle, tagline, address, phone, email, opening_hours
  )
  VALUES (
    v_rest_id,
    'cafe-delight',
    'Cafe Delight',
    'Artisan Kitchen & Specialty Roastery',
    'Freshly prepared. Beautifully served.',
    '42 Courtyard Lane, Indiranagar, Bengaluru 560038',
    '+91 80 4128 9200',
    'hello@cafedelight.in',
    '08:30 AM – 11:30 PM (Mon–Sun)'
  )
  ON CONFLICT (slug) DO NOTHING;

  -- 2. Settings
  INSERT INTO public.restaurant_settings (
    restaurant_id, tax_rate_percent, service_charge_percent, currency_symbol, gst_number, wifi_password, order_seq
  )
  VALUES (
    v_rest_id, 5.00, 0.00, '₹', '29AABCC4821K1Z5', 'Delight@Roast26', 1046
  )
  ON CONFLICT (restaurant_id) DO NOTHING;

  -- 3. Tables + QR Sessions
  INSERT INTO public.tables (id, restaurant_id, table_number, label, capacity, zone, occupancy_status, is_active)
  VALUES
    (v_t1, v_rest_id, 1, 'Table 01', 2, 'Window Booth', 'occupied', TRUE),
    (v_t2, v_rest_id, 2, 'Table 02', 4, 'Main Dining', 'occupied', TRUE),
    (v_t3, v_rest_id, 3, 'Table 03', 4, 'Main Dining', 'occupied', TRUE),
    (v_t4, v_rest_id, 4, 'Table 04', 6, 'Garden Patio', 'available', TRUE),
    (v_t5, v_rest_id, 5, 'Table 05', 2, 'Chef Counter', 'occupied', TRUE),
    (v_t6, v_rest_id, 6, 'Table 06', 4, 'Garden Patio', 'reserved', TRUE)
  ON CONFLICT (restaurant_id, table_number) DO NOTHING;

  INSERT INTO public.qr_sessions (restaurant_id, table_id, token, is_active)
  VALUES
    (v_rest_id, v_t1, 'cd-t01-9k4m2x7p', TRUE),
    (v_rest_id, v_t2, 'cd-t02-5n8q3v6r', TRUE),
    (v_rest_id, v_t3, 'cd-t03-2w7j9c4t', TRUE),
    (v_rest_id, v_t4, 'cd-t04-8p3f6h1z', TRUE),
    (v_rest_id, v_t5, 'cd-t05-4m9x2k5b', TRUE),
    (v_rest_id, v_t6, 'cd-t06-6r2v8n3d', TRUE)
  ON CONFLICT (token) DO NOTHING;

  -- 4. Categories
  INSERT INTO public.menu_categories (id, restaurant_id, name, sort_order)
  VALUES
    (v_cat_burgers, v_rest_id, 'Burgers', 1),
    (v_cat_pizza, v_rest_id, 'Pizza', 2),
    (v_cat_starters, v_rest_id, 'Starters', 3),
    (v_cat_mains, v_rest_id, 'Main Course', 4),
    (v_cat_sandwiches, v_rest_id, 'Sandwiches', 5),
    (v_cat_desserts, v_rest_id, 'Desserts', 6),
    (v_cat_beverages, v_rest_id, 'Beverages', 7)
  ON CONFLICT (restaurant_id, name) DO NOTHING;

  -- 5. Menu Items (24 curated dishes)
  INSERT INTO public.menu_items (
    id, restaurant_id, category_id, name, description, price, image_url,
    is_bestseller, is_recommended, is_special_offer, offer_label, is_veg, prep_time_minutes, calories, customizations
  )
  VALUES
    ('44444444-4444-4444-8444-000000000001', v_rest_id, v_cat_burgers, 'Truffle Gold Brioche Burger',
     'Flame-seared signature patty layered with aged sharp cheddar, caramelized shallots, heirloom tomato, oakleaf lettuce, and black truffle aioli in toasted butter brioche.',
     445, '/images/burger-truffle.jpg', TRUE, TRUE, TRUE, 'Chef Signature', FALSE, 14, 690,
     '[{"id":"c-1a","label":"Extra Aged Cheddar","priceDelta":65},{"id":"c-1b","label":"Double Seared Patty","priceDelta":140},{"id":"c-1c","label":"Gluten-Free Bun","priceDelta":50},{"id":"c-1d","label":"Crispy Jalapeño Crunch","priceDelta":40}]'::jsonb),
    ('44444444-4444-4444-8444-000000000002', v_rest_id, v_cat_burgers, 'Double Ember Smash Burger',
     'Two lacy-edged crispy smash patties stacked with molten American cheese, charred onions, house dill pickles, and smoky chipotle glaze on a potato roll.',
     415, '/images/burger-smash.jpg', TRUE, FALSE, FALSE, NULL, FALSE, 12, 740,
     '[{"id":"c-2a","label":"Add Smoky Sauce Dip","priceDelta":35},{"id":"c-2b","label":"Extra Cheese Slice","priceDelta":55},{"id":"c-2c","label":"Make It Spicy","priceDelta":0}]'::jsonb),
    ('44444444-4444-4444-8444-000000000003', v_rest_id, v_cat_burgers, 'Crisp Herb Paneer & Slaw Burger',
     'Golden panko-crusted malai paneer steak with spiced mango-mint slaw, pickled red onions, and roasted garlic mayo inside a sesame milk bun.',
     365, '/images/burger-truffle.jpg', FALSE, TRUE, FALSE, NULL, TRUE, 12, 590,
     '[{"id":"c-3a","label":"Extra Cheddar Melt","priceDelta":55},{"id":"c-3b","label":"Side Rosemary Fries","priceDelta":110}]'::jsonb),
    ('44444444-4444-4444-8444-000000000004', v_rest_id, v_cat_burgers, 'Portobello & Caramelized Brie Burger',
     'Balsamic-roasted whole portobello cap glazed with warm brie, crispy shallots, wild arugula, and Dijon honey emulsion.',
     385, '/images/burger-smash.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 13, 520,
     '[{"id":"c-4a","label":"Add Truffle Oil Drizzle","priceDelta":75},{"id":"c-4b","label":"No Onion","priceDelta":0}]'::jsonb),

    ('44444444-4444-4444-8444-000000000005', v_rest_id, v_cat_pizza, 'Wood-Fired Burrata & Basil Pizza',
     '48-hour fermented sourdough Neapolitan crust topped with crushed San Marzano tomatoes, creamy pugliese burrata, sweet basil, and cold-pressed olive oil.',
     575, '/images/pizza-burrata.jpg', TRUE, TRUE, FALSE, NULL, TRUE, 16, 820,
     '[{"id":"c-5a","label":"Extra Creamy Burrata","priceDelta":130},{"id":"c-5b","label":"Chili Honey Drizzle","priceDelta":45},{"id":"c-5c","label":"12-inch Large Upgrade","priceDelta":160}]'::jsonb),
    ('44444444-4444-4444-8444-000000000006', v_rest_id, v_cat_pizza, 'Smoked Pepperoni & Hot Honey',
     'Blistered artisan dough with fior di latte mozzarella, crispy cured pepperoni cups, pickled Fresno chilies, and wildflower hot honey.',
     615, '/images/pizza-burrata.jpg', FALSE, FALSE, TRUE, '15% Combo Save', FALSE, 16, 910,
     '[{"id":"c-6a","label":"Extra Pepperoni","priceDelta":120},{"id":"c-6b","label":"Garlic Herb Crust Dip","priceDelta":45}]'::jsonb),
    ('44444444-4444-4444-8444-000000000007', v_rest_id, v_cat_pizza, 'Wild Mushroom & Roasted Garlic Flatbread',
     'White-sauce sourdough pie finished with thyme-roasted cremini mushrooms, smoked scamorza, truffle pecorino, and microgreens.',
     535, '/images/pizza-burrata.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 15, 760,
     '[{"id":"c-7a","label":"Add Caramelized Onions","priceDelta":40},{"id":"c-7b","label":"Gluten-Free Crust","priceDelta":80}]'::jsonb),

    ('44444444-4444-4444-8444-000000000008', v_rest_id, v_cat_starters, 'Truffle Parmesan Rosemary Fries',
     'Twice-cooked skin-on Idaho potato batons tossed in white truffle oil, 24-month Parmigiano-Reggiano, crispy rosemary, and roasted garlic aioli.',
     275, '/images/starter-truffle-fries.jpg', TRUE, FALSE, FALSE, NULL, TRUE, 8, 440,
     '[{"id":"c-8a","label":"Extra Garlic Aioli","priceDelta":35},{"id":"c-8b","label":"Melted Cheddar Pour","priceDelta":65}]'::jsonb),
    ('44444444-4444-4444-8444-000000000009', v_rest_id, v_cat_starters, 'Saffron & Mozzarella Arancini',
     'Golden risotto spheres stuffed with molten bocconcini, served over velvety smoked red pepper coulis and herb oil.',
     325, '/images/main-risotto.jpg', FALSE, TRUE, FALSE, NULL, TRUE, 10, 480,
     '[{"id":"c-9a","label":"Extra Piece (+2 pcs)","priceDelta":110},{"id":"c-9b","label":"Spicy Arrabbiata Dip","priceDelta":35}]'::jsonb),
    ('44444444-4444-4444-8444-000000000010', v_rest_id, v_cat_starters, 'Charred Peri-Peri Chicken Skewers',
     'Tender yogurt-marinated chicken morsels blistered over open flame, glazed with citrus peri-peri butter and served with cooling mint labneh.',
     365, '/images/main-risotto.jpg', FALSE, FALSE, FALSE, NULL, FALSE, 12, 410,
     '[{"id":"c-10a","label":"Mild Spice Level","priceDelta":0},{"id":"c-10b","label":"Extra Mint Labneh","priceDelta":40}]'::jsonb),
    ('44444444-4444-4444-8444-000000000011', v_rest_id, v_cat_starters, 'Loaded Nacho & Guacamole Platter',
     'Stone-ground corn tortilla crisps layered with charred corn salsa, aged queso, pickled jalapeños, and freshly smashed Hass avocado.',
     310, '/images/starter-truffle-fries.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 9, 560,
     '[{"id":"c-11a","label":"Add Pulled BBQ Chicken","priceDelta":95},{"id":"c-11b","label":"Extra Guacamole","priceDelta":75}]'::jsonb),

    ('44444444-4444-4444-8444-000000000012', v_rest_id, v_cat_mains, 'Wild Mushroom & Black Truffle Risotto',
     'Slow-simmered Carnaroli rice folded with porcini reduction, seared chanterelles, mascarpone butter, crispy sage, and shaved aged parmesan.',
     545, '/images/main-risotto.jpg', TRUE, TRUE, FALSE, NULL, TRUE, 18, 650,
     '[{"id":"c-12a","label":"Add Grilled Herb Chicken","priceDelta":125},{"id":"c-12b","label":"Extra Shaved Parmesan","priceDelta":55}]'::jsonb),
    ('44444444-4444-4444-8444-000000000013', v_rest_id, v_cat_mains, 'Herb-Crusted Tuscan Chicken Bowl',
     'Pan-roasted free-range chicken breast over saffron herb rice, blistered cherry tomatoes, sautéed baby spinach, and lemon caper jus.',
     525, '/images/main-risotto.jpg', FALSE, FALSE, FALSE, NULL, FALSE, 18, 610,
     '[{"id":"c-13a","label":"Swap Rice for Garlic Mash","priceDelta":45},{"id":"c-13b","label":"Extra Jus on Side","priceDelta":30}]'::jsonb),
    ('44444444-4444-4444-8444-000000000014', v_rest_id, v_cat_mains, 'Creamy Smoked Makhani Penne',
     'Al dente bronze-die penne tossed in a silky spiced tomato-cashew velvety reduction with charred paneer cubes and toasted garlic sourdough.',
     465, '/images/main-risotto.jpg', FALSE, FALSE, TRUE, 'Guest Favorite', TRUE, 15, 690,
     '[{"id":"c-14a","label":"Add Burrata Crown","priceDelta":120},{"id":"c-14b","label":"Extra Garlic Bread","priceDelta":65}]'::jsonb),

    ('44444444-4444-4444-8444-000000000015', v_rest_id, v_cat_sandwiches, 'Sourdough Herb Chicken & Avocado Club',
     'Country sourdough toasted in cultured butter with roasted herb chicken, smashed avocado, crisp romaine, heirloom tomato, and wholegrain honey mustard.',
     375, '/images/sandwich-sourdough.jpg', TRUE, FALSE, FALSE, NULL, FALSE, 11, 540,
     '[{"id":"c-15a","label":"Add Side Truffle Fries","priceDelta":115},{"id":"c-15b","label":"Add Sunny Fried Egg","priceDelta":45}]'::jsonb),
    ('44444444-4444-4444-8444-000000000016', v_rest_id, v_cat_sandwiches, 'Pesto Burrata & Roasted Tomato Panini',
     'Rosemary focaccia pressed golden with house-pounded Ligurian basil pesto, fresh mozzarella, slow-roasted tomatoes, and balsamic glaze.',
     345, '/images/sandwich-pesto.jpg', FALSE, TRUE, FALSE, NULL, TRUE, 10, 495,
     '[{"id":"c-16a","label":"Add Avocado Slices","priceDelta":70},{"id":"c-16b","label":"Extra Pesto Dip","priceDelta":40}]'::jsonb),
    ('44444444-4444-4444-8444-000000000017', v_rest_id, v_cat_sandwiches, 'Caramelized Onion & Aged Gruyère Melt',
     'Thick-cut artisanal brioche filled with slow-braised thyme onions, melted Gruyère, cheddar, and cracked peppercorn mustard.',
     335, '/images/sandwich-pesto.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 10, 580,
     '[{"id":"c-17a","label":"Pair with Tomato Bisque Cup","priceDelta":95}]'::jsonb),

    ('44444444-4444-4444-8444-000000000018', v_rest_id, v_cat_desserts, 'Classic Espresso Mascarpone Tiramisu',
     'House-baked savoiardi soaked in single-origin Cafe Delight espresso, layered with whipped Italian mascarpone and Valrhona dark cocoa.',
     325, '/images/dessert-tiramisu.jpg', TRUE, TRUE, FALSE, NULL, TRUE, 6, 430,
     '[{"id":"c-18a","label":"Extra Espresso Shot Pour","priceDelta":55},{"id":"c-18b","label":"Make It Decaf","priceDelta":0}]'::jsonb),
    ('44444444-4444-4444-8444-000000000019', v_rest_id, v_cat_desserts, 'Belgian Molten Chocolate Fondant',
     'Warm 70% dark couverture cake with a flowing ganache center, served alongside Madagascar vanilla bean gelato and sea salt flakes.',
     345, '/images/dessert-chocolate.jpg', FALSE, FALSE, TRUE, 'Fresh Baked', TRUE, 12, 510,
     '[{"id":"c-19a","label":"Extra Vanilla Gelato Scoop","priceDelta":85},{"id":"c-19b","label":"Roasted Hazelnut Praline","priceDelta":55}]'::jsonb),
    ('44444444-4444-4444-8444-000000000020', v_rest_id, v_cat_desserts, 'Burnt Basque Caramel Cheesecake',
     'Creamy caramelized San Sebastián cheesecake with a custard-like center and warm salted jaggery-butterscotch drizzle.',
     315, '/images/dessert-tiramisu.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 5, 470,
     '[{"id":"c-20a","label":"Berry Compote Topping","priceDelta":55}]'::jsonb),

    ('44444444-4444-4444-8444-000000000021', v_rest_id, v_cat_beverages, 'Salted Caramel Cold Brew Latte',
     '18-hour slow-steeped Chikmagalur Arabica cold brew layered over silky oat milk, burnt caramel reduction, and vanilla sweet cream.',
     245, '/images/bev-iced-latte.jpg', TRUE, FALSE, FALSE, NULL, TRUE, 5, 190,
     '[{"id":"c-21a","label":"Oat Milk (Default)","priceDelta":0},{"id":"c-21b","label":"Almond Milk","priceDelta":30},{"id":"c-21c","label":"Extra Espresso Shot","priceDelta":50}]'::jsonb),
    ('44444444-4444-4444-8444-000000000022', v_rest_id, v_cat_beverages, 'Saffron Mango & Yuzu Botanical Spritz',
     'Sparkling Alphonso mango reduction infused with Kashmiri saffron strands, Japanese yuzu zest, and crushed garden rosemary.',
     235, '/images/bev-iced-latte.jpg', FALSE, TRUE, FALSE, NULL, TRUE, 4, 135,
     '[{"id":"c-22a","label":"Less Ice","priceDelta":0},{"id":"c-22b","label":"Zero Added Sugar","priceDelta":0}]'::jsonb),
    ('44444444-4444-4444-8444-000000000023', v_rest_id, v_cat_beverages, 'Spiced Belgian Hot Chocolate',
     'Velvety melted 64% dark chocolate whisked with steamed milk, Ceylon cinnamon, and torched marshmallow crown.',
     225, '/images/bev-iced-latte.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 6, 280,
     '[{"id":"c-23a","label":"Add Espresso Shot (Mocha)","priceDelta":45}]'::jsonb),
    ('44444444-4444-4444-8444-000000000024', v_rest_id, v_cat_beverages, 'Cold-Pressed Valencia & Mint Cooler',
     'Freshly pressed Valencia orange juice with sparkling mineral water, muddled mint, and Himalayan pink salt.',
     195, '/images/bev-iced-latte.jpg', FALSE, FALSE, FALSE, NULL, TRUE, 4, 110,
     '[{"id":"c-24a","label":"No Ice","priceDelta":0}]'::jsonb)
  ON CONFLICT (id) DO NOTHING;
END
$$;


-- >>> END 004_seed_cafe_delight.sql <<<


-- >>> BEGIN 005_direct_supabase_rpc_and_policies.sql <<<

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


-- >>> END 005_direct_supabase_rpc_and_policies.sql <<<

