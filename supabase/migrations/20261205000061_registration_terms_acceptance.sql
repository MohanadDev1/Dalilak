-- ============================================================================
-- Migration 061: Registration Terms of Service & Service Policy Acceptance
-- ============================================================================
-- Minimal, non-breaking persistence for mandatory registration consent:
--   1. Adds nullable consent columns to `public.profiles` (existing accounts
--      remain completely unaffected with NULL values).
--   2. Enforces consistency via a lightweight CHECK constraint.
--   3. Updates `public.handle_new_auth_user()` so server-recorded consent
--      metadata from `registerAction` is persisted atomically on signup.
--   4. Hardens `public.protect_profile_privileged_columns()` so authenticated
--      clients cannot alter or erase consent timestamps/versions directly.
-- ============================================================================

BEGIN;

-- 1. Minimal nullable consent columns on `public.profiles` (instant metadata-only DDL)
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS terms_version text NULL,
  ADD COLUMN IF NOT EXISTS service_policy_version text NULL;

-- 2. Data integrity constraint (allows NULLs for pre-existing registered accounts)
ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS chk_profiles_registration_terms_consistency;

ALTER TABLE public.profiles
  ADD CONSTRAINT chk_profiles_registration_terms_consistency CHECK (
    (
      terms_accepted_at IS NULL
      AND terms_version IS NULL
      AND service_policy_version IS NULL
    )
    OR (
      terms_accepted_at IS NOT NULL
      AND terms_version IS NOT NULL
      AND char_length(btrim(terms_version)) BETWEEN 1 AND 64
      AND service_policy_version IS NOT NULL
      AND char_length(btrim(service_policy_version)) BETWEEN 1 AND 64
    )
  );

-- 3. Persist server-verified registration consent atomically inside `handle_new_auth_user()`
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_full_name text;
  v_locale text;
  v_email text;
  v_terms_accepted_at timestamptz := NULL;
  v_terms_version text := NULL;
  v_service_policy_version text := NULL;
  v_raw_terms_at text;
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

  v_raw_terms_at := NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'terms_accepted_at', '')), '');
  v_terms_version := left(NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'terms_version', '')), ''), 64);
  v_service_policy_version := left(NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'service_policy_version', '')), ''), 64);

  IF v_raw_terms_at IS NOT NULL
     AND v_terms_version IS NOT NULL
     AND v_service_policy_version IS NOT NULL THEN
    BEGIN
      v_terms_accepted_at := v_raw_terms_at::timestamptz;
    EXCEPTION
      WHEN others THEN
        v_terms_accepted_at := NULL;
        v_terms_version := NULL;
        v_service_policy_version := NULL;
    END;
  ELSE
    v_terms_accepted_at := NULL;
    v_terms_version := NULL;
    v_service_policy_version := NULL;
  END IF;

  INSERT INTO public.profiles (
    id,
    full_name,
    email,
    avatar_url,
    preferred_locale,
    is_active,
    account_status,
    terms_accepted_at,
    terms_version,
    service_policy_version
  )
  VALUES (
    NEW.id,
    left(v_full_name, 120),
    v_email,
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'avatar_url'), ''),
    v_locale,
    true,
    'active',
    v_terms_accepted_at,
    v_terms_version,
    v_service_policy_version
  )
  ON CONFLICT (id) DO UPDATE
  SET email = COALESCE(public.profiles.email, EXCLUDED.email),
      terms_accepted_at = COALESCE(public.profiles.terms_accepted_at, EXCLUDED.terms_accepted_at),
      terms_version = COALESCE(public.profiles.terms_version, EXCLUDED.terms_version),
      service_policy_version = COALESCE(public.profiles.service_policy_version, EXCLUDED.service_policy_version);

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;

-- 4. Protect consent columns from unauthorized direct client UPDATE tampering
CREATE OR REPLACE FUNCTION public.protect_profile_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_target_is_admin boolean := false;
  v_target_is_super_admin boolean := false;
BEGIN
  IF v_actor_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- 0. Registration legal consent audit fields cannot be tampered with directly by clients.
  IF NEW.terms_accepted_at IS DISTINCT FROM OLD.terms_accepted_at
     OR NEW.terms_version IS DISTINCT FROM OLD.terms_version
     OR NEW.service_policy_version IS DISTINCT FROM OLD.service_policy_version THEN
    RAISE EXCEPTION 'Unauthorized: registration terms acceptance records cannot be modified directly.';
  END IF;

  -- 1. Changing `profiles.role` is strictly reserved for active super administrators.
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF NOT public.is_super_admin() THEN
      RAISE EXCEPTION 'Unauthorized: only active super administrators may change platform roles.';
    END IF;

    IF OLD.role = 'admin' AND NEW.role <> 'admin' THEN
      SELECT NOT EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = OLD.id
          AND ar.is_active = true
      ) INTO v_target_is_super_admin;

      IF COALESCE(v_target_is_super_admin, false) THEN
        IF OLD.id = v_actor_id THEN
          RAISE EXCEPTION 'Validation error: super administrators cannot demote their own platform role.';
        END IF;
        IF app_private.count_active_super_admins(OLD.id) = 0 THEN
          RAISE EXCEPTION 'Validation error: cannot demote the last active super administrator.';
        END IF;
      END IF;
    END IF;
  END IF;

  -- 2. Changing account activation / suspension columns requires `users:manage`,
  --    plus super-admin clearance when targeting an administrator account.
  IF NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.account_status IS DISTINCT FROM OLD.account_status
     OR NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
     OR NEW.suspended_by IS DISTINCT FROM OLD.suspended_by
     OR NEW.suspension_reason IS DISTINCT FROM OLD.suspension_reason THEN
    IF NOT public.has_admin_permission('users:manage') THEN
      RAISE EXCEPTION 'Unauthorized: users:manage permission required to change account status.';
    END IF;

    SELECT
      (
        OLD.role = 'admin'
        OR EXISTS (
          SELECT 1
          FROM public.admin_roles ar
          WHERE ar.user_id = OLD.id
            AND ar.is_active = true
        )
      ),
      (
        EXISTS (
          SELECT 1
          FROM public.admin_roles ar
          WHERE ar.user_id = OLD.id
            AND ar.is_active = true
            AND ar.role = 'super_admin'
        )
        OR (
          OLD.role = 'admin'
          AND NOT EXISTS (
            SELECT 1
            FROM public.admin_roles ar
            WHERE ar.user_id = OLD.id
              AND ar.is_active = true
          )
        )
      )
    INTO v_target_is_admin, v_target_is_super_admin;

    IF (NEW.is_active = false OR NEW.account_status = 'suspended') THEN
      IF OLD.id = v_actor_id THEN
        RAISE EXCEPTION 'Validation error: administrators cannot suspend their own account.';
      END IF;

      IF COALESCE(v_target_is_admin, false) AND NOT public.is_super_admin() THEN
        RAISE EXCEPTION 'Forbidden: only super administrators may suspend an administrator account.';
      END IF;

      IF COALESCE(v_target_is_super_admin, false)
         AND app_private.count_active_super_admins(OLD.id) = 0 THEN
        RAISE EXCEPTION 'Validation error: cannot suspend the last active super administrator.';
      END IF;

      IF COALESCE(v_target_is_admin, false)
         AND app_private.count_active_admins(OLD.id) = 0 THEN
        RAISE EXCEPTION 'Validation error: cannot suspend the last active administrator.';
      END IF;
    ELSIF COALESCE(v_target_is_admin, false) AND NOT public.is_super_admin() THEN
      RAISE EXCEPTION 'Forbidden: only super administrators may reactivate an administrator account.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_profile_privileged_columns() FROM PUBLIC, anon, authenticated;

COMMIT;
