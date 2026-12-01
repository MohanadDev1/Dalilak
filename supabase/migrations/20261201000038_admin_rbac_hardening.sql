-- ============================================================================
-- Migration: 20261201000038_admin_rbac_hardening.sql
-- Purpose:   WP-01 — RBAC & Administrative Privilege Hardening:
--            1. Deduplicate any multi-row `public.admin_roles` assignments per
--               user (preserving highest rank & merged permissions) and enforce
--               single active/assigned role per user via `UNIQUE (user_id)` to
--               eliminate PostgREST `PGRST116` errors and ambiguity.
--            2. Introduce `public.is_super_admin()` and
--               `public.has_admin_permission(p_permission text)` with strict
--               active-profile enforcement, clear separation between
--               `super_admin`, `admin`, and `support_admin`, and legacy
--               `profiles.role = 'admin'` compatibility when no explicit
--               `admin_roles` row exists.
--            3. Harden `public.admin_roles` RLS and `guard_admin_role_assignment()`
--               so ONLY active `super_admin` users can INSERT/UPDATE/DELETE
--               roles, blocking `support_admin` self-escalation, self-demotion,
--               and removal/deactivation of the last active super administrator.
--            4. Harden `protect_profile_privileged_columns()` and
--               `admin_set_user_account_status()` so `users:manage` is enforced,
--               `support_admin` / non-super admins cannot suspend or reactivate
--               admins/super_admins, and the last active admin/super_admin
--               cannot be suspended (preserving immediate session revocation).
--            5. Narrow `categories`, `subcategories`, and `locations` admin
--               write policies from `TO public` to `TO authenticated` with
--               granular permission checks (`categories:manage`,
--               `locations:manage`) while keeping public read access intact.
--            6. Add admin moderation `UPDATE` policy and column-separation
--               trigger on `public.reviews` so `reviews:manage` holders may
--               ONLY toggle `is_visible` and can NEVER alter `rating`,
--               `comment`, `customer_id`, `provider_id`, `service_request_id`,
--               or `created_at` (and customers cannot unhide moderated reviews).
--
-- Prerequisites:
--   Migrations 20261110000024, 20261126000027, 20261127000030,
--   20261128000032, 20261128000034, 20261129000036, and 20261130000037
--   MUST already be applied.
-- ============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS app_private;
GRANT USAGE ON SCHEMA app_private TO authenticated, service_role;

-- ============================================================================
-- 1. Safely Deduplicate `public.admin_roles` & Enforce Single Role Per User
-- ============================================================================
-- Any user holding multiple rows under the legacy `UNIQUE (user_id, role)`
-- constraint is deterministically merged into a single surviving row keeping:
--   - active status if any row is active
--   - highest role rank: super_admin (3) > admin (2) > support_admin (1)
--   - union of all distinct normalized permissions from active rows
--     (or all rows if none are active)
DO $$
DECLARE
  v_dup record;
  v_keep_id uuid;
  v_merged_perms text[];
BEGIN
  FOR v_dup IN
    SELECT user_id
    FROM public.admin_roles
    GROUP BY user_id
    HAVING count(*) > 1
  LOOP
    SELECT ar.id
    INTO v_keep_id
    FROM public.admin_roles ar
    WHERE ar.user_id = v_dup.user_id
    ORDER BY
      ar.is_active DESC,
      CASE ar.role
        WHEN 'super_admin' THEN 3
        WHEN 'admin' THEN 2
        WHEN 'support_admin' THEN 1
        ELSE 0
      END DESC,
      ar.updated_at DESC,
      ar.created_at DESC,
      ar.id DESC
    LIMIT 1;

    -- Merge permissions across active rows (falling back to all rows if none active)
    SELECT COALESCE(
      ARRAY(
        SELECT DISTINCT lower(btrim(perm))
        FROM public.admin_roles ar
        CROSS JOIN LATERAL unnest(COALESCE(ar.permissions, ARRAY[]::text[])) AS perm
        WHERE ar.user_id = v_dup.user_id
          AND (
            ar.is_active = true
            OR NOT EXISTS (
              SELECT 1
              FROM public.admin_roles ar2
              WHERE ar2.user_id = v_dup.user_id
                AND ar2.is_active = true
            )
          )
          AND btrim(perm) <> ''
        ORDER BY 1
      ),
      ARRAY[]::text[]
    )
    INTO v_merged_perms;

    UPDATE public.admin_roles
    SET permissions = v_merged_perms
    WHERE id = v_keep_id;

    DELETE FROM public.admin_roles
    WHERE user_id = v_dup.user_id
      AND id <> v_keep_id;
  END LOOP;
END
$$;

ALTER TABLE public.admin_roles
  DROP CONSTRAINT IF EXISTS uq_admin_roles_user_role;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'uq_admin_roles_user_id'
      AND conrelid = 'public.admin_roles'::regclass
  ) THEN
    ALTER TABLE public.admin_roles
      ADD CONSTRAINT uq_admin_roles_user_id UNIQUE (user_id);
  END IF;
END
$$;

-- The unique constraint `uq_admin_roles_user_id` provides a unique B-tree index on `user_id`;
-- drop the now-redundant non-unique `idx_admin_roles_user_id` if present.
DROP INDEX IF EXISTS public.idx_admin_roles_user_id;

-- ============================================================================
-- 2. Internal Active Admin & Super-Admin Counters (`app_private`)
-- ============================================================================
-- Counts active super administrators across the platform:
--   1. Active profile (`is_active = true AND account_status = 'active'`) with
--      an active `admin_roles.role = 'super_admin'` row, OR
--   2. Legacy active profile with `profiles.role = 'admin'` and NO active row
--      in `public.admin_roles`.
CREATE OR REPLACE FUNCTION app_private.count_active_super_admins(
  p_exclude_user_id uuid DEFAULT NULL
)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT count(*)::bigint
  FROM public.profiles p
  WHERE p.is_active = true
    AND p.account_status = 'active'
    AND (p_exclude_user_id IS NULL OR p.id <> p_exclude_user_id)
    AND (
      EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = p.id
          AND ar.is_active = true
          AND ar.role = 'super_admin'
      )
      OR (
        p.role = 'admin'
        AND NOT EXISTS (
          SELECT 1
          FROM public.admin_roles ar
          WHERE ar.user_id = p.id
            AND ar.is_active = true
        )
      )
    );
$$;

COMMENT ON FUNCTION app_private.count_active_super_admins(uuid) IS
  'Counts active super administrators (optionally excluding one user_id) to enforce last-super-admin lockout protection.';

REVOKE ALL ON FUNCTION app_private.count_active_super_admins(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.count_active_super_admins(uuid) TO service_role;

CREATE OR REPLACE FUNCTION app_private.count_active_admins(
  p_exclude_user_id uuid DEFAULT NULL
)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT count(*)::bigint
  FROM public.profiles p
  WHERE p.is_active = true
    AND p.account_status = 'active'
    AND (p_exclude_user_id IS NULL OR p.id <> p_exclude_user_id)
    AND (
      p.role = 'admin'
      OR EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = p.id
          AND ar.is_active = true
      )
    );
$$;

COMMENT ON FUNCTION app_private.count_active_admins(uuid) IS
  'Counts active platform administrators (optionally excluding one user_id) to prevent suspending the last active administrator.';

REVOKE ALL ON FUNCTION app_private.count_active_admins(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.count_active_admins(uuid) TO service_role;

-- ============================================================================
-- 3. Public RBAC Helper Functions: `is_super_admin()` & `has_admin_permission()`
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile_role public.platform_role;
  v_is_active boolean := false;
  v_has_active_role_row boolean := false;
  v_has_super_admin_row boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT
    p.role,
    (p.is_active = true AND p.account_status = 'active')
  INTO v_profile_role, v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF NOT COALESCE(v_is_active, false) THEN
    RETURN false;
  END IF;

  SELECT
    EXISTS (
      SELECT 1
      FROM public.admin_roles ar
      WHERE ar.user_id = v_uid
        AND ar.is_active = true
    ),
    EXISTS (
      SELECT 1
      FROM public.admin_roles ar
      WHERE ar.user_id = v_uid
        AND ar.is_active = true
        AND ar.role = 'super_admin'
    )
  INTO v_has_active_role_row, v_has_super_admin_row;

  -- Explicit `admin_roles` row takes precedence:
  -- `super_admin` -> true; `admin` and `support_admin` -> false.
  IF COALESCE(v_has_active_role_row, false) THEN
    RETURN COALESCE(v_has_super_admin_row, false);
  END IF;

  -- Legacy backwards compatibility: `profiles.role = 'admin'` with no explicit
  -- active `admin_roles` row retains super-admin capability.
  RETURN v_profile_role = 'admin';
END;
$$;

COMMENT ON FUNCTION public.is_super_admin() IS
  'Returns true only when auth.uid() has an active profile and holds super_admin clearance (or legacy profiles.role = admin with no restricting admin_roles row). Never returns true for support_admin.';

REVOKE ALL ON FUNCTION public.is_super_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_super_admin() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.has_admin_permission(p_permission text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_perm text := lower(btrim(COALESCE(p_permission, '')));
  v_profile_role public.platform_role;
  v_is_active boolean := false;
  v_has_active_role_row boolean := false;
  v_has_permission boolean := false;
BEGIN
  IF v_uid IS NULL OR v_perm = '' THEN
    RETURN false;
  END IF;

  -- `roles:manage` is strictly reserved for active super administrators.
  IF v_perm = 'roles:manage' THEN
    RETURN public.is_super_admin();
  END IF;

  SELECT
    p.role,
    (p.is_active = true AND p.account_status = 'active')
  INTO v_profile_role, v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF NOT COALESCE(v_is_active, false) THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.admin_roles ar
    WHERE ar.user_id = v_uid
      AND ar.is_active = true
  ) INTO v_has_active_role_row;

  IF COALESCE(v_has_active_role_row, false) THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.admin_roles ar
      WHERE ar.user_id = v_uid
        AND ar.is_active = true
        AND (
          ar.role IN ('super_admin', 'admin')
          OR EXISTS (
            SELECT 1
            FROM unnest(COALESCE(ar.permissions, ARRAY[]::text[])) AS perm
            WHERE lower(btrim(perm)) IN ('all', '*', v_perm)
          )
        )
    ) INTO v_has_permission;

    RETURN COALESCE(v_has_permission, false);
  END IF;

  -- Legacy fallback when no explicit active `admin_roles` row exists
  RETURN v_profile_role = 'admin';
END;
$$;

COMMENT ON FUNCTION public.has_admin_permission(text) IS
  'Evaluates whether auth.uid() is an active administrator holding a specific capability (e.g. users:manage, categories:manage, reviews:manage, settings:manage, roles:manage).';

REVOKE ALL ON FUNCTION public.has_admin_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_admin_permission(text) TO authenticated, service_role;

-- Keep `public.can_manage_platform_settings()` delegated to `has_admin_permission`
-- as a single authoritative source of truth.
CREATE OR REPLACE FUNCTION public.can_manage_platform_settings()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT public.has_admin_permission('settings:manage');
$$;

REVOKE ALL ON FUNCTION public.can_manage_platform_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_platform_settings() TO authenticated, service_role;

-- ============================================================================
-- 4. Harden `public.admin_roles` RLS & Privilege-Escalation Trigger
-- ============================================================================
DROP POLICY IF EXISTS "Admins can view admin_roles" ON public.admin_roles;
DROP POLICY IF EXISTS "Admins can insert admin_roles" ON public.admin_roles;
DROP POLICY IF EXISTS "Admins can update admin_roles" ON public.admin_roles;
DROP POLICY IF EXISTS "Admins can delete admin_roles" ON public.admin_roles;

-- Active admins may inspect their own assignment; super admins may inspect all.
CREATE POLICY "Admins can view admin_roles"
  ON public.admin_roles
  FOR SELECT
  TO authenticated
  USING (
    ((select auth.uid()) = user_id AND public.is_active_admin())
    OR public.is_super_admin()
  );

-- Only active super administrators may assign, modify, or revoke admin roles.
CREATE POLICY "Admins can insert admin_roles"
  ON public.admin_roles
  FOR INSERT
  TO authenticated
  WITH CHECK (public.is_super_admin());

CREATE POLICY "Admins can update admin_roles"
  ON public.admin_roles
  FOR UPDATE
  TO authenticated
  USING (public.is_super_admin())
  WITH CHECK (public.is_super_admin());

CREATE POLICY "Admins can delete admin_roles"
  ON public.admin_roles
  FOR DELETE
  TO authenticated
  USING (public.is_super_admin());

CREATE OR REPLACE FUNCTION public.guard_admin_role_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_target_was_legacy_super boolean := false;
BEGIN
  -- Background/service_role migrations (`auth.uid() IS NULL`) remain permitted.
  IF v_actor_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- Strictly restrict all admin_roles writes to active super administrators.
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Unauthorized: only active super administrators may assign or modify administrative roles.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Inserting a non-super-admin active row for a legacy `profiles.role = 'admin'`
    -- effectively demotes that user from super_admin. Protect self & last super admin.
    IF NEW.is_active = true AND NEW.role <> 'super_admin' THEN
      SELECT (p.role = 'admin' AND p.is_active = true AND p.account_status = 'active')
      INTO v_target_was_legacy_super
      FROM public.profiles p
      WHERE p.id = NEW.user_id;

      IF COALESCE(v_target_was_legacy_super, false) THEN
        IF NEW.user_id = v_actor_id THEN
          RAISE EXCEPTION 'Validation error: super administrators cannot demote their own super administrator privileges.';
        END IF;
        IF app_private.count_active_super_admins(NEW.user_id) = 0 THEN
          RAISE EXCEPTION 'Validation error: cannot demote the last active super administrator.';
        END IF;
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Validation error: admin_roles.user_id cannot be reassigned to another user.';
    END IF;

    -- Detect demotion or deactivation of an active super_admin row
    IF OLD.role = 'super_admin'
       AND OLD.is_active = true
       AND (NEW.role <> 'super_admin' OR NEW.is_active = false) THEN
      IF OLD.user_id = v_actor_id THEN
        RAISE EXCEPTION 'Validation error: super administrators cannot demote or deactivate their own super administrator role.';
      END IF;

      IF app_private.count_active_super_admins(OLD.user_id) = 0 THEN
        RAISE EXCEPTION 'Validation error: cannot demote or deactivate the last active super administrator.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'super_admin' AND OLD.is_active = true THEN
      IF OLD.user_id = v_actor_id THEN
        RAISE EXCEPTION 'Validation error: super administrators cannot delete their own super administrator role.';
      END IF;

      IF app_private.count_active_super_admins(OLD.user_id) = 0 THEN
        RAISE EXCEPTION 'Validation error: cannot delete the last active super administrator.';
      END IF;
    END IF;

    RETURN OLD;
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

-- ============================================================================
-- 5. Harden `public.profiles` Privilege Guard & `admin_set_user_account_status`
-- ============================================================================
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

  -- 1. Changing `profiles.role` is strictly reserved for active super administrators.
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF NOT public.is_super_admin() THEN
      RAISE EXCEPTION 'Unauthorized: only active super administrators may change platform roles.';
    END IF;

    -- Prevent demoting self or last active legacy super admin via `profiles.role`
    -- (applies when the user has no explicit active `admin_roles` row)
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

-- Enforce granular permission on `profiles` UPDATE/DELETE admin policies
DROP POLICY IF EXISTS "profiles_update_own_or_admin" ON public.profiles;
CREATE POLICY "profiles_update_own_or_admin"
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING ((select auth.uid()) = id OR public.has_admin_permission('users:manage'))
  WITH CHECK ((select auth.uid()) = id OR public.has_admin_permission('users:manage'));

DROP POLICY IF EXISTS "profiles_delete_admin_only" ON public.profiles;
CREATE POLICY "profiles_delete_admin_only"
  ON public.profiles
  FOR DELETE
  TO authenticated
  USING (public.is_super_admin());

-- Enforce `users:manage` + admin hierarchy + last-admin protection inside
-- `admin_set_user_account_status` (preserving session revocation from migration 034).
CREATE OR REPLACE FUNCTION public.admin_set_user_account_status(
  p_target_user_id uuid,
  p_new_status text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_admin_name text;
  v_admin_email text;
  v_previous_status text;
  v_target_role text;
  v_target_admin_role text;
  v_target_is_admin boolean := false;
  v_target_is_super_admin boolean := false;
  v_clean_reason text;
  v_action_type text;
  v_updated_profile record;
  v_audit_row record;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('users:manage') THEN
    RAISE EXCEPTION 'Unauthorized: users:manage permission required.';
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

  -- Determine target's effective administrative rank (considering both `profiles.role` and `admin_roles`)
  SELECT ar.role
  INTO v_target_admin_role
  FROM public.admin_roles ar
  WHERE ar.user_id = p_target_user_id
    AND ar.is_active = true
  ORDER BY
    CASE ar.role
      WHEN 'super_admin' THEN 3
      WHEN 'admin' THEN 2
      WHEN 'support_admin' THEN 1
      ELSE 0
    END DESC
  LIMIT 1;

  v_target_is_admin := (v_target_role = 'admin' OR v_target_admin_role IS NOT NULL);
  v_target_is_super_admin := (
    v_target_admin_role = 'super_admin'
    OR (v_target_role = 'admin' AND v_target_admin_role IS NULL)
  );

  -- Hierarchy enforcement:
  -- Only an active `super_admin` may suspend or reactivate an administrator account
  -- (strictly prevents `support_admin` and regular `admin` from suspending admins/super_admins).
  IF v_target_is_admin AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: only super administrators may modify the status of an administrator account.';
  END IF;

  -- Lockout protection: never allow suspending the last active super_admin or last active admin.
  IF p_new_status = 'suspended' AND v_target_is_admin THEN
    IF v_target_is_super_admin
       AND app_private.count_active_super_admins(p_target_user_id) = 0 THEN
      RAISE EXCEPTION 'Validation error: cannot suspend the last active super administrator.';
    END IF;

    IF app_private.count_active_admins(p_target_user_id) = 0 THEN
      RAISE EXCEPTION 'Validation error: cannot suspend the last active administrator.';
    END IF;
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

  -- Immediately revoke all active Supabase Auth sessions & refresh tokens upon suspension
  IF p_new_status = 'suspended' THEN
    PERFORM public.revoke_user_auth_sessions(p_target_user_id);
  END IF;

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

-- ============================================================================
-- 6. Narrow `categories`, `subcategories`, and `locations` Admin Policies
--    from `TO public` to `TO authenticated` with Granular Permission Checks
--    (Public read policies `*_select_public_active_anon` & `*_or_staff` stay intact)
-- ============================================================================

-- 6a. `public.categories`
DROP POLICY IF EXISTS "categories_insert_admin_only" ON public.categories;
CREATE POLICY "categories_insert_admin_only"
  ON public.categories
  FOR INSERT
  TO authenticated
  WITH CHECK (public.has_admin_permission('categories:manage'));

DROP POLICY IF EXISTS "categories_update_admin_only" ON public.categories;
CREATE POLICY "categories_update_admin_only"
  ON public.categories
  FOR UPDATE
  TO authenticated
  USING (public.has_admin_permission('categories:manage'))
  WITH CHECK (public.has_admin_permission('categories:manage'));

DROP POLICY IF EXISTS "categories_delete_admin_only" ON public.categories;
CREATE POLICY "categories_delete_admin_only"
  ON public.categories
  FOR DELETE
  TO authenticated
  USING (public.has_admin_permission('categories:manage'));

-- 6b. `public.subcategories`
DROP POLICY IF EXISTS "subcategories_insert_admin_only" ON public.subcategories;
CREATE POLICY "subcategories_insert_admin_only"
  ON public.subcategories
  FOR INSERT
  TO authenticated
  WITH CHECK (public.has_admin_permission('categories:manage'));

DROP POLICY IF EXISTS "subcategories_update_admin_only" ON public.subcategories;
CREATE POLICY "subcategories_update_admin_only"
  ON public.subcategories
  FOR UPDATE
  TO authenticated
  USING (public.has_admin_permission('categories:manage'))
  WITH CHECK (public.has_admin_permission('categories:manage'));

DROP POLICY IF EXISTS "subcategories_delete_admin_only" ON public.subcategories;
CREATE POLICY "subcategories_delete_admin_only"
  ON public.subcategories
  FOR DELETE
  TO authenticated
  USING (public.has_admin_permission('categories:manage'));

-- 6c. `public.locations`
DROP POLICY IF EXISTS "locations_insert_admin_only" ON public.locations;
CREATE POLICY "locations_insert_admin_only"
  ON public.locations
  FOR INSERT
  TO authenticated
  WITH CHECK (public.has_admin_permission('locations:manage'));

DROP POLICY IF EXISTS "locations_update_admin_only" ON public.locations;
CREATE POLICY "locations_update_admin_only"
  ON public.locations
  FOR UPDATE
  TO authenticated
  USING (public.has_admin_permission('locations:manage'))
  WITH CHECK (public.has_admin_permission('locations:manage'));

DROP POLICY IF EXISTS "locations_delete_admin_only" ON public.locations;
CREATE POLICY "locations_delete_admin_only"
  ON public.locations
  FOR DELETE
  TO authenticated
  USING (public.has_admin_permission('locations:manage'));

-- ============================================================================
-- 7. Administrative Moderation UPDATE Policy & Column Guard on `public.reviews`
-- ============================================================================
-- Existing columns on `public.reviews`:
--   id, customer_id, provider_id, service_request_id, rating, comment,
--   is_visible, created_at, updated_at.
-- Rules enforced at DB level:
--   - Administrators holding `reviews:manage` may ONLY toggle `is_visible`
--     (and `updated_at`); they can NEVER modify `rating`, `comment`,
--     `customer_id`, `provider_id`, `service_request_id`, or `created_at`.
--   - Customers editing their own review may update `rating` and `comment`
--     but cannot toggle `is_visible` (prevents unhiding moderated reviews).
CREATE OR REPLACE FUNCTION public.guard_review_moderation_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_is_owner boolean := false;
  v_can_moderate boolean := false;
BEGIN
  IF v_actor_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_is_owner := (OLD.customer_id = v_actor_id);
  v_can_moderate := public.has_admin_permission('reviews:manage');

  IF NOT v_is_owner THEN
    IF NOT v_can_moderate THEN
      RAISE EXCEPTION 'Unauthorized: reviews:manage permission required to moderate reviews.';
    END IF;

    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
       OR NEW.service_request_id IS DISTINCT FROM OLD.service_request_id
       OR NEW.rating IS DISTINCT FROM OLD.rating
       OR NEW.comment IS DISTINCT FROM OLD.comment
       OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
      RAISE EXCEPTION 'Forbidden: administrators may only update review visibility (is_visible) and cannot alter customer rating, comment, or ownership fields.';
    END IF;

    RETURN NEW;
  END IF;

  -- Author updating their own review: block self-unhiding unless also authorized moderator
  IF NOT v_can_moderate AND NEW.is_visible IS DISTINCT FROM OLD.is_visible THEN
    RAISE EXCEPTION 'Forbidden: review authors cannot modify moderation visibility.';
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_review_moderation_columns() IS
  'Separates customer review content edits from administrative review moderation (is_visible only) on public.reviews.';

REVOKE ALL ON FUNCTION public.guard_review_moderation_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reviews_guard_moderation_columns ON public.reviews;
CREATE TRIGGER trg_reviews_guard_moderation_columns
  BEFORE UPDATE ON public.reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_review_moderation_columns();

DROP POLICY IF EXISTS "reviews_update_admin_moderation" ON public.reviews;
CREATE POLICY "reviews_update_admin_moderation"
  ON public.reviews
  FOR UPDATE
  TO authenticated
  USING (public.has_admin_permission('reviews:manage'))
  WITH CHECK (public.has_admin_permission('reviews:manage'));

DROP POLICY IF EXISTS "reviews_delete_customer_or_admin" ON public.reviews;
CREATE POLICY "reviews_delete_customer_or_admin"
  ON public.reviews
  FOR DELETE
  TO authenticated
  USING (
    customer_id = (select auth.uid())
    OR public.has_admin_permission('reviews:manage')
  );

COMMIT;
