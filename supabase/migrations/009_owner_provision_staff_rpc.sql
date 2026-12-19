-- ============================================================================
-- Tadka Table — 009_owner_provision_staff_rpc.sql
-- Enables Owner Dashboard "Add Staff" in direct-Supabase mode after
-- ephemeral Auth signUp (or re-linking an existing Auth user).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.owner_provision_staff_member(
  p_email TEXT,
  p_full_name TEXT,
  p_role TEXT,
  p_password TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_caller_uid UUID := auth.uid();
  v_restaurant_id UUID;
  v_email TEXT := lower(trim(COALESCE(p_email, '')));
  v_full_name TEXT := trim(COALESCE(p_full_name, ''));
  v_role TEXT := CASE WHEN p_role = 'owner' THEN 'owner' ELSE 'manager' END;
  v_target_user RECORD;
  v_staff_row RECORD;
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
    RAISE EXCEPTION 'FORBIDDEN: Only an active restaurant owner can add staff accounts.';
  END IF;

  IF v_full_name = '' OR length(v_full_name) < 2 THEN
    RAISE EXCEPTION 'INVALID_INPUT: Full name must be at least 2 characters.';
  END IF;

  IF v_email = '' OR position('@' IN v_email) = 0 THEN
    RAISE EXCEPTION 'INVALID_INPUT: Valid email address is required.';
  END IF;

  IF p_role NOT IN ('manager', 'owner') THEN
    RAISE EXCEPTION 'INVALID_INPUT: Role must be manager or owner.';
  END IF;

  SELECT id, email, email_confirmed_at
  INTO v_target_user
  FROM auth.users
  WHERE lower(email) = v_email
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND: Auth user must be created before linking staff.';
  END IF;

  -- Confirm email immediately so staff can sign in without waiting on email verification,
  -- and sync password/name if provided for re-linked accounts.
  UPDATE auth.users
  SET
    email_confirmed_at = COALESCE(email_confirmed_at, NOW()),
    raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb) || jsonb_build_object('full_name', v_full_name),
    encrypted_password = CASE
      WHEN p_password IS NOT NULL AND length(p_password) >= 8
        THEN extensions.crypt(p_password, extensions.gen_salt('bf', 10))
      ELSE encrypted_password
    END,
    updated_at = NOW()
  WHERE id = v_target_user.id;

  INSERT INTO public.profiles (id, full_name, email)
  VALUES (v_target_user.id, v_full_name, v_email)
  ON CONFLICT (id) DO UPDATE
    SET full_name = EXCLUDED.full_name,
        email = EXCLUDED.email,
        updated_at = NOW();

  INSERT INTO public.restaurant_staff (restaurant_id, user_id, role, is_active)
  VALUES (v_restaurant_id, v_target_user.id, v_role, TRUE)
  ON CONFLICT (restaurant_id, user_id) DO UPDATE
    SET role = EXCLUDED.role,
        is_active = TRUE,
        updated_at = NOW()
  RETURNING id, role, is_active, created_at
  INTO v_staff_row;

  RETURN jsonb_build_object(
    'id', v_staff_row.id,
    'userId', v_target_user.id,
    'fullName', v_full_name,
    'email', v_email,
    'phone', '',
    'role', v_staff_row.role,
    'isActive', v_staff_row.is_active,
    'createdAt', v_staff_row.created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.owner_provision_staff_member(TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.owner_provision_staff_member(TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;
