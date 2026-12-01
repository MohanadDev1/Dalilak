-- ============================================================================
-- Migration: 20261201000046_admin_audit_locations_announcements_settings.sql
-- Purpose:   WP-10 — Audit Center, Locations Management, System Announcements
--            & Upgraded Admin Platform Settings:
--            1. Mirror `public.platform_setting_audit_logs` into unified
--               immutable `public.admin_activity_logs`, add audit triggers on
--               `public.locations`, and provide read-only filtered RPC
--               `public.admin_list_activity_logs(...)` gated by `audit:read`.
--            2. Provide `public.admin_list_locations(...)`, atomic
--               `public.admin_swap_location_order(...)`, and referential-safe
--               atomic `public.admin_delete_location(...)` (blocking deletion
--               when dependent children/profiles/providers/services exist unless
--               reassigned to a valid active target location).
--            3. Create `public.system_announcements` dispatch registry and
--               batched, deduplicated RPC `public.admin_send_system_announcement`
--               reusing existing `notifications.type = 'system_announcement'`
--               with real read-rate aggregation in `admin_list_system_announcements`.
--            4. Seed structured `platform_settings` policy keys (`request_policy`,
--               `local_payment_policy`, `operations_policy`,
--               `request_auto_cancel_last_run`) without breaking existing
--               `request_auto_cancel_days`.
--            5. Add read-only Dry-Run RPC `public.admin_preview_expired_pending_requests`,
--               advisory-locked manual execution RPC
--               `public.admin_execute_auto_cancel_expired_requests`, and
--               safe `public.admin_get_schema_health()` for System Health panel.
--
-- IMPORTANT:
-- - Does NOT activate or schedule any production cron job (`pg_cron` / Vercel Cron).
-- - Keeps `public.admin_activity_logs` strictly append-only and immutable.
-- - Reuses existing `notifications.type = 'system_announcement'` (no new type).
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Mirror `platform_setting_audit_logs` into `public.admin_activity_logs`
-- ============================================================================
CREATE OR REPLACE FUNCTION public.mirror_platform_setting_audit_to_activity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.changed_by IS NOT NULL THEN
    PERFORM app_private.record_admin_activity(
      NEW.changed_by,
      'platform_setting',
      NEW.setting_key,
      'update_platform_setting',
      NEW.previous_value,
      NEW.new_value,
      NULL
    );
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.mirror_platform_setting_audit_to_activity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_mirror_platform_setting_audit_to_activity ON public.platform_setting_audit_logs;
CREATE TRIGGER trg_mirror_platform_setting_audit_to_activity
  AFTER INSERT ON public.platform_setting_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.mirror_platform_setting_audit_to_activity();

-- One-time idempotent backfill of existing setting change logs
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
  psl.changed_by,
  'platform_setting',
  psl.setting_key,
  'update_platform_setting',
  psl.previous_value,
  psl.new_value,
  NULL,
  psl.created_at
FROM public.platform_setting_audit_logs psl
WHERE psl.changed_by IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM public.admin_activity_logs a
    WHERE a.entity_type = 'platform_setting'
      AND a.entity_id = psl.setting_key
      AND a.admin_id = psl.changed_by
      AND a.action_type = 'update_platform_setting'
      AND a.created_at = psl.created_at
  );

-- ============================================================================
-- 2. Centralized Read-Only Audit Center RPC (`public.admin_list_activity_logs`)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_list_activity_logs(
  p_admin_id uuid DEFAULT NULL,
  p_action_type text DEFAULT NULL,
  p_entity_type text DEFAULT NULL,
  p_date_from timestamptz DEFAULT NULL,
  p_date_to timestamptz DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_limit integer DEFAULT 25,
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
  v_action_type text;
  v_entity_type text;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
  v_actors jsonb := '[]'::jsonb;
  v_action_types jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_admin_permission('audit:read') THEN
    RAISE EXCEPTION 'FORBIDDEN: audit:read permission required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;

  v_action_type := NULLIF(btrim(COALESCE(p_action_type, '')), '');
  v_entity_type := NULLIF(btrim(COALESCE(p_entity_type, '')), '');

  WITH filtered AS (
    SELECT
      l.id,
      l.admin_id,
      p.full_name AS admin_name,
      COALESCE(p.email, au.email) AS admin_email,
      l.entity_type,
      l.entity_id,
      l.action_type,
      l.previous_data,
      l.new_data,
      l.reason,
      l.created_at,
      count(*) OVER()::bigint AS _total_filtered
    FROM public.admin_activity_logs l
    LEFT JOIN public.profiles p ON p.id = l.admin_id
    LEFT JOIN auth.users au ON au.id = l.admin_id
    WHERE
      (p_admin_id IS NULL OR l.admin_id = p_admin_id)
      AND (v_action_type IS NULL OR v_action_type = 'all' OR l.action_type = v_action_type)
      AND (v_entity_type IS NULL OR v_entity_type = 'all' OR l.entity_type = v_entity_type)
      AND (p_date_from IS NULL OR l.created_at >= p_date_from)
      AND (p_date_to IS NULL OR l.created_at <= p_date_to)
      AND (
        v_search IS NULL
        OR l.entity_id ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR l.action_type ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR l.entity_type ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(l.reason, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.full_name, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.email, au.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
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
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pg.id,
            'admin_id', pg.admin_id,
            'admin_name', pg.admin_name,
            'admin_email', pg.admin_email,
            'entity_type', pg.entity_type,
            'entity_id', pg.entity_id,
            'action_type', pg.action_type,
            'previous_data', pg.previous_data,
            'new_data', pg.new_data,
            'reason', pg.reason,
            'created_at', pg.created_at
          )
          ORDER BY pg.created_at DESC, pg.id DESC
        )
        FROM paged pg
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', a.admin_id,
        'full_name', a.full_name
      )
      ORDER BY a.full_name ASC NULLS LAST
    ),
    '[]'::jsonb
  )
  INTO v_actors
  FROM (
    SELECT DISTINCT l.admin_id, p.full_name
    FROM public.admin_activity_logs l
    LEFT JOIN public.profiles p ON p.id = l.admin_id
  ) a;

  SELECT COALESCE(
    jsonb_agg(at_row.action_type ORDER BY at_row.action_type ASC),
    '[]'::jsonb
  )
  INTO v_action_types
  FROM (
    SELECT DISTINCT action_type
    FROM public.admin_activity_logs
  ) at_row;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total_count,
    'actors', v_actors,
    'action_types', v_action_types
  );
END;
$$;

COMMENT ON FUNCTION public.admin_list_activity_logs(uuid, text, text, timestamptz, timestamptz, text, integer, integer) IS
  'Read-only paginated and filtered query over unified immutable public.admin_activity_logs, gated strictly by audit:read.';

REVOKE ALL ON FUNCTION public.admin_list_activity_logs(uuid, text, text, timestamptz, timestamptz, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_activity_logs(uuid, text, text, timestamptz, timestamptz, text, integer, integer) TO authenticated;

-- ============================================================================
-- 3. Locations Audit Trigger & Atomic Management RPCs (`public.locations`)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.record_location_admin_activity()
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

  IF current_setting('app.skip_location_row_audit', true) = 'true' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'location',
      NEW.id::text,
      'create_location',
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
       AND OLD.level = NEW.level
       AND OLD.parent_id IS NOT DISTINCT FROM NEW.parent_id
       AND OLD.sort_order = NEW.sort_order THEN
      v_action := CASE WHEN NEW.is_active THEN 'activate_location' ELSE 'deactivate_location' END;
    ELSIF OLD.sort_order IS DISTINCT FROM NEW.sort_order
       AND OLD.slug = NEW.slug
       AND OLD.name_ar = NEW.name_ar
       AND OLD.name_en = NEW.name_en
       AND OLD.is_active = NEW.is_active THEN
      v_action := 'reorder_location';
    ELSE
      v_action := 'update_location';
    END IF;

    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'location',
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
      'location',
      OLD.id::text,
      'delete_location',
      to_jsonb(OLD),
      NULL,
      NULL
    );
    RETURN OLD;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;

REVOKE ALL ON FUNCTION public.record_location_admin_activity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_locations_record_admin_activity ON public.locations;
CREATE TRIGGER trg_locations_record_admin_activity
  AFTER INSERT OR UPDATE OR DELETE ON public.locations
  FOR EACH ROW
  EXECUTE FUNCTION public.record_location_admin_activity();

-- 3a. List locations with exact live dependency counts & summary metrics
CREATE OR REPLACE FUNCTION public.admin_list_locations(
  p_search text DEFAULT NULL,
  p_status text DEFAULT 'all',
  p_level text DEFAULT 'all',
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
  v_level text;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_items jsonb := '[]'::jsonb;
  v_cities jsonb := '[]'::jsonb;
  v_filtered_count bigint := 0;
  v_total_count bigint := 0;
  v_active_count bigint := 0;
  v_inactive_count bigint := 0;
  v_cities_count bigint := 0;
  v_districts_count bigint := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_admin_permission('locations:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: locations:manage permission required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;

  v_status := CASE WHEN p_status IN ('all', 'active', 'inactive') THEN p_status ELSE 'all' END;
  v_level := CASE WHEN p_level IN ('all', 'city', 'district') THEN p_level ELSE 'all' END;

  SELECT
    count(*)::bigint,
    count(*) FILTER (WHERE is_active = true)::bigint,
    count(*) FILTER (WHERE is_active = false)::bigint,
    count(*) FILTER (WHERE level = 'city')::bigint,
    count(*) FILTER (WHERE level = 'district')::bigint
  INTO v_total_count, v_active_count, v_inactive_count, v_cities_count, v_districts_count
  FROM public.locations;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'slug', c.slug,
        'name_ar', c.name_ar,
        'name_en', c.name_en,
        'is_active', c.is_active,
        'sort_order', c.sort_order
      )
      ORDER BY c.sort_order ASC, c.name_ar ASC
    ),
    '[]'::jsonb
  )
  INTO v_cities
  FROM public.locations c
  WHERE c.level = 'city';

  WITH profile_counts AS (
    SELECT location_id, count(*)::integer AS cnt
    FROM public.profiles
    WHERE location_id IS NOT NULL
    GROUP BY location_id
  ),
  provider_counts AS (
    SELECT location_id, count(*)::integer AS cnt
    FROM public.provider_profiles
    WHERE location_id IS NOT NULL
    GROUP BY location_id
  ),
  service_counts AS (
    SELECT location_id, count(*)::integer AS cnt
    FROM public.services
    WHERE location_id IS NOT NULL
    GROUP BY location_id
  ),
  child_counts AS (
    SELECT parent_id, count(*)::integer AS cnt
    FROM public.locations
    WHERE parent_id IS NOT NULL
    GROUP BY parent_id
  ),
  filtered AS (
    SELECT
      l.id,
      l.parent_id,
      p.name_ar AS parent_name_ar,
      p.name_en AS parent_name_en,
      l.level::text AS level,
      l.slug,
      l.name_ar,
      l.name_en,
      l.country_code,
      l.sort_order,
      l.is_active,
      l.created_at,
      l.updated_at,
      COALESCE(cc.cnt, 0) AS children_count,
      COALESCE(pc.cnt, 0) AS profiles_count,
      COALESCE(prc.cnt, 0) AS providers_count,
      COALESCE(sc.cnt, 0) AS services_count,
      count(*) OVER()::bigint AS _total_filtered
    FROM public.locations l
    LEFT JOIN public.locations p ON p.id = l.parent_id
    LEFT JOIN child_counts cc ON cc.parent_id = l.id
    LEFT JOIN profile_counts pc ON pc.location_id = l.id
    LEFT JOIN provider_counts prc ON prc.location_id = l.id
    LEFT JOIN service_counts sc ON sc.location_id = l.id
    WHERE
      (v_status = 'all' OR (v_status = 'active' AND l.is_active = true) OR (v_status = 'inactive' AND l.is_active = false))
      AND (v_level = 'all' OR l.level::text = v_level)
      AND (
        v_search IS NULL
        OR l.name_ar ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR l.name_en ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR l.slug ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY sort_order ASC, level ASC, name_ar ASC, id ASC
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
          to_jsonb(paged) - '_total_filtered'
          ORDER BY paged.sort_order ASC, paged.level ASC, paged.name_ar ASC, paged.id ASC
        )
        FROM paged
      ),
      '[]'::jsonb
    )
  INTO v_filtered_count, v_items;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_filtered_count,
    'cities', v_cities,
    'summary', jsonb_build_object(
      'total_count', v_total_count,
      'active_count', v_active_count,
      'inactive_count', v_inactive_count,
      'cities_count', v_cities_count,
      'districts_count', v_districts_count
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_locations(text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_locations(text, text, text, integer, integer) TO authenticated;

-- 3b. Atomically swap sort_order between two locations
CREATE OR REPLACE FUNCTION public.admin_swap_location_order(
  p_first_location_id uuid,
  p_second_location_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_first public.locations%ROWTYPE;
  v_second public.locations%ROWTYPE;
  v_first_new_order integer;
  v_second_new_order integer;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('locations:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: locations:manage permission required.';
  END IF;

  IF p_first_location_id IS NULL
     OR p_second_location_id IS NULL
     OR p_first_location_id = p_second_location_id THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: two distinct location IDs are required.';
  END IF;

  PERFORM id
  FROM public.locations
  WHERE id IN (p_first_location_id, p_second_location_id)
  ORDER BY id
  FOR UPDATE;

  SELECT * INTO v_first FROM public.locations WHERE id = p_first_location_id;
  SELECT * INTO v_second FROM public.locations WHERE id = p_second_location_id;

  IF v_first.id IS NULL OR v_second.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: one or both locations do not exist.';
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

  PERFORM set_config('app.skip_location_row_audit', 'true', true);

  UPDATE public.locations SET sort_order = v_first_new_order WHERE id = v_first.id;
  UPDATE public.locations SET sort_order = v_second_new_order WHERE id = v_second.id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'location',
    v_first.id::text,
    'reorder_location',
    jsonb_build_object(
      'first_location_id', v_first.id,
      'first_sort_order', v_first.sort_order,
      'second_location_id', v_second.id,
      'second_sort_order', v_second.sort_order
    ),
    jsonb_build_object(
      'first_location_id', v_first.id,
      'first_sort_order', v_first_new_order,
      'second_location_id', v_second.id,
      'second_sort_order', v_second_new_order
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'first_location_id', v_first.id,
    'first_sort_order', v_first_new_order,
    'second_location_id', v_second.id,
    'second_sort_order', v_second_new_order
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_swap_location_order(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_swap_location_order(uuid, uuid) TO authenticated;

-- 3c. Atomically delete a location with mandatory reassignment if linked to any records
CREATE OR REPLACE FUNCTION public.admin_delete_location(
  p_location_id uuid,
  p_reassign_to_location_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_source public.locations%ROWTYPE;
  v_target public.locations%ROWTYPE;
  v_children_count integer := 0;
  v_profiles_count integer := 0;
  v_providers_count integer := 0;
  v_services_count integer := 0;
  v_reassigned_children integer := 0;
  v_reassigned_profiles integer := 0;
  v_reassigned_providers integer := 0;
  v_reassigned_services integer := 0;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('locations:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: locations:manage permission required.';
  END IF;

  IF p_location_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: location_id is required.';
  END IF;

  IF p_reassign_to_location_id IS NOT NULL AND p_reassign_to_location_id = p_location_id THEN
    RAISE EXCEPTION 'SAME_REASSIGN_TARGET: replacement location must differ from location being deleted.';
  END IF;

  IF p_reassign_to_location_id IS NOT NULL THEN
    PERFORM id
    FROM public.locations
    WHERE id IN (p_location_id, p_reassign_to_location_id)
    ORDER BY id
    FOR UPDATE;
  ELSE
    PERFORM id FROM public.locations WHERE id = p_location_id FOR UPDATE;
  END IF;

  SELECT * INTO v_source FROM public.locations WHERE id = p_location_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: location does not exist.';
  END IF;

  SELECT count(*)::integer INTO v_children_count FROM public.locations WHERE parent_id = p_location_id;
  SELECT count(*)::integer INTO v_profiles_count FROM public.profiles WHERE location_id = p_location_id;
  SELECT count(*)::integer INTO v_providers_count FROM public.provider_profiles WHERE location_id = p_location_id;
  SELECT count(*)::integer INTO v_services_count FROM public.services WHERE location_id = p_location_id;

  IF (v_children_count > 0 OR v_profiles_count > 0 OR v_providers_count > 0 OR v_services_count > 0)
     AND p_reassign_to_location_id IS NULL THEN
    IF v_children_count > 0 THEN
      RAISE EXCEPTION 'LOCATION_HAS_CHILDREN:%', v_children_count;
    ELSIF v_services_count > 0 THEN
      RAISE EXCEPTION 'LOCATION_HAS_SERVICES:%', v_services_count;
    ELSIF v_providers_count > 0 THEN
      RAISE EXCEPTION 'LOCATION_HAS_PROVIDERS:%', v_providers_count;
    ELSE
      RAISE EXCEPTION 'LOCATION_HAS_PROFILES:%', v_profiles_count;
    END IF;
  END IF;

  IF p_reassign_to_location_id IS NOT NULL THEN
    SELECT * INTO v_target FROM public.locations WHERE id = p_reassign_to_location_id;
    IF NOT FOUND OR v_target.is_active <> true THEN
      RAISE EXCEPTION 'INVALID_REASSIGN_TARGET: replacement location must exist and be active.';
    END IF;

    IF v_children_count > 0 AND v_target.level <> 'city' THEN
      RAISE EXCEPTION 'INVALID_REASSIGN_CITY_TARGET: replacement location must be a city when reassigning child districts.';
    END IF;

    IF v_children_count > 0 THEN
      UPDATE public.locations
      SET parent_id = v_target.id
      WHERE parent_id = p_location_id;
      GET DIAGNOSTICS v_reassigned_children = ROW_COUNT;
    END IF;

    IF v_profiles_count > 0 THEN
      UPDATE public.profiles
      SET location_id = v_target.id
      WHERE location_id = p_location_id;
      GET DIAGNOSTICS v_reassigned_profiles = ROW_COUNT;
    END IF;

    IF v_providers_count > 0 THEN
      UPDATE public.provider_profiles
      SET location_id = v_target.id
      WHERE location_id = p_location_id;
      GET DIAGNOSTICS v_reassigned_providers = ROW_COUNT;
    END IF;

    IF v_services_count > 0 THEN
      UPDATE public.services
      SET location_id = v_target.id
      WHERE location_id = p_location_id;
      GET DIAGNOSTICS v_reassigned_services = ROW_COUNT;
    END IF;
  END IF;

  PERFORM set_config('app.skip_location_row_audit', 'true', true);

  DELETE FROM public.locations WHERE id = p_location_id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'location',
    p_location_id::text,
    'delete_location',
    to_jsonb(v_source),
    jsonb_build_object(
      'reassigned_to_location_id', p_reassign_to_location_id,
      'reassigned_children_count', v_reassigned_children,
      'reassigned_profiles_count', v_reassigned_profiles,
      'reassigned_providers_count', v_reassigned_providers,
      'reassigned_services_count', v_reassigned_services
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'deleted_location_id', p_location_id,
    'reassigned_children_count', v_reassigned_children,
    'reassigned_profiles_count', v_reassigned_profiles,
    'reassigned_providers_count', v_reassigned_providers,
    'reassigned_services_count', v_reassigned_services
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_location(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_location(uuid, uuid) TO authenticated;

-- ============================================================================
-- 4. System Announcements (`public.system_announcements` + Batched Dispatch)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.system_announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title_ar text NOT NULL,
  body_ar text NOT NULL,
  title_en text NOT NULL,
  body_en text NOT NULL,
  audience text NOT NULL,
  target_user_id uuid NULL,
  idempotency_key text NULL,
  recipient_count integer NOT NULL DEFAULT 0,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_system_announcements_created_by
    FOREIGN KEY (created_by)
    REFERENCES public.profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_system_announcements_target_user
    FOREIGN KEY (target_user_id)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL,
  CONSTRAINT uq_system_announcements_idempotency
    UNIQUE (idempotency_key),
  CONSTRAINT chk_system_announcements_audience
    CHECK (audience IN ('all', 'providers', 'specific_user')),
  CONSTRAINT chk_system_announcements_target_consistency
    CHECK (
      (audience = 'specific_user' AND target_user_id IS NOT NULL)
      OR (audience <> 'specific_user' AND target_user_id IS NULL)
    ),
  CONSTRAINT chk_system_announcements_title_ar_len
    CHECK (char_length(btrim(title_ar)) BETWEEN 1 AND 250),
  CONSTRAINT chk_system_announcements_body_ar_len
    CHECK (char_length(btrim(body_ar)) BETWEEN 1 AND 1000),
  CONSTRAINT chk_system_announcements_title_en_len
    CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 250),
  CONSTRAINT chk_system_announcements_body_en_len
    CHECK (char_length(btrim(body_en)) BETWEEN 1 AND 1000),
  CONSTRAINT chk_system_announcements_recipient_count
    CHECK (recipient_count >= 0)
);

COMMENT ON TABLE public.system_announcements IS
  'Administrative broadcast records for bilingual system_announcement notifications, linked via notifications.related_entity_id for verified delivery and read-rate metrics.';

CREATE INDEX IF NOT EXISTS idx_system_announcements_created_at
  ON public.system_announcements (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_system_announcements_created_by
  ON public.system_announcements (created_by);

CREATE INDEX IF NOT EXISTS idx_system_announcements_target_user
  ON public.system_announcements (target_user_id)
  WHERE target_user_id IS NOT NULL;

-- Partial index enabling fast, exact read-rate calculation on existing notifications table
CREATE INDEX IF NOT EXISTS idx_notifications_system_announcement_entity
  ON public.notifications (related_entity_id, is_read)
  WHERE type = 'system_announcement' AND related_entity_id IS NOT NULL;

ALTER TABLE public.system_announcements ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.system_announcements FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.system_announcements FROM authenticated;
GRANT SELECT ON TABLE public.system_announcements TO authenticated;

DROP POLICY IF EXISTS "system_announcements_select_admin" ON public.system_announcements;
CREATE POLICY "system_announcements_select_admin"
  ON public.system_announcements
  FOR SELECT
  TO authenticated
  USING (
    public.has_admin_permission('settings:read')
    OR public.has_admin_permission('settings:manage')
  );

-- 4a. Batched, deduplicated bilingual broadcast RPC reusing `notifications.type = 'system_announcement'`
CREATE OR REPLACE FUNCTION public.admin_send_system_announcement(
  p_title_ar text,
  p_body_ar text,
  p_title_en text,
  p_body_en text,
  p_audience text,
  p_target_user_id uuid DEFAULT NULL,
  p_idempotency_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_title_ar text := btrim(COALESCE(p_title_ar, ''));
  v_body_ar text := btrim(COALESCE(p_body_ar, ''));
  v_title_en text := btrim(COALESCE(p_title_en, ''));
  v_body_en text := btrim(COALESCE(p_body_en, ''));
  v_audience text := lower(btrim(COALESCE(p_audience, '')));
  v_idem_key text := NULLIF(btrim(COALESCE(p_idempotency_key, '')), '');
  v_announcement_id uuid;
  v_created_at timestamptz;
  v_target_active boolean := false;
  v_last_id uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  v_batch_size constant integer := 500;
  v_batch_inserted integer := 0;
  v_total_inserted integer := 0;
  v_next_cursor uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('settings:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: settings:manage permission required to send system announcements.';
  END IF;

  IF char_length(v_title_ar) < 1 OR char_length(v_title_ar) > 250
     OR char_length(v_title_en) < 1 OR char_length(v_title_en) > 250
     OR char_length(v_body_ar) < 1 OR char_length(v_body_ar) > 1000
     OR char_length(v_body_en) < 1 OR char_length(v_body_en) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Arabic and English announcement titles and bodies are required within allowed length bounds.';
  END IF;

  IF v_audience NOT IN ('all', 'providers', 'specific_user') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: unsupported announcement audience "%".', v_audience;
  END IF;

  IF v_audience = 'specific_user' AND p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target_user_id is required when audience is specific_user.';
  END IF;

  IF v_audience <> 'specific_user' AND p_target_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target_user_id must be null for broadcast audiences.';
  END IF;

  -- Prevent duplicate submissions via idempotency key or identical recent dispatch
  IF v_idem_key IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.system_announcements WHERE idempotency_key = v_idem_key
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_ANNOUNCEMENT: this announcement request has already been processed.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.system_announcements sa
    WHERE sa.created_by = v_admin_id
      AND sa.audience = v_audience
      AND sa.target_user_id IS NOT DISTINCT FROM p_target_user_id
      AND sa.title_ar = v_title_ar
      AND sa.title_en = v_title_en
      AND sa.created_at >= timezone('utc', now()) - interval '2 minutes'
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_ANNOUNCEMENT: an identical announcement was sent moments ago.';
  END IF;

  IF v_audience = 'specific_user' THEN
    SELECT (p.is_active = true AND p.account_status = 'active')
    INTO v_target_active
    FROM public.profiles p
    WHERE p.id = p_target_user_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'USER_NOT_FOUND: target user does not exist.';
    END IF;

    IF NOT COALESCE(v_target_active, false) THEN
      RAISE EXCEPTION 'TARGET_ACCOUNT_INACTIVE: cannot send announcement to a suspended or inactive account.';
    END IF;
  END IF;

  INSERT INTO public.system_announcements (
    title_ar,
    body_ar,
    title_en,
    body_en,
    audience,
    target_user_id,
    idempotency_key,
    recipient_count,
    created_by
  ) VALUES (
    v_title_ar,
    v_body_ar,
    v_title_en,
    v_body_en,
    v_audience,
    p_target_user_id,
    v_idem_key,
    0,
    v_admin_id
  )
  RETURNING id, created_at INTO v_announcement_id, v_created_at;

  -- Safe keyset-batched dispatch (500 recipients per chunk) with per-recipient dedup
  IF v_audience = 'specific_user' THEN
    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    )
    SELECT
      p.id,
      'system_announcement',
      CASE WHEN p.preferred_locale = 'en' THEN v_title_en ELSE v_title_ar END,
      CASE WHEN p.preferred_locale = 'en' THEN v_body_en ELSE v_body_ar END,
      v_announcement_id,
      false
    FROM public.profiles p
    WHERE p.id = p_target_user_id
      AND p.is_active = true
      AND p.account_status = 'active';
    GET DIAGNOSTICS v_total_inserted = ROW_COUNT;
  ELSE
    LOOP
      WITH chunk AS (
        SELECT
          p.id,
          COALESCE(p.preferred_locale, 'ar') AS locale
        FROM public.profiles p
        WHERE p.id > v_last_id
          AND p.is_active = true
          AND p.account_status = 'active'
          AND (
            v_audience = 'all'
            OR (
              v_audience = 'providers'
              AND EXISTS (
                SELECT 1
                FROM public.provider_profiles pp
                WHERE pp.user_id = p.id
              )
            )
          )
        ORDER BY p.id ASC
        LIMIT v_batch_size
      ),
      inserted AS (
        INSERT INTO public.notifications (
          recipient_id,
          type,
          title,
          message,
          related_entity_id,
          is_read
        )
        SELECT
          c.id,
          'system_announcement',
          CASE WHEN c.locale = 'en' THEN v_title_en ELSE v_title_ar END,
          CASE WHEN c.locale = 'en' THEN v_body_en ELSE v_body_ar END,
          v_announcement_id,
          false
        FROM chunk c
        WHERE NOT EXISTS (
          SELECT 1
          FROM public.notifications n
          WHERE n.recipient_id = c.id
            AND n.type = 'system_announcement'
            AND n.related_entity_id = v_announcement_id
        )
        RETURNING recipient_id
      )
      SELECT
        (SELECT count(*)::integer FROM inserted),
        (SELECT max(id) FROM chunk)
      INTO v_batch_inserted, v_next_cursor;

      EXIT WHEN v_next_cursor IS NULL;

      v_total_inserted := v_total_inserted + COALESCE(v_batch_inserted, 0);
      v_last_id := v_next_cursor;
    END LOOP;
  END IF;

  UPDATE public.system_announcements
  SET recipient_count = v_total_inserted
  WHERE id = v_announcement_id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'announcement',
    v_announcement_id::text,
    'send_system_announcement',
    NULL,
    jsonb_build_object(
      'announcement_id', v_announcement_id,
      'audience', v_audience,
      'target_user_id', p_target_user_id,
      'recipient_count', v_total_inserted,
      'title_ar', v_title_ar,
      'title_en', v_title_en
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'id', v_announcement_id,
    'audience', v_audience,
    'target_user_id', p_target_user_id,
    'recipient_count', v_total_inserted,
    'created_at', v_created_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_send_system_announcement(text, text, text, text, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_send_system_announcement(text, text, text, text, text, uuid, text) TO authenticated;

-- 4b. Announcement history with genuine database-verified delivery & read counts
CREATE OR REPLACE FUNCTION public.admin_list_system_announcements(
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
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
BEGIN
  IF auth.uid() IS NULL
     OR NOT (
       public.has_admin_permission('settings:read')
       OR public.has_admin_permission('settings:manage')
     ) THEN
    RAISE EXCEPTION 'FORBIDDEN: settings:read permission required.';
  END IF;

  WITH paged_base AS (
    SELECT
      sa.*,
      creator.full_name AS created_by_name,
      target_u.full_name AS target_user_name,
      count(*) OVER()::bigint AS _total_rows
    FROM public.system_announcements sa
    LEFT JOIN public.profiles creator ON creator.id = sa.created_by
    LEFT JOIN public.profiles target_u ON target_u.id = sa.target_user_id
    ORDER BY sa.created_at DESC, sa.id DESC
    LIMIT v_limit
    OFFSET v_offset
  ),
  notif_stats AS (
    SELECT
      n.related_entity_id AS announcement_id,
      count(*)::integer AS delivered_count,
      count(*) FILTER (WHERE n.is_read = true)::integer AS read_count
    FROM public.notifications n
    WHERE n.type = 'system_announcement'
      AND n.related_entity_id IN (SELECT id FROM paged_base)
    GROUP BY n.related_entity_id
  )
  SELECT
    COALESCE(
      (SELECT max(_total_rows) FROM paged_base),
      (SELECT count(*)::bigint FROM public.system_announcements)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pb.id,
            'title_ar', pb.title_ar,
            'body_ar', pb.body_ar,
            'title_en', pb.title_en,
            'body_en', pb.body_en,
            'audience', pb.audience,
            'target_user_id', pb.target_user_id,
            'target_user_name', pb.target_user_name,
            'recipient_count', pb.recipient_count,
            'delivered_count', COALESCE(ns.delivered_count, 0),
            'read_count', COALESCE(ns.read_count, 0),
            'read_rate_pct', CASE
              WHEN COALESCE(ns.delivered_count, 0) > 0
                THEN round((COALESCE(ns.read_count, 0)::numeric / ns.delivered_count::numeric) * 100, 1)
              ELSE NULL
            END,
            'created_by', pb.created_by,
            'created_by_name', pb.created_by_name,
            'created_at', pb.created_at
          )
          ORDER BY pb.created_at DESC, pb.id DESC
        )
        FROM paged_base pb
        LEFT JOIN notif_stats ns ON ns.announcement_id = pb.id
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_system_announcements(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_system_announcements(integer, integer) TO authenticated;

-- ============================================================================
-- 5. Upgraded Platform Settings Keys, Dry-Run Preview & Manual Auto-Cancel
-- ============================================================================
INSERT INTO public.platform_settings (key, value, description)
VALUES
  (
    'request_policy',
    jsonb_build_object(
      'auto_cancel_enabled', true,
      'max_active_requests_per_customer', 10
    ),
    'Operational policies for customer active service request limits and auto-cancellation toggle.'
  ),
  (
    'local_payment_policy',
    jsonb_build_object(
      'default_currency', 'YER',
      'enabled_currencies', jsonb_build_array('YER', 'SAR', 'USD'),
      'max_receipt_size_mb', 5,
      'allowed_methods', jsonb_build_array('kuraimi', 'yemeni_bank', 'exchange_company', 'local_network')
    ),
    'Local bank/exchange transfer policy: default currency, enabled currencies, receipt upload limit, and allowed local transfer channels.'
  ),
  (
    'operations_policy',
    jsonb_build_object(
      'announcement_banner_enabled', false,
      'announcement_banner_ar', '',
      'announcement_banner_en', '',
      'maintenance_mode', false,
      'maintenance_message_ar', '',
      'maintenance_message_en', ''
    ),
    'Site-wide announcement banner and optional maintenance mode (never blocks authorized administrators).'
  ),
  (
    'request_auto_cancel_last_run',
    jsonb_build_object(
      'last_run_at', NULL,
      'last_cancelled_count', 0,
      'triggered_by', NULL,
      'triggered_by_name', NULL,
      'trigger_source', NULL
    ),
    'Latest recorded automatic or manual execution metadata for expired pending service request cancellation.'
  )
ON CONFLICT (key) DO NOTHING;

-- Helper: check if automatic request cancellation is enabled
CREATE OR REPLACE FUNCTION public.is_request_auto_cancel_enabled()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT COALESCE(
    (
      SELECT (ps.value ->> 'auto_cancel_enabled')::boolean
      FROM public.platform_settings ps
      WHERE ps.key = 'request_policy'
        AND jsonb_typeof(ps.value) = 'object'
        AND jsonb_typeof(ps.value -> 'auto_cancel_enabled') = 'boolean'
    ),
    true
  );
$$;

REVOKE ALL ON FUNCTION public.is_request_auto_cancel_enabled() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_request_auto_cancel_enabled() TO authenticated, service_role;

-- Update status-history & notification triggers so BOTH scheduled (`auth.uid() IS NULL`)
-- and authorized manual admin auto-cancel executions record `auto_cancelled_unaccepted`
-- and dispatch bilingual notifications accurately.
CREATE OR REPLACE FUNCTION public.record_service_request_status_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_type text;
  v_provider_user_id uuid;
  v_is_auto_cancel_tx boolean := false;
  v_auto_cancel_days_raw text;
  v_auto_cancel_days integer;
  v_reason_code text := NULL;
  v_reason text := NULL;
  v_metadata jsonb := NULL;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_actor_id := COALESCE(auth.uid(), NEW.customer_id);
    v_actor_type := CASE
      WHEN v_actor_id = NEW.customer_id THEN 'customer'
      ELSE 'admin'
    END;

    INSERT INTO public.request_status_history (
      request_id, previous_status, new_status, changed_by, actor_type,
      reason_code, reason, metadata, created_at
    ) VALUES (
      NEW.id, NULL, NEW.status, v_actor_id, v_actor_type,
      NULL, NULL, NULL, timezone('utc', now())
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    v_actor_id := auth.uid();

    v_is_auto_cancel_tx := (
      OLD.status = 'pending'
      AND NEW.status = 'cancelled'
      AND current_setting('app.request_auto_cancel_active', true) = 'true'
      AND (v_actor_id IS NULL OR public.has_admin_permission('settings:manage'))
    );

    IF v_is_auto_cancel_tx THEN
      v_auto_cancel_days_raw := current_setting('app.request_auto_cancel_days', true);
      v_auto_cancel_days := CASE
        WHEN v_auto_cancel_days_raw ~ '^[0-9]+$' THEN v_auto_cancel_days_raw::integer
        ELSE public.get_request_auto_cancel_days()
      END;

      v_actor_type := CASE WHEN v_actor_id IS NULL THEN 'system' ELSE 'admin' END;
      v_reason_code := 'auto_cancelled_unaccepted';
      v_reason := format(
        'Automatically cancelled because the provider did not accept the request within %s.',
        CASE WHEN v_auto_cancel_days = 1 THEN '1 day' ELSE format('%s days', v_auto_cancel_days) END
      );
      v_metadata := jsonb_build_object(
        'expiration_days', v_auto_cancel_days,
        'policy_key', 'request_auto_cancel_days',
        'trigger_source', CASE WHEN v_actor_id IS NULL THEN 'cron' ELSE 'manual_admin' END
      );
    ELSE
      SELECT pp.user_id INTO v_provider_user_id
      FROM public.provider_profiles pp
      WHERE pp.id = NEW.provider_id;

      IF v_actor_id IS NULL THEN
        IF NEW.status IN ('accepted', 'rejected', 'in_progress', 'completed') THEN
          v_actor_id := COALESCE(v_provider_user_id, NEW.customer_id);
        ELSE
          v_actor_id := NEW.customer_id;
        END IF;
      END IF;

      IF v_actor_id = NEW.customer_id THEN
        v_actor_type := 'customer';
      ELSIF v_provider_user_id IS NOT NULL AND v_actor_id = v_provider_user_id THEN
        v_actor_type := 'provider';
      ELSE
        v_actor_type := 'admin';
      END IF;
    END IF;

    INSERT INTO public.request_status_history (
      request_id, previous_status, new_status, changed_by, actor_type,
      reason_code, reason, metadata, created_at
    ) VALUES (
      NEW.id, OLD.status, NEW.status, v_actor_id, v_actor_type,
      v_reason_code, v_reason, v_metadata, timezone('utc', now())
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_service_request_status_history() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.handle_service_request_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_provider_user_id uuid;
  v_service_title_ar text;
  v_service_title_en text;
  v_service_title text;
  v_customer_locale text := 'ar';
  v_provider_locale text := 'ar';
  v_recipient_id uuid;
  v_notif_type text;
  v_title text;
  v_message text;
  v_is_auto_cancel_tx boolean := false;
  v_auto_cancel_days_raw text;
  v_auto_cancel_days integer;
  v_days_label_ar text;
  v_days_label_en text;
  v_customer_service_title text;
  v_provider_service_title text;
BEGIN
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = NEW.service_id;

  v_service_title := COALESCE(v_service_title_ar, 'خدمة');

  IF TG_OP = 'INSERT' THEN
    IF v_provider_user_id IS NULL THEN
      RETURN NEW;
    END IF;

    v_recipient_id := v_provider_user_id;
    v_notif_type := 'request_received';
    v_title := 'طلب خدمة جديد';
    v_message := format('وصلك طلب جديد على خدمة "%s". يمكنك مراجعة التفاصيل والرد على الطلب.', v_service_title);

    IF NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.recipient_id = v_recipient_id
        AND n.type = v_notif_type
        AND n.related_entity_id = NEW.id
        AND n.created_at >= timezone('utc', now()) - interval '5 minutes'
    ) THEN
      INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
      VALUES (v_recipient_id, v_notif_type, v_title, v_message, NEW.id, false);
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    v_is_auto_cancel_tx := (
      OLD.status = 'pending'
      AND NEW.status = 'cancelled'
      AND current_setting('app.request_auto_cancel_active', true) = 'true'
      AND (auth.uid() IS NULL OR public.has_admin_permission('settings:manage'))
    );

    IF v_is_auto_cancel_tx THEN
      v_auto_cancel_days_raw := current_setting('app.request_auto_cancel_days', true);
      v_auto_cancel_days := CASE
        WHEN v_auto_cancel_days_raw ~ '^[0-9]+$' THEN v_auto_cancel_days_raw::integer
        ELSE public.get_request_auto_cancel_days()
      END;

      v_days_label_ar := CASE
        WHEN v_auto_cancel_days = 1 THEN 'يوم واحد'
        WHEN v_auto_cancel_days = 2 THEN 'يومين'
        WHEN v_auto_cancel_days BETWEEN 3 AND 10 THEN format('%s أيام', v_auto_cancel_days)
        ELSE format('%s يوماً', v_auto_cancel_days)
      END;

      v_days_label_en := CASE
        WHEN v_auto_cancel_days = 1 THEN '1 day'
        ELSE format('%s days', v_auto_cancel_days)
      END;

      SELECT COALESCE(p.preferred_locale, 'ar') INTO v_customer_locale
      FROM public.profiles p WHERE p.id = NEW.customer_id;

      v_customer_service_title := CASE
        WHEN v_customer_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
        ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
      END;

      IF NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.recipient_id = NEW.customer_id
          AND n.related_entity_id = NEW.id
          AND n.type = 'request_auto_cancelled'
      ) THEN
        IF v_customer_locale = 'en' THEN
          v_title := 'Service request expired automatically';
          v_message := format(
            'Your request for "%s" was automatically cancelled because the provider did not accept it within %s.',
            v_customer_service_title, v_days_label_en
          );
        ELSE
          v_title := 'تم إلغاء طلب الخدمة تلقائياً';
          v_message := format(
            'تم إلغاء طلبك لخدمة "%s" تلقائياً لانتهاء مدة الانتظار (%s) دون قبول مقدم الخدمة.',
            v_customer_service_title, v_days_label_ar
          );
        END IF;

        INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
        VALUES (NEW.customer_id, 'request_auto_cancelled', v_title, v_message, NEW.id, false);
      END IF;

      IF v_provider_user_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.recipient_id = v_provider_user_id
          AND n.related_entity_id = NEW.id
          AND n.type = 'request_cancelled'
      ) THEN
        SELECT COALESCE(p.preferred_locale, 'ar') INTO v_provider_locale
        FROM public.profiles p WHERE p.id = v_provider_user_id;

        v_provider_service_title := CASE
          WHEN v_provider_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
          ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
        END;

        IF v_provider_locale = 'en' THEN
          v_title := 'Pending service request expired';
          v_message := format(
            'A pending request for "%s" was automatically cancelled because it was not accepted within %s.',
            v_provider_service_title, v_days_label_en
          );
        ELSE
          v_title := 'انتهاء صلاحية طلب خدمة معلق';
          v_message := format(
            'تم إلغاء الطلب المعلّق على خدمة "%s" تلقائياً لعدم قبوله خلال مدة الانتظار (%s).',
            v_provider_service_title, v_days_label_ar
          );
        END IF;

        INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
        VALUES (v_provider_user_id, 'request_cancelled', v_title, v_message, NEW.id, false);
      END IF;

      RETURN NEW;
    END IF;

    IF NEW.status = 'cancelled' THEN
      IF v_provider_user_id IS NULL THEN RETURN NEW; END IF;
      v_recipient_id := v_provider_user_id;
      v_notif_type := 'request_cancelled';
      v_title := 'تم إلغاء طلب الخدمة';
      v_message := format('قام العميل بإلغاء الطلب المتعلق بخدمة "%s".', v_service_title);
    ELSIF NEW.status = 'accepted' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_accepted';
      v_title := 'تم قبول طلبك';
      v_message := format('وافق مقدم الخدمة على طلبك لخدمة "%s".', v_service_title);
    ELSIF NEW.status IN ('rejected', 'declined') THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_rejected';
      v_title := 'تحديث حول طلب الخدمة';
      v_message := format('اعتذر مقدم الخدمة عن قبول طلبك لخدمة "%s".', v_service_title);
    ELSIF NEW.status = 'in_progress' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_in_progress';
      v_title := 'طلبك قيد التنفيذ الآن';
      v_message := format('بدأ مقدم الخدمة العمل على طلبك لخدمة "%s".', v_service_title);
    ELSIF NEW.status = 'completed' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_completed';
      v_title := 'اكتمل تنفيذ طلبك';
      v_message := format('تم إتمام طلبك لخدمة "%s" بنجاح.', v_service_title);
    ELSE
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_status_changed';
      v_title := 'تحديث حالة الطلب';
      v_message := format('تم تحديث حالة طلبك لخدمة "%s".', v_service_title);
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.recipient_id = v_recipient_id
        AND n.related_entity_id = NEW.id
        AND (n.type = v_notif_type OR n.type = 'request_status_changed')
        AND n.created_at >= timezone('utc', now()) - interval '5 minutes'
    ) THEN
      INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
      VALUES (v_recipient_id, v_notif_type, v_title, v_message, NEW.id, false);
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_service_request_notification() FROM PUBLIC, anon, authenticated;

-- 5a. Update scheduled `cancel_expired_pending_service_requests` to honor toggle, advisory lock & record last_run
CREATE OR REPLACE FUNCTION public.cancel_expired_pending_service_requests(
  p_batch_limit integer DEFAULT 200
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_effective_limit integer;
  v_expiration_days integer;
  v_auto_cancel_enabled boolean;
  v_now timestamptz := timezone('utc', now());
  v_cutoff timestamptz;
  v_cancelled_count integer := 0;
  v_cancelled_ids uuid[] := ARRAY[]::uuid[];
  v_has_more boolean := false;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'Unauthorized: automatic request cancellation may only be invoked by scheduled server jobs.';
  END IF;

  IF NOT pg_try_advisory_xact_lock(hashtext('dalilak_auto_cancel_expired_requests')) THEN
    RAISE EXCEPTION 'EXECUTION_IN_PROGRESS: another auto-cancellation job is currently executing.';
  END IF;

  v_effective_limit := LEAST(GREATEST(COALESCE(p_batch_limit, 200), 1), 1000);
  v_expiration_days := public.get_request_auto_cancel_days();
  v_auto_cancel_enabled := public.is_request_auto_cancel_enabled();
  v_cutoff := v_now - make_interval(days => v_expiration_days);

  IF NOT v_auto_cancel_enabled THEN
    RETURN jsonb_build_object(
      'cancelled_count', 0,
      'cancelled_request_ids', '[]'::jsonb,
      'expiration_days', v_expiration_days,
      'cutoff_at', v_cutoff,
      'batch_limit', v_effective_limit,
      'has_more', false,
      'skipped_disabled', true,
      'executed_at', v_now
    );
  END IF;

  PERFORM set_config('app.request_auto_cancel_active', 'true', true);
  PERFORM set_config('app.request_auto_cancel_days', v_expiration_days::text, true);

  WITH eligible AS (
    SELECT sr.id
    FROM public.service_requests sr
    WHERE sr.status = 'pending'
      AND sr.created_at <= v_cutoff
    ORDER BY sr.created_at ASC
    LIMIT v_effective_limit
    FOR UPDATE SKIP LOCKED
  ),
  cancelled AS (
    UPDATE public.service_requests sr
    SET status = 'cancelled', updated_at = v_now
    FROM eligible e
    WHERE sr.id = e.id AND sr.status = 'pending'
    RETURNING sr.id
  )
  SELECT count(*)::integer, COALESCE(array_agg(id), ARRAY[]::uuid[])
  INTO v_cancelled_count, v_cancelled_ids
  FROM cancelled;

  SELECT EXISTS (
    SELECT 1 FROM public.service_requests sr
    WHERE sr.status = 'pending' AND sr.created_at <= v_cutoff
  ) INTO v_has_more;

  INSERT INTO public.platform_settings (key, value, description)
  VALUES (
    'request_auto_cancel_last_run',
    jsonb_build_object(
      'last_run_at', v_now,
      'last_cancelled_count', v_cancelled_count,
      'triggered_by', NULL,
      'triggered_by_name', 'cron',
      'trigger_source', 'cron'
    ),
    'Latest recorded automatic or manual execution metadata for expired pending service request cancellation.'
  )
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value, updated_by = NULL;

  RETURN jsonb_build_object(
    'cancelled_count', v_cancelled_count,
    'cancelled_request_ids', to_jsonb(v_cancelled_ids),
    'expiration_days', v_expiration_days,
    'cutoff_at', v_cutoff,
    'batch_limit', v_effective_limit,
    'has_more', v_has_more,
    'executed_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_expired_pending_service_requests(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_expired_pending_service_requests(integer) TO service_role;

-- 5b. Pure Read-Only Dry-Run Preview RPC (zero mutations, zero notifications)
CREATE OR REPLACE FUNCTION public.admin_preview_expired_pending_requests(
  p_limit integer DEFAULT 25
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_expiration_days integer := public.get_request_auto_cancel_days();
  v_auto_cancel_enabled boolean := public.is_request_auto_cancel_enabled();
  v_now timestamptz := timezone('utc', now());
  v_cutoff timestamptz := v_now - make_interval(days => v_expiration_days);
  v_total_eligible bigint := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL
     OR NOT (
       public.has_admin_permission('settings:read')
       OR public.has_admin_permission('settings:manage')
       OR public.has_admin_permission('requests:read')
     ) THEN
    RAISE EXCEPTION 'FORBIDDEN: settings:read or requests:read permission required.';
  END IF;

  SELECT count(*)::bigint
  INTO v_total_eligible
  FROM public.service_requests sr
  WHERE sr.status = 'pending'
    AND sr.created_at <= v_cutoff;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'service_title_ar', r.service_title_ar,
        'service_title_en', r.service_title_en,
        'customer_name', r.customer_name,
        'provider_name', r.provider_name,
        'created_at', r.created_at,
        'days_pending', r.days_pending
      )
      ORDER BY r.created_at ASC, r.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM (
    SELECT
      sr.id,
      s.title_ar AS service_title_ar,
      s.title_en AS service_title_en,
      cust.full_name AS customer_name,
      pp.display_name AS provider_name,
      sr.created_at,
      GREATEST(0, floor(extract(epoch FROM (v_now - sr.created_at)) / 86400)::integer) AS days_pending
    FROM public.service_requests sr
    LEFT JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN public.profiles cust ON cust.id = sr.customer_id
    LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
    WHERE sr.status = 'pending'
      AND sr.created_at <= v_cutoff
    ORDER BY sr.created_at ASC, sr.id ASC
    LIMIT v_limit
  ) r;

  RETURN jsonb_build_object(
    'dry_run', true,
    'auto_cancel_enabled', v_auto_cancel_enabled,
    'expiration_days', v_expiration_days,
    'cutoff_at', v_cutoff,
    'evaluated_at', v_now,
    'total_eligible_count', v_total_eligible,
    'items', v_items
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_preview_expired_pending_requests(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_preview_expired_pending_requests(integer) TO authenticated;

-- 5c. Concurrency-Safe Manual Execution RPC gated strictly by `settings:manage`
CREATE OR REPLACE FUNCTION public.admin_execute_auto_cancel_expired_requests(
  p_batch_limit integer DEFAULT 200
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_admin_name text;
  v_effective_limit integer := LEAST(GREATEST(COALESCE(p_batch_limit, 200), 1), 500);
  v_expiration_days integer;
  v_auto_cancel_enabled boolean;
  v_now timestamptz := timezone('utc', now());
  v_cutoff timestamptz;
  v_cancelled_count integer := 0;
  v_cancelled_ids uuid[] := ARRAY[]::uuid[];
  v_has_more boolean := false;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('settings:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: settings:manage permission required.';
  END IF;

  IF NOT pg_try_advisory_xact_lock(hashtext('dalilak_auto_cancel_expired_requests')) THEN
    RAISE EXCEPTION 'EXECUTION_IN_PROGRESS: another auto-cancellation execution is currently running.';
  END IF;

  v_expiration_days := public.get_request_auto_cancel_days();
  v_auto_cancel_enabled := public.is_request_auto_cancel_enabled();
  v_cutoff := v_now - make_interval(days => v_expiration_days);

  IF NOT v_auto_cancel_enabled THEN
    RAISE EXCEPTION 'AUTO_CANCEL_DISABLED: automatic request cancellation is currently disabled in request policies.';
  END IF;

  SELECT p.full_name INTO v_admin_name FROM public.profiles p WHERE p.id = v_admin_id;

  PERFORM set_config('app.request_auto_cancel_active', 'true', true);
  PERFORM set_config('app.request_auto_cancel_days', v_expiration_days::text, true);

  WITH eligible AS (
    SELECT sr.id
    FROM public.service_requests sr
    WHERE sr.status = 'pending'
      AND sr.created_at <= v_cutoff
    ORDER BY sr.created_at ASC
    LIMIT v_effective_limit
    FOR UPDATE SKIP LOCKED
  ),
  cancelled AS (
    UPDATE public.service_requests sr
    SET status = 'cancelled', updated_at = v_now
    FROM eligible e
    WHERE sr.id = e.id AND sr.status = 'pending'
    RETURNING sr.id
  )
  SELECT count(*)::integer, COALESCE(array_agg(id), ARRAY[]::uuid[])
  INTO v_cancelled_count, v_cancelled_ids
  FROM cancelled;

  SELECT EXISTS (
    SELECT 1 FROM public.service_requests sr
    WHERE sr.status = 'pending' AND sr.created_at <= v_cutoff
  ) INTO v_has_more;

  INSERT INTO public.platform_settings (key, value, description, updated_by)
  VALUES (
    'request_auto_cancel_last_run',
    jsonb_build_object(
      'last_run_at', v_now,
      'last_cancelled_count', v_cancelled_count,
      'triggered_by', v_admin_id,
      'triggered_by_name', v_admin_name,
      'trigger_source', 'manual_admin'
    ),
    'Latest recorded automatic or manual execution metadata for expired pending service request cancellation.',
    v_admin_id
  )
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value, updated_by = v_admin_id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'service_request',
    'auto_cancel_batch',
    'run_auto_cancel_requests',
    NULL,
    jsonb_build_object(
      'cancelled_count', v_cancelled_count,
      'expiration_days', v_expiration_days,
      'cutoff_at', v_cutoff,
      'has_more', v_has_more,
      'trigger_source', 'manual_admin'
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'cancelled_count', v_cancelled_count,
    'cancelled_request_ids', to_jsonb(v_cancelled_ids),
    'expiration_days', v_expiration_days,
    'cutoff_at', v_cutoff,
    'has_more', v_has_more,
    'last_run_at', v_now,
    'triggered_by', v_admin_id,
    'triggered_by_name', v_admin_name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_execute_auto_cancel_expired_requests(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_execute_auto_cancel_expired_requests(integer) TO authenticated;

-- 5d. Read-only database migration health inspection RPC (never reveals secrets)
CREATE OR REPLACE FUNCTION public.admin_get_schema_health()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_latest_version text := NULL;
  v_latest_name text := NULL;
  v_applied_count bigint := 0;
  v_inspectable boolean := false;
BEGIN
  IF auth.uid() IS NULL
     OR NOT (
       public.has_admin_permission('settings:read')
       OR public.has_admin_permission('settings:manage')
     ) THEN
    RAISE EXCEPTION 'FORBIDDEN: settings:read permission required.';
  END IF;

  BEGIN
    SELECT
      count(*)::bigint,
      max(version)
    INTO v_applied_count, v_latest_version
    FROM supabase_migrations.schema_migrations;

    IF v_latest_version IS NOT NULL THEN
      SELECT name
      INTO v_latest_name
      FROM supabase_migrations.schema_migrations
      WHERE version = v_latest_version
      LIMIT 1;
    END IF;

    v_inspectable := true;
  EXCEPTION WHEN OTHERS THEN
    v_inspectable := false;
    v_latest_version := NULL;
    v_latest_name := NULL;
    v_applied_count := 0;
  END;

  RETURN jsonb_build_object(
    'inspectable', v_inspectable,
    'applied_count', v_applied_count,
    'latest_version', v_latest_version,
    'latest_name', v_latest_name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_schema_health() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_schema_health() TO authenticated;

COMMIT;
