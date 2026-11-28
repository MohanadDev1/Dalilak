-- ============================================================================
-- Migration: 20261110000024_admin_roles.sql
-- Purpose:   Implement Admin Foundation & Access Control (TASK T-024):
--            1. Establish explicit `public.admin_roles` table with granular roles & permissions
--            2. Prevent non-admin users from assigning or modifying administrative privileges
--            3. Enable Row Level Security (RLS) protecting admin records from ordinary users
--            4. Standardize admin checks on `public.is_active_admin()` without overloading
--               `public.is_admin()`, strictly requiring `profiles.is_active = true`
--            5. Provide admin-only `get_admin_platform_stats()` RPC
-- ============================================================================

BEGIN;

-- 1. Ensure `platform_role` enum includes 'admin'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'platform_role') THEN
    CREATE TYPE public.platform_role AS ENUM ('user', 'moderator', 'admin');
  END IF;
END
$$;

-- 2. Create `public.admin_roles` table for explicit role and privilege assignment
CREATE TABLE IF NOT EXISTS public.admin_roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  role text NOT NULL DEFAULT 'admin',
  permissions text[] NOT NULL DEFAULT ARRAY['all']::text[],
  is_active boolean NOT NULL DEFAULT true,
  notes text NULL,
  assigned_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_admin_roles_user
    FOREIGN KEY (user_id)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_admin_roles_assigned_by
    FOREIGN KEY (assigned_by)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL,
  CONSTRAINT uq_admin_roles_user_role
    UNIQUE (user_id, role),
  CONSTRAINT chk_admin_roles_role
    CHECK (role IN ('admin', 'super_admin', 'support_admin'))
);

COMMENT ON TABLE public.admin_roles IS
  'Explicit administrative roles and assigned permissions. Strictly guarded by RLS.';

-- 3. Indexes for rapid lookup of active administrator status & FK maintenance
CREATE INDEX IF NOT EXISTS idx_admin_roles_user_id
  ON public.admin_roles (user_id);

CREATE INDEX IF NOT EXISTS idx_admin_roles_active
  ON public.admin_roles (is_active)
  WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_admin_roles_assigned_by
  ON public.admin_roles (assigned_by)
  WHERE assigned_by IS NOT NULL;

-- 4. Enable Row Level Security (RLS) and explicit least-privilege table grants
ALTER TABLE public.admin_roles ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.admin_roles FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.admin_roles TO authenticated;

-- 5. Resolve any `public.is_admin(uuid)` overload and standardize on `public.is_active_admin()`
-- Strictly requires `profiles.is_active = true` even if an active row exists in `public.admin_roles`.
DROP FUNCTION IF EXISTS public.is_admin(uuid);

CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.is_active = true
      AND (
        p.role = 'admin'
        OR EXISTS (
          SELECT 1
          FROM public.admin_roles ar
          WHERE ar.user_id = p.id
            AND ar.is_active = true
        )
      )
  );
$$;

COMMENT ON FUNCTION public.is_active_admin() IS
  'Returns true only when auth.uid() has an active profile (`profiles.is_active = true`) and holds an active admin role via `profiles.role` or `admin_roles`.';

REVOKE ALL ON FUNCTION public.is_active_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_admin() TO authenticated, service_role;

-- Keep 0-arg `public.is_admin()` and `public.is_moderator_or_admin()` synchronized with `is_active_admin()`
-- without creating any function overload or revoking `anon` execute from existing public SELECT policies.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_active_admin();
$$;

COMMENT ON FUNCTION public.is_admin() IS
  'Backwards-compatible alias delegating to public.is_active_admin() with zero overload ambiguity.';

CREATE OR REPLACE FUNCTION public.is_moderator_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() IN ('moderator', 'admin'), false)
    OR public.is_active_admin();
$$;

-- 6. Row Level Security Policies on `public.admin_roles`
-- Ordinary users cannot read, create, update, or delete admin role records.
DROP POLICY IF EXISTS "Admins can view admin_roles" ON public.admin_roles;
DROP POLICY IF EXISTS "Admins can manage admin_roles" ON public.admin_roles;
DROP POLICY IF EXISTS "Admins can insert admin_roles" ON public.admin_roles;
DROP POLICY IF EXISTS "Admins can update admin_roles" ON public.admin_roles;
DROP POLICY IF EXISTS "Admins can delete admin_roles" ON public.admin_roles;

CREATE POLICY "Admins can view admin_roles"
  ON public.admin_roles
  FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

CREATE POLICY "Admins can insert admin_roles"
  ON public.admin_roles
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_active_admin());

CREATE POLICY "Admins can update admin_roles"
  ON public.admin_roles
  FOR UPDATE
  TO authenticated
  USING (public.is_active_admin())
  WITH CHECK (public.is_active_admin());

CREATE POLICY "Admins can delete admin_roles"
  ON public.admin_roles
  FOR DELETE
  TO authenticated
  USING (public.is_active_admin());

-- 7. Trigger: Prevent privilege escalation on admin_roles
-- Ordinary or suspended users attempting to insert, update, or delete admin_roles are rejected.
CREATE OR REPLACE FUNCTION public.guard_admin_role_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Only active administrators or background service operations (auth.uid() is null) can modify roles
  IF auth.uid() IS NOT NULL AND NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Unauthorized: only active administrators may assign or modify administrative roles.';
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.guard_admin_role_assignment() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_admin_role_assignment ON public.admin_roles;
CREATE TRIGGER trg_guard_admin_role_assignment
  BEFORE INSERT OR UPDATE OR DELETE ON public.admin_roles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_admin_role_assignment();

-- 8. Trigger: Audit timestamp management
DROP TRIGGER IF EXISTS trg_admin_roles_updated_at ON public.admin_roles;
CREATE TRIGGER trg_admin_roles_updated_at
  BEFORE UPDATE ON public.admin_roles
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- 9. RPC function to safely retrieve real platform metrics for authorized active administrators
CREATE OR REPLACE FUNCTION public.get_admin_platform_stats()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_total_users bigint := 0;
  v_total_providers bigint := 0;
  v_verified_providers bigint := 0;
  v_pending_providers bigint := 0;
  v_total_services bigint := 0;
  v_total_requests bigint := 0;
  v_total_reviews bigint := 0;
BEGIN
  -- Strictly enforce active admin privileges
  IF auth.uid() IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Access denied: administrator privileges required.';
  END IF;

  SELECT count(*) INTO v_total_users FROM public.profiles WHERE is_active = true;
  SELECT count(*) INTO v_total_providers FROM public.provider_profiles;
  SELECT count(*) INTO v_verified_providers FROM public.provider_profiles WHERE verification_status = 'verified';
  SELECT count(*) INTO v_pending_providers FROM public.provider_profiles WHERE verification_status = 'pending';

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'services') THEN
    SELECT count(*) INTO v_total_services FROM public.services;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'service_requests') THEN
    SELECT count(*) INTO v_total_requests FROM public.service_requests;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'reviews') THEN
    SELECT count(*) INTO v_total_reviews FROM public.reviews;
  END IF;

  RETURN jsonb_build_object(
    'total_users', v_total_users,
    'total_providers', v_total_providers,
    'verified_providers', v_verified_providers,
    'pending_providers', v_pending_providers,
    'total_services', v_total_services,
    'total_service_requests', v_total_requests,
    'total_reviews', v_total_reviews
  );
END;
$$;

COMMENT ON FUNCTION public.get_admin_platform_stats() IS
  'Returns real marketplace metrics aggregated for active authenticated administrators only.';

REVOKE ALL ON FUNCTION public.get_admin_platform_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_platform_stats() TO authenticated;

COMMIT;
