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
