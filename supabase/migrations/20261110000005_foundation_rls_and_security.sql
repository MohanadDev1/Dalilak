-- ============================================================================
-- Migration: 20261110000005_foundation_rls_and_security.sql
-- Purpose:   Configure Supabase Row Level Security (RLS), privilege escalation
--            guards, and safe public projection views so sensitive user
--            information (e.g., phone numbers, account roles) is never exposed.
-- ============================================================================

BEGIN;

-- Provide fallback `auth.uid()` and `anon`/`authenticated` roles when running
-- in standalone PostgreSQL test environments outside Supabase Cloud.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'auth' AND p.proname = 'uid'
  ) THEN
    EXECUTE $fn$
      CREATE FUNCTION auth.uid()
      RETURNS uuid
      LANGUAGE sql
      STABLE
      AS $body$
        SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $body$;
    $fn$;
  END IF;
END
$$;

-- 1. Security Helper Functions (SECURITY DEFINER with pinned search_path)
CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.platform_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT role
  FROM public.profiles
  WHERE id = auth.uid()
    AND is_active = true;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() = 'admin', false);
$$;

CREATE OR REPLACE FUNCTION public.is_moderator_or_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(public.current_user_role() IN ('moderator', 'admin'), false);
$$;

-- 2. Column-Level Privilege Escalation Guards
-- Prevent regular users from modifying their own `role` or `is_active` flags on `profiles`
CREATE OR REPLACE FUNCTION public.protect_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Unauthorized: only administrators may change platform roles.';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Unauthorized: only administrators may change account active status.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_profile_privileged_columns ON public.profiles;
CREATE TRIGGER trg_protect_profile_privileged_columns
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_profile_privileged_columns();

-- Prevent regular providers from self-verifying their `provider_profiles`
CREATE OR REPLACE FUNCTION public.protect_provider_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_moderator_or_admin() THEN
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
      RAISE EXCEPTION 'Unauthorized: only moderators or administrators may change provider verification status.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_provider_privileged_columns ON public.provider_profiles;
CREATE TRIGGER trg_protect_provider_privileged_columns
  BEFORE UPDATE ON public.provider_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_provider_privileged_columns();

-- 3. Enable Row Level Security on All Foundation Tables
ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subcategories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;

-- 4. RLS Policies: `public.locations`
CREATE POLICY "locations_select_public_active_or_staff"
  ON public.locations
  FOR SELECT
  USING (is_active = true OR public.is_moderator_or_admin());

CREATE POLICY "locations_insert_admin_only"
  ON public.locations
  FOR INSERT
  WITH CHECK (public.is_admin());

CREATE POLICY "locations_update_admin_only"
  ON public.locations
  FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "locations_delete_admin_only"
  ON public.locations
  FOR DELETE
  USING (public.is_admin());

-- 5. RLS Policies: `public.categories`
CREATE POLICY "categories_select_public_active_or_staff"
  ON public.categories
  FOR SELECT
  USING (is_active = true OR public.is_moderator_or_admin());

CREATE POLICY "categories_insert_admin_only"
  ON public.categories
  FOR INSERT
  WITH CHECK (public.is_admin());

CREATE POLICY "categories_update_admin_only"
  ON public.categories
  FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "categories_delete_admin_only"
  ON public.categories
  FOR DELETE
  USING (public.is_admin());

-- 6. RLS Policies: `public.subcategories`
CREATE POLICY "subcategories_select_public_active_or_staff"
  ON public.subcategories
  FOR SELECT
  USING (is_active = true OR public.is_moderator_or_admin());

CREATE POLICY "subcategories_insert_admin_only"
  ON public.subcategories
  FOR INSERT
  WITH CHECK (public.is_admin());

CREATE POLICY "subcategories_update_admin_only"
  ON public.subcategories
  FOR UPDATE
  USING (public.is_admin())
  WITH CHECK (public.is_admin());

CREATE POLICY "subcategories_delete_admin_only"
  ON public.subcategories
  FOR DELETE
  USING (public.is_admin());

-- 7. RLS Policies: `public.profiles` (Sensitive User Information Protected)
-- Raw `profiles` rows (which include `phone`, `role`, `preferred_locale`) are
-- visible ONLY to the profile owner or platform moderators/admins.
CREATE POLICY "profiles_select_own_or_staff"
  ON public.profiles
  FOR SELECT
  USING (auth.uid() = id OR public.is_moderator_or_admin());

CREATE POLICY "profiles_insert_own"
  ON public.profiles
  FOR INSERT
  WITH CHECK (
    auth.uid() = id
    AND role = 'user'
    AND is_active = true
  );

CREATE POLICY "profiles_update_own_or_admin"
  ON public.profiles
  FOR UPDATE
  USING (auth.uid() = id OR public.is_admin())
  WITH CHECK (auth.uid() = id OR public.is_admin());

CREATE POLICY "profiles_delete_admin_only"
  ON public.profiles
  FOR DELETE
  USING (public.is_admin());

-- Safe Public Projection View for non-sensitive display identity (no phone, role, or locale)
CREATE OR REPLACE VIEW public.public_profiles AS
SELECT
  p.id,
  p.full_name,
  p.avatar_url,
  p.location_id,
  p.created_at
FROM public.profiles p
WHERE p.is_active = true;

COMMENT ON VIEW public.public_profiles IS
  'Sanitized projection of public.profiles that omits phone numbers, roles, and private user preferences.';

-- 8. RLS Policies: `public.provider_profiles`
-- Published provider profiles are visible to the public; unpublished drafts are
-- visible to the owning user and moderators/admins.
CREATE POLICY "provider_profiles_select_published_or_owner_or_staff"
  ON public.provider_profiles
  FOR SELECT
  USING (
    is_published = true
    OR user_id = auth.uid()
    OR public.is_moderator_or_admin()
  );

CREATE POLICY "provider_profiles_insert_owner"
  ON public.provider_profiles
  FOR INSERT
  WITH CHECK (
    user_id = auth.uid()
    AND verification_status = 'unverified'
    AND verified_at IS NULL
  );

CREATE POLICY "provider_profiles_update_owner_or_staff"
  ON public.provider_profiles
  FOR UPDATE
  USING (user_id = auth.uid() OR public.is_moderator_or_admin())
  WITH CHECK (user_id = auth.uid() OR public.is_moderator_or_admin());

CREATE POLICY "provider_profiles_delete_owner_or_admin"
  ON public.provider_profiles
  FOR DELETE
  USING (user_id = auth.uid() OR public.is_admin());

-- 9. RLS Policies: `public.services`
-- Active services belonging to published providers are publicly discoverable;
-- providers and staff can view all of their own services including drafts/inactive.
CREATE POLICY "services_select_active_published_or_owner_or_staff"
  ON public.services
  FOR SELECT
  USING (
    (
      is_active = true
      AND EXISTS (
        SELECT 1
        FROM public.provider_profiles pp
        WHERE pp.id = services.provider_id
          AND pp.is_published = true
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  );

CREATE POLICY "services_insert_provider_owner"
  ON public.services
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = auth.uid()
    )
  );

CREATE POLICY "services_update_provider_owner_or_staff"
  ON public.services
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  );

CREATE POLICY "services_delete_provider_owner_or_admin"
  ON public.services
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_admin()
  );

COMMIT;
