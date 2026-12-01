-- ============================================================================
-- Migration: 20261201000039_admin_audit_and_atomic_categories.sql
-- Purpose:   WP-02 — Administrative Audit Infrastructure, Atomic Categories &
--            RPC Optimization:
--            1. Create immutable, multi-entity `public.admin_activity_logs`
--               audit table (entity_type, entity_id, action_type, previous_data,
--               new_data, reason, admin_id, created_at) with strict `audit:read`
--               RLS, revoked client write grants, and immutability triggers on
--               BOTH `admin_activity_logs` and legacy `admin_audit_logs`
--               (mirroring legacy user status logs seamlessly).
--            2. Attach database-level audit triggers to `public.categories` and
--               `public.subcategories` so every create, update, toggle, reorder,
--               reassign, and delete is recorded reliably.
--            3. Implement atomic transactional RPCs:
--               - `public.admin_reassign_category_services(...)`
--               - `public.admin_delete_category(...)` (now requiring
--                 reassignment whenever services, providers, OR subcategories
--                 depend on the category, with full automatic rollback on error)
--               - `public.admin_delete_subcategory(...)`
--               - `public.admin_swap_category_order(...)`
--            4. Upgrade `public.get_admin_platform_stats()` to return
--               comprehensive live metrics in a single structured query
--               (users active/suspended, providers, categories, pending
--               qualifications, pending & expired requests, pending payment
--               receipts, and 7d/30d growth counts).
--            5. Optimize `public.admin_list_users(...)` using a single CTE +
--               `count(*) OVER()` window function and include `admin_roles`
--               members under the `admin` role filter while keeping response
--               shape 100% backwards-compatible.
--            6. Upgrade `public.admin_get_user_detail(...)` to return actual
--               `admin_assignment` (role & permissions) and bounded/paginated
--               audit logs (`p_audit_limit` default 25, max 100).
--
-- Prerequisites:
--   Migration `20261201000038_admin_rbac_hardening.sql` (WP-01) MUST be applied.
-- ============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS app_private;
GRANT USAGE ON SCHEMA app_private TO authenticated, service_role;

-- ============================================================================
-- 1. Unified Immutable Administrative Audit Log (`public.admin_activity_logs`)
--    & Immutability Enforcement on Legacy `public.admin_audit_logs`
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.admin_activity_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_id uuid NOT NULL,
  entity_type text NOT NULL,
  entity_id text NOT NULL,
  action_type text NOT NULL,
  previous_data jsonb NULL,
  new_data jsonb NULL,
  reason text NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_admin_activity_logs_admin
    FOREIGN KEY (admin_id)
    REFERENCES public.profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT chk_admin_activity_logs_entity_type
    CHECK (
      entity_type IN (
        'user',
        'admin_role',
        'category',
        'subcategory',
        'provider',
        'qualification',
        'service',
        'service_request',
        'review',
        'payment_receipt',
        'platform_setting',
        'location',
        'announcement'
      )
    ),
  CONSTRAINT chk_admin_activity_logs_entity_id_nonempty
    CHECK (char_length(btrim(entity_id)) BETWEEN 1 AND 120),
  CONSTRAINT chk_admin_activity_logs_action_type_format
    CHECK (action_type ~ '^[a-z][a-z0-9_]{1,79}$'),
  CONSTRAINT chk_admin_activity_logs_reason_length
    CHECK (reason IS NULL OR char_length(btrim(reason)) <= 500)
);

COMMENT ON TABLE public.admin_activity_logs IS
  'Unified immutable audit trail of administrative mutations across all Dalilak platform entities. Append-only via trusted SECURITY DEFINER triggers/RPCs.';

CREATE INDEX IF NOT EXISTS idx_admin_activity_logs_created_at
  ON public.admin_activity_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_activity_logs_entity
  ON public.admin_activity_logs (entity_type, entity_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_activity_logs_admin_created
  ON public.admin_activity_logs (admin_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_admin_activity_logs_action_created
  ON public.admin_activity_logs (action_type, created_at DESC);

-- Prevent UPDATE or DELETE on `public.admin_activity_logs` (tamper-proof)
CREATE OR REPLACE FUNCTION public.prevent_admin_activity_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'admin_activity_logs is immutable and cannot be modified or deleted.';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_admin_activity_log_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_admin_activity_log_mutation ON public.admin_activity_logs;
CREATE TRIGGER trg_prevent_admin_activity_log_mutation
  BEFORE UPDATE OR DELETE ON public.admin_activity_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_admin_activity_log_mutation();

-- Prevent UPDATE or DELETE on legacy `public.admin_audit_logs` as well
CREATE OR REPLACE FUNCTION public.prevent_admin_audit_log_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_logs is immutable and cannot be modified or deleted.';
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_admin_audit_log_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_admin_audit_log_mutation ON public.admin_audit_logs;
CREATE TRIGGER trg_prevent_admin_audit_log_mutation
  BEFORE UPDATE OR DELETE ON public.admin_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_admin_audit_log_mutation();

-- Strict RLS & least-privilege grants on `public.admin_activity_logs`
ALTER TABLE public.admin_activity_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.admin_activity_logs FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.admin_activity_logs FROM authenticated;
GRANT SELECT ON TABLE public.admin_activity_logs TO authenticated;

DROP POLICY IF EXISTS "admin_activity_logs_select_audit_read" ON public.admin_activity_logs;
CREATE POLICY "admin_activity_logs_select_audit_read"
  ON public.admin_activity_logs
  FOR SELECT
  TO authenticated
  USING (public.has_admin_permission('audit:read'));

-- Tighten legacy `public.admin_audit_logs` SELECT policy & prevent UPDATE/DELETE grants
REVOKE UPDATE, DELETE ON TABLE public.admin_audit_logs FROM authenticated;

DROP POLICY IF EXISTS "admin_audit_logs_select_admin" ON public.admin_audit_logs;
CREATE POLICY "admin_audit_logs_select_admin"
  ON public.admin_audit_logs
  FOR SELECT
  TO authenticated
  USING (
    public.has_admin_permission('audit:read')
    OR public.has_admin_permission('users:read')
  );

-- Trusted internal helper to append an audit entry (only callable by SECURITY DEFINER
-- database functions/triggers and service_role; never directly by authenticated clients).
CREATE OR REPLACE FUNCTION app_private.record_admin_activity(
  p_admin_id uuid,
  p_entity_type text,
  p_entity_id text,
  p_action_type text,
  p_previous_data jsonb DEFAULT NULL,
  p_new_data jsonb DEFAULT NULL,
  p_reason text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_id uuid;
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  IF p_admin_id IS NULL THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.admin_activity_logs (
    admin_id,
    entity_type,
    entity_id,
    action_type,
    previous_data,
    new_data,
    reason,
    created_at
  )
  VALUES (
    p_admin_id,
    p_entity_type,
    p_entity_id,
    p_action_type,
    p_previous_data,
    p_new_data,
    CASE WHEN v_clean_reason IS NOT NULL THEN left(v_clean_reason, 500) ELSE NULL END,
    timezone('utc', now())
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION app_private.record_admin_activity(uuid, text, text, text, jsonb, jsonb, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.record_admin_activity(uuid, text, text, text, jsonb, jsonb, text)
  TO service_role;

-- Mirror legacy `public.admin_audit_logs` inserts into `public.admin_activity_logs`
-- so suspend/reactivate history stays unified without breaking existing callers.
CREATE OR REPLACE FUNCTION public.mirror_admin_audit_log_to_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  PERFORM app_private.record_admin_activity(
    NEW.admin_id,
    'user',
    NEW.target_user_id::text,
    NEW.action_type,
    jsonb_build_object('account_status', NEW.previous_status),
    jsonb_build_object('account_status', NEW.new_status),
    NEW.reason
  );
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.mirror_admin_audit_log_to_activity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_mirror_admin_audit_log_to_activity ON public.admin_audit_logs;
CREATE TRIGGER trg_mirror_admin_audit_log_to_activity
  AFTER INSERT ON public.admin_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.mirror_admin_audit_log_to_activity();

-- One-time idempotent backfill of existing legacy user suspension logs
INSERT INTO public.admin_activity_logs (
  admin_id,
  entity_type,
  entity_id,
  action_type,
  previous_data,
  new_data,
  reason,
  created_at
)
SELECT
  l.admin_id,
  'user',
  l.target_user_id::text,
  l.action_type,
  jsonb_build_object('account_status', l.previous_status),
  jsonb_build_object('account_status', l.new_status),
  l.reason,
  l.created_at
FROM public.admin_audit_logs l
WHERE NOT EXISTS (
  SELECT 1
  FROM public.admin_activity_logs a
  WHERE a.entity_type = 'user'
    AND a.entity_id = l.target_user_id::text
    AND a.admin_id = l.admin_id
    AND a.action_type = l.action_type
    AND a.created_at = l.created_at
);

-- ============================================================================
-- 2. Automatic Audit Triggers for `public.categories` & `public.subcategories`
-- ============================================================================
CREATE OR REPLACE FUNCTION public.record_category_admin_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_action text;
BEGIN
  IF v_admin_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF current_setting('app.skip_category_row_audit', true) = 'true' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'category',
      NEW.id::text,
      'create_category',
      NULL,
      to_jsonb(NEW),
      NULL
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.is_active IS DISTINCT FROM NEW.is_active
       AND OLD.slug = NEW.slug
       AND OLD.name_ar = NEW.name_ar
       AND OLD.name_en = NEW.name_en
       AND OLD.description_ar IS NOT DISTINCT FROM NEW.description_ar
       AND OLD.description_en IS NOT DISTINCT FROM NEW.description_en
       AND OLD.icon_name IS NOT DISTINCT FROM NEW.icon_name
       AND OLD.sort_order = NEW.sort_order THEN
      v_action := CASE WHEN NEW.is_active THEN 'activate_category' ELSE 'deactivate_category' END;
    ELSIF OLD.sort_order IS DISTINCT FROM NEW.sort_order
       AND OLD.slug = NEW.slug
       AND OLD.name_ar = NEW.name_ar
       AND OLD.name_en = NEW.name_en
       AND OLD.is_active = NEW.is_active THEN
      v_action := 'reorder_category';
    ELSE
      v_action := 'update_category';
    END IF;

    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'category',
      NEW.id::text,
      v_action,
      to_jsonb(OLD),
      to_jsonb(NEW),
      NULL
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'category',
      OLD.id::text,
      'delete_category',
      to_jsonb(OLD),
      NULL,
      NULL
    );
    RETURN OLD;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.record_category_admin_activity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_categories_record_admin_activity ON public.categories;
CREATE TRIGGER trg_categories_record_admin_activity
  AFTER INSERT OR UPDATE OR DELETE ON public.categories
  FOR EACH ROW
  EXECUTE FUNCTION public.record_category_admin_activity();

CREATE OR REPLACE FUNCTION public.record_subcategory_admin_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_action text;
BEGIN
  IF v_admin_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF current_setting('app.skip_category_row_audit', true) = 'true' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'subcategory',
      NEW.id::text,
      'create_subcategory',
      NULL,
      to_jsonb(NEW),
      NULL
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.is_active IS DISTINCT FROM NEW.is_active
       AND OLD.category_id = NEW.category_id
       AND OLD.slug = NEW.slug
       AND OLD.name_ar = NEW.name_ar
       AND OLD.name_en = NEW.name_en
       AND OLD.description_ar IS NOT DISTINCT FROM NEW.description_ar
       AND OLD.description_en IS NOT DISTINCT FROM NEW.description_en
       AND OLD.icon_name IS NOT DISTINCT FROM NEW.icon_name
       AND OLD.sort_order = NEW.sort_order THEN
      v_action := CASE WHEN NEW.is_active THEN 'activate_subcategory' ELSE 'deactivate_subcategory' END;
    ELSE
      v_action := 'update_subcategory';
    END IF;

    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'subcategory',
      NEW.id::text,
      v_action,
      to_jsonb(OLD),
      to_jsonb(NEW),
      NULL
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'subcategory',
      OLD.id::text,
      'delete_subcategory',
      to_jsonb(OLD),
      NULL,
      NULL
    );
    RETURN OLD;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.record_subcategory_admin_activity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_subcategories_record_admin_activity ON public.subcategories;
CREATE TRIGGER trg_subcategories_record_admin_activity
  AFTER INSERT OR UPDATE OR DELETE ON public.subcategories
  FOR EACH ROW
  EXECUTE FUNCTION public.record_subcategory_admin_activity();

-- ============================================================================
-- 3. Atomic Transactional Category & Subcategory RPCs
-- ============================================================================

-- 3a. Atomically reassign all services & primary provider categories
CREATE OR REPLACE FUNCTION public.admin_reassign_category_services(
  p_source_category_id uuid,
  p_target_category_id uuid,
  p_target_subcategory_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_source public.categories%ROWTYPE;
  v_target public.categories%ROWTYPE;
  v_target_sub public.subcategories%ROWTYPE;
  v_resolved_sub_id uuid := NULL;
  v_reassigned_services integer := 0;
  v_reassigned_providers integer := 0;
  v_first_lock uuid;
  v_second_lock uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('categories:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: categories:manage permission required.';
  END IF;

  IF p_source_category_id IS NULL OR p_target_category_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: source and target category IDs are required.';
  END IF;

  IF p_source_category_id = p_target_category_id THEN
    RAISE EXCEPTION 'SAME_REASSIGN_TARGET: target category must differ from source category.';
  END IF;

  -- Lock categories in deterministic UUID order to prevent concurrent deadlocks
  v_first_lock := LEAST(p_source_category_id, p_target_category_id);
  v_second_lock := GREATEST(p_source_category_id, p_target_category_id);
  PERFORM id FROM public.categories WHERE id IN (v_first_lock, v_second_lock) ORDER BY id FOR UPDATE;

  SELECT * INTO v_source FROM public.categories WHERE id = p_source_category_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: source category does not exist.';
  END IF;

  SELECT * INTO v_target FROM public.categories WHERE id = p_target_category_id;
  IF NOT FOUND OR v_target.is_active <> true THEN
    RAISE EXCEPTION 'INVALID_REASSIGN_TARGET: target category must exist and be active.';
  END IF;

  IF p_target_subcategory_id IS NOT NULL THEN
    SELECT * INTO v_target_sub
    FROM public.subcategories
    WHERE id = p_target_subcategory_id
    FOR SHARE;

    IF NOT FOUND
       OR v_target_sub.category_id <> v_target.id
       OR v_target_sub.is_active <> true THEN
      RAISE EXCEPTION 'INVALID_REASSIGN_SUBCATEGORY_TARGET: target subcategory must be active and belong to target category.';
    END IF;
    v_resolved_sub_id := v_target_sub.id;
  END IF;

  UPDATE public.services
  SET
    category_id = v_target.id,
    subcategory_id = v_resolved_sub_id
  WHERE category_id = p_source_category_id;
  GET DIAGNOSTICS v_reassigned_services = ROW_COUNT;

  UPDATE public.provider_profiles
  SET primary_category_id = v_target.id
  WHERE primary_category_id = p_source_category_id;
  GET DIAGNOSTICS v_reassigned_providers = ROW_COUNT;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'category',
    p_source_category_id::text,
    'reassign_category_services',
    jsonb_build_object(
      'source_category_id', v_source.id,
      'source_slug', v_source.slug
    ),
    jsonb_build_object(
      'target_category_id', v_target.id,
      'target_slug', v_target.slug,
      'target_subcategory_id', v_resolved_sub_id,
      'reassigned_services_count', v_reassigned_services,
      'reassigned_providers_count', v_reassigned_providers
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'source_category_id', v_source.id,
    'source_slug', v_source.slug,
    'target_category_id', v_target.id,
    'target_slug', v_target.slug,
    'target_subcategory_id', v_resolved_sub_id,
    'reassigned_services_count', v_reassigned_services,
    'reassigned_providers_count', v_reassigned_providers
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_reassign_category_services(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reassign_category_services(uuid, uuid, uuid) TO authenticated;

-- 3b. Atomically delete a category (requiring reassignment when services, providers,
--     OR subcategories depend on it; full automatic rollback on any failure)
CREATE OR REPLACE FUNCTION public.admin_delete_category(
  p_category_id uuid,
  p_reassign_to_category_id uuid DEFAULT NULL,
  p_reassign_to_subcategory_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_source public.categories%ROWTYPE;
  v_target public.categories%ROWTYPE;
  v_target_sub public.subcategories%ROWTYPE;
  v_resolved_sub_id uuid := NULL;
  v_services_count integer := 0;
  v_providers_count integer := 0;
  v_subcategories_count integer := 0;
  v_reassigned_services integer := 0;
  v_reassigned_providers integer := 0;
  v_deleted_subcategories integer := 0;
  v_remaining_services integer := 0;
  v_target_slug text := NULL;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('categories:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: categories:manage permission required.';
  END IF;

  IF p_category_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: category_id is required.';
  END IF;

  IF p_reassign_to_subcategory_id IS NOT NULL AND p_reassign_to_category_id IS NULL THEN
    RAISE EXCEPTION 'REASSIGN_CATEGORY_REQUIRED: destination category is required when specifying a destination subcategory.';
  END IF;

  IF p_reassign_to_category_id IS NOT NULL AND p_reassign_to_category_id = p_category_id THEN
    RAISE EXCEPTION 'SAME_REASSIGN_TARGET: destination category must differ from the category being deleted.';
  END IF;

  -- Lock category row(s) in deterministic UUID order
  IF p_reassign_to_category_id IS NOT NULL THEN
    PERFORM id
    FROM public.categories
    WHERE id IN (p_category_id, p_reassign_to_category_id)
    ORDER BY id
    FOR UPDATE;
  ELSE
    PERFORM id FROM public.categories WHERE id = p_category_id FOR UPDATE;
  END IF;

  SELECT * INTO v_source FROM public.categories WHERE id = p_category_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: category does not exist.';
  END IF;

  SELECT count(*)::integer INTO v_services_count
  FROM public.services
  WHERE category_id = p_category_id;

  SELECT count(*)::integer INTO v_providers_count
  FROM public.provider_profiles
  WHERE primary_category_id = p_category_id;

  SELECT count(*)::integer INTO v_subcategories_count
  FROM public.subcategories
  WHERE category_id = p_category_id;

  -- Strictly block direct deletion whenever services, providers, OR subcategories exist
  IF (v_services_count > 0 OR v_providers_count > 0 OR v_subcategories_count > 0)
     AND p_reassign_to_category_id IS NULL THEN
    IF v_services_count > 0 THEN
      RAISE EXCEPTION 'CATEGORY_HAS_SERVICES:%', v_services_count;
    ELSIF v_providers_count > 0 THEN
      RAISE EXCEPTION 'CATEGORY_HAS_PROVIDERS:%', v_providers_count;
    ELSE
      RAISE EXCEPTION 'CATEGORY_HAS_SUBCATEGORIES:%', v_subcategories_count;
    END IF;
  END IF;

  IF p_reassign_to_category_id IS NOT NULL THEN
    SELECT * INTO v_target FROM public.categories WHERE id = p_reassign_to_category_id;
    IF NOT FOUND OR v_target.is_active <> true THEN
      RAISE EXCEPTION 'INVALID_REASSIGN_TARGET: destination category must exist and be active.';
    END IF;
    v_target_slug := v_target.slug;

    IF p_reassign_to_subcategory_id IS NOT NULL THEN
      SELECT * INTO v_target_sub
      FROM public.subcategories
      WHERE id = p_reassign_to_subcategory_id
      FOR SHARE;

      IF NOT FOUND
         OR v_target_sub.category_id <> v_target.id
         OR v_target_sub.is_active <> true THEN
        RAISE EXCEPTION 'INVALID_REASSIGN_SUBCATEGORY_TARGET: destination subcategory must be active and belong to destination category.';
      END IF;
      v_resolved_sub_id := v_target_sub.id;
    END IF;

    IF v_services_count > 0 THEN
      UPDATE public.services
      SET
        category_id = v_target.id,
        subcategory_id = v_resolved_sub_id
      WHERE category_id = p_category_id;
      GET DIAGNOSTICS v_reassigned_services = ROW_COUNT;
    END IF;

    IF v_providers_count > 0 THEN
      UPDATE public.provider_profiles
      SET primary_category_id = v_target.id
      WHERE primary_category_id = p_category_id;
      GET DIAGNOSTICS v_reassigned_providers = ROW_COUNT;
    END IF;

    -- Verify zero residual service references before deleting subcategories
    SELECT count(*)::integer INTO v_remaining_services
    FROM public.services
    WHERE category_id = p_category_id;

    IF v_remaining_services > 0 THEN
      RAISE EXCEPTION 'CATEGORY_HAS_SERVICES:%', v_remaining_services;
    END IF;
  END IF;

  -- Emit a single consolidated audit log entry for the atomic delete+reassign operation
  PERFORM set_config('app.skip_category_row_audit', 'true', true);

  IF v_subcategories_count > 0 THEN
    DELETE FROM public.subcategories
    WHERE category_id = p_category_id;
    GET DIAGNOSTICS v_deleted_subcategories = ROW_COUNT;
  END IF;

  DELETE FROM public.categories
  WHERE id = p_category_id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'category',
    p_category_id::text,
    'delete_category',
    to_jsonb(v_source),
    jsonb_build_object(
      'reassigned_to_category_id', p_reassign_to_category_id,
      'reassigned_to_subcategory_id', v_resolved_sub_id,
      'reassigned_services_count', v_reassigned_services,
      'reassigned_providers_count', v_reassigned_providers,
      'deleted_subcategories_count', v_deleted_subcategories
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'deleted_category_id', p_category_id,
    'deleted_slug', v_source.slug,
    'target_slug', v_target_slug,
    'reassigned_services_count', v_reassigned_services,
    'reassigned_providers_count', v_reassigned_providers,
    'deleted_subcategories_count', v_deleted_subcategories
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_category(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_category(uuid, uuid, uuid) TO authenticated;

-- 3c. Atomically delete a subcategory (with sibling reassignment or optional clear)
CREATE OR REPLACE FUNCTION public.admin_delete_subcategory(
  p_subcategory_id uuid,
  p_reassign_to_subcategory_id uuid DEFAULT NULL,
  p_clear_subcategory_reference boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_source public.subcategories%ROWTYPE;
  v_target public.subcategories%ROWTYPE;
  v_parent_slug text := NULL;
  v_services_count integer := 0;
  v_reassigned_services integer := 0;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('categories:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: categories:manage permission required.';
  END IF;

  IF p_subcategory_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: subcategory_id is required.';
  END IF;

  IF p_reassign_to_subcategory_id IS NOT NULL
     AND p_reassign_to_subcategory_id = p_subcategory_id THEN
    RAISE EXCEPTION 'SAME_REASSIGN_TARGET: destination subcategory must differ from source subcategory.';
  END IF;

  IF p_reassign_to_subcategory_id IS NOT NULL THEN
    PERFORM id
    FROM public.subcategories
    WHERE id IN (p_subcategory_id, p_reassign_to_subcategory_id)
    ORDER BY id
    FOR UPDATE;
  ELSE
    PERFORM id FROM public.subcategories WHERE id = p_subcategory_id FOR UPDATE;
  END IF;

  SELECT * INTO v_source FROM public.subcategories WHERE id = p_subcategory_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: subcategory does not exist.';
  END IF;

  SELECT slug INTO v_parent_slug
  FROM public.categories
  WHERE id = v_source.category_id;

  SELECT count(*)::integer INTO v_services_count
  FROM public.services
  WHERE subcategory_id = p_subcategory_id;

  IF v_services_count > 0 THEN
    IF p_reassign_to_subcategory_id IS NOT NULL THEN
      SELECT * INTO v_target
      FROM public.subcategories
      WHERE id = p_reassign_to_subcategory_id;

      IF NOT FOUND
         OR v_target.category_id <> v_source.category_id
         OR v_target.is_active <> true THEN
        RAISE EXCEPTION 'INVALID_REASSIGN_SUBCATEGORY_TARGET: target subcategory must be active and belong to the same parent category.';
      END IF;

      UPDATE public.services
      SET subcategory_id = v_target.id
      WHERE subcategory_id = p_subcategory_id;
      GET DIAGNOSTICS v_reassigned_services = ROW_COUNT;
    ELSIF COALESCE(p_clear_subcategory_reference, false) THEN
      UPDATE public.services
      SET subcategory_id = NULL
      WHERE subcategory_id = p_subcategory_id;
      GET DIAGNOSTICS v_reassigned_services = ROW_COUNT;
    ELSE
      RAISE EXCEPTION 'SUBCATEGORY_HAS_SERVICES:%', v_services_count;
    END IF;
  END IF;

  PERFORM set_config('app.skip_category_row_audit', 'true', true);

  DELETE FROM public.subcategories
  WHERE id = p_subcategory_id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'subcategory',
    p_subcategory_id::text,
    'delete_subcategory',
    to_jsonb(v_source),
    jsonb_build_object(
      'reassigned_to_subcategory_id', p_reassign_to_subcategory_id,
      'cleared_subcategory_reference', COALESCE(p_clear_subcategory_reference, false),
      'reassigned_services_count', v_reassigned_services
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'deleted_subcategory_id', p_subcategory_id,
    'parent_slug', v_parent_slug,
    'reassigned_services_count', v_reassigned_services
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_subcategory(uuid, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_subcategory(uuid, uuid, boolean) TO authenticated;

-- 3d. Atomically swap the display sort_order of two categories (for Up/Down reorder)
CREATE OR REPLACE FUNCTION public.admin_swap_category_order(
  p_first_category_id uuid,
  p_second_category_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_first public.categories%ROWTYPE;
  v_second public.categories%ROWTYPE;
  v_first_new_order integer;
  v_second_new_order integer;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('categories:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: categories:manage permission required.';
  END IF;

  IF p_first_category_id IS NULL
     OR p_second_category_id IS NULL
     OR p_first_category_id = p_second_category_id THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: two distinct category IDs are required.';
  END IF;

  PERFORM id
  FROM public.categories
  WHERE id IN (p_first_category_id, p_second_category_id)
  ORDER BY id
  FOR UPDATE;

  SELECT * INTO v_first FROM public.categories WHERE id = p_first_category_id;
  SELECT * INTO v_second FROM public.categories WHERE id = p_second_category_id;

  IF v_first.id IS NULL OR v_second.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: one or both categories do not exist.';
  END IF;

  IF v_first.sort_order = v_second.sort_order THEN
    v_first_new_order := LEAST(v_first.sort_order + 1, 9999);
    v_second_new_order := GREATEST(v_second.sort_order - 1, 0);
    IF v_first_new_order = v_second_new_order THEN
      v_first_new_order := 1;
      v_second_new_order := 0;
    END IF;
  ELSE
    v_first_new_order := v_second.sort_order;
    v_second_new_order := v_first.sort_order;
  END IF;

  PERFORM set_config('app.skip_category_row_audit', 'true', true);

  UPDATE public.categories
  SET sort_order = v_first_new_order
  WHERE id = v_first.id;

  UPDATE public.categories
  SET sort_order = v_second_new_order
  WHERE id = v_second.id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'category',
    v_first.id::text,
    'reorder_category',
    jsonb_build_object(
      'first_category_id', v_first.id,
      'first_sort_order', v_first.sort_order,
      'second_category_id', v_second.id,
      'second_sort_order', v_second.sort_order
    ),
    jsonb_build_object(
      'first_category_id', v_first.id,
      'first_sort_order', v_first_new_order,
      'second_category_id', v_second.id,
      'second_sort_order', v_second_new_order
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'first_category_id', v_first.id,
    'first_slug', v_first.slug,
    'first_sort_order', v_first_new_order,
    'second_category_id', v_second.id,
    'second_slug', v_second.slug,
    'second_sort_order', v_second_new_order
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_swap_category_order(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_swap_category_order(uuid, uuid) TO authenticated;

-- ============================================================================
-- 4. Comprehensive Platform Statistics RPC (`public.get_admin_platform_stats`)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_admin_platform_stats()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_cutoff_7d timestamptz := v_now - interval '7 days';
  v_cutoff_30d timestamptz := v_now - interval '30 days';
  v_auto_cancel_days integer := 30;
  v_expiration_cutoff timestamptz;
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Access denied: administrator privileges required.';
  END IF;

  v_auto_cancel_days := COALESCE(public.get_request_auto_cancel_days(), 30);
  v_expiration_cutoff := v_now - make_interval(days => v_auto_cancel_days);

  WITH user_stats AS (
    SELECT
      count(*)::bigint AS total_users,
      count(*) FILTER (WHERE is_active = true AND account_status = 'active')::bigint AS active_users,
      count(*) FILTER (WHERE is_active = false OR account_status = 'suspended')::bigint AS suspended_users,
      count(*) FILTER (WHERE created_at >= v_cutoff_7d)::bigint AS new_users_7d,
      count(*) FILTER (WHERE created_at >= v_cutoff_30d)::bigint AS new_users_30d
    FROM public.profiles
  ),
  provider_stats AS (
    SELECT
      count(*)::bigint AS total_providers,
      count(*) FILTER (WHERE verification_status = 'verified')::bigint AS verified_providers,
      count(*) FILTER (WHERE verification_status = 'pending')::bigint AS pending_providers,
      count(*) FILTER (WHERE created_at >= v_cutoff_7d)::bigint AS new_providers_7d,
      count(*) FILTER (WHERE created_at >= v_cutoff_30d)::bigint AS new_providers_30d
    FROM public.provider_profiles
  ),
  category_stats AS (
    SELECT
      count(*)::bigint AS total_categories,
      count(*) FILTER (WHERE is_active = true)::bigint AS active_categories
    FROM public.categories
  ),
  qualification_stats AS (
    SELECT
      count(*) FILTER (WHERE verification_status = 'pending')::bigint AS pending_qualifications
    FROM public.qualifications
  ),
  service_stats AS (
    SELECT
      count(*)::bigint AS total_services
    FROM public.services
  ),
  request_stats AS (
    SELECT
      count(*)::bigint AS total_service_requests,
      count(*) FILTER (WHERE status = 'pending')::bigint AS pending_requests,
      count(*) FILTER (WHERE status = 'pending' AND created_at <= v_expiration_cutoff)::bigint AS expired_pending_requests,
      count(*) FILTER (WHERE created_at >= v_cutoff_7d)::bigint AS new_requests_7d,
      count(*) FILTER (WHERE created_at >= v_cutoff_30d)::bigint AS new_requests_30d
    FROM public.service_requests
  ),
  review_stats AS (
    SELECT
      count(*)::bigint AS total_reviews
    FROM public.reviews
  ),
  receipt_stats AS (
    SELECT
      count(*) FILTER (WHERE status = 'pending_review')::bigint AS pending_payment_receipts
    FROM public.payment_receipts
  )
  SELECT jsonb_build_object(
    'total_users', u.total_users,
    'active_users', u.active_users,
    'suspended_users', u.suspended_users,
    'total_providers', p.total_providers,
    'verified_providers', p.verified_providers,
    'pending_providers', p.pending_providers,
    'total_categories', c.total_categories,
    'active_categories', c.active_categories,
    'pending_qualifications', q.pending_qualifications,
    'total_services', s.total_services,
    'total_service_requests', r.total_service_requests,
    'pending_requests', r.pending_requests,
    'expired_pending_requests', r.expired_pending_requests,
    'total_reviews', rv.total_reviews,
    'pending_payment_receipts', pr.pending_payment_receipts,
    'new_users_7d', u.new_users_7d,
    'new_users_30d', u.new_users_30d,
    'new_providers_7d', p.new_providers_7d,
    'new_providers_30d', p.new_providers_30d,
    'new_requests_7d', r.new_requests_7d,
    'new_requests_30d', r.new_requests_30d
  )
  INTO v_result
  FROM user_stats u
  CROSS JOIN provider_stats p
  CROSS JOIN category_stats c
  CROSS JOIN qualification_stats q
  CROSS JOIN service_stats s
  CROSS JOIN request_stats r
  CROSS JOIN review_stats rv
  CROSS JOIN receipt_stats pr;

  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION public.get_admin_platform_stats() IS
  'Returns comprehensive, live administrative metrics in a single structured query for active administrators only.';

REVOKE ALL ON FUNCTION public.get_admin_platform_stats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_platform_stats() TO authenticated;

-- ============================================================================
-- 5. Optimized `public.admin_list_users` (Window Function + `admin_roles` Filter)
-- ============================================================================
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
SET search_path = public, pg_catalog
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
  IF auth.uid() IS NULL OR NOT public.has_admin_permission('users:read') THEN
    RAISE EXCEPTION 'Unauthorized: users:read permission required.';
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

  -- Single CTE + `count(*) OVER()` eliminates duplicated CTE evaluation while
  -- handling out-of-range offsets gracefully via fallback count on the same CTE.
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
      ar.role AS admin_role,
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
        v_search IS NULL
        OR p.full_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.email, au.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.contact_email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(pp.display_name, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY created_at DESC, id DESC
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
        SELECT jsonb_agg(to_jsonb(paged) - '_total_filtered' ORDER BY paged.created_at DESC, paged.id DESC)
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

REVOKE ALL ON FUNCTION public.admin_list_users(text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_users(text, text, text, integer, integer) TO authenticated;

-- ============================================================================
-- 6. Enhanced `public.admin_get_user_detail` (Admin Role Details + Bounded Audit)
-- ============================================================================
-- Drop legacy 1-arg signature before creating backwards-compatible 3-arg version
-- with defaults so PostgREST resolves calls without overload ambiguity.
DROP FUNCTION IF EXISTS public.admin_get_user_detail(uuid);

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
  v_admin_assignment jsonb := NULL;
  v_admin_role_row record;
  v_requests_customer bigint := 0;
  v_reviews_written bigint := 0;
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

  SELECT count(*) INTO v_requests_customer
  FROM public.service_requests
  WHERE customer_id = p_target_user_id;

  SELECT count(*) INTO v_reviews_written
  FROM public.reviews
  WHERE customer_id = p_target_user_id;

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
    'activity_summary', jsonb_build_object(
      'requests_as_customer_count', v_requests_customer,
      'reviews_written_count', v_reviews_written,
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

COMMIT;
