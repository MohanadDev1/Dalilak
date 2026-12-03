-- ============================================================================
-- Migration: 052_wp04_audit_hardening_and_status_sync
-- Work Package: WP-04 — Independent Security Audit, Integration & Regression
--
-- Purpose:
--   Remediates concrete P1/P2 security, integrity, RBAC, and regression
--   findings discovered during the independent WP-04 audit of WP-01 (049),
--   WP-02 (050), and WP-03 (051) — strictly append-only without mutating any
--   historical migrations:
--
--   1. AUDIT-01 (P1 Regression): Synchronize `public.get_request_counterpart_profile`
--      with WP-01's 8-state order lifecycle (`delivered`, `revision_requested`)
--      and harden `SET search_path = public, pg_catalog`.
--   2. AUDIT-02 (P1 Regression): Synchronize `admin_list_services`,
--      `admin_get_service_detail`, and `admin_delete_service` active-request
--      counts and delete guards to include `delivered` and `revision_requested`.
--   3. AUDIT-03 (P1 Security/Integrity): Harden `submit_request_delivery` to
--      verify actual `storage.objects` byte size and MIME metadata (blocking
--      client file-size quota spoofing and 0-byte incomplete uploads) and
--      reject duplicate staged paths; tighten `request-deliveries` storage
--      INSERT/DELETE policies so committed delivery files are permanently
--      immutable in Storage as well as PostgreSQL.
--   4. AUDIT-04 (P1 Security/Integrity): Harden `validate_payment_receipt_lifecycle`
--      to enforce strict `<request_id>/<customer_id>/` storage-path binding
--      and traversal rejection, remove the unnecessary admin bypass on receipt
--      INSERT, and make all payment receipt records non-deletable for
--      authenticated actors (including admins).
--   5. AUDIT-06 (P2 RBAC Regression): Restore `providers:read` permission
--      access in `provider_payment_methods_select_authorized` alongside
--      `can_read_admin_payments()` and all post-acceptance order statuses.
--   6. AUDIT-07 (P2 Advisor Hardening): Pin `SET search_path = public, pg_catalog`
--      on `public.is_open_order_chat_status(text)`.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. AUDIT-01 (P1): Sync `public.get_request_counterpart_profile` with WP-01
--    Includes `delivered` and `revision_requested` in active coordination so
--    providers do not lose opted-in customer contact during delivery & revision.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_request_counterpart_profile(
  p_request_id uuid
)
RETURNS TABLE (
  user_id uuid,
  counterpart_role text,
  full_name text,
  avatar_url text,
  city text,
  area text,
  phone text,
  contact_email text,
  is_phone_visible boolean,
  is_email_visible boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_req record;
  v_counterpart_user_id uuid;
  v_counterpart_role text;
  v_is_active_coordination boolean := false;
  v_profile record;
  v_allow_phone boolean := false;
  v_allow_email boolean := false;
BEGIN
  IF v_uid IS NULL OR p_request_id IS NULL THEN
    RETURN;
  END IF;

  SELECT
    sr.id,
    sr.customer_id,
    sr.provider_id,
    sr.status,
    pp.user_id AS provider_user_id
  INTO v_req
  FROM public.service_requests sr
  JOIN public.provider_profiles pp ON pp.id = sr.provider_id
  WHERE sr.id = p_request_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_uid = v_req.customer_id THEN
    v_counterpart_user_id := v_req.provider_user_id;
    v_counterpart_role := 'provider';
  ELSIF v_uid = v_req.provider_user_id THEN
    v_counterpart_user_id := v_req.customer_id;
    v_counterpart_role := 'customer';
  ELSE
    RETURN;
  END IF;

  v_is_active_coordination := (
    v_req.status IN (
      'accepted',
      'in_progress',
      'delivered',
      'revision_requested',
      'completed'
    )
  );

  SELECT
    p.id,
    p.full_name,
    p.avatar_url,
    p.city,
    p.area,
    p.phone,
    p.contact_email,
    COALESCE(p.is_phone_visible, false) AS is_phone_visible,
    COALESCE(p.is_email_visible, false) AS is_email_visible,
    (p.is_active = true AND p.account_status = 'active') AS is_account_active
  INTO v_profile
  FROM public.profiles p
  WHERE p.id = v_counterpart_user_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_profile.is_account_active THEN
    IF v_counterpart_role = 'provider' THEN
      v_allow_phone := v_profile.is_phone_visible;
      v_allow_email := v_profile.is_email_visible;
    ELSE
      v_allow_phone := v_is_active_coordination AND v_profile.is_phone_visible;
      v_allow_email := v_is_active_coordination AND v_profile.is_email_visible;
    END IF;
  END IF;

  RETURN QUERY SELECT
    v_profile.id,
    v_counterpart_role,
    v_profile.full_name,
    v_profile.avatar_url,
    v_profile.city,
    v_profile.area,
    CASE WHEN v_allow_phone THEN v_profile.phone ELSE NULL END,
    CASE WHEN v_allow_email THEN v_profile.contact_email ELSE NULL END,
    v_allow_phone,
    v_allow_email;
END;
$$;

COMMENT ON FUNCTION public.get_request_counterpart_profile(uuid) IS
  'WP-04 hardened: Returns safe counterpart identity and opt-in contact details strictly for authorized request participants across accepted, in_progress, delivered, revision_requested, and completed orders.';

REVOKE ALL ON FUNCTION public.get_request_counterpart_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_request_counterpart_profile(uuid) TO authenticated, service_role;

-- ============================================================================
-- 2. AUDIT-02 (P1): Sync Admin Services Active-Request Counts & Delete Guard
--    Counts `delivered` and `revision_requested` as active orders consistently
--    with `src/features/admin/services/queries/admin-service-queries.ts`.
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
          AND sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')
      )
    )::bigint
  )
  INTO v_summary
  FROM public.services s;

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

  WITH req_agg AS (
    SELECT
      sr.service_id,
      count(*)::integer AS total_requests,
      count(*) FILTER (
        WHERE sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')
      )::integer AS active_requests,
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
      c.id AS category_id,
      c.name_ar AS category_name_ar,
      c.name_en AS category_name_en,
      c.is_active AS category_is_active,
      sc.id AS subcategory_id,
      sc.name_ar AS subcategory_name_ar,
      sc.name_en AS subcategory_name_en,
      sc.is_active AS subcategory_is_active,
      COALESCE(ra.total_requests, 0) AS requests_count,
      COALESCE(ra.active_requests, 0) AS active_requests_count,
      COALESCE(ra.completed_requests, 0) AS completed_requests_count,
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

  SELECT jsonb_build_object(
    'total', count(*)::integer,
    'active', count(*) FILTER (
      WHERE sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')
    )::integer,
    'pending', count(*) FILTER (WHERE sr.status = 'pending')::integer,
    'accepted', count(*) FILTER (WHERE sr.status = 'accepted')::integer,
    'in_progress', count(*) FILTER (WHERE sr.status = 'in_progress')::integer,
    'delivered', count(*) FILTER (WHERE sr.status = 'delivered')::integer,
    'revision_requested', count(*) FILTER (WHERE sr.status = 'revision_requested')::integer,
    'completed', count(*) FILTER (WHERE sr.status = 'completed')::integer,
    'cancelled', count(*) FILTER (WHERE sr.status = 'cancelled')::integer,
    'declined', count(*) FILTER (WHERE sr.status IN ('rejected', 'declined'))::integer
  )
  INTO v_req_stats
  FROM public.service_requests sr
  WHERE sr.service_id = p_service_id;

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

  SELECT
    count(*) FILTER (
      WHERE sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')
    )::integer,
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

-- ============================================================================
-- 3. AUDIT-03 (P1): Harden `submit_request_delivery` & Delivery Storage RLS
--    - Authoritatively inspects `storage.objects.metadata->>'size'` and
--      `metadata->>'mimetype'` so malicious RPC callers cannot spoof `file_size`
--      to bypass the 25 MB request quota or attach 0-byte incomplete objects.
--    - Rejects duplicate `storage_path` entries within a batch or reused from
--      a prior delivery.
--    - Tightens `request-deliveries` storage INSERT policy to require
--      `status = 'in_progress' AND agreement_status = 'approved'`.
--    - Protects committed `request_delivery_files` objects from Storage DELETE
--      even by admins (only uncommitted orphan uploads may be cleaned up).
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "request_deliveries_storage_insert_provider" ON storage.objects;
    CREATE POLICY "request_deliveries_storage_insert_provider"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'request-deliveries'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[2] = (select auth.uid())::text
        AND EXISTS (
          SELECT 1
          FROM public.service_requests sr
          JOIN public.provider_profiles pp ON pp.id = sr.provider_id
          WHERE sr.id::text = (storage.foldername(name))[1]
            AND pp.user_id = (select auth.uid())
            AND sr.status = 'in_progress'
            AND sr.agreement_status = 'approved'
        )
      );

    DROP POLICY IF EXISTS "request_deliveries_storage_delete_cleanup_or_admin" ON storage.objects;
    CREATE POLICY "request_deliveries_storage_delete_cleanup_or_admin"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'request-deliveries'
        AND public.is_account_active((select auth.uid()))
        AND NOT EXISTS (
          SELECT 1
          FROM public.request_delivery_files rdf
          WHERE rdf.storage_path = storage.objects.name
        )
        AND (
          public.has_admin_permission('requests:manage')
          OR (storage.foldername(name))[2] = (select auth.uid())::text
        )
      );
  END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.submit_request_delivery(
  p_request_id uuid,
  p_delivery_mode text,
  p_summary text,
  p_completion_proof_note text DEFAULT NULL,
  p_external_links jsonb DEFAULT '[]'::jsonb,
  p_files jsonb DEFAULT '[]'::jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_clean_mode text := lower(btrim(COALESCE(p_delivery_mode, '')));
  v_clean_summary text := NULLIF(btrim(COALESCE(p_summary, '')), '');
  v_clean_proof text := NULLIF(btrim(COALESCE(p_completion_proof_note, '')), '');
  v_links jsonb := COALESCE(p_external_links, '[]'::jsonb);
  v_files jsonb := COALESCE(p_files, '[]'::jsonb);
  v_sanitized_links jsonb := '[]'::jsonb;
  v_verified_files jsonb := '[]'::jsonb;
  v_seen_paths text[] := ARRAY[]::text[];
  v_link_item jsonb;
  v_link_url text;
  v_link_label text;
  v_file_item jsonb;
  v_storage_path text;
  v_file_name text;
  v_mime_type text;
  v_claimed_size_text text;
  v_claimed_size bigint;
  v_storage_size_text text;
  v_storage_mime text;
  v_effective_size integer;
  v_sha256 text;
  v_existing_total_bytes bigint := 0;
  v_new_total_bytes bigint := 0;
  v_files_count integer := 0;
  v_links_count integer := 0;
  v_expected_prefix text;
  v_next_version integer;
  v_delivery_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_mode NOT IN ('digital_files', 'external_links', 'in_person_proof', 'mixed') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid delivery_mode.';
  END IF;

  IF v_clean_summary IS NULL OR char_length(v_clean_summary) < 10 OR char_length(v_clean_summary) > 4000 THEN
    RAISE EXCEPTION 'DELIVERY_SUMMARY_REQUIRED: Delivery summary must be between 10 and 4000 characters.';
  END IF;

  IF v_clean_proof IS NOT NULL AND (char_length(v_clean_proof) < 5 OR char_length(v_clean_proof) > 2000) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: completion_proof_note must be between 5 and 2000 characters.';
  END IF;

  IF jsonb_typeof(v_links) <> 'array' OR jsonb_array_length(v_links) > 5 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: external_links must be a JSON array with at most 5 items.';
  END IF;

  IF jsonb_typeof(v_files) <> 'array' OR jsonb_array_length(v_files) > 5 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: At most 5 files can be attached per delivery submission.';
  END IF;

  -- Lock parent service_requests row FIRST (consistent WP-01/WP-02 lock ordering)
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  IF v_provider_user_id IS NULL OR v_provider_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can submit work deliveries.';
  END IF;

  IF v_req.status <> 'in_progress' THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Deliveries can only be submitted while the order is in_progress.';
  END IF;

  IF v_req.agreement_status <> 'approved' THEN
    RAISE EXCEPTION 'AGREEMENT_NOT_APPROVED: Financial agreement must be approved by the customer before submitting a delivery.';
  END IF;

  -- Strictly validate every external link (HTTPS only, reject localhost/private hosts/control chars)
  FOR v_link_item IN SELECT * FROM jsonb_array_elements(v_links)
  LOOP
    IF jsonb_typeof(v_link_item) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_EXTERNAL_LINK: Each external link must be an object with url and label.';
    END IF;

    v_link_url := btrim(COALESCE(v_link_item->>'url', ''));
    v_link_label := left(btrim(COALESCE(NULLIF(v_link_item->>'label', ''), v_link_url)), 120);

    IF v_link_url !~* '^https://[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(:[0-9]{1,5})?(/[^\s<>"]*)?$'
       OR char_length(v_link_url) > 500
       OR v_link_url ~* '^https://(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.|169\.254\.|0\.0\.0\.0|\[::1\])' THEN
      RAISE EXCEPTION 'INVALID_EXTERNAL_LINK: External delivery links must be valid public HTTPS URLs.';
    END IF;

    v_sanitized_links := v_sanitized_links || jsonb_build_array(
      jsonb_build_object('label', v_link_label, 'url', v_link_url)
    );
    v_links_count := v_links_count + 1;
  END LOOP;

  -- Validate every attached file metadata & authoritatively inspect staged storage object
  v_expected_prefix := p_request_id::text || '/' || v_uid::text || '/';

  SELECT COALESCE(SUM(rdf.file_size), 0)
  INTO v_existing_total_bytes
  FROM public.request_delivery_files rdf
  WHERE rdf.request_id = p_request_id;

  FOR v_file_item IN SELECT * FROM jsonb_array_elements(v_files)
  LOOP
    IF jsonb_typeof(v_file_item) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_DELIVERY_FILE: Malformed file entry.';
    END IF;

    v_storage_path := btrim(COALESCE(v_file_item->>'storage_path', ''));
    v_file_name := left(btrim(COALESCE(v_file_item->>'file_name', '')), 180);
    v_mime_type := lower(btrim(COALESCE(v_file_item->>'mime_type', '')));
    v_claimed_size_text := btrim(COALESCE(v_file_item->>'file_size', ''));
    v_sha256 := NULLIF(lower(btrim(COALESCE(v_file_item->>'sha256_hex', ''))), '');

    IF left(v_storage_path, char_length(v_expected_prefix)) <> v_expected_prefix
       OR char_length(v_storage_path) <= char_length(v_expected_prefix)
       OR v_storage_path LIKE '%..%'
       OR v_storage_path LIKE '%\%'
       OR v_storage_path ~ '[\r\n\t]' THEN
      RAISE EXCEPTION 'INVALID_STORAGE_PATH: Delivery file path does not belong to this request and provider.';
    END IF;

    IF v_storage_path = ANY(v_seen_paths) THEN
      RAISE EXCEPTION 'DUPLICATE_DELIVERY_FILE: Duplicate storage path in the same delivery submission.';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.request_delivery_files rdf
      WHERE rdf.storage_path = v_storage_path
    ) THEN
      RAISE EXCEPTION 'DUPLICATE_DELIVERY_FILE: This storage object is already attached to a committed delivery.';
    END IF;

    IF v_mime_type NOT IN (
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/pdf',
      'application/zip',
      'text/plain',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    ) THEN
      RAISE EXCEPTION 'INVALID_FILE_TYPE: Unsupported or unsafe delivery MIME type.';
    END IF;

    IF v_claimed_size_text !~ '^[0-9]{1,10}$' THEN
      RAISE EXCEPTION 'FILE_TOO_LARGE: Invalid delivery file size.';
    END IF;
    v_claimed_size := v_claimed_size_text::bigint;

    IF v_claimed_size <= 0 OR v_claimed_size > 10485760 THEN
      RAISE EXCEPTION 'FILE_TOO_LARGE: Each delivery file must be between 1 byte and 10 MB.';
    END IF;

    IF v_file_name = '' THEN
      RAISE EXCEPTION 'INVALID_DELIVERY_FILE: File name is required.';
    END IF;

    IF v_sha256 IS NOT NULL AND v_sha256 !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'INVALID_DELIVERY_FILE: Invalid SHA-256 digest format.';
    END IF;

    -- Authoritatively verify staged object in private `request-deliveries` bucket
    SELECT
      NULLIF(btrim(COALESCE(o.metadata->>'size', '')), ''),
      NULLIF(lower(btrim(COALESCE(o.metadata->>'mimetype', ''))), '')
    INTO v_storage_size_text, v_storage_mime
    FROM storage.objects o
    WHERE o.bucket_id = 'request-deliveries'
      AND o.name = v_storage_path
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'STAGED_FILE_MISSING: Uploaded delivery file could not be verified in private storage.';
    END IF;

    -- Use authoritative Storage byte size whenever Storage recorded metadata.size
    -- (prevents quota spoofing and rejects 0-byte incomplete uploads).
    IF v_storage_size_text IS NOT NULL THEN
      IF v_storage_size_text !~ '^[0-9]{1,10}$' THEN
        RAISE EXCEPTION 'INCOMPLETE_STAGED_FILE: Staged file metadata size is invalid.';
      END IF;
      IF v_storage_size_text::bigint <= 0 OR v_storage_size_text::bigint > 10485760 THEN
        RAISE EXCEPTION 'INCOMPLETE_STAGED_FILE: Staged file is empty or exceeds the 10 MB limit.';
      END IF;
      v_effective_size := v_storage_size_text::integer;
    ELSE
      v_effective_size := v_claimed_size::integer;
    END IF;

    IF v_storage_mime IS NOT NULL AND v_storage_mime <> v_mime_type THEN
      RAISE EXCEPTION 'INVALID_FILE_TYPE: Staged object MIME type does not match declared file MIME type.';
    END IF;

    v_seen_paths := array_append(v_seen_paths, v_storage_path);
    v_verified_files := v_verified_files || jsonb_build_array(
      jsonb_build_object(
        'storage_path', v_storage_path,
        'file_name', v_file_name,
        'mime_type', v_mime_type,
        'file_size', v_effective_size,
        'sha256_hex', v_sha256
      )
    );
    v_new_total_bytes := v_new_total_bytes + v_effective_size;
    v_files_count := v_files_count + 1;
  END LOOP;

  -- Enforce 25 MB cumulative delivery storage quota per request using authoritative byte sizes
  IF (v_existing_total_bytes + v_new_total_bytes) > 26214400 THEN
    RAISE EXCEPTION 'REQUEST_STORAGE_QUOTA_EXCEEDED: Total delivery files for this request cannot exceed 25 MB.';
  END IF;

  -- Prevent empty deliveries per delivery_mode
  IF v_clean_mode = 'digital_files' AND v_files_count < 1 THEN
    RAISE EXCEPTION 'DELIVERY_ARTIFACT_REQUIRED: Digital file delivery requires at least one uploaded file.';
  ELSIF v_clean_mode = 'external_links' AND v_links_count < 1 THEN
    RAISE EXCEPTION 'DELIVERY_ARTIFACT_REQUIRED: External link delivery requires at least one valid HTTPS link.';
  ELSIF v_clean_mode = 'in_person_proof' AND (v_clean_proof IS NULL OR char_length(v_clean_proof) < 10) THEN
    RAISE EXCEPTION 'DELIVERY_ARTIFACT_REQUIRED: In-person or consultation delivery requires a completion proof note (at least 10 characters).';
  ELSIF v_clean_mode = 'mixed'
        AND v_files_count < 1
        AND v_links_count < 1
        AND (v_clean_proof IS NULL OR char_length(v_clean_proof) < 10) THEN
    RAISE EXCEPTION 'DELIVERY_ARTIFACT_REQUIRED: Provide at least one file, external HTTPS link, or completion proof note.';
  END IF;

  SELECT COALESCE(MAX(rd.version_number), 0) + 1
  INTO v_next_version
  FROM public.request_deliveries rd
  WHERE rd.request_id = p_request_id;

  PERFORM set_config('app.wp01_rpc_context', 'submit_delivery', true);
  PERFORM set_config('app.wp01_delivery_version', v_next_version::text, true);

  INSERT INTO public.request_deliveries (
    request_id,
    provider_id,
    submitted_by,
    version_number,
    delivery_mode,
    summary,
    completion_proof_note,
    external_links,
    review_status
  ) VALUES (
    v_req.id,
    v_req.provider_id,
    v_uid,
    v_next_version,
    v_clean_mode,
    v_clean_summary,
    v_clean_proof,
    v_sanitized_links,
    'pending_review'
  )
  RETURNING id INTO v_delivery_id;

  FOR v_file_item IN SELECT * FROM jsonb_array_elements(v_verified_files)
  LOOP
    INSERT INTO public.request_delivery_files (
      delivery_id,
      request_id,
      uploaded_by,
      storage_path,
      file_name,
      mime_type,
      file_size,
      sha256_hex
    ) VALUES (
      v_delivery_id,
      v_req.id,
      v_uid,
      v_file_item->>'storage_path',
      v_file_item->>'file_name',
      v_file_item->>'mime_type',
      (v_file_item->>'file_size')::integer,
      NULLIF(v_file_item->>'sha256_hex', '')
    );
  END LOOP;

  UPDATE public.service_requests
  SET
    status = 'delivered',
    current_delivery_id = v_delivery_id
  WHERE id = v_req.id
    AND status = 'in_progress';

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'delivery_id', v_delivery_id,
    'version_number', v_next_version,
    'files_count', v_files_count,
    'links_count', v_links_count,
    'status', 'delivered'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_request_delivery(uuid, text, text, text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_request_delivery(uuid, text, text, text, jsonb, jsonb) TO authenticated;

-- ============================================================================
-- 4. AUDIT-04 (P1): Harden `validate_payment_receipt_lifecycle`
--    - Strictly enforces `<request_id>/<customer_id>/` storage-path prefix and
--      rejects path traversal (`..`, `\`, control chars) on receipt INSERT.
--    - Removes unnecessary `is_active_admin()` bypass on receipt INSERT and
--      forbids deleting payment receipts for ALL authenticated actors (including
--      admins) to preserve immutable financial audit records.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.validate_payment_receipt_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
  v_req record;
  v_provider_user_id uuid;
  v_expected_prefix text;
  v_clean_path text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF v_uid IS NOT NULL THEN
      RAISE EXCEPTION 'RECEIPT_IMMUTABLE: Payment receipt records cannot be deleted.';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT id, customer_id, provider_id, status, agreement_status, agreement_version, agreement_is_free
    INTO v_req
    FROM public.service_requests
    WHERE id = NEW.request_id;

    IF v_req.id IS NULL THEN
      RAISE EXCEPTION 'Target service request was not found.';
    END IF;

    IF v_req.status NOT IN ('accepted', 'in_progress', 'delivered', 'revision_requested') THEN
      RAISE EXCEPTION 'Transfer receipts can only be submitted on active post-acceptance requests.';
    END IF;

    IF v_uid IS NOT NULL THEN
      IF v_req.agreement_status <> 'approved' THEN
        RAISE EXCEPTION 'AGREEMENT_NOT_APPROVED: Customer must approve the financial agreement before uploading a transfer receipt.';
      END IF;
      IF v_req.agreement_is_free = true THEN
        RAISE EXCEPTION 'FREE_SERVICE_NO_RECEIPT: Transfer receipts are not applicable to free services.';
      END IF;
    END IF;

    IF NEW.customer_id IS DISTINCT FROM v_req.customer_id
       OR NEW.provider_id IS DISTINCT FROM v_req.provider_id THEN
      RAISE EXCEPTION 'Receipt customer_id and provider_id must match the linked service request.';
    END IF;

    -- Strictly customer owner ONLY (zero admin upload bypass)
    IF v_uid IS NOT NULL THEN
      IF v_uid IS DISTINCT FROM v_req.customer_id OR NEW.uploaded_by IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'Only the customer who owns the service request may upload a transfer receipt.';
      END IF;
    END IF;

    -- Enforce private storage path ownership & block traversal / cross-request path spoofing
    v_clean_path := btrim(COALESCE(NEW.receipt_storage_path, ''));
    v_expected_prefix := v_req.id::text || '/' || v_req.customer_id::text || '/';

    IF left(v_clean_path, char_length(v_expected_prefix)) <> v_expected_prefix
       OR char_length(v_clean_path) <= char_length(v_expected_prefix)
       OR v_clean_path LIKE '%..%'
       OR v_clean_path LIKE '%\%'
       OR v_clean_path ~ '[\r\n\t]' THEN
      RAISE EXCEPTION 'INVALID_RECEIPT_STORAGE_PATH: Receipt storage path must belong strictly to this request and customer.';
    END IF;
    NEW.receipt_storage_path := v_clean_path;

    IF NEW.status <> 'pending_review'
       OR NEW.reviewed_by IS NOT NULL
       OR NEW.reviewed_at IS NOT NULL
       OR NEW.rejection_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Newly uploaded receipts must start in pending_review status.';
    END IF;

    IF v_req.agreement_version > 0 THEN
      NEW.agreement_version := v_req.agreement_version;
    END IF;

    IF NEW.payment_method_id IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.provider_payment_methods pm
        WHERE pm.id = NEW.payment_method_id
          AND pm.provider_id = v_req.provider_id
      ) THEN
        RAISE EXCEPTION 'Selected payment method does not belong to the request provider.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF OLD.status IN ('confirmed', 'rejected') THEN
    RAISE EXCEPTION 'Reviewed payment receipts are immutable and cannot be modified.';
  END IF;

  IF v_uid IS NOT NULL AND v_ctx <> 'review_receipt' THEN
    RAISE EXCEPTION 'RPC_REQUIRED: Payment receipts must be reviewed via review_payment_receipt_atomic.';
  END IF;

  IF NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.payment_method_id IS DISTINCT FROM OLD.payment_method_id
     OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by
     OR NEW.transferred_amount IS DISTINCT FROM OLD.transferred_amount
     OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
     OR NEW.transfer_channel_name IS DISTINCT FROM OLD.transfer_channel_name
     OR NEW.transfer_reference IS DISTINCT FROM OLD.transfer_reference
     OR NEW.transfer_date IS DISTINCT FROM OLD.transfer_date
     OR NEW.sender_name IS DISTINCT FROM OLD.sender_name
     OR NEW.customer_note IS DISTINCT FROM OLD.customer_note
     OR NEW.receipt_storage_path IS DISTINCT FROM OLD.receipt_storage_path
     OR NEW.receipt_file_name IS DISTINCT FROM OLD.receipt_file_name
     OR NEW.receipt_mime_type IS DISTINCT FROM OLD.receipt_mime_type
     OR NEW.receipt_file_size IS DISTINCT FROM OLD.receipt_file_size
     OR NEW.agreement_version IS DISTINCT FROM OLD.agreement_version
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Submitted transfer receipt details cannot be altered.';
  END IF;

  IF NEW.status NOT IN ('confirmed', 'rejected') THEN
    RAISE EXCEPTION 'Receipt review must transition status to confirmed or rejected.';
  END IF;

  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = OLD.provider_id;

  IF v_uid IS NOT NULL THEN
    IF v_provider_user_id IS NULL OR v_uid IS DISTINCT FROM v_provider_user_id THEN
      RAISE EXCEPTION 'Only the assigned service provider may confirm or reject a payment receipt.';
    END IF;
    NEW.reviewed_by := v_uid;
  ELSE
    NEW.reviewed_by := COALESCE(NEW.reviewed_by, v_provider_user_id);
  END IF;

  NEW.reviewed_at := timezone('utc', now());

  IF NEW.status = 'confirmed' THEN
    NEW.rejection_reason := NULL;
  ELSIF NEW.status = 'rejected' THEN
    IF NEW.rejection_reason IS NULL OR char_length(btrim(NEW.rejection_reason)) < 3 THEN
      RAISE EXCEPTION 'A clear rejection reason is required when rejecting a transfer receipt.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_payment_receipt_lifecycle() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 5. AUDIT-06 (P2): Restore `providers:read` in `provider_payment_methods` RLS
-- ============================================================================
DROP POLICY IF EXISTS "provider_payment_methods_select_authorized" ON public.provider_payment_methods;
CREATE POLICY "provider_payment_methods_select_authorized"
  ON public.provider_payment_methods
  FOR SELECT
  TO authenticated
  USING (
    public.can_read_admin_payments()
    OR public.has_admin_permission('providers:read')
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = provider_payment_methods.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR (
      is_active = true
      AND EXISTS (
        SELECT 1
        FROM public.service_requests sr
        WHERE sr.provider_id = provider_payment_methods.provider_id
          AND sr.customer_id = (select auth.uid())
          AND sr.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested', 'completed')
      )
    )
  );

-- ============================================================================
-- 6. AUDIT-07 (P2): Pin `search_path` on `public.is_open_order_chat_status`
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_open_order_chat_status(
  p_status text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_catalog
AS $$
  SELECT p_status IN (
    'pending',
    'accepted',
    'in_progress',
    'delivered',
    'revision_requested'
  );
$$;

REVOKE ALL ON FUNCTION public.is_open_order_chat_status(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_open_order_chat_status(text) TO authenticated, service_role;

COMMIT;
