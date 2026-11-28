-- ============================================================================
-- Migration: 20261127000030_user_account_status.sql
-- Purpose:   Implement Admin User & Provider Account Management (TASK T-025):
--            1. Extend `public.profiles` with explicit `account_status` ('active', 'suspended'),
--               synced `email`, and suspension audit metadata (`suspended_at`, `suspended_by`, `suspension_reason`)
--            2. Keep `is_active` and `account_status` synchronized via trigger
--            3. Strengthen `protect_profile_privileged_columns` against privilege escalation
--            4. Create immutable `public.admin_audit_logs` table with strict admin-only RLS
--            5. Enforce restrictive RLS policies & triggers blocking suspended users from
--               restricted marketplace actions while preserving guest (`anon`) read access
--               to published providers/services and allowing active providers to complete
--               existing requests even if the customer was later suspended
--            6. Provide strictly admin-authorized RPCs for listing, inspecting, and
--               suspending/reactivating accounts without exposing secrets or credentials
-- ============================================================================

BEGIN;

-- 1. Extend `public.profiles` with explicit account status and safe synced email
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS email text NULL,
  ADD COLUMN IF NOT EXISTS account_status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS suspended_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS suspended_by uuid NULL,
  ADD COLUMN IF NOT EXISTS suspension_reason text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_account_status'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT chk_profiles_account_status
      CHECK (account_status IN ('active', 'suspended'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_profiles_suspended_by'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT fk_profiles_suspended_by
      FOREIGN KEY (suspended_by)
      REFERENCES public.profiles (id)
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_suspension_reason_length'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT chk_profiles_suspension_reason_length
      CHECK (
        suspension_reason IS NULL
        OR char_length(btrim(suspension_reason)) <= 500
      );
  END IF;
END
$$;

-- Backfill `account_status` from existing `is_active` flag
UPDATE public.profiles
SET
  account_status = CASE WHEN is_active THEN 'active' ELSE 'suspended' END,
  suspended_at = CASE
    WHEN NOT is_active AND suspended_at IS NULL THEN updated_at
    WHEN is_active THEN NULL
    ELSE suspended_at
  END
WHERE account_status IS DISTINCT FROM (CASE WHEN is_active THEN 'active' ELSE 'suspended' END);

-- Backfill `email` safely from `auth.users` (never copies passwords or secrets)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'auth' AND table_name = 'users' AND column_name = 'email'
  ) THEN
    UPDATE public.profiles p
    SET email = NULLIF(btrim(au.email), '')
    FROM auth.users au
    WHERE au.id = p.id
      AND au.email IS NOT NULL
      AND p.email IS DISTINCT FROM NULLIF(btrim(au.email), '');
  END IF;
END
$$;

-- Indexes for user directory filtering, search, & FK maintenance
CREATE INDEX IF NOT EXISTS idx_profiles_account_status
  ON public.profiles (account_status);

CREATE INDEX IF NOT EXISTS idx_profiles_email_lower
  ON public.profiles (lower(email));

CREATE INDEX IF NOT EXISTS idx_profiles_suspended_by
  ON public.profiles (suspended_by)
  WHERE suspended_by IS NOT NULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    CREATE INDEX IF NOT EXISTS idx_profiles_full_name_trgm
      ON public.profiles
      USING gin (full_name gin_trgm_ops);

    CREATE INDEX IF NOT EXISTS idx_profiles_email_trgm
      ON public.profiles
      USING gin (email gin_trgm_ops);
  END IF;
END
$$;

-- 2. Keep `is_active` and `account_status` synchronized on `public.profiles`
CREATE OR REPLACE FUNCTION public.sync_profile_account_status()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.account_status = 'suspended' OR NEW.is_active = false THEN
      NEW.account_status := 'suspended';
      NEW.is_active := false;
      NEW.suspended_at := COALESCE(NEW.suspended_at, timezone('utc', now()));
    ELSE
      NEW.account_status := 'active';
      NEW.is_active := true;
      NEW.suspended_at := NULL;
      NEW.suspended_by := NULL;
      NEW.suspension_reason := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.account_status IS DISTINCT FROM OLD.account_status THEN
    NEW.is_active := (NEW.account_status = 'active');
  ELSIF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    NEW.account_status := CASE WHEN NEW.is_active THEN 'active' ELSE 'suspended' END;
  END IF;

  IF NEW.account_status = 'suspended' THEN
    NEW.is_active := false;
    NEW.suspended_at := COALESCE(NEW.suspended_at, OLD.suspended_at, timezone('utc', now()));
  ELSE
    NEW.account_status := 'active';
    NEW.is_active := true;
    NEW.suspended_at := NULL;
    NEW.suspended_by := NULL;
    NEW.suspension_reason := NULL;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_profile_account_status() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_sync_profile_account_status ON public.profiles;
CREATE TRIGGER trg_sync_profile_account_status
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_profile_account_status();

-- 3. Keep `profiles.email` synced from `auth.users` on registration & email update
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name text;
  v_locale text;
  v_email text;
BEGIN
  v_email := NULLIF(btrim(COALESCE(NEW.email, '')), '');

  v_full_name := COALESCE(
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(btrim(split_part(COALESCE(NEW.email, ''), '@', 1)), ''),
    'Dalilak User'
  );

  IF char_length(v_full_name) < 2 THEN
    v_full_name := 'Dalilak User';
  END IF;

  v_locale := COALESCE(NEW.raw_user_meta_data ->> 'preferred_locale', 'ar');
  IF v_locale NOT IN ('ar', 'en') THEN
    v_locale := 'ar';
  END IF;

  INSERT INTO public.profiles (
    id,
    full_name,
    email,
    avatar_url,
    preferred_locale,
    is_active,
    account_status
  )
  VALUES (
    NEW.id,
    left(v_full_name, 120),
    v_email,
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'avatar_url'), ''),
    v_locale,
    true,
    'active'
  )
  ON CONFLICT (id) DO UPDATE
  SET email = COALESCE(public.profiles.email, EXCLUDED.email);

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.handle_auth_user_email_updated()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.email IS DISTINCT FROM OLD.email THEN
    UPDATE public.profiles
    SET email = NULLIF(btrim(COALESCE(NEW.email, '')), '')
    WHERE id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_auth_user_email_updated() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  DROP TRIGGER IF EXISTS on_auth_user_email_updated ON auth.users;
  CREATE TRIGGER on_auth_user_email_updated
    AFTER UPDATE OF email ON auth.users
    FOR EACH ROW
    EXECUTE FUNCTION public.handle_auth_user_email_updated();
EXCEPTION
  WHEN insufficient_privilege THEN
    NULL;
END
$$;

-- 4. Active Administrator & Active Account Helper Functions
-- Standardized on `public.is_active_admin()` without overloading `public.is_admin()`.
-- Strictly requires `profiles.is_active = true AND profiles.account_status = 'active'`
-- even if an active row exists in `public.admin_roles`.
DROP FUNCTION IF EXISTS public.is_admin(uuid);

CREATE OR REPLACE FUNCTION public.current_user_role()
RETURNS public.platform_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.role
  FROM public.profiles p
  WHERE p.id = auth.uid()
    AND p.is_active = true
    AND p.account_status = 'active';
$$;

CREATE OR REPLACE FUNCTION public.is_active_admin()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_has_profile_admin boolean := false;
  v_has_explicit_admin boolean := false;
  v_is_active boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT
    (p.is_active = true AND p.account_status = 'active'),
    (p.role = 'admin' AND p.is_active = true AND p.account_status = 'active')
  INTO v_is_active, v_has_profile_admin
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF COALESCE(v_has_profile_admin, false) THEN
    RETURN true;
  END IF;

  IF COALESCE(v_is_active, false) AND EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'admin_roles'
  ) THEN
    EXECUTE '
      SELECT EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = $1
          AND ar.is_active = true
      )
    ' INTO v_has_explicit_admin USING v_uid;

    IF COALESCE(v_has_explicit_admin, false) THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$$;

REVOKE ALL ON FUNCTION public.is_active_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_admin() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.is_active_admin();
$$;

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

CREATE OR REPLACE FUNCTION public.is_account_active(check_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = check_user_id
      AND p.is_active = true
      AND p.account_status = 'active'
  );
$$;

REVOKE ALL ON FUNCTION public.is_account_active(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_account_active(uuid) TO authenticated, service_role;

-- 5. Strengthen `protect_profile_privileged_columns` against non-admin status/role edits
CREATE OR REPLACE FUNCTION public.protect_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_active_admin() THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Unauthorized: only active administrators may change platform roles.';
    END IF;

    IF NEW.is_active IS DISTINCT FROM OLD.is_active
       OR NEW.account_status IS DISTINCT FROM OLD.account_status
       OR NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
       OR NEW.suspended_by IS DISTINCT FROM OLD.suspended_by
       OR NEW.suspension_reason IS DISTINCT FROM OLD.suspension_reason THEN
      RAISE EXCEPTION 'Unauthorized: only active administrators may change account status.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_profile_privileged_columns() FROM PUBLIC, anon, authenticated;

-- 6. Ensure `profiles` RLS permits active admins from `profiles` or `admin_roles` to view/update
DROP POLICY IF EXISTS "profiles_select_own_or_staff" ON public.profiles;
CREATE POLICY "profiles_select_own_or_staff"
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING ((select auth.uid()) = id OR public.is_active_admin() OR public.is_moderator_or_admin());

DROP POLICY IF EXISTS "profiles_update_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_update_own_or_admin"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = id OR public.is_active_admin())
  WITH CHECK ((select auth.uid()) = id OR public.is_active_admin());

-- Restrict suspended users from updating their own profile (admins remain unrestricted to reactivate)
DROP POLICY IF EXISTS "profiles_restrict_suspended_self_update" ON public.profiles;
CREATE POLICY "profiles_restrict_suspended_self_update"
  ON public.profiles
  AS RESTRICTIVE
  FOR UPDATE
  TO authenticated
  USING (public.is_account_active((select auth.uid())) OR public.is_active_admin())
  WITH CHECK (public.is_account_active((select auth.uid())) OR public.is_active_admin());

-- 7. Create Immutable Administrative Action Audit Log (`public.admin_audit_logs`)
CREATE TABLE IF NOT EXISTS public.admin_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL,
  target_user_id uuid NOT NULL,
  action_type text NOT NULL,
  previous_status text NULL,
  new_status text NOT NULL,
  reason text NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_admin_audit_logs_admin
    FOREIGN KEY (admin_id)
    REFERENCES public.profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_admin_audit_logs_target_user
    FOREIGN KEY (target_user_id)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT chk_admin_audit_logs_action_type
    CHECK (action_type IN ('suspend_user', 'reactivate_user')),
  CONSTRAINT chk_admin_audit_logs_previous_status
    CHECK (previous_status IS NULL OR previous_status IN ('active', 'suspended')),
  CONSTRAINT chk_admin_audit_logs_new_status
    CHECK (new_status IN ('active', 'suspended')),
  CONSTRAINT chk_admin_audit_logs_reason_length
    CHECK (reason IS NULL OR char_length(btrim(reason)) <= 500)
);

COMMENT ON TABLE public.admin_audit_logs IS
  'Immutable audit log of administrative actions against user accounts.';

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_target_created
  ON public.admin_audit_logs (target_user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_admin_created
  ON public.admin_audit_logs (admin_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_audit_logs_created_at
  ON public.admin_audit_logs (created_at DESC);

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.admin_audit_logs FROM anon;
GRANT SELECT, INSERT ON TABLE public.admin_audit_logs TO authenticated;

DROP POLICY IF EXISTS "admin_audit_logs_select_admin" ON public.admin_audit_logs;
CREATE POLICY "admin_audit_logs_select_admin"
  ON public.admin_audit_logs
  FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

DROP POLICY IF EXISTS "admin_audit_logs_insert_admin" ON public.admin_audit_logs;
CREATE POLICY "admin_audit_logs_insert_admin"
  ON public.admin_audit_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_active_admin()
    AND admin_id = (select auth.uid())
  );

-- 8. Restrictive RLS Enforcement Blocking Suspended Users from Restricted Marketplace Actions
-- NOTE: Policies invoking `is_active_admin()` or `is_account_active()` strictly target `TO authenticated`,
-- while guest (`anon`) SELECT visibility filters active owners safely via `public.public_profiles`
-- so anonymous browsing of published providers & services never fails with permission errors.
DO $$
BEGIN
  -- 8a. provider_profiles
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'provider_profiles') THEN
    DROP POLICY IF EXISTS "provider_profiles_restrict_suspended_select" ON public.provider_profiles;
    CREATE POLICY "provider_profiles_restrict_suspended_select"
      ON public.provider_profiles
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        user_id = (select auth.uid())
        OR public.is_active_admin()
        OR public.is_moderator_or_admin()
        OR public.is_account_active(user_id)
      );

    DROP POLICY IF EXISTS "provider_profiles_restrict_suspended_select_anon" ON public.provider_profiles;
    CREATE POLICY "provider_profiles_restrict_suspended_select_anon"
      ON public.provider_profiles
      AS RESTRICTIVE
      FOR SELECT
      TO anon
      USING (
        EXISTS (
          SELECT 1
          FROM public.public_profiles pub
          WHERE pub.id = provider_profiles.user_id
        )
      );

    DROP POLICY IF EXISTS "provider_profiles_restrict_suspended_insert" ON public.provider_profiles;
    CREATE POLICY "provider_profiles_restrict_suspended_insert"
      ON public.provider_profiles
      AS RESTRICTIVE
      FOR INSERT
      TO authenticated
      WITH CHECK (public.is_account_active((select auth.uid())) OR public.is_active_admin());

    DROP POLICY IF EXISTS "provider_profiles_restrict_suspended_update" ON public.provider_profiles;
    CREATE POLICY "provider_profiles_restrict_suspended_update"
      ON public.provider_profiles
      AS RESTRICTIVE
      FOR UPDATE
      TO authenticated
      USING (public.is_account_active((select auth.uid())) OR public.is_active_admin())
      WITH CHECK (public.is_account_active((select auth.uid())) OR public.is_active_admin());

    DROP POLICY IF EXISTS "provider_profiles_restrict_suspended_delete" ON public.provider_profiles;
    CREATE POLICY "provider_profiles_restrict_suspended_delete"
      ON public.provider_profiles
      AS RESTRICTIVE
      FOR DELETE
      TO authenticated
      USING (public.is_account_active((select auth.uid())) OR public.is_active_admin());
  END IF;

  -- 8b. services
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'services') THEN
    DROP POLICY IF EXISTS "services_restrict_suspended_select" ON public.services;
    CREATE POLICY "services_restrict_suspended_select"
      ON public.services
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        public.is_active_admin()
        OR public.is_moderator_or_admin()
        OR EXISTS (
          SELECT 1
          FROM public.provider_profiles pp
          WHERE pp.id = services.provider_id
            AND (pp.user_id = (select auth.uid()) OR public.is_account_active(pp.user_id))
        )
      );

    DROP POLICY IF EXISTS "services_restrict_suspended_select_anon" ON public.services;
    CREATE POLICY "services_restrict_suspended_select_anon"
      ON public.services
      AS RESTRICTIVE
      FOR SELECT
      TO anon
      USING (
        EXISTS (
          SELECT 1
          FROM public.provider_profiles pp
          JOIN public.public_profiles pub ON pub.id = pp.user_id
          WHERE pp.id = services.provider_id
        )
      );

    DROP POLICY IF EXISTS "services_restrict_suspended_insert" ON public.services;
    CREATE POLICY "services_restrict_suspended_insert"
      ON public.services
      AS RESTRICTIVE
      FOR INSERT
      TO authenticated
      WITH CHECK (public.is_account_active((select auth.uid())) OR public.is_active_admin());

    DROP POLICY IF EXISTS "services_restrict_suspended_update" ON public.services;
    CREATE POLICY "services_restrict_suspended_update"
      ON public.services
      AS RESTRICTIVE
      FOR UPDATE
      TO authenticated
      USING (public.is_account_active((select auth.uid())) OR public.is_active_admin())
      WITH CHECK (public.is_account_active((select auth.uid())) OR public.is_active_admin());

    DROP POLICY IF EXISTS "services_restrict_suspended_delete" ON public.services;
    CREATE POLICY "services_restrict_suspended_delete"
      ON public.services
      AS RESTRICTIVE
      FOR DELETE
      TO authenticated
      USING (public.is_account_active((select auth.uid())) OR public.is_active_admin());
  END IF;

  -- 8c. qualifications
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'qualifications') THEN
    DROP POLICY IF EXISTS "qualifications_restrict_suspended_insert" ON public.qualifications;
    CREATE POLICY "qualifications_restrict_suspended_insert"
      ON public.qualifications
      AS RESTRICTIVE
      FOR INSERT
      TO authenticated
      WITH CHECK (public.is_account_active((select auth.uid())) OR public.is_active_admin());

    DROP POLICY IF EXISTS "qualifications_restrict_suspended_update" ON public.qualifications;
    CREATE POLICY "qualifications_restrict_suspended_update"
      ON public.qualifications
      AS RESTRICTIVE
      FOR UPDATE
      TO authenticated
      USING (public.is_account_active((select auth.uid())) OR public.is_active_admin())
      WITH CHECK (public.is_account_active((select auth.uid())) OR public.is_active_admin());

    DROP POLICY IF EXISTS "qualifications_restrict_suspended_delete" ON public.qualifications;
    CREATE POLICY "qualifications_restrict_suspended_delete"
      ON public.qualifications
      AS RESTRICTIVE
      FOR DELETE
      TO authenticated
      USING (public.is_account_active((select auth.uid())) OR public.is_active_admin());
  END IF;

  -- 8d. portfolio_items
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'portfolio_items') THEN
    DROP POLICY IF EXISTS "portfolio_items_restrict_suspended_insert" ON public.portfolio_items;
    CREATE POLICY "portfolio_items_restrict_suspended_insert"
      ON public.portfolio_items
      AS RESTRICTIVE
      FOR INSERT
      TO authenticated
      WITH CHECK (public.is_account_active((select auth.uid())) OR public.is_active_admin());

    DROP POLICY IF EXISTS "portfolio_items_restrict_suspended_update" ON public.portfolio_items;
    CREATE POLICY "portfolio_items_restrict_suspended_update"
      ON public.portfolio_items
      AS RESTRICTIVE
      FOR UPDATE
      TO authenticated
      USING (public.is_account_active((select auth.uid())) OR public.is_active_admin())
      WITH CHECK (public.is_account_active((select auth.uid())) OR public.is_active_admin());

    DROP POLICY IF EXISTS "portfolio_items_restrict_suspended_delete" ON public.portfolio_items;
    CREATE POLICY "portfolio_items_restrict_suspended_delete"
      ON public.portfolio_items
      AS RESTRICTIVE
      FOR DELETE
      TO authenticated
      USING (public.is_account_active((select auth.uid())) OR public.is_active_admin());
  END IF;

  -- 8e. service_requests (blocks suspended customers AND suspended target providers on INSERT;
  -- blocks suspended actors on UPDATE/DELETE while allowing active providers to complete existing requests)
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'service_requests') THEN
    DROP POLICY IF EXISTS "service_requests_restrict_suspended_insert" ON public.service_requests;
    CREATE POLICY "service_requests_restrict_suspended_insert"
      ON public.service_requests
      AS RESTRICTIVE
      FOR INSERT
      TO authenticated
      WITH CHECK (
        public.is_account_active((select auth.uid()))
        AND EXISTS (
          SELECT 1
          FROM public.provider_profiles pp
          WHERE pp.id = service_requests.provider_id
            AND public.is_account_active(pp.user_id)
        )
      );

    DROP POLICY IF EXISTS "service_requests_restrict_suspended_update" ON public.service_requests;
    CREATE POLICY "service_requests_restrict_suspended_update"
      ON public.service_requests
      AS RESTRICTIVE
      FOR UPDATE
      TO authenticated
      USING (public.is_account_active((select auth.uid())) OR public.is_active_admin())
      WITH CHECK (public.is_account_active((select auth.uid())) OR public.is_active_admin());

    DROP POLICY IF EXISTS "service_requests_restrict_suspended_delete" ON public.service_requests;
    CREATE POLICY "service_requests_restrict_suspended_delete"
      ON public.service_requests
      AS RESTRICTIVE
      FOR DELETE
      TO authenticated
      USING (public.is_account_active((select auth.uid())) OR public.is_active_admin());
  END IF;

  -- 8f. reviews
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'reviews') THEN
    DROP POLICY IF EXISTS "reviews_restrict_suspended_insert" ON public.reviews;
    CREATE POLICY "reviews_restrict_suspended_insert"
      ON public.reviews
      AS RESTRICTIVE
      FOR INSERT
      TO authenticated
      WITH CHECK (public.is_account_active((select auth.uid())) OR public.is_active_admin());

    DROP POLICY IF EXISTS "reviews_restrict_suspended_update" ON public.reviews;
    CREATE POLICY "reviews_restrict_suspended_update"
      ON public.reviews
      AS RESTRICTIVE
      FOR UPDATE
      TO authenticated
      USING (public.is_account_active((select auth.uid())) OR public.is_active_admin())
      WITH CHECK (public.is_account_active((select auth.uid())) OR public.is_active_admin());

    DROP POLICY IF EXISTS "reviews_restrict_suspended_delete" ON public.reviews;
    CREATE POLICY "reviews_restrict_suspended_delete"
      ON public.reviews
      AS RESTRICTIVE
      FOR DELETE
      TO authenticated
      USING (public.is_account_active((select auth.uid())) OR public.is_active_admin());
  END IF;
END
$$;

-- Trigger guard on `service_requests`:
-- - On INSERT: rejects suspended customer or suspended provider owner.
-- - On INSERT & UPDATE: prevents providers from submitting requests to themselves.
-- - On UPDATE: allows active providers to update/complete existing requests even if
--   the customer was suspended after creating the request (suspended actors are blocked by RLS).
CREATE OR REPLACE FUNCTION public.check_service_request_eligibility()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_provider_user_id uuid;
  v_customer_active boolean := false;
  v_provider_active boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT (p.is_active = true AND p.account_status = 'active')
    INTO v_customer_active
    FROM public.profiles p
    WHERE p.id = NEW.customer_id;

    IF NOT COALESCE(v_customer_active, false) THEN
      RAISE EXCEPTION 'Suspended or deactivated accounts cannot create service requests';
    END IF;
  END IF;

  SELECT
    pp.user_id,
    (p.is_active = true AND p.account_status = 'active')
  INTO v_provider_user_id, v_provider_active
  FROM public.provider_profiles pp
  JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.id = NEW.provider_id;

  IF v_provider_user_id IS NOT NULL AND v_provider_user_id = NEW.customer_id THEN
    RAISE EXCEPTION 'Providers are not permitted to submit service requests to themselves';
  END IF;

  IF TG_OP = 'INSERT' AND NOT COALESCE(v_provider_active, false) THEN
    RAISE EXCEPTION 'Cannot submit service requests to a suspended provider account';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.check_service_request_eligibility() FROM PUBLIC, anon, authenticated;

-- 9. Admin-Only Server RPCs (NEVER return passwords, tokens, or auth secrets)

-- 9a. List and filter users with optional search, status, role, and pagination
CREATE OR REPLACE FUNCTION public.admin_list_users(
  p_search text DEFAULT NULL,
  p_status text DEFAULT 'all',
  p_role text DEFAULT 'all',
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_search text;
  v_status text;
  v_role text;
  v_limit integer;
  v_offset integer;
  v_items jsonb := '[]'::jsonb;
  v_filtered_count bigint := 0;
  v_active_count bigint := 0;
  v_suspended_count bigint := 0;
  v_providers_count bigint := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Unauthorized: administrator privileges required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;
  v_status := CASE WHEN p_status IN ('all', 'active', 'suspended') THEN p_status ELSE 'all' END;
  v_role := CASE WHEN p_role IN ('all', 'user', 'moderator', 'admin') THEN p_role ELSE 'all' END;
  v_limit := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_offset := GREATEST(COALESCE(p_offset, 0), 0);

  SELECT
    count(*) FILTER (WHERE p.account_status = 'active'),
    count(*) FILTER (WHERE p.account_status = 'suspended')
  INTO v_active_count, v_suspended_count
  FROM public.profiles p;

  SELECT count(*) INTO v_providers_count FROM public.provider_profiles;

  WITH filtered AS (
    SELECT
      p.id,
      p.full_name,
      COALESCE(p.email, au.email) AS email,
      p.contact_email,
      p.phone,
      p.avatar_url,
      p.role::text AS role,
      p.account_status,
      p.is_active,
      p.city,
      p.area,
      p.preferred_locale,
      p.created_at,
      p.updated_at,
      p.suspended_at,
      p.suspension_reason,
      (pp.id IS NOT NULL) AS has_provider_profile,
      CASE
        WHEN pp.id IS NOT NULL THEN jsonb_build_object(
          'id', pp.id,
          'slug', pp.slug,
          'display_name', pp.display_name,
          'verification_status', pp.verification_status::text,
          'is_published', pp.is_published
        )
        ELSE NULL
      END AS provider_summary
    FROM public.profiles p
    LEFT JOIN auth.users au ON au.id = p.id
    LEFT JOIN public.provider_profiles pp ON pp.user_id = p.id
    WHERE
      (v_status = 'all' OR p.account_status = v_status)
      AND (v_role = 'all' OR p.role::text = v_role)
      AND (
        v_search IS NULL
        OR p.full_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.email, au.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.contact_email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(pp.display_name, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
  )
  SELECT count(*) INTO v_filtered_count FROM filtered;

  WITH filtered AS (
    SELECT
      p.id,
      p.full_name,
      COALESCE(p.email, au.email) AS email,
      p.contact_email,
      p.phone,
      p.avatar_url,
      p.role::text AS role,
      p.account_status,
      p.is_active,
      p.city,
      p.area,
      p.preferred_locale,
      p.created_at,
      p.updated_at,
      p.suspended_at,
      p.suspension_reason,
      (pp.id IS NOT NULL) AS has_provider_profile,
      CASE
        WHEN pp.id IS NOT NULL THEN jsonb_build_object(
          'id', pp.id,
          'slug', pp.slug,
          'display_name', pp.display_name,
          'verification_status', pp.verification_status::text,
          'is_published', pp.is_published
        )
        ELSE NULL
      END AS provider_summary
    FROM public.profiles p
    LEFT JOIN auth.users au ON au.id = p.id
    LEFT JOIN public.provider_profiles pp ON pp.user_id = p.id
    WHERE
      (v_status = 'all' OR p.account_status = v_status)
      AND (v_role = 'all' OR p.role::text = v_role)
      AND (
        v_search IS NULL
        OR p.full_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.email, au.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.contact_email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(pp.display_name, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
    ORDER BY p.created_at DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT COALESCE(jsonb_agg(to_jsonb(filtered)), '[]'::jsonb)
  INTO v_items
  FROM filtered;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_filtered_count,
    'active_count', v_active_count,
    'suspended_count', v_suspended_count,
    'providers_count', v_providers_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_users(text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users(text, text, text, integer, integer) TO authenticated;

-- 9b. Inspect a single user, provider profile, activity counts, and audit history
CREATE OR REPLACE FUNCTION public.admin_get_user_detail(p_target_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile record;
  v_provider jsonb := NULL;
  v_requests_customer bigint := 0;
  v_reviews_written bigint := 0;
  v_services_count bigint := 0;
  v_requests_provider bigint := 0;
  v_provider_id uuid := NULL;
  v_portfolio_count bigint := 0;
  v_qualifications_count bigint := 0;
  v_audit_logs jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Unauthorized: administrator privileges required.';
  END IF;

  SELECT
    p.id,
    p.full_name,
    COALESCE(p.email, au.email) AS resolved_email,
    p.contact_email,
    p.phone,
    p.avatar_url,
    p.bio,
    p.city,
    p.area,
    p.role::text AS role,
    p.account_status,
    p.is_active,
    p.preferred_locale,
    p.is_phone_visible,
    p.is_email_visible,
    p.created_at,
    p.updated_at,
    p.suspended_at,
    p.suspended_by,
    sb.full_name AS suspended_by_name,
    p.suspension_reason,
    au.email_confirmed_at,
    au.last_sign_in_at
  INTO v_profile
  FROM public.profiles p
  LEFT JOIN auth.users au ON au.id = p.id
  LEFT JOIN public.profiles sb ON sb.id = p.suspended_by
  WHERE p.id = p_target_user_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT pp.id INTO v_provider_id
  FROM public.provider_profiles pp
  WHERE pp.user_id = p_target_user_id;

  IF v_provider_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'services') THEN
      SELECT count(*) INTO v_services_count FROM public.services WHERE provider_id = v_provider_id;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'portfolio_items') THEN
      SELECT count(*) INTO v_portfolio_count FROM public.portfolio_items WHERE provider_id = v_provider_id;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'qualifications') THEN
      SELECT count(*) INTO v_qualifications_count FROM public.qualifications WHERE provider_id = v_provider_id;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'service_requests') THEN
      SELECT count(*) INTO v_requests_provider FROM public.service_requests WHERE provider_id = v_provider_id;
    END IF;

    SELECT jsonb_build_object(
      'id', pp.id,
      'slug', pp.slug,
      'display_name', pp.display_name,
      'headline_ar', pp.headline_ar,
      'headline_en', pp.headline_en,
      'bio_ar', pp.bio_ar,
      'bio_en', pp.bio_en,
      'primary_specialization', pp.primary_specialization,
      'skills', COALESCE(pp.skills, '{}'::text[]),
      'years_of_experience', pp.years_of_experience,
      'verification_status', pp.verification_status::text,
      'verified_at', pp.verified_at,
      'is_available', pp.is_available,
      'is_published', pp.is_published,
      'delivery_preference', pp.delivery_preference::text,
      'city', pp.city,
      'area', pp.area,
      'created_at', pp.created_at,
      'updated_at', pp.updated_at,
      'services_count', v_services_count,
      'portfolio_count', v_portfolio_count,
      'qualifications_count', v_qualifications_count
    )
    INTO v_provider
    FROM public.provider_profiles pp
    WHERE pp.id = v_provider_id;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'service_requests') THEN
    SELECT count(*) INTO v_requests_customer FROM public.service_requests WHERE customer_id = p_target_user_id;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'reviews') THEN
    SELECT count(*) INTO v_reviews_written FROM public.reviews WHERE customer_id = p_target_user_id;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', l.id,
        'admin_id', l.admin_id,
        'admin_name', ap.full_name,
        'admin_email', COALESCE(ap.email, aau.email),
        'target_user_id', l.target_user_id,
        'action_type', l.action_type,
        'previous_status', l.previous_status,
        'new_status', l.new_status,
        'reason', l.reason,
        'created_at', l.created_at
      )
      ORDER BY l.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_audit_logs
  FROM public.admin_audit_logs l
  LEFT JOIN public.profiles ap ON ap.id = l.admin_id
  LEFT JOIN auth.users aau ON aau.id = l.admin_id
  WHERE l.target_user_id = p_target_user_id;

  RETURN jsonb_build_object(
    'user', jsonb_build_object(
      'id', v_profile.id,
      'full_name', v_profile.full_name,
      'email', v_profile.resolved_email,
      'contact_email', v_profile.contact_email,
      'phone', v_profile.phone,
      'avatar_url', v_profile.avatar_url,
      'bio', v_profile.bio,
      'city', v_profile.city,
      'area', v_profile.area,
      'role', v_profile.role,
      'account_status', v_profile.account_status,
      'is_active', v_profile.is_active,
      'preferred_locale', v_profile.preferred_locale,
      'is_phone_visible', v_profile.is_phone_visible,
      'is_email_visible', v_profile.is_email_visible,
      'email_confirmed_at', v_profile.email_confirmed_at,
      'last_sign_in_at', v_profile.last_sign_in_at,
      'created_at', v_profile.created_at,
      'updated_at', v_profile.updated_at,
      'suspended_at', v_profile.suspended_at,
      'suspended_by', v_profile.suspended_by,
      'suspended_by_name', v_profile.suspended_by_name,
      'suspension_reason', v_profile.suspension_reason
    ),
    'provider_profile', v_provider,
    'activity_summary', jsonb_build_object(
      'requests_as_customer_count', v_requests_customer,
      'reviews_written_count', v_reviews_written,
      'services_count', v_services_count,
      'requests_as_provider_count', v_requests_provider
    ),
    'audit_logs', v_audit_logs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_user_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_user_detail(uuid) TO authenticated;

-- 9c. Atomically suspend or reactivate an account and record an immutable audit log entry
CREATE OR REPLACE FUNCTION public.admin_set_user_account_status(
  p_target_user_id uuid,
  p_new_status text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_admin_name text;
  v_admin_email text;
  v_previous_status text;
  v_target_role text;
  v_clean_reason text;
  v_action_type text;
  v_updated_profile record;
  v_audit_row record;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Unauthorized: administrator privileges required.';
  END IF;

  IF p_new_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'Validation error: invalid account status "%".', p_new_status;
  END IF;

  IF p_target_user_id = v_admin_id AND p_new_status = 'suspended' THEN
    RAISE EXCEPTION 'Validation error: administrators cannot suspend their own account.';
  END IF;

  v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'Validation error: suspension reason cannot exceed 500 characters.';
  END IF;

  SELECT p.account_status, p.role::text
  INTO v_previous_status, v_target_role
  FROM public.profiles p
  WHERE p.id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not found: target user account does not exist.';
  END IF;

  IF v_previous_status = p_new_status THEN
    RAISE EXCEPTION 'No status change: account is already %.', p_new_status;
  END IF;

  v_action_type := CASE
    WHEN p_new_status = 'suspended' THEN 'suspend_user'
    ELSE 'reactivate_user'
  END;

  UPDATE public.profiles
  SET
    account_status = p_new_status,
    is_active = (p_new_status = 'active'),
    suspended_at = CASE WHEN p_new_status = 'suspended' THEN timezone('utc', now()) ELSE NULL END,
    suspended_by = CASE WHEN p_new_status = 'suspended' THEN v_admin_id ELSE NULL END,
    suspension_reason = CASE WHEN p_new_status = 'suspended' THEN v_clean_reason ELSE NULL END
  WHERE id = p_target_user_id
  RETURNING id, account_status, is_active, suspended_at, suspension_reason
  INTO v_updated_profile;

  INSERT INTO public.admin_audit_logs (
    admin_id,
    target_user_id,
    action_type,
    previous_status,
    new_status,
    reason
  ) VALUES (
    v_admin_id,
    p_target_user_id,
    v_action_type,
    v_previous_status,
    p_new_status,
    v_clean_reason
  )
  RETURNING id, admin_id, target_user_id, action_type, previous_status, new_status, reason, created_at
  INTO v_audit_row;

  SELECT p.full_name, COALESCE(p.email, au.email)
  INTO v_admin_name, v_admin_email
  FROM public.profiles p
  LEFT JOIN auth.users au ON au.id = p.id
  WHERE p.id = v_admin_id;

  RETURN jsonb_build_object(
    'target_user_id', v_updated_profile.id,
    'account_status', v_updated_profile.account_status,
    'is_active', v_updated_profile.is_active,
    'suspended_at', v_updated_profile.suspended_at,
    'suspension_reason', v_updated_profile.suspension_reason,
    'audit_log', jsonb_build_object(
      'id', v_audit_row.id,
      'admin_id', v_audit_row.admin_id,
      'admin_name', v_admin_name,
      'admin_email', v_admin_email,
      'target_user_id', v_audit_row.target_user_id,
      'action_type', v_audit_row.action_type,
      'previous_status', v_audit_row.previous_status,
      'new_status', v_audit_row.new_status,
      'reason', v_audit_row.reason,
      'created_at', v_audit_row.created_at
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_user_account_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_account_status(uuid, text, text) TO authenticated;

COMMIT;
