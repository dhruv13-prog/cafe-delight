-- ============================================================================
-- Tadka Table — 006_security_hardening.sql
-- Lock down trigger & staff RPC permissions, enforce auth.uid() checks,
-- and optimize RLS initplan policies.
-- ============================================================================

-- 1. Fix mutable search_path on set_updated_at()
ALTER FUNCTION public.set_updated_at() SET search_path = public;

-- 2. Prevent direct RPC invocation of internal auth trigger function
REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

-- 3. Lock down transition_order_status to authenticated/service_role and verify
--    caller restaurant_staff membership & role inside PostgreSQL when called with JWT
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
    -- Only allow unauthenticated uid path when executed by service_role / postgres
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

  RETURN v_order;
END;
$$;

REVOKE ALL ON FUNCTION public.transition_order_status(UUID, UUID, TEXT, UUID, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.transition_order_status(UUID, UUID, TEXT, UUID, TEXT, TEXT) TO authenticated, service_role;

-- 4. Optimize RLS auth.uid() initplan & storage auth.role() policy
DROP POLICY IF EXISTS "Users can read own profile" ON public.profiles;
CREATE POLICY "Users can read own profile"
  ON public.profiles FOR SELECT
  TO authenticated
  USING (id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Users can update own profile" ON public.profiles;
CREATE POLICY "Users can update own profile"
  ON public.profiles FOR UPDATE
  TO authenticated
  USING (id = (SELECT auth.uid()))
  WITH CHECK (id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Staff can read own membership" ON public.restaurant_staff;
CREATE POLICY "Staff can read own membership"
  ON public.restaurant_staff FOR SELECT
  TO authenticated
  USING (user_id = (SELECT auth.uid()) OR public.is_restaurant_owner(restaurant_id));

DROP POLICY IF EXISTS "Authenticated staff can upload menu images" ON storage.objects;
CREATE POLICY "Authenticated staff can upload menu images"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'menu-images');
