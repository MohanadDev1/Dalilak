-- ============================================================================
-- Migration: 20261201000041_admin_services_management.sql
-- Purpose:   WP-05 — Administrative Services Management Module (`/admin/services`):
--            1. Add targeted indexes for admin filtering (`city`, request counts).
--            2. Tighten existing `public.services` RLS policies (no duplicate
--               policies) to enforce granular `services:read` and
--               `services:manage` permissions via WP-01 RBAC helpers.
--            3. Implement optimized read RPCs:
--               - `public.admin_list_services` (all statuses: published/draft/
--                 inactive, unpublished/suspended provider visibility, multi-facet
--                 filtering, window count pagination, summary counters, and
--                 filter dropdown options in one call)
--               - `public.admin_get_service_detail` (quick preview metadata,
--                 rating summary, request breakdown, eligibility checks, and
--                 permission-scoped recent audit history)
--            4. Implement atomic transactional mutation RPCs (DB mutation +
--               `admin_activity_logs` audit entry + localized `system_announcement`
--               provider notification in ONE transaction):
--               - `public.admin_deactivate_service`
--               - `public.admin_reactivate_service`
--               - `public.admin_recategorize_service`
--               - `public.admin_delete_service`
--
-- Prerequisites:
--   Migrations 20261201000038_admin_rbac_hardening.sql (WP-01) and
--   20261201000039_admin_audit_and_atomic_categories.sql (WP-02) MUST be applied.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Performance Indexes for Administrative Filtering & Request Counting
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_services_city_lower
  ON public.services (lower(btrim(city)))
  WHERE city IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_service_requests_service_status
  ON public.service_requests (service_id, status);

-- ============================================================================
-- 2. Granular RBAC Helper & Tightened `public.services` RLS Policies
--    (Replaces existing policy names cleanly — zero duplicate policies)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.can_read_admin_services()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT
    public.has_admin_permission('services:read')
    OR public.has_admin_permission('services:manage');
$$;

REVOKE ALL ON FUNCTION public.can_read_admin_services() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_admin_services() TO authenticated, service_role;

ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "services_select_active_published_or_owner_or_staff" ON public.services;
CREATE POLICY "services_select_active_published_or_owner_or_staff"
  ON public.services
  FOR SELECT
  TO authenticated
  USING (
    (
      status = 'published'
      AND is_active = true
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
        AND pp.user_id = (select auth.uid())
    )
    OR public.can_read_admin_services()
  );

DROP POLICY IF EXISTS "services_restrict_suspended_select" ON public.services;
CREATE POLICY "services_restrict_suspended_select"
  ON public.services
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    public.can_read_admin_services()
    OR public.is_active_admin()
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND (
          pp.user_id = (select auth.uid())
          OR app_private.is_account_active(pp.user_id)
        )
    )
  );

DROP POLICY IF EXISTS "services_update_provider_owner_or_staff" ON public.services;
CREATE POLICY "services_update_provider_owner_or_staff"
  ON public.services
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.has_admin_permission('services:manage')
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.has_admin_permission('services:manage')
  );

DROP POLICY IF EXISTS "services_delete_provider_owner_or_admin" ON public.services;
CREATE POLICY "services_delete_provider_owner_or_admin"
  ON public.services
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.has_admin_permission('services:manage')
  );

-- ============================================================================
-- 3. Read RPC: `public.admin_list_services`
--    Requires `services:read` (or `services:manage`).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_list_services(
  p_search text DEFAULT NULL,
  p_status text DEFAULT 'all',
  p_category_id uuid DEFAULT NULL,
  p_subcategory_id uuid DEFAULT NULL,
  p_pricing_model text DEFAULT 'all',
  p_city text DEFAULT NULL,
  p_provider_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_status text := lower(btrim(COALESCE(p_status, 'all')));
  v_pricing text := lower(btrim(COALESCE(p_pricing_model, 'all')));
  v_city text := NULLIF(btrim(COALESCE(p_city, '')), '');
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
  v_offset integer := GREATEST(0, COALESCE(p_offset, 0));
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
  v_summary jsonb;
  v_categories jsonb := '[]'::jsonb;
  v_subcategories jsonb := '[]'::jsonb;
  v_cities jsonb := '[]'::jsonb;
  v_providers jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_read_admin_services() THEN
    RAISE EXCEPTION 'FORBIDDEN: services:read permission required.';
  END IF;

  IF v_status NOT IN ('all', 'published', 'draft', 'inactive') THEN
    v_status := 'all';
  END IF;

  IF v_pricing NOT IN ('all', 'fixed', 'starting_at', 'hourly', 'custom_quote') THEN
    v_pricing := 'all';
  END IF;

  -- Global summary counters across all platform services (unfiltered)
  SELECT jsonb_build_object(
    'total', count(*)::bigint,
    'published', count(*) FILTER (WHERE s.status = 'published')::bigint,
    'draft', count(*) FILTER (WHERE s.status = 'draft')::bigint,
    'inactive', count(*) FILTER (WHERE s.status = 'inactive')::bigint,
    'with_active_requests', count(*) FILTER (
      WHERE EXISTS (
        SELECT 1
        FROM public.service_requests sr
        WHERE sr.service_id = s.id
          AND sr.status IN ('pending', 'accepted', 'in_progress')
      )
    )::bigint
  )
  INTO v_summary
  FROM public.services s;

  -- Filter option lists (categories, subcategories, distinct cities, providers with services)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'name_ar', c.name_ar,
        'name_en', c.name_en,
        'is_active', c.is_active
      )
      ORDER BY c.sort_order ASC, c.name_en ASC
    ),
    '[]'::jsonb
  )
  INTO v_categories
  FROM public.categories c;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sc.id,
        'category_id', sc.category_id,
        'name_ar', sc.name_ar,
        'name_en', sc.name_en,
        'is_active', sc.is_active
      )
      ORDER BY sc.sort_order ASC, sc.name_en ASC
    ),
    '[]'::jsonb
  )
  INTO v_subcategories
  FROM public.subcategories sc;

  SELECT COALESCE(
    jsonb_agg(city_val ORDER BY city_val ASC),
    '[]'::jsonb
  )
  INTO v_cities
  FROM (
    SELECT DISTINCT btrim(COALESCE(s.city, pp.city)) AS city_val
    FROM public.services s
    INNER JOIN public.provider_profiles pp ON pp.id = s.provider_id
    WHERE NULLIF(btrim(COALESCE(s.city, pp.city, '')), '') IS NOT NULL
    LIMIT 200
  ) city_rows;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', pp.id,
        'display_name', pp.display_name,
        'is_published', pp.is_published,
        'verification_status', pp.verification_status::text
      )
      ORDER BY pp.display_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_providers
  FROM public.provider_profiles pp
  WHERE EXISTS (
    SELECT 1 FROM public.services s WHERE s.provider_id = pp.id
  );

  -- Paginated filtered service directory using single CTE + window count
  WITH req_agg AS (
    SELECT
      sr.service_id,
      count(*)::integer AS total_requests,
      count(*) FILTER (WHERE sr.status IN ('pending', 'accepted', 'in_progress'))::integer AS active_requests,
      count(*) FILTER (WHERE sr.status = 'completed')::integer AS completed_requests
    FROM public.service_requests sr
    GROUP BY sr.service_id
  ),
  prov_rev_agg AS (
    SELECT
      r.provider_id,
      COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0) AS average_rating,
      count(*)::integer AS total_reviews
    FROM public.reviews r
    WHERE r.is_visible = true
    GROUP BY r.provider_id
  ),
  filtered AS (
    SELECT
      s.id,
      s.slug,
      s.title_ar,
      s.title_en,
      s.description_ar,
      s.description_en,
      s.cover_image_url,
      s.pricing_model::text AS pricing_model,
      s.price_amount,
      s.currency_code,
      s.pricing_unit,
      s.delivery_type::text AS delivery_type,
      COALESCE(NULLIF(btrim(s.city), ''), NULLIF(btrim(pp.city), '')) AS city,
      COALESCE(NULLIF(btrim(s.area), ''), NULLIF(btrim(pp.area), '')) AS area,
      s.status::text AS status,
      s.is_active,
      s.created_at,
      s.updated_at,
      -- Provider public/operational metadata only (zero private phone/email/whatsapp)
      pp.id AS provider_id,
      pp.user_id AS provider_user_id,
      pp.display_name AS provider_display_name,
      pp.slug AS provider_slug,
      pr.avatar_url AS provider_avatar_url,
      pp.verification_status::text AS provider_verification_status,
      pp.is_published AS provider_is_published,
      COALESCE(pr.account_status, 'active') AS provider_account_status,
      COALESCE(pr.is_active, true) AS provider_profile_is_active,
      COALESCE(pra.average_rating, 0) AS provider_average_rating,
      COALESCE(pra.total_reviews, 0) AS provider_total_reviews,
      -- Category & Subcategory metadata
      c.id AS category_id,
      c.name_ar AS category_name_ar,
      c.name_en AS category_name_en,
      c.is_active AS category_is_active,
      sc.id AS subcategory_id,
      sc.name_ar AS subcategory_name_ar,
      sc.name_en AS subcategory_name_en,
      sc.is_active AS subcategory_is_active,
      -- Request aggregates
      COALESCE(ra.total_requests, 0) AS requests_count,
      COALESCE(ra.active_requests, 0) AS active_requests_count,
      COALESCE(ra.completed_requests, 0) AS completed_requests_count,
      -- Reactivation eligibility check
      CASE
        WHEN s.status = 'published' THEN 'already_published'
        WHEN COALESCE(pr.is_active, false) = false OR COALESCE(pr.account_status, 'suspended') <> 'active' THEN 'provider_suspended'
        WHEN pp.is_published = false THEN 'provider_unpublished'
        WHEN c.is_active = false THEN 'category_inactive'
        WHEN s.subcategory_id IS NOT NULL AND COALESCE(sc.is_active, false) = false THEN 'subcategory_inactive'
        ELSE NULL
      END AS reactivation_block_reason,
      count(*) OVER() AS full_count
    FROM public.services s
    INNER JOIN public.provider_profiles pp ON pp.id = s.provider_id
    INNER JOIN public.profiles pr ON pr.id = pp.user_id
    INNER JOIN public.categories c ON c.id = s.category_id
    LEFT JOIN public.subcategories sc ON sc.id = s.subcategory_id
    LEFT JOIN req_agg ra ON ra.service_id = s.id
    LEFT JOIN prov_rev_agg pra ON pra.provider_id = pp.id
    WHERE
      (v_status = 'all' OR s.status::text = v_status)
      AND (p_category_id IS NULL OR s.category_id = p_category_id)
      AND (p_subcategory_id IS NULL OR s.subcategory_id = p_subcategory_id)
      AND (v_pricing = 'all' OR s.pricing_model::text = v_pricing)
      AND (p_provider_id IS NULL OR s.provider_id = p_provider_id)
      AND (
        v_city IS NULL
        OR lower(btrim(COALESCE(s.city, pp.city, ''))) = lower(v_city)
      )
      AND (
        v_search IS NULL
        OR s.title_ar ILIKE '%' || v_search || '%'
        OR COALESCE(s.title_en, '') ILIKE '%' || v_search || '%'
        OR s.slug ILIKE '%' || v_search || '%'
        OR pp.display_name ILIKE '%' || v_search || '%'
        OR COALESCE(s.city, pp.city, '') ILIKE '%' || v_search || '%'
        OR c.name_ar ILIKE '%' || v_search || '%'
        OR c.name_en ILIKE '%' || v_search || '%'
      )
    ORDER BY s.created_at DESC, s.id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(MAX(full_count), 0),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', f.id,
          'slug', f.slug,
          'title_ar', f.title_ar,
          'title_en', f.title_en,
          'description_ar', f.description_ar,
          'description_en', f.description_en,
          'cover_image_url', f.cover_image_url,
          'pricing_model', f.pricing_model,
          'price_amount', f.price_amount,
          'currency_code', f.currency_code,
          'pricing_unit', f.pricing_unit,
          'delivery_type', f.delivery_type,
          'city', f.city,
          'area', f.area,
          'status', f.status,
          'is_active', f.is_active,
          'created_at', f.created_at,
          'updated_at', f.updated_at,
          'provider', jsonb_build_object(
            'id', f.provider_id,
            'user_id', f.provider_user_id,
            'display_name', f.provider_display_name,
            'slug', f.provider_slug,
            'avatar_url', f.provider_avatar_url,
            'verification_status', f.provider_verification_status,
            'is_published', f.provider_is_published,
            'account_status', f.provider_account_status,
            'profile_is_active', f.provider_profile_is_active,
            'average_rating', f.provider_average_rating,
            'total_reviews', f.provider_total_reviews
          ),
          'category', jsonb_build_object(
            'id', f.category_id,
            'name_ar', f.category_name_ar,
            'name_en', f.category_name_en,
            'is_active', f.category_is_active
          ),
          'subcategory', CASE
            WHEN f.subcategory_id IS NOT NULL THEN jsonb_build_object(
              'id', f.subcategory_id,
              'name_ar', f.subcategory_name_ar,
              'name_en', f.subcategory_name_en,
              'is_active', f.subcategory_is_active
            )
            ELSE NULL
          END,
          'requests_count', f.requests_count,
          'active_requests_count', f.active_requests_count,
          'completed_requests_count', f.completed_requests_count,
          'can_delete', (f.requests_count = 0),
          'can_reactivate', (f.status <> 'published' AND f.reactivation_block_reason IS NULL),
          'reactivation_block_reason', f.reactivation_block_reason
        )
        ORDER BY f.created_at DESC, f.id DESC
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items
  FROM filtered f;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total_count,
    'limit', v_limit,
    'offset', v_offset,
    'summary', COALESCE(
      v_summary,
      jsonb_build_object(
        'total', 0,
        'published', 0,
        'draft', 0,
        'inactive', 0,
        'with_active_requests', 0
      )
    ),
    'filter_options', jsonb_build_object(
      'categories', v_categories,
      'subcategories', v_subcategories,
      'cities', v_cities,
      'providers', v_providers
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_services(text, text, uuid, uuid, text, text, uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_services(text, text, uuid, uuid, text, text, uuid, integer, integer) TO authenticated, service_role;

-- ============================================================================
-- 4. Read RPC: `public.admin_get_service_detail`
--    Requires `services:read` (or `services:manage`).
--    Audit history included strictly when caller holds `audit:read`.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_get_service_detail(
  p_service_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_row record;
  v_req_stats jsonb;
  v_rating_stats jsonb;
  v_audit_logs jsonb := '[]'::jsonb;
  v_can_read_audit boolean := false;
  v_block_reason text := NULL;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_read_admin_services() THEN
    RAISE EXCEPTION 'FORBIDDEN: services:read permission required.';
  END IF;

  IF p_service_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: service_id is required.';
  END IF;

  SELECT
    s.*,
    pp.id AS prov_id,
    pp.user_id AS prov_user_id,
    pp.display_name AS prov_display_name,
    pp.slug AS prov_slug,
    pr.avatar_url AS prov_avatar_url,
    pp.verification_status::text AS prov_verification_status,
    pp.is_published AS prov_is_published,
    pp.city AS prov_city,
    pp.area AS prov_area,
    COALESCE(prov_rev.average_rating, 0) AS prov_average_rating,
    COALESCE(prov_rev.total_reviews, 0) AS prov_total_reviews,
    COALESCE(pr.account_status, 'active') AS prov_account_status,
    COALESCE(pr.is_active, true) AS prov_profile_is_active,
    c.name_ar AS cat_name_ar,
    c.name_en AS cat_name_en,
    c.is_active AS cat_is_active,
    sc.name_ar AS sub_name_ar,
    sc.name_en AS sub_name_en,
    sc.is_active AS sub_is_active
  INTO v_row
  FROM public.services s
  INNER JOIN public.provider_profiles pp ON pp.id = s.provider_id
  INNER JOIN public.profiles pr ON pr.id = pp.user_id
  INNER JOIN public.categories c ON c.id = s.category_id
  LEFT JOIN public.subcategories sc ON sc.id = s.subcategory_id
  LEFT JOIN LATERAL (
    SELECT
      COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0) AS average_rating,
      count(*)::integer AS total_reviews
    FROM public.reviews r
    WHERE r.provider_id = pp.id
      AND r.is_visible = true
  ) prov_rev ON true
  WHERE s.id = p_service_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service does not exist.';
  END IF;

  -- Request status breakdown
  SELECT jsonb_build_object(
    'total', count(*)::integer,
    'active', count(*) FILTER (WHERE sr.status IN ('pending', 'accepted', 'in_progress'))::integer,
    'pending', count(*) FILTER (WHERE sr.status = 'pending')::integer,
    'accepted', count(*) FILTER (WHERE sr.status = 'accepted')::integer,
    'in_progress', count(*) FILTER (WHERE sr.status = 'in_progress')::integer,
    'completed', count(*) FILTER (WHERE sr.status = 'completed')::integer,
    'cancelled', count(*) FILTER (WHERE sr.status = 'cancelled')::integer,
    'declined', count(*) FILTER (WHERE sr.status IN ('rejected', 'declined'))::integer
  )
  INTO v_req_stats
  FROM public.service_requests sr
  WHERE sr.service_id = p_service_id;

  -- Visible service-level review rating summary (via completed service requests)
  SELECT jsonb_build_object(
    'service_average_rating', COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0),
    'service_reviews_count', count(r.id)::integer,
    'provider_average_rating', COALESCE(v_row.prov_average_rating, 0),
    'provider_total_reviews', COALESCE(v_row.prov_total_reviews, 0)
  )
  INTO v_rating_stats
  FROM public.service_requests sr
  INNER JOIN public.reviews r ON r.service_request_id = sr.id
  WHERE sr.service_id = p_service_id
    AND r.is_visible = true;

  -- Reactivation eligibility evaluation
  IF v_row.status::text = 'published' THEN
    v_block_reason := 'already_published';
  ELSIF v_row.prov_profile_is_active = false OR v_row.prov_account_status <> 'active' THEN
    v_block_reason := 'provider_suspended';
  ELSIF v_row.prov_is_published = false THEN
    v_block_reason := 'provider_unpublished';
  ELSIF v_row.cat_is_active = false THEN
    v_block_reason := 'category_inactive';
  ELSIF v_row.subcategory_id IS NOT NULL AND COALESCE(v_row.sub_is_active, false) = false THEN
    v_block_reason := 'subcategory_inactive';
  END IF;

  v_can_read_audit := public.has_admin_permission('audit:read');
  IF v_can_read_audit THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', l.id,
          'action_type', l.action_type,
          'reason', l.reason,
          'previous_data', l.previous_data,
          'new_data', l.new_data,
          'admin_id', l.admin_id,
          'admin_name', COALESCE(ap.full_name, 'Admin'),
          'created_at', l.created_at
        )
        ORDER BY l.created_at DESC
      ),
      '[]'::jsonb
    )
    INTO v_audit_logs
    FROM (
      SELECT *
      FROM public.admin_activity_logs aal
      WHERE aal.entity_type = 'service'
        AND aal.entity_id = p_service_id::text
      ORDER BY aal.created_at DESC
      LIMIT 15
    ) l
    LEFT JOIN public.profiles ap ON ap.id = l.admin_id;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'slug', v_row.slug,
    'title_ar', v_row.title_ar,
    'title_en', v_row.title_en,
    'description_ar', v_row.description_ar,
    'description_en', v_row.description_en,
    'cover_image_url', v_row.cover_image_url,
    'pricing_model', v_row.pricing_model::text,
    'price_amount', v_row.price_amount,
    'currency_code', v_row.currency_code,
    'pricing_unit', v_row.pricing_unit,
    'delivery_type', v_row.delivery_type::text,
    'city', COALESCE(NULLIF(btrim(v_row.city), ''), NULLIF(btrim(v_row.prov_city), '')),
    'area', COALESCE(NULLIF(btrim(v_row.area), ''), NULLIF(btrim(v_row.prov_area), '')),
    'status', v_row.status::text,
    'is_active', v_row.is_active,
    'created_at', v_row.created_at,
    'updated_at', v_row.updated_at,
    'provider', jsonb_build_object(
      'id', v_row.prov_id,
      'user_id', v_row.prov_user_id,
      'display_name', v_row.prov_display_name,
      'slug', v_row.prov_slug,
      'avatar_url', v_row.prov_avatar_url,
      'verification_status', v_row.prov_verification_status,
      'is_published', v_row.prov_is_published,
      'account_status', v_row.prov_account_status,
      'profile_is_active', v_row.prov_profile_is_active,
      'average_rating', v_row.prov_average_rating,
      'total_reviews', v_row.prov_total_reviews
    ),
    'category', jsonb_build_object(
      'id', v_row.category_id,
      'name_ar', v_row.cat_name_ar,
      'name_en', v_row.cat_name_en,
      'is_active', v_row.cat_is_active
    ),
    'subcategory', CASE
      WHEN v_row.subcategory_id IS NOT NULL THEN jsonb_build_object(
        'id', v_row.subcategory_id,
        'name_ar', v_row.sub_name_ar,
        'name_en', v_row.sub_name_en,
        'is_active', v_row.sub_is_active
      )
      ELSE NULL
    END,
    'requests', v_req_stats,
    'ratings', v_rating_stats,
    'can_delete', ((v_req_stats->>'total')::integer = 0),
    'can_reactivate', (v_row.status::text <> 'published' AND v_block_reason IS NULL),
    'reactivation_block_reason', v_block_reason,
    'can_read_audit', v_can_read_audit,
    'audit_logs', v_audit_logs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_service_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_service_detail(uuid) TO authenticated, service_role;

-- ============================================================================
-- 5. Atomic RPC: `public.admin_deactivate_service`
--    Requires `services:manage` + mandatory reason.
--    Updates status -> 'inactive', records audit log, notifies provider.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_deactivate_service(
  p_service_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_service public.services%ROWTYPE;
  v_provider_user_id uuid;
  v_owner_locale text := 'ar';
  v_service_label text;
  v_notif_title text;
  v_notif_message text;
  v_audit_id uuid;
  v_notification_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('services:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: services:manage permission required.';
  END IF;

  IF p_service_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: service_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a deactivation reason of at least 5 characters is required.';
  END IF;

  IF char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_service
  FROM public.services
  WHERE id = p_service_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service does not exist.';
  END IF;

  IF v_service.status = 'inactive' THEN
    RAISE EXCEPTION 'NO_STATUS_CHANGE: service is already inactive.';
  END IF;

  SELECT pp.user_id, CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_provider_user_id, v_owner_locale
  FROM public.provider_profiles pp
  INNER JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.id = v_service.provider_id;

  v_owner_locale := COALESCE(v_owner_locale, 'ar');

  UPDATE public.services
  SET status = 'inactive'
  WHERE id = v_service.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service',
    v_service.id::text,
    'deactivate_service',
    jsonb_build_object(
      'status', v_service.status::text,
      'is_active', v_service.is_active,
      'title_ar', v_service.title_ar,
      'title_en', v_service.title_en
    ),
    jsonb_build_object(
      'status', 'inactive',
      'is_active', false,
      'title_ar', v_service.title_ar,
      'title_en', v_service.title_en
    ),
    v_clean_reason
  );

  IF v_provider_user_id IS NOT NULL THEN
    IF v_owner_locale = 'en' THEN
      v_service_label := COALESCE(NULLIF(btrim(v_service.title_en), ''), v_service.title_ar);
      v_notif_title := 'Service Deactivated by Administration';
      v_notif_message := left(
        format(
          'Your service "%s" has been deactivated by platform administration and hidden from public listings. Reason: %s',
          v_service_label,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_service_label := v_service.title_ar;
      v_notif_title := 'تم تعطيل خدمة من قبل الإدارة';
      v_notif_message := left(
        format(
          'قامت إدارة المنصة بتعطيل خدمتك "%s" وإخفائها مؤقتاً من العرض العام. السبب: %s',
          v_service_label,
          v_clean_reason
        ),
        1000
      );
    END IF;

    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    ) VALUES (
      v_provider_user_id,
      'system_announcement',
      v_notif_title,
      v_notif_message,
      NULL,
      false
    )
    RETURNING id INTO v_notification_id;
  END IF;

  RETURN jsonb_build_object(
    'service_id', v_service.id,
    'slug', v_service.slug,
    'previous_status', v_service.status::text,
    'status', 'inactive',
    'audit_log_id', v_audit_id,
    'notification_id', v_notification_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_deactivate_service(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_deactivate_service(uuid, text) TO authenticated, service_role;

-- ============================================================================
-- 6. Atomic RPC: `public.admin_reactivate_service`
--    Requires `services:manage`.
--    Verifies provider account active, provider published, and category/
--    subcategory active before publishing; records audit + notifies provider.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_reactivate_service(
  p_service_id uuid,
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
  v_service public.services%ROWTYPE;
  v_provider record;
  v_category record;
  v_subcategory record;
  v_owner_locale text := 'ar';
  v_service_label text;
  v_notif_title text;
  v_notif_message text;
  v_audit_id uuid;
  v_notification_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('services:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: services:manage permission required.';
  END IF;

  IF p_service_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: service_id is required.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_service
  FROM public.services
  WHERE id = p_service_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service does not exist.';
  END IF;

  IF v_service.status = 'published' THEN
    RAISE EXCEPTION 'NO_STATUS_CHANGE: service is already published.';
  END IF;

  -- Check provider account & publication eligibility
  SELECT
    pp.id,
    pp.user_id,
    pp.is_published,
    COALESCE(p.is_active, false) AS profile_is_active,
    COALESCE(p.account_status, 'suspended') AS account_status,
    CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END AS preferred_locale
  INTO v_provider
  FROM public.provider_profiles pp
  INNER JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.id = v_service.provider_id;

  IF NOT FOUND OR v_provider.profile_is_active = false OR v_provider.account_status <> 'active' THEN
    RAISE EXCEPTION 'PROVIDER_ACCOUNT_SUSPENDED: cannot publish service because the provider account is suspended or inactive.';
  END IF;

  IF v_provider.is_published = false THEN
    RAISE EXCEPTION 'PROVIDER_UNPUBLISHED: cannot publish service while the provider profile is hidden from the marketplace.';
  END IF;

  -- Check category & optional subcategory active status
  SELECT id, is_active
  INTO v_category
  FROM public.categories
  WHERE id = v_service.category_id;

  IF NOT FOUND OR v_category.is_active = false THEN
    RAISE EXCEPTION 'CATEGORY_INACTIVE: cannot publish service while its category is inactive.';
  END IF;

  IF v_service.subcategory_id IS NOT NULL THEN
    SELECT id, category_id, is_active
    INTO v_subcategory
    FROM public.subcategories
    WHERE id = v_service.subcategory_id;

    IF NOT FOUND
       OR v_subcategory.is_active = false
       OR v_subcategory.category_id <> v_service.category_id THEN
      RAISE EXCEPTION 'SUBCATEGORY_INACTIVE: cannot publish service while its subcategory is inactive or mismatched.';
    END IF;
  END IF;

  UPDATE public.services
  SET status = 'published'
  WHERE id = v_service.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service',
    v_service.id::text,
    'reactivate_service',
    jsonb_build_object(
      'status', v_service.status::text,
      'is_active', v_service.is_active,
      'title_ar', v_service.title_ar,
      'title_en', v_service.title_en
    ),
    jsonb_build_object(
      'status', 'published',
      'is_active', true,
      'title_ar', v_service.title_ar,
      'title_en', v_service.title_en
    ),
    v_clean_reason
  );

  v_owner_locale := COALESCE(v_provider.preferred_locale, 'ar');
  IF v_owner_locale = 'en' THEN
    v_service_label := COALESCE(NULLIF(btrim(v_service.title_en), ''), v_service.title_ar);
    v_notif_title := 'Service Reactivated & Published';
    v_notif_message := left(
      format(
        'Your service "%s" has been reactivated by platform administration and is now visible in public listings.',
        v_service_label
      ),
      1000
    );
  ELSE
    v_service_label := v_service.title_ar;
    v_notif_title := 'تمت إعادة تفعيل خدمتك';
    v_notif_message := left(
      format(
        'قامت إدارة المنصة بإعادة تفعيل خدمتك "%s" وأصبحت ظاهرة مجدداً للعملاء.',
        v_service_label
      ),
      1000
    );
  END IF;

  INSERT INTO public.notifications (
    recipient_id,
    type,
    title,
    message,
    related_entity_id,
    is_read
  ) VALUES (
    v_provider.user_id,
    'system_announcement',
    v_notif_title,
    v_notif_message,
    NULL,
    false
  )
  RETURNING id INTO v_notification_id;

  RETURN jsonb_build_object(
    'service_id', v_service.id,
    'slug', v_service.slug,
    'previous_status', v_service.status::text,
    'status', 'published',
    'audit_log_id', v_audit_id,
    'notification_id', v_notification_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_reactivate_service(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reactivate_service(uuid, text) TO authenticated, service_role;

-- ============================================================================
-- 7. Atomic RPC: `public.admin_recategorize_service`
--    Requires `services:manage`.
--    Validates category & subcategory relationship + active status, updates
--    service, records full before/after audit snapshot, and notifies provider.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_recategorize_service(
  p_service_id uuid,
  p_category_id uuid,
  p_subcategory_id uuid DEFAULT NULL,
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
  v_service public.services%ROWTYPE;
  v_old_cat record;
  v_old_sub record;
  v_new_cat record;
  v_new_sub record;
  v_provider_user_id uuid;
  v_owner_locale text := 'ar';
  v_service_label text;
  v_notif_title text;
  v_notif_message text;
  v_audit_id uuid;
  v_notification_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('services:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: services:manage permission required.';
  END IF;

  IF p_service_id IS NULL OR p_category_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: service_id and category_id are required.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_service
  FROM public.services
  WHERE id = p_service_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service does not exist.';
  END IF;

  -- Validate target category exists & is active
  SELECT id, name_ar, name_en, is_active
  INTO v_new_cat
  FROM public.categories
  WHERE id = p_category_id;

  IF NOT FOUND OR v_new_cat.is_active = false THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: target category does not exist or is inactive.';
  END IF;

  -- Validate optional target subcategory exists, is active, and belongs to target category
  IF p_subcategory_id IS NOT NULL THEN
    SELECT id, category_id, name_ar, name_en, is_active
    INTO v_new_sub
    FROM public.subcategories
    WHERE id = p_subcategory_id;

    IF NOT FOUND
       OR v_new_sub.is_active = false
       OR v_new_sub.category_id <> p_category_id THEN
      RAISE EXCEPTION 'INVALID_SUBCATEGORY: target subcategory must be active and belong to the chosen category.';
    END IF;
  END IF;

  IF v_service.category_id = p_category_id
     AND v_service.subcategory_id IS NOT DISTINCT FROM p_subcategory_id THEN
    RAISE EXCEPTION 'NO_CATEGORY_CHANGE: service is already assigned to this category and subcategory.';
  END IF;

  -- Load previous labels for rich audit snapshot
  SELECT id, name_ar, name_en
  INTO v_old_cat
  FROM public.categories
  WHERE id = v_service.category_id;

  IF v_service.subcategory_id IS NOT NULL THEN
    SELECT id, name_ar, name_en
    INTO v_old_sub
    FROM public.subcategories
    WHERE id = v_service.subcategory_id;
  END IF;

  UPDATE public.services
  SET
    category_id = p_category_id,
    subcategory_id = p_subcategory_id
  WHERE id = v_service.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service',
    v_service.id::text,
    'recategorize_service',
    jsonb_build_object(
      'category_id', v_service.category_id,
      'category_name_ar', v_old_cat.name_ar,
      'category_name_en', v_old_cat.name_en,
      'subcategory_id', v_service.subcategory_id,
      'subcategory_name_ar', CASE WHEN v_service.subcategory_id IS NOT NULL THEN v_old_sub.name_ar ELSE NULL END,
      'subcategory_name_en', CASE WHEN v_service.subcategory_id IS NOT NULL THEN v_old_sub.name_en ELSE NULL END
    ),
    jsonb_build_object(
      'category_id', v_new_cat.id,
      'category_name_ar', v_new_cat.name_ar,
      'category_name_en', v_new_cat.name_en,
      'subcategory_id', p_subcategory_id,
      'subcategory_name_ar', CASE WHEN p_subcategory_id IS NOT NULL THEN v_new_sub.name_ar ELSE NULL END,
      'subcategory_name_en', CASE WHEN p_subcategory_id IS NOT NULL THEN v_new_sub.name_en ELSE NULL END
    ),
    v_clean_reason
  );

  SELECT pp.user_id, CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_provider_user_id, v_owner_locale
  FROM public.provider_profiles pp
  INNER JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.id = v_service.provider_id;

  IF v_provider_user_id IS NOT NULL THEN
    v_owner_locale := COALESCE(v_owner_locale, 'ar');
    IF v_owner_locale = 'en' THEN
      v_service_label := COALESCE(NULLIF(btrim(v_service.title_en), ''), v_service.title_ar);
      v_notif_title := 'Service Category Updated';
      v_notif_message := left(
        format(
          'Platform administration moved your service "%s" to category "%s".',
          v_service_label,
          v_new_cat.name_en
        ),
        1000
      );
    ELSE
      v_service_label := v_service.title_ar;
      v_notif_title := 'تم تحديث تصنيف خدمتك';
      v_notif_message := left(
        format(
          'قامت إدارة المنصة بتحديث تصنيف خدمتك "%s" إلى تصنيف "%s".',
          v_service_label,
          v_new_cat.name_ar
        ),
        1000
      );
    END IF;

    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    ) VALUES (
      v_provider_user_id,
      'system_announcement',
      v_notif_title,
      v_notif_message,
      NULL,
      false
    )
    RETURNING id INTO v_notification_id;
  END IF;

  RETURN jsonb_build_object(
    'service_id', v_service.id,
    'category_id', p_category_id,
    'subcategory_id', p_subcategory_id,
    'audit_log_id', v_audit_id,
    'notification_id', v_notification_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_recategorize_service(uuid, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_recategorize_service(uuid, uuid, uuid, text) TO authenticated, service_role;

-- ============================================================================
-- 8. Atomic RPC: `public.admin_delete_service`
--    Requires `services:manage` + mandatory reason.
--    Strictly blocks deletion if active OR historical requests exist
--    (protecting `fk_service_requests_service ON DELETE RESTRICT`).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_delete_service(
  p_service_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_service public.services%ROWTYPE;
  v_active_requests integer := 0;
  v_total_requests integer := 0;
  v_provider_user_id uuid;
  v_owner_locale text := 'ar';
  v_service_label text;
  v_notif_title text;
  v_notif_message text;
  v_audit_id uuid;
  v_notification_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('services:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: services:manage permission required.';
  END IF;

  IF p_service_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: service_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a deletion reason of at least 5 characters is required.';
  END IF;

  IF char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_service
  FROM public.services
  WHERE id = p_service_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service does not exist.';
  END IF;

  -- Check service request relationships BEFORE attempting deletion
  SELECT
    count(*) FILTER (WHERE sr.status IN ('pending', 'accepted', 'in_progress'))::integer,
    count(*)::integer
  INTO v_active_requests, v_total_requests
  FROM public.service_requests sr
  WHERE sr.service_id = v_service.id;

  IF v_active_requests > 0 THEN
    RAISE EXCEPTION 'SERVICE_HAS_ACTIVE_REQUESTS:%', v_active_requests;
  END IF;

  IF v_total_requests > 0 THEN
    RAISE EXCEPTION 'SERVICE_HAS_HISTORICAL_REQUESTS:%', v_total_requests;
  END IF;

  SELECT pp.user_id, CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_provider_user_id, v_owner_locale
  FROM public.provider_profiles pp
  INNER JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.id = v_service.provider_id;

  DELETE FROM public.services
  WHERE id = v_service.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service',
    v_service.id::text,
    'delete_service',
    jsonb_build_object(
      'id', v_service.id,
      'slug', v_service.slug,
      'provider_id', v_service.provider_id,
      'category_id', v_service.category_id,
      'subcategory_id', v_service.subcategory_id,
      'title_ar', v_service.title_ar,
      'title_en', v_service.title_en,
      'pricing_model', v_service.pricing_model::text,
      'price_amount', v_service.price_amount,
      'currency_code', v_service.currency_code,
      'status', v_service.status::text
    ),
    NULL,
    v_clean_reason
  );

  IF v_provider_user_id IS NOT NULL THEN
    v_owner_locale := COALESCE(v_owner_locale, 'ar');
    IF v_owner_locale = 'en' THEN
      v_service_label := COALESCE(NULLIF(btrim(v_service.title_en), ''), v_service.title_ar);
      v_notif_title := 'Service Removed by Administration';
      v_notif_message := left(
        format(
          'Your service "%s" was removed by platform administration. Reason: %s',
          v_service_label,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_service_label := v_service.title_ar;
      v_notif_title := 'تم حذف خدمة من قبل الإدارة';
      v_notif_message := left(
        format(
          'قامت إدارة المنصة بحذف خدمتك "%s". السبب: %s',
          v_service_label,
          v_clean_reason
        ),
        1000
      );
    END IF;

    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    ) VALUES (
      v_provider_user_id,
      'system_announcement',
      v_notif_title,
      v_notif_message,
      NULL,
      false
    )
    RETURNING id INTO v_notification_id;
  END IF;

  RETURN jsonb_build_object(
    'service_id', v_service.id,
    'slug', v_service.slug,
    'deleted', true,
    'audit_log_id', v_audit_id,
    'notification_id', v_notification_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_service(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_service(uuid, text) TO authenticated, service_role;

COMMIT;
