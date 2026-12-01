-- ============================================================================
-- Migration: 20261201000045_admin_roles_and_users_upgrade.sql
-- Purpose:   WP-09 — Admin Roles Management & Users Module Upgrade:
--            1. Strict operational permission validator for `admin_roles`
--               (`app_private.normalize_admin_permissions`) preventing
--               `support_admin` escalation to `roles:manage`, `*`, or `all`.
--            2. Harden `public.guard_admin_role_assignment()` trigger to block
--               ALL self-role modifications (INSERT/UPDATE/DELETE) and prevent
--               invalid/escalated permissions at the database layer.
--            3. Super-admin-only atomic RPCs for `/admin/roles`:
--               - `public.admin_list_admin_roles()`
--               - `public.admin_search_promotable_users(text, integer)`
--               - `public.admin_assign_admin_role(uuid, text, text[], text)`
--               - `public.admin_update_admin_role(uuid, text, text[], text)`
--               - `public.admin_set_admin_role_status(uuid, boolean, text)`
--               Every mutation verifies current DB state with `FOR UPDATE`,
--               protects against self-promotion/self-revocation & last active
--               `super_admin` lockout, closes legacy `profiles.role = 'admin'`
--               fallback on deactivation, and records an immutable audit row
--               in `public.admin_activity_logs` (`entity_type = 'admin_role'`).
--            4. Upgrade `public.admin_list_users` with DB-level filters
--               (`p_account_type`, `p_verification_status`, `p_admin_role`),
--               DB-level sorting (`created_desc`, `created_asc`, `name_asc`,
--               `last_sign_in_desc`), and `last_sign_in_at` / `admin_role`
--               fields while keeping single-CTE window pagination.
--            5. Upgrade `public.admin_get_user_detail` (single-RPC, zero N+1)
--               with real `provider_qualifications` (omitting raw storage path),
--               real `recent_requests`, real `recent_reviews`, and
--               `reviews_received_count`, while keeping bounded paginated audit.
--            6. Upgrade `public.admin_set_user_account_status` to enforce a
--               mandatory suspension reason (>= 10 characters, max 500) at the
--               database layer while keeping reactivation reason optional.
--
-- Prerequisites:
--   Migrations 20261110000024 through 20261201000044 MUST already be applied.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Operational Permission Allowlist & Normalization Helper
-- ============================================================================
CREATE OR REPLACE FUNCTION app_private.normalize_admin_permissions(
  p_role text,
  p_permissions text[] DEFAULT ARRAY[]::text[]
)
RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_allowed_support_perms constant text[] := ARRAY[
    'users:read',
    'users:manage',
    'categories:read',
    'categories:manage',
    'providers:read',
    'providers:verify',
    'providers:manage',
    'services:read',
    'services:manage',
    'requests:read',
    'requests:manage',
    'reviews:read',
    'reviews:manage',
    'payments:read',
    'audit:read',
    'locations:manage',
    'settings:read',
    'settings:manage'
  ];
  v_perm text;
  v_result text[] := ARRAY[]::text[];
BEGIN
  IF p_role = 'super_admin' THEN
    RETURN ARRAY['*']::text[];
  END IF;

  IF p_role = 'admin' THEN
    RETURN ARRAY['all']::text[];
  END IF;

  IF p_role <> 'support_admin' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: unsupported administrative role "%".', COALESCE(p_role, 'null');
  END IF;

  IF p_permissions IS NOT NULL THEN
    FOREACH v_perm IN ARRAY p_permissions LOOP
      v_perm := lower(btrim(COALESCE(v_perm, '')));
      IF v_perm = '' THEN
        CONTINUE;
      END IF;

      IF v_perm IN ('roles:manage', '*', 'all') THEN
        RAISE EXCEPTION 'ESCALATION_FORBIDDEN: permission "%" cannot be granted to support_admin.', v_perm;
      END IF;

      IF NOT (v_perm = ANY(v_allowed_support_perms)) THEN
        RAISE EXCEPTION 'INVALID_PERMISSION: unrecognized operational permission "%".', v_perm;
      END IF;

      IF NOT (v_perm = ANY(v_result)) THEN
        v_result := array_append(v_result, v_perm);
      END IF;
    END LOOP;
  END IF;

  IF cardinality(v_result) = 0 THEN
    RAISE EXCEPTION 'PERMISSIONS_REQUIRED: support_admin requires at least one valid operational permission.';
  END IF;

  SELECT COALESCE(array_agg(item ORDER BY item), ARRAY[]::text[])
  INTO v_result
  FROM unnest(v_result) AS item;

  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION app_private.normalize_admin_permissions(text, text[]) IS
  'Normalizes and validates administrative permission sets per role, strictly blocking support_admin privilege escalation.';

REVOKE ALL ON FUNCTION app_private.normalize_admin_permissions(text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.normalize_admin_permissions(text, text[]) TO service_role;

-- ============================================================================
-- 2. Harden `public.guard_admin_role_assignment()` Trigger (Defense in Depth)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.guard_admin_role_assignment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_target_user_id uuid;
  v_target_was_legacy_super boolean := false;
BEGIN
  -- Background/service_role migrations (`auth.uid() IS NULL`) remain permitted.
  IF v_actor_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- Strictly restrict all admin_roles writes to active super administrators.
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: only active super administrators may assign or modify administrative roles.';
  END IF;

  v_target_user_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;

  -- Anti-escalation & self-lockout protection: no administrator may modify their own role assignment.
  IF v_target_user_id = v_actor_id THEN
    RAISE EXCEPTION 'SELF_ROLE_MODIFICATION_FORBIDDEN: administrators cannot promote, modify, or revoke their own administrative role.';
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    -- Prevent `roles:manage` or wildcard escalation inside `support_admin` rows
    IF NEW.role = 'support_admin' AND EXISTS (
      SELECT 1
      FROM unnest(COALESCE(NEW.permissions, ARRAY[]::text[])) AS perm
      WHERE lower(btrim(perm)) IN ('roles:manage', '*', 'all')
    ) THEN
      RAISE EXCEPTION 'ESCALATION_FORBIDDEN: support_admin cannot be granted roles:manage or wildcard permissions.';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.is_active = true AND NEW.role <> 'super_admin' THEN
      SELECT (p.role = 'admin' AND p.is_active = true AND p.account_status = 'active')
      INTO v_target_was_legacy_super
      FROM public.profiles p
      WHERE p.id = NEW.user_id;

      IF COALESCE(v_target_was_legacy_super, false)
         AND app_private.count_active_super_admins(NEW.user_id) = 0 THEN
        RAISE EXCEPTION 'LAST_SUPER_ADMIN_PROTECTED: cannot demote the last active super administrator.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: admin_roles.user_id cannot be reassigned to another user.';
    END IF;

    IF OLD.role = 'super_admin'
       AND OLD.is_active = true
       AND (NEW.role <> 'super_admin' OR NEW.is_active = false) THEN
      IF app_private.count_active_super_admins(OLD.user_id) = 0 THEN
        RAISE EXCEPTION 'LAST_SUPER_ADMIN_PROTECTED: cannot demote or deactivate the last active super administrator.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'super_admin' AND OLD.is_active = true THEN
      IF app_private.count_active_super_admins(OLD.user_id) = 0 THEN
        RAISE EXCEPTION 'LAST_SUPER_ADMIN_PROTECTED: cannot delete the last active super administrator.';
      END IF;
    END IF;

    RETURN OLD;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.guard_admin_role_assignment() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 3. Super-Admin-Only RPCs for `/admin/roles`
-- ============================================================================

-- 3a. List all active & inactive admin assignments (including unmaterialized legacy admins)
CREATE OR REPLACE FUNCTION public.admin_list_admin_roles()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_items jsonb := '[]'::jsonb;
  v_active_super_admins bigint := 0;
  v_total_count bigint := 0;
  v_active_count bigint := 0;
  v_inactive_count bigint := 0;
  v_super_admin_count bigint := 0;
  v_admin_count bigint := 0;
  v_support_admin_count bigint := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: super_admin privileges required.';
  END IF;

  v_active_super_admins := app_private.count_active_super_admins(NULL);

  WITH combined_roles AS (
    -- Explicit `public.admin_roles` records (active & disabled)
    SELECT
      ar.id AS id,
      ar.user_id AS user_id,
      p.full_name AS full_name,
      COALESCE(p.email, au.email) AS email,
      p.avatar_url AS avatar_url,
      p.account_status AS account_status,
      p.is_active AS profile_is_active,
      ar.role AS role,
      COALESCE(ar.permissions, ARRAY[]::text[]) AS permissions,
      ar.is_active AS is_active,
      (
        ar.is_active = true
        AND ar.role = 'super_admin'
        AND p.is_active = true
        AND p.account_status = 'active'
      ) AS is_super_admin,
      false AS is_legacy_profile_admin,
      ar.notes AS notes,
      ar.assigned_by AS assigned_by,
      ab.full_name AS assigned_by_name,
      au.last_sign_in_at AS last_sign_in_at,
      ar.created_at AS created_at,
      ar.updated_at AS updated_at,
      CASE ar.role
        WHEN 'super_admin' THEN 3
        WHEN 'admin' THEN 2
        WHEN 'support_admin' THEN 1
        ELSE 0
      END AS role_rank
    FROM public.admin_roles ar
    INNER JOIN public.profiles p ON p.id = ar.user_id
    LEFT JOIN auth.users au ON au.id = p.id
    LEFT JOIN public.profiles ab ON ab.id = ar.assigned_by

    UNION ALL

    -- Legacy profile-only admins (`profiles.role = 'admin'` without an `admin_roles` row)
    SELECT
      NULL::uuid AS id,
      p.id AS user_id,
      p.full_name AS full_name,
      COALESCE(p.email, au.email) AS email,
      p.avatar_url AS avatar_url,
      p.account_status AS account_status,
      p.is_active AS profile_is_active,
      'admin'::text AS role,
      ARRAY['all']::text[] AS permissions,
      (p.is_active = true AND p.account_status = 'active') AS is_active,
      (p.is_active = true AND p.account_status = 'active') AS is_super_admin,
      true AS is_legacy_profile_admin,
      NULL::text AS notes,
      NULL::uuid AS assigned_by,
      NULL::text AS assigned_by_name,
      au.last_sign_in_at AS last_sign_in_at,
      p.created_at AS created_at,
      p.updated_at AS updated_at,
      3 AS role_rank
    FROM public.profiles p
    LEFT JOIN auth.users au ON au.id = p.id
    WHERE p.role = 'admin'
      AND NOT EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = p.id
      )
  )
  SELECT
    count(*)::bigint,
    count(*) FILTER (WHERE is_active = true)::bigint,
    count(*) FILTER (WHERE is_active = false)::bigint,
    count(*) FILTER (WHERE is_active = true AND (role = 'super_admin' OR is_legacy_profile_admin = true))::bigint,
    count(*) FILTER (WHERE is_active = true AND role = 'admin' AND is_legacy_profile_admin = false)::bigint,
    count(*) FILTER (WHERE is_active = true AND role = 'support_admin')::bigint,
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', cr.id,
          'user_id', cr.user_id,
          'full_name', cr.full_name,
          'email', cr.email,
          'avatar_url', cr.avatar_url,
          'account_status', cr.account_status,
          'profile_is_active', cr.profile_is_active,
          'role', cr.role,
          'permissions', cr.permissions,
          'is_active', cr.is_active,
          'is_super_admin', cr.is_super_admin,
          'is_legacy_profile_admin', cr.is_legacy_profile_admin,
          'notes', cr.notes,
          'assigned_by', cr.assigned_by,
          'assigned_by_name', cr.assigned_by_name,
          'last_sign_in_at', cr.last_sign_in_at,
          'created_at', cr.created_at,
          'updated_at', cr.updated_at
        )
        ORDER BY cr.is_active DESC, cr.role_rank DESC, cr.updated_at DESC, cr.user_id ASC
      ),
      '[]'::jsonb
    )
  INTO
    v_total_count,
    v_active_count,
    v_inactive_count,
    v_super_admin_count,
    v_admin_count,
    v_support_admin_count,
    v_items
  FROM combined_roles cr;

  RETURN jsonb_build_object(
    'items', v_items,
    'summary', jsonb_build_object(
      'total_count', v_total_count,
      'active_count', v_active_count,
      'inactive_count', v_inactive_count,
      'super_admin_count', v_super_admin_count,
      'admin_count', v_admin_count,
      'support_admin_count', v_support_admin_count,
      'active_super_admin_count', v_active_super_admins
    )
  );
END;
$$;

COMMENT ON FUNCTION public.admin_list_admin_roles() IS
  'Super-admin-only RPC returning all active and inactive administrative role assignments alongside live summary counts.';

REVOKE ALL ON FUNCTION public.admin_list_admin_roles() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_admin_roles() TO authenticated;

-- 3b. Search real existing Auth+Profile users eligible for admin promotion
CREATE OR REPLACE FUNCTION public.admin_search_promotable_users(
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 15
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_search text;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 15), 1), 25);
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: super_admin privileges required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;

  WITH candidates AS (
    SELECT
      p.id,
      p.full_name,
      COALESCE(p.email, au.email) AS email,
      p.avatar_url,
      p.account_status,
      p.is_active AS profile_is_active,
      p.role::text AS profile_role,
      ar.role AS existing_admin_role,
      ar.is_active AS existing_admin_active,
      (
        (ar.id IS NOT NULL AND ar.is_active = true)
        OR (ar.id IS NULL AND p.role = 'admin')
      ) AS is_currently_active_admin,
      p.created_at
    FROM public.profiles p
    INNER JOIN auth.users au ON au.id = p.id
    LEFT JOIN public.admin_roles ar ON ar.user_id = p.id
    WHERE p.id <> v_admin_id
      AND (
        v_search IS NULL
        OR p.full_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.email, au.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.contact_email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
    ORDER BY
      (p.is_active = true AND p.account_status = 'active') DESC,
      ((ar.id IS NOT NULL AND ar.is_active = true) OR (ar.id IS NULL AND p.role = 'admin')) ASC,
      p.created_at DESC
    LIMIT v_limit
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'user_id', c.id,
        'full_name', c.full_name,
        'email', c.email,
        'avatar_url', c.avatar_url,
        'account_status', c.account_status,
        'profile_is_active', c.profile_is_active,
        'profile_role', c.profile_role,
        'existing_admin_role', c.existing_admin_role,
        'existing_admin_active', c.existing_admin_active,
        'is_currently_active_admin', c.is_currently_active_admin,
        'created_at', c.created_at
      )
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM candidates c;

  RETURN jsonb_build_object('items', v_items);
END;
$$;

COMMENT ON FUNCTION public.admin_search_promotable_users(text, integer) IS
  'Super-admin-only search over real existing Supabase Auth users with profiles for administrative role assignment.';

REVOKE ALL ON FUNCTION public.admin_search_promotable_users(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_search_promotable_users(text, integer) TO authenticated;

-- 3c. Atomically promote an existing active user to an administrative role
CREATE OR REPLACE FUNCTION public.admin_assign_admin_role(
  p_target_user_id uuid,
  p_role text,
  p_permissions text[] DEFAULT ARRAY[]::text[],
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_clean_role text := lower(btrim(COALESCE(p_role, '')));
  v_clean_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_normalized_perms text[];
  v_profile record;
  v_existing public.admin_roles%ROWTYPE;
  v_has_existing boolean := false;
  v_saved public.admin_roles%ROWTYPE;
  v_prev_snapshot jsonb := NULL;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: super_admin privileges required.';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target_user_id is required.';
  END IF;

  IF p_target_user_id = v_admin_id THEN
    RAISE EXCEPTION 'SELF_ROLE_MODIFICATION_FORBIDDEN: administrators cannot promote or modify their own role.';
  END IF;

  IF v_clean_role NOT IN ('super_admin', 'admin', 'support_admin') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: invalid administrative role "%".', v_clean_role;
  END IF;

  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: assignment notes cannot exceed 500 characters.';
  END IF;

  v_normalized_perms := app_private.normalize_admin_permissions(v_clean_role, p_permissions);

  -- Lock target profile and strictly verify real Auth user existence
  SELECT
    p.id,
    p.full_name,
    COALESCE(p.email, au.email) AS email,
    p.role::text AS profile_role,
    p.is_active,
    p.account_status
  INTO v_profile
  FROM public.profiles p
  INNER JOIN auth.users au ON au.id = p.id
  WHERE p.id = p_target_user_id
  FOR UPDATE OF p;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND: target user does not exist in authentication records.';
  END IF;

  IF v_profile.is_active <> true OR v_profile.account_status <> 'active' THEN
    RAISE EXCEPTION 'TARGET_ACCOUNT_INACTIVE: cannot grant an administrative role to a suspended or inactive account.';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.admin_roles ar
  WHERE ar.user_id = p_target_user_id
  FOR UPDATE;

  v_has_existing := FOUND;

  IF v_has_existing AND v_existing.is_active = true THEN
    RAISE EXCEPTION 'ALREADY_ASSIGNED: target user already holds an active administrative role.';
  END IF;

  IF NOT v_has_existing AND v_profile.profile_role = 'admin' THEN
    RAISE EXCEPTION 'ALREADY_ASSIGNED: target user already holds a legacy administrative role.';
  END IF;

  IF v_has_existing THEN
    v_prev_snapshot := jsonb_build_object(
      'id', v_existing.id,
      'user_id', v_existing.user_id,
      'role', v_existing.role,
      'permissions', v_existing.permissions,
      'is_active', v_existing.is_active,
      'notes', v_existing.notes
    );

    UPDATE public.admin_roles
    SET
      role = v_clean_role,
      permissions = v_normalized_perms,
      is_active = true,
      notes = v_clean_notes,
      assigned_by = v_admin_id
    WHERE id = v_existing.id
    RETURNING * INTO v_saved;
  ELSE
    INSERT INTO public.admin_roles (
      user_id,
      role,
      permissions,
      is_active,
      notes,
      assigned_by
    ) VALUES (
      p_target_user_id,
      v_clean_role,
      v_normalized_perms,
      true,
      v_clean_notes,
      v_admin_id
    )
    RETURNING * INTO v_saved;
  END IF;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'admin_role',
    p_target_user_id::text,
    'assign_admin_role',
    v_prev_snapshot,
    jsonb_build_object(
      'id', v_saved.id,
      'user_id', v_saved.user_id,
      'target_email', v_profile.email,
      'target_name', v_profile.full_name,
      'role', v_saved.role,
      'permissions', v_saved.permissions,
      'is_active', v_saved.is_active,
      'notes', v_saved.notes
    ),
    v_clean_notes
  );

  RETURN jsonb_build_object(
    'id', v_saved.id,
    'user_id', v_saved.user_id,
    'role', v_saved.role,
    'permissions', v_saved.permissions,
    'is_active', v_saved.is_active,
    'notes', v_saved.notes,
    'assigned_by', v_saved.assigned_by,
    'created_at', v_saved.created_at,
    'updated_at', v_saved.updated_at
  );
END;
$$;

COMMENT ON FUNCTION public.admin_assign_admin_role(uuid, text, text[], text) IS
  'Super-admin-only atomic RPC to promote an existing active Auth user to an administrative role with full audit logging.';

REVOKE ALL ON FUNCTION public.admin_assign_admin_role(uuid, text, text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_assign_admin_role(uuid, text, text[], text) TO authenticated;

-- 3d. Atomically update an existing administrator's role, permissions, or notes
CREATE OR REPLACE FUNCTION public.admin_update_admin_role(
  p_target_user_id uuid,
  p_role text,
  p_permissions text[] DEFAULT ARRAY[]::text[],
  p_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_clean_role text := lower(btrim(COALESCE(p_role, '')));
  v_clean_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_normalized_perms text[];
  v_profile record;
  v_existing public.admin_roles%ROWTYPE;
  v_has_existing boolean := false;
  v_was_active_super boolean := false;
  v_saved public.admin_roles%ROWTYPE;
  v_prev_snapshot jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: super_admin privileges required.';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target_user_id is required.';
  END IF;

  IF p_target_user_id = v_admin_id THEN
    RAISE EXCEPTION 'SELF_ROLE_MODIFICATION_FORBIDDEN: administrators cannot modify their own administrative role.';
  END IF;

  IF v_clean_role NOT IN ('super_admin', 'admin', 'support_admin') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: invalid administrative role "%".', v_clean_role;
  END IF;

  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: assignment notes cannot exceed 500 characters.';
  END IF;

  v_normalized_perms := app_private.normalize_admin_permissions(v_clean_role, p_permissions);

  SELECT
    p.id,
    p.full_name,
    COALESCE(p.email, au.email) AS email,
    p.role::text AS profile_role,
    p.is_active,
    p.account_status
  INTO v_profile
  FROM public.profiles p
  LEFT JOIN auth.users au ON au.id = p.id
  WHERE p.id = p_target_user_id
  FOR UPDATE OF p;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND: target user does not exist.';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.admin_roles ar
  WHERE ar.user_id = p_target_user_id
  FOR UPDATE;

  v_has_existing := FOUND;

  IF NOT v_has_existing AND v_profile.profile_role <> 'admin' THEN
    RAISE EXCEPTION 'NOT_FOUND: target user has no administrative role assignment.';
  END IF;

  v_was_active_super := (
    (v_has_existing AND v_existing.is_active = true AND v_existing.role = 'super_admin')
    OR (
      NOT v_has_existing
      AND v_profile.profile_role = 'admin'
      AND v_profile.is_active = true
      AND v_profile.account_status = 'active'
    )
  );

  IF v_was_active_super
     AND v_clean_role <> 'super_admin'
     AND app_private.count_active_super_admins(p_target_user_id) = 0 THEN
    RAISE EXCEPTION 'LAST_SUPER_ADMIN_PROTECTED: cannot demote the last active super administrator.';
  END IF;

  IF v_has_existing THEN
    v_prev_snapshot := jsonb_build_object(
      'id', v_existing.id,
      'user_id', v_existing.user_id,
      'role', v_existing.role,
      'permissions', v_existing.permissions,
      'is_active', v_existing.is_active,
      'notes', v_existing.notes
    );

    UPDATE public.admin_roles
    SET
      role = v_clean_role,
      permissions = v_normalized_perms,
      notes = v_clean_notes,
      assigned_by = v_admin_id
    WHERE id = v_existing.id
    RETURNING * INTO v_saved;
  ELSE
    -- Materialize legacy profile admin into explicit `public.admin_roles` row
    v_prev_snapshot := jsonb_build_object(
      'user_id', p_target_user_id,
      'role', 'admin',
      'permissions', ARRAY['all']::text[],
      'is_active', (v_profile.is_active = true AND v_profile.account_status = 'active'),
      'is_legacy_profile_admin', true
    );

    INSERT INTO public.admin_roles (
      user_id,
      role,
      permissions,
      is_active,
      notes,
      assigned_by
    ) VALUES (
      p_target_user_id,
      v_clean_role,
      v_normalized_perms,
      (v_profile.is_active = true AND v_profile.account_status = 'active'),
      v_clean_notes,
      v_admin_id
    )
    RETURNING * INTO v_saved;
  END IF;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'admin_role',
    p_target_user_id::text,
    'update_admin_role',
    v_prev_snapshot,
    jsonb_build_object(
      'id', v_saved.id,
      'user_id', v_saved.user_id,
      'target_email', v_profile.email,
      'target_name', v_profile.full_name,
      'role', v_saved.role,
      'permissions', v_saved.permissions,
      'is_active', v_saved.is_active,
      'notes', v_saved.notes
    ),
    v_clean_notes
  );

  RETURN jsonb_build_object(
    'id', v_saved.id,
    'user_id', v_saved.user_id,
    'role', v_saved.role,
    'permissions', v_saved.permissions,
    'is_active', v_saved.is_active,
    'notes', v_saved.notes,
    'assigned_by', v_saved.assigned_by,
    'created_at', v_saved.created_at,
    'updated_at', v_saved.updated_at
  );
END;
$$;

COMMENT ON FUNCTION public.admin_update_admin_role(uuid, text, text[], text) IS
  'Super-admin-only atomic RPC to update an administrator role, operational permissions, or assignment notes.';

REVOKE ALL ON FUNCTION public.admin_update_admin_role(uuid, text, text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_admin_role(uuid, text, text[], text) TO authenticated;

-- 3e. Atomically deactivate (revoke) or reactivate an administrative role assignment
CREATE OR REPLACE FUNCTION public.admin_set_admin_role_status(
  p_target_user_id uuid,
  p_is_active boolean,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_profile record;
  v_existing public.admin_roles%ROWTYPE;
  v_has_existing boolean := false;
  v_was_active_super boolean := false;
  v_saved public.admin_roles%ROWTYPE;
  v_prev_snapshot jsonb;
  v_action_type text;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: super_admin privileges required.';
  END IF;

  IF p_target_user_id IS NULL OR p_is_active IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target_user_id and is_active are required.';
  END IF;

  IF p_target_user_id = v_admin_id THEN
    RAISE EXCEPTION 'SELF_ROLE_MODIFICATION_FORBIDDEN: administrators cannot revoke or modify their own administrative role.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT
    p.id,
    p.full_name,
    COALESCE(p.email, au.email) AS email,
    p.role::text AS profile_role,
    p.is_active,
    p.account_status
  INTO v_profile
  FROM public.profiles p
  LEFT JOIN auth.users au ON au.id = p.id
  WHERE p.id = p_target_user_id
  FOR UPDATE OF p;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND: target user does not exist.';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.admin_roles ar
  WHERE ar.user_id = p_target_user_id
  FOR UPDATE;

  v_has_existing := FOUND;

  IF NOT v_has_existing AND v_profile.profile_role <> 'admin' THEN
    RAISE EXCEPTION 'NOT_FOUND: target user has no administrative role assignment.';
  END IF;

  IF p_is_active = false THEN
    IF v_has_existing AND v_existing.is_active = false AND v_profile.profile_role <> 'admin' THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: administrative role is already inactive.';
    END IF;

    v_was_active_super := (
      (v_has_existing AND v_existing.is_active = true AND v_existing.role = 'super_admin')
      OR (
        (NOT v_has_existing OR v_existing.is_active = false)
        AND v_profile.profile_role = 'admin'
        AND v_profile.is_active = true
        AND v_profile.account_status = 'active'
      )
    );

    IF v_was_active_super
       AND app_private.count_active_super_admins(p_target_user_id) = 0 THEN
      RAISE EXCEPTION 'LAST_SUPER_ADMIN_PROTECTED: cannot deactivate the last active super administrator.';
    END IF;

    IF v_has_existing THEN
      v_prev_snapshot := jsonb_build_object(
        'id', v_existing.id,
        'user_id', v_existing.user_id,
        'role', v_existing.role,
        'permissions', v_existing.permissions,
        'is_active', v_existing.is_active,
        'profile_role', v_profile.profile_role
      );

      UPDATE public.admin_roles
      SET
        is_active = false,
        assigned_by = v_admin_id
      WHERE id = v_existing.id
      RETURNING * INTO v_saved;
    ELSE
      v_prev_snapshot := jsonb_build_object(
        'user_id', p_target_user_id,
        'role', 'admin',
        'permissions', ARRAY['all']::text[],
        'is_active', true,
        'is_legacy_profile_admin', true,
        'profile_role', v_profile.profile_role
      );

      INSERT INTO public.admin_roles (
        user_id,
        role,
        permissions,
        is_active,
        notes,
        assigned_by
      ) VALUES (
        p_target_user_id,
        'super_admin',
        ARRAY['*']::text[],
        false,
        v_clean_reason,
        v_admin_id
      )
      RETURNING * INTO v_saved;
    END IF;

    -- Close legacy `profiles.role = 'admin'` fallback atomically so deactivated
    -- admins can never retain residual privileges.
    IF v_profile.profile_role = 'admin' THEN
      UPDATE public.profiles
      SET role = 'user'
      WHERE id = p_target_user_id;
    END IF;

    v_action_type := 'deactivate_admin_role';
  ELSE
    -- Reactivating an inactive administrative role
    IF NOT v_has_existing THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: administrative role is already active.';
    END IF;

    IF v_existing.is_active = true THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: administrative role is already active.';
    END IF;

    IF v_profile.is_active <> true OR v_profile.account_status <> 'active' THEN
      RAISE EXCEPTION 'TARGET_ACCOUNT_INACTIVE: reactivate the user account before re-enabling administrative privileges.';
    END IF;

    v_prev_snapshot := jsonb_build_object(
      'id', v_existing.id,
      'user_id', v_existing.user_id,
      'role', v_existing.role,
      'permissions', v_existing.permissions,
      'is_active', v_existing.is_active
    );

    UPDATE public.admin_roles
    SET
      is_active = true,
      assigned_by = v_admin_id
    WHERE id = v_existing.id
    RETURNING * INTO v_saved;

    v_action_type := 'reactivate_admin_role';
  END IF;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'admin_role',
    p_target_user_id::text,
    v_action_type,
    v_prev_snapshot,
    jsonb_build_object(
      'id', v_saved.id,
      'user_id', v_saved.user_id,
      'target_email', v_profile.email,
      'target_name', v_profile.full_name,
      'role', v_saved.role,
      'permissions', v_saved.permissions,
      'is_active', v_saved.is_active,
      'notes', v_saved.notes
    ),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'id', v_saved.id,
    'user_id', v_saved.user_id,
    'role', v_saved.role,
    'permissions', v_saved.permissions,
    'is_active', v_saved.is_active,
    'notes', v_saved.notes,
    'assigned_by', v_saved.assigned_by,
    'created_at', v_saved.created_at,
    'updated_at', v_saved.updated_at
  );
END;
$$;

COMMENT ON FUNCTION public.admin_set_admin_role_status(uuid, boolean, text) IS
  'Super-admin-only atomic RPC to deactivate/revoke or reactivate an admin role assignment with last-super-admin protection and audit logging.';

REVOKE ALL ON FUNCTION public.admin_set_admin_role_status(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_admin_role_status(uuid, boolean, text) TO authenticated;

-- ============================================================================
-- 4. Upgrade `public.admin_list_users` (Filters, Sorting, Last Sign-In)
-- ============================================================================
-- Drop legacy 5-arg signature so PostgREST resolves calls without overload ambiguity.
DROP FUNCTION IF EXISTS public.admin_list_users(text, text, text, integer, integer);

CREATE OR REPLACE FUNCTION public.admin_list_users(
  p_search text DEFAULT NULL,
  p_status text DEFAULT 'all',
  p_role text DEFAULT 'all',
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0,
  p_account_type text DEFAULT 'all',
  p_verification_status text DEFAULT 'all',
  p_admin_role text DEFAULT 'all',
  p_sort_by text DEFAULT 'created_desc'
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_search text;
  v_status text;
  v_role text;
  v_account_type text;
  v_verification_status text;
  v_admin_role text;
  v_sort_by text;
  v_limit integer;
  v_offset integer;
  v_items jsonb := '[]'::jsonb;
  v_filtered_count bigint := 0;
  v_active_count bigint := 0;
  v_suspended_count bigint := 0;
  v_providers_count bigint := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_admin_permission('users:read') THEN
    RAISE EXCEPTION 'Unauthorized: users:read permission required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;

  v_status := CASE WHEN p_status IN ('all', 'active', 'suspended') THEN p_status ELSE 'all' END;
  v_role := CASE WHEN p_role IN ('all', 'user', 'moderator', 'admin') THEN p_role ELSE 'all' END;
  v_account_type := CASE WHEN p_account_type IN ('all', 'customers', 'providers') THEN p_account_type ELSE 'all' END;
  v_verification_status := CASE
    WHEN p_verification_status IN ('all', 'pending', 'verified', 'unverified', 'rejected')
      THEN p_verification_status
    ELSE 'all'
  END;
  v_admin_role := CASE
    WHEN p_admin_role IN ('all', 'any_admin', 'none', 'super_admin', 'admin', 'support_admin')
      THEN p_admin_role
    ELSE 'all'
  END;
  v_sort_by := CASE
    WHEN p_sort_by IN ('created_desc', 'created_asc', 'name_asc', 'last_sign_in_desc')
      THEN p_sort_by
    ELSE 'created_desc'
  END;
  v_limit := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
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
      CASE
        WHEN p.role = 'admin' OR ar.id IS NOT NULL THEN 'admin'
        ELSE p.role::text
      END AS role,
      CASE
        WHEN ar.id IS NOT NULL THEN ar.role
        WHEN p.role = 'admin' THEN 'super_admin'
        ELSE NULL
      END AS admin_role,
      (ar.id IS NULL AND p.role = 'admin') AS is_legacy_profile_admin,
      p.account_status,
      p.is_active,
      p.city,
      p.area,
      p.preferred_locale,
      au.last_sign_in_at,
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
      END AS provider_summary,
      count(*) OVER()::bigint AS _total_filtered
    FROM public.profiles p
    LEFT JOIN auth.users au ON au.id = p.id
    LEFT JOIN public.provider_profiles pp ON pp.user_id = p.id
    LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
    WHERE
      (v_status = 'all' OR p.account_status = v_status)
      AND (
        v_role = 'all'
        OR (v_role = 'admin' AND (p.role = 'admin' OR ar.id IS NOT NULL))
        OR (v_role <> 'admin' AND p.role::text = v_role AND ar.id IS NULL)
      )
      AND (
        v_account_type = 'all'
        OR (v_account_type = 'providers' AND pp.id IS NOT NULL)
        OR (v_account_type = 'customers' AND pp.id IS NULL)
      )
      AND (
        v_verification_status = 'all'
        OR (pp.id IS NOT NULL AND pp.verification_status::text = v_verification_status)
      )
      AND (
        v_admin_role = 'all'
        OR (v_admin_role = 'any_admin' AND (ar.id IS NOT NULL OR p.role = 'admin'))
        OR (v_admin_role = 'none' AND ar.id IS NULL AND p.role <> 'admin')
        OR (
          v_admin_role = 'super_admin'
          AND (
            ar.role = 'super_admin'
            OR (ar.id IS NULL AND p.role = 'admin')
          )
        )
        OR (v_admin_role = 'admin' AND ar.role = 'admin')
        OR (v_admin_role = 'support_admin' AND ar.role = 'support_admin')
      )
      AND (
        v_search IS NULL
        OR p.full_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.email, au.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.contact_email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(pp.display_name, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
  ),
  ordered AS (
    SELECT
      f.*,
      row_number() OVER (
        ORDER BY
          CASE WHEN v_sort_by = 'created_asc' THEN f.created_at END ASC NULLS LAST,
          CASE WHEN v_sort_by = 'created_desc' THEN f.created_at END DESC NULLS LAST,
          CASE WHEN v_sort_by = 'name_asc' THEN lower(COALESCE(f.full_name, '')) END ASC NULLS LAST,
          CASE WHEN v_sort_by = 'last_sign_in_desc' THEN f.last_sign_in_at END DESC NULLS LAST,
          f.created_at DESC,
          f.id DESC
      ) AS _sort_ord
    FROM filtered f
  ),
  paged AS (
    SELECT *
    FROM ordered
    ORDER BY _sort_ord ASC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(
      (SELECT max(_total_filtered) FROM paged),
      (SELECT count(*)::bigint FROM filtered)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          to_jsonb(paged) - '_total_filtered' - '_sort_ord'
          ORDER BY paged._sort_ord ASC
        )
        FROM paged
      ),
      '[]'::jsonb
    )
  INTO v_filtered_count, v_items;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_filtered_count,
    'active_count', v_active_count,
    'suspended_count', v_suspended_count,
    'providers_count', v_providers_count
  );
END;
$$;

COMMENT ON FUNCTION public.admin_list_users(text, text, text, integer, integer, text, text, text, text) IS
  'Paginated, DB-filtered and DB-sorted admin user directory with account type, provider verification, admin role, and last sign-in metadata.';

REVOKE ALL ON FUNCTION public.admin_list_users(text, text, text, integer, integer, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users(text, text, text, integer, integer, text, text, text, text) TO authenticated;

-- ============================================================================
-- 5. Upgrade `public.admin_get_user_detail` (Qualifications + Recent Activity)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_get_user_detail(
  p_target_user_id uuid,
  p_audit_limit integer DEFAULT 25,
  p_audit_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_profile record;
  v_provider jsonb := NULL;
  v_provider_qualifications jsonb := '[]'::jsonb;
  v_recent_requests jsonb := '[]'::jsonb;
  v_recent_reviews jsonb := '[]'::jsonb;
  v_admin_assignment jsonb := NULL;
  v_admin_role_row record;
  v_requests_customer bigint := 0;
  v_reviews_written bigint := 0;
  v_reviews_received bigint := 0;
  v_services_count bigint := 0;
  v_requests_provider bigint := 0;
  v_provider_id uuid := NULL;
  v_portfolio_count bigint := 0;
  v_qualifications_count bigint := 0;
  v_audit_limit integer := LEAST(GREATEST(COALESCE(p_audit_limit, 25), 1), 100);
  v_audit_offset integer := GREATEST(COALESCE(p_audit_offset, 0), 0);
  v_audit_total bigint := 0;
  v_audit_logs jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_admin_permission('users:read') THEN
    RAISE EXCEPTION 'Unauthorized: users:read permission required.';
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

  -- Resolve actual administrative role & permissions (explicit `admin_roles` or legacy profile admin)
  SELECT
    ar.id,
    ar.role,
    ar.permissions,
    ar.is_active,
    ar.notes,
    ar.assigned_by,
    ab.full_name AS assigned_by_name,
    ar.created_at,
    ar.updated_at
  INTO v_admin_role_row
  FROM public.admin_roles ar
  LEFT JOIN public.profiles ab ON ab.id = ar.assigned_by
  WHERE ar.user_id = p_target_user_id
  ORDER BY ar.is_active DESC, ar.updated_at DESC
  LIMIT 1;

  IF v_admin_role_row.id IS NOT NULL THEN
    v_admin_assignment := jsonb_build_object(
      'role', v_admin_role_row.role,
      'permissions', COALESCE(v_admin_role_row.permissions, ARRAY[]::text[]),
      'is_active', v_admin_role_row.is_active,
      'is_super_admin', (v_admin_role_row.is_active = true AND v_admin_role_row.role = 'super_admin'),
      'is_legacy_profile_admin', false,
      'notes', v_admin_role_row.notes,
      'assigned_by', v_admin_role_row.assigned_by,
      'assigned_by_name', v_admin_role_row.assigned_by_name,
      'created_at', v_admin_role_row.created_at,
      'updated_at', v_admin_role_row.updated_at
    );
  ELSIF v_profile.role = 'admin' THEN
    v_admin_assignment := jsonb_build_object(
      'role', 'admin',
      'permissions', ARRAY['all']::text[],
      'is_active', (v_profile.is_active = true AND v_profile.account_status = 'active'),
      'is_super_admin', (v_profile.is_active = true AND v_profile.account_status = 'active'),
      'is_legacy_profile_admin', true,
      'notes', NULL,
      'assigned_by', NULL,
      'assigned_by_name', NULL,
      'created_at', v_profile.created_at,
      'updated_at', v_profile.updated_at
    );
  END IF;

  SELECT pp.id INTO v_provider_id
  FROM public.provider_profiles pp
  WHERE pp.user_id = p_target_user_id;

  IF v_provider_id IS NOT NULL THEN
    SELECT count(*) INTO v_services_count FROM public.services WHERE provider_id = v_provider_id;
    SELECT count(*) INTO v_portfolio_count FROM public.portfolio_items WHERE provider_id = v_provider_id;
    SELECT count(*) INTO v_qualifications_count FROM public.qualifications WHERE provider_id = v_provider_id;
    SELECT count(*) INTO v_requests_provider FROM public.service_requests WHERE provider_id = v_provider_id;
    SELECT count(*) INTO v_reviews_received FROM public.reviews WHERE provider_id = v_provider_id;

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

    -- Real provider qualifications list (bounded, strictly omitting raw storage paths)
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', q.id,
          'title', q.title,
          'institution_name', q.institution_name,
          'credential_type', q.credential_type::text,
          'issue_year', q.issue_year,
          'verification_status', q.verification_status::text,
          'verified_at', q.verified_at,
          'rejection_reason', q.rejection_reason,
          'has_supporting_document', (q.document_storage_path IS NOT NULL),
          'created_at', q.created_at
        )
        ORDER BY q.created_at DESC, q.id DESC
      ),
      '[]'::jsonb
    )
    INTO v_provider_qualifications
    FROM (
      SELECT
        id,
        title,
        institution_name,
        credential_type,
        issue_year,
        verification_status,
        verified_at,
        rejection_reason,
        document_storage_path,
        created_at
      FROM public.qualifications
      WHERE provider_id = v_provider_id
      ORDER BY created_at DESC, id DESC
      LIMIT 20
    ) q;
  END IF;

  SELECT count(*) INTO v_requests_customer
  FROM public.service_requests
  WHERE customer_id = p_target_user_id;

  SELECT count(*) INTO v_reviews_written
  FROM public.reviews
  WHERE customer_id = p_target_user_id;

  -- Real latest service requests linked to user (as customer or provider)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', rr.id,
        'status', rr.status,
        'role_in_request', rr.role_in_request,
        'service_id', rr.service_id,
        'service_title_ar', rr.service_title_ar,
        'service_title_en', rr.service_title_en,
        'counterpart_name', rr.counterpart_name,
        'agreed_amount', rr.agreed_amount,
        'agreed_currency', rr.agreed_currency,
        'created_at', rr.created_at
      )
      ORDER BY rr.created_at DESC, rr.id DESC
    ),
    '[]'::jsonb
  )
  INTO v_recent_requests
  FROM (
    SELECT
      sr.id,
      sr.status,
      CASE
        WHEN sr.customer_id = p_target_user_id THEN 'customer'
        ELSE 'provider'
      END AS role_in_request,
      sr.service_id,
      s.title_ar AS service_title_ar,
      s.title_en AS service_title_en,
      CASE
        WHEN sr.customer_id = p_target_user_id THEN pp_req.display_name
        ELSE cust_p.full_name
      END AS counterpart_name,
      sr.agreed_amount,
      sr.agreed_currency,
      sr.created_at
    FROM public.service_requests sr
    LEFT JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN public.provider_profiles pp_req ON pp_req.id = sr.provider_id
    LEFT JOIN public.profiles cust_p ON cust_p.id = sr.customer_id
    WHERE sr.customer_id = p_target_user_id
       OR (v_provider_id IS NOT NULL AND sr.provider_id = v_provider_id)
    ORDER BY sr.created_at DESC, sr.id DESC
    LIMIT 10
  ) rr;

  -- Real latest reviews linked to user (written as customer or received as provider)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', rv.id,
        'rating', rv.rating,
        'comment', rv.comment,
        'is_visible', rv.is_visible,
        'role_in_review', rv.role_in_review,
        'service_request_id', rv.service_request_id,
        'counterpart_name', rv.counterpart_name,
        'created_at', rv.created_at
      )
      ORDER BY rv.created_at DESC, rv.id DESC
    ),
    '[]'::jsonb
  )
  INTO v_recent_reviews
  FROM (
    SELECT
      r.id,
      r.rating,
      r.comment,
      r.is_visible,
      CASE
        WHEN r.customer_id = p_target_user_id THEN 'author'
        ELSE 'recipient'
      END AS role_in_review,
      r.service_request_id,
      CASE
        WHEN r.customer_id = p_target_user_id THEN pp_rev.display_name
        ELSE cust_rev.full_name
      END AS counterpart_name,
      r.created_at
    FROM public.reviews r
    LEFT JOIN public.provider_profiles pp_rev ON pp_rev.id = r.provider_id
    LEFT JOIN public.profiles cust_rev ON cust_rev.id = r.customer_id
    WHERE r.customer_id = p_target_user_id
       OR (v_provider_id IS NOT NULL AND r.provider_id = v_provider_id)
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT 10
  ) rv;

  -- Bounded, paginated audit logs (never unbounded)
  WITH scoped_logs AS (
    SELECT
      l.id,
      l.admin_id,
      ap.full_name AS admin_name,
      COALESCE(ap.email, aau.email) AS admin_email,
      l.target_user_id,
      l.action_type,
      l.previous_status,
      l.new_status,
      l.reason,
      l.created_at,
      count(*) OVER()::bigint AS _total_logs
    FROM public.admin_audit_logs l
    LEFT JOIN public.profiles ap ON ap.id = l.admin_id
    LEFT JOIN auth.users aau ON aau.id = l.admin_id
    WHERE l.target_user_id = p_target_user_id
  ),
  paged_logs AS (
    SELECT *
    FROM scoped_logs
    ORDER BY created_at DESC, id DESC
    LIMIT v_audit_limit
    OFFSET v_audit_offset
  )
  SELECT
    COALESCE(
      (SELECT max(_total_logs) FROM paged_logs),
      (SELECT count(*)::bigint FROM scoped_logs)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pl.id,
            'admin_id', pl.admin_id,
            'admin_name', pl.admin_name,
            'admin_email', pl.admin_email,
            'target_user_id', pl.target_user_id,
            'action_type', pl.action_type,
            'previous_status', pl.previous_status,
            'new_status', pl.new_status,
            'reason', pl.reason,
            'created_at', pl.created_at
          )
          ORDER BY pl.created_at DESC, pl.id DESC
        )
        FROM paged_logs pl
      ),
      '[]'::jsonb
    )
  INTO v_audit_total, v_audit_logs;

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
    'admin_assignment', v_admin_assignment,
    'provider_profile', v_provider,
    'provider_qualifications', v_provider_qualifications,
    'recent_requests', v_recent_requests,
    'recent_reviews', v_recent_reviews,
    'activity_summary', jsonb_build_object(
      'requests_as_customer_count', v_requests_customer,
      'reviews_written_count', v_reviews_written,
      'reviews_received_count', v_reviews_received,
      'services_count', v_services_count,
      'requests_as_provider_count', v_requests_provider
    ),
    'audit_logs', v_audit_logs,
    'audit_logs_meta', jsonb_build_object(
      'total_count', v_audit_total,
      'limit', v_audit_limit,
      'offset', v_audit_offset,
      'has_more', (v_audit_offset + v_audit_limit) < v_audit_total
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_user_detail(uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_user_detail(uuid, integer, integer) TO authenticated;

-- ============================================================================
-- 6. Upgrade `public.admin_set_user_account_status` — Mandatory Suspension Reason
-- ============================================================================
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

  -- WP-09: Mandatory suspension reason (>= 10 chars) enforced at database layer
  IF p_new_status = 'suspended' THEN
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 10 THEN
      RAISE EXCEPTION 'REASON_REQUIRED: suspension reason of at least 10 characters is required.';
    END IF;
  END IF;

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

  IF v_target_is_admin AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: only super administrators may modify the status of an administrator account.';
  END IF;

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

COMMIT;
