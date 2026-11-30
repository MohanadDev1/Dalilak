-- ============================================================================
-- Migration: 20261130000037_security_rpc_hardening_and_i18n_notifications.sql
-- Purpose:   Close two PostgreSQL/Supabase RPC security vulnerabilities and
--            localize legacy notification triggers (`P-02`):
--            1. SEC-02 (P0): Harden `public.search_marketplace` against CPU DoS
--               by defensively sanitizing & bounding `p_tokens` (<= 12 items,
--               <= 64 chars), `p_core_tokens` (<= 12 items, <= 64 chars),
--               `p_city_aliases` / `p_area_aliases` (<= 10 items, <= 64 chars),
--               `p_normalized_query` (<= 128 chars), `p_page_size` (1..50),
--               and derived `v_offset` (0..5000, overflow-safe) while keeping
--               the exact function signature and `SECURITY INVOKER` RLS model.
--            2. SEC-05 (P1): Prevent cross-user account-status enumeration via
--               `public.is_account_active(uuid)` by moving the raw active check
--               to non-exposed `app_private.is_account_active(uuid)`, switching
--               the 3 cross-user RESTRICTIVE RLS policies (`provider_profiles`,
--               `services`, `service_requests`) to `app_private.is_account_active`,
--               and restricting `public.is_account_active(uuid)` to self-checks,
--               active admins, or internal non-JWT (`service_role`/`postgres`)
--               callers.
--            3. BUG-08 (P2): Update `public.handle_service_request_notification`
--               and `public.handle_review_created_notification` to read each
--               recipient's `profiles.preferred_locale` and emit Arabic (`ar`)
--               or English (`en`) notification copy + localized service titles,
--               matching migration 036's auto-cancellation pattern.
--
-- Prerequisites:
--   Migrations 20261128000033, 20261128000034, 20261128000035, and
--   20261129000036 MUST already be applied before running this migration.
--
-- Backward Compatibility:
--   All public function signatures (`public.search_marketplace`,
--   `public.is_account_active`) remain 100% identical to `src/types/database.ts`.
--   No tables, columns, or local-transfer payment policies are modified.
-- ============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS app_private;
GRANT USAGE ON SCHEMA app_private TO anon, authenticated, service_role;

-- ============================================================================
-- 1. SEC-02: Defensive Input Bounds & Hardened `public.search_marketplace`
-- ============================================================================

-- Sanitizes and bounds incoming search arrays BEFORE normalization/unnest
-- fan-out so oversized payloads (e.g., 10,000 tokens or multi-MB strings)
-- cannot exhaust database CPU.
CREATE OR REPLACE FUNCTION app_private.sanitize_search_array(
  p_values text[],
  p_max_items integer,
  p_max_len integer
)
RETURNS text[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT COALESCE(
    ARRAY(
      SELECT elem
      FROM (
        SELECT
          app_private.normalize_search_text(
            left(raw_elem, GREATEST(COALESCE(p_max_len, 64), 1))
          ) AS elem,
          ord
        FROM (
          SELECT raw_elem, ord
          FROM unnest(COALESCE(p_values, ARRAY[]::text[])) WITH ORDINALITY AS u(raw_elem, ord)
          LIMIT LEAST(GREATEST(COALESCE(p_max_items, 0), 0), 100) * 2
        ) bounded
      ) normalized
      WHERE elem <> ''
      GROUP BY elem
      ORDER BY min(ord)
      LIMIT LEAST(GREATEST(COALESCE(p_max_items, 0), 0), 100)
    ),
    ARRAY[]::text[]
  );
$$;

COMMENT ON FUNCTION app_private.sanitize_search_array(text[], integer, integer) IS
  'Caps, truncates, normalizes, and deduplicates search array parameters to prevent CPU/DoS abuse in public.search_marketplace.';

REVOKE ALL ON FUNCTION app_private.sanitize_search_array(text[], integer, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.sanitize_search_array(text[], integer, integer) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.search_marketplace(
  p_scope text DEFAULT 'all',
  p_tokens text[] DEFAULT ARRAY[]::text[],
  p_core_tokens text[] DEFAULT ARRAY[]::text[],
  p_normalized_query text DEFAULT '',
  p_category_slug text DEFAULT NULL,
  p_subcategory_slug text DEFAULT NULL,
  p_city_aliases text[] DEFAULT NULL,
  p_area_aliases text[] DEFAULT NULL,
  p_delivery_type text DEFAULT NULL,
  p_min_price numeric DEFAULT NULL,
  p_max_price numeric DEFAULT NULL,
  p_min_experience integer DEFAULT NULL,
  p_min_rating numeric DEFAULT NULL,
  p_sort text DEFAULT 'relevance',
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 12
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_size integer;
  v_max_page integer;
  v_page integer;
  v_offset integer;
  v_sort text;
  v_tokens text[];
  v_core_sanitized text[];
  v_core text[];
  v_has_q boolean;
  v_needed integer;
  v_patterns text[];
  v_nq text;
  v_category_slug text;
  v_subcategory_slug text;
  v_city_aliases text[];
  v_area_aliases text[];
  v_delivery_type text;
  v_services_total integer := 0;
  v_services_items jsonb := '[]'::jsonb;
  v_providers_total integer := 0;
  v_providers_items jsonb := '[]'::jsonb;
  v_metadata jsonb;
BEGIN
  -- Defensive pagination bounds (limit: 1..50, offset: 0..5000, overflow-safe)
  v_size := LEAST(GREATEST(COALESCE(p_page_size, 12), 1), 50);
  v_max_page := (5000 / v_size) + 1;
  v_page := LEAST(GREATEST(COALESCE(p_page, 1), 1), v_max_page);
  v_offset := LEAST((v_page - 1) * v_size, 5000);

  v_sort := CASE
    WHEN p_sort IN ('relevance', 'price_asc', 'price_desc', 'experience', 'rating', 'newest') THEN p_sort
    ELSE 'relevance'
  END;

  -- Defensive array & string bounds (SEC-02):
  -- - p_tokens & p_core_tokens: max 12 distinct non-empty tokens, <= 64 chars each
  -- - p_city_aliases & p_area_aliases: max 10 distinct non-empty aliases, <= 64 chars each
  -- - p_normalized_query: <= 128 chars before normalization
  v_tokens := app_private.sanitize_search_array(p_tokens, 12, 64);
  v_has_q := cardinality(v_tokens) > 0;
  v_core_sanitized := CASE
    WHEN v_has_q THEN app_private.sanitize_search_array(p_core_tokens, 12, 64)
    ELSE ARRAY[]::text[]
  END;
  v_core := CASE
    WHEN NOT v_has_q THEN ARRAY[]::text[]
    WHEN cardinality(v_core_sanitized) > 0 THEN v_core_sanitized
    ELSE v_tokens
  END;
  v_patterns := CASE
    WHEN v_has_q THEN app_private.token_patterns(v_tokens)
    ELSE ARRAY[]::text[]
  END;
  v_nq := app_private.normalize_search_text(left(COALESCE(p_normalized_query, ''), 128));

  v_category_slug := CASE
    WHEN p_category_slug IS NULL THEN NULL
    ELSE left(p_category_slug, 120)
  END;
  v_subcategory_slug := CASE
    WHEN p_subcategory_slug IS NULL THEN NULL
    ELSE left(p_subcategory_slug, 120)
  END;
  v_city_aliases := CASE
    WHEN p_city_aliases IS NULL THEN NULL
    ELSE app_private.sanitize_search_array(p_city_aliases, 10, 64)
  END;
  v_area_aliases := CASE
    WHEN p_area_aliases IS NULL THEN NULL
    ELSE app_private.sanitize_search_array(p_area_aliases, 10, 64)
  END;
  v_delivery_type := CASE
    WHEN p_delivery_type IS NULL THEN NULL
    ELSE left(p_delivery_type, 32)
  END;

  v_needed := CASE
    WHEN cardinality(v_core) <= 2 THEN cardinality(v_core)
    ELSE ceil(cardinality(v_core) * 0.7)::int
  END;

  -- ------------------------------------------------------------------------
  -- Services
  -- ------------------------------------------------------------------------
  IF p_scope IN ('all', 'services') THEN
    WITH rt AS (
      SELECT
        rv.provider_id,
        round(avg(rv.rating)::numeric, 2) AS avg_rating,
        count(*)::int AS review_count
      FROM public.reviews rv
      WHERE rv.is_visible = true
      GROUP BY rv.provider_id
    ),
    cand AS (
      SELECT s2.id
      FROM public.services s2
      WHERE v_has_q
        AND app_private.service_search_doc(
          s2.title_ar, s2.title_en, s2.description_ar, s2.description_en,
          s2.pricing_unit, s2.city, s2.area
        ) LIKE ANY (v_patterns)
      UNION
      SELECT s3.id
      FROM public.services s3
      JOIN public.provider_profiles p3 ON p3.id = s3.provider_id
      WHERE v_has_q
        AND app_private.provider_search_doc(
          p3.display_name, p3.headline_ar, p3.headline_en, p3.primary_specialization,
          p3.bio_ar, p3.bio_en, p3.experience_summary, p3.skills, p3.city, p3.area
        ) LIKE ANY (v_patterns)
      UNION
      SELECT s4.id
      FROM public.services s4
      JOIN public.categories c4 ON c4.id = s4.category_id
      WHERE v_has_q
        AND (
          app_private.normalize_search_text(c4.name_ar) LIKE ANY (v_patterns)
          OR app_private.normalize_search_text(c4.name_en) LIKE ANY (v_patterns)
        )
      UNION
      SELECT s5.id
      FROM public.services s5
      JOIN public.subcategories sc5 ON sc5.id = s5.subcategory_id
      WHERE v_has_q
        AND (
          app_private.normalize_search_text(sc5.name_ar) LIKE ANY (v_patterns)
          OR app_private.normalize_search_text(sc5.name_en) LIKE ANY (v_patterns)
        )
    ),
    base AS (
      SELECT
        s.id,
        s.created_at,
        s.price_amount,
        pp.years_of_experience AS exp,
        (pp.verification_status::text = 'verified') AS verified,
        rt.avg_rating,
        COALESCE(rt.review_count, 0) AS review_count,
        f.t_ar, f.t_en, f.d_ar, f.d_en, f.pu, f.s_city, f.s_area,
        f.p_name, f.p_spec, f.h_ar, f.h_en, f.p_skills,
        f.sc_ar, f.sc_en, f.c_ar, f.c_en
      FROM public.services s
      JOIN public.provider_profiles pp ON pp.id = s.provider_id AND pp.is_published = true
      JOIN public.public_profiles pub ON pub.id = pp.user_id
      JOIN public.categories c ON c.id = s.category_id AND c.is_active = true
      LEFT JOIN public.subcategories sc ON sc.id = s.subcategory_id
      LEFT JOIN rt ON rt.provider_id = pp.id
      CROSS JOIN LATERAL (
        SELECT
          CASE WHEN v_has_q THEN app_private.normalize_search_text(s.title_ar) END AS t_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(s.title_en) END AS t_en,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(s.description_ar) END AS d_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(s.description_en) END AS d_en,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(s.pricing_unit) END AS pu,
          app_private.normalize_search_text(s.city) AS s_city,
          app_private.normalize_search_text(s.area) AS s_area,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.display_name) END AS p_name,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.primary_specialization) END AS p_spec,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.headline_ar) END AS h_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.headline_en) END AS h_en,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(app_private.immutable_array_text(pp.skills)) END AS p_skills,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(sc.name_ar) END AS sc_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(sc.name_en) END AS sc_en,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(c.name_ar) END AS c_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(c.name_en) END AS c_en
      ) f
      WHERE s.status = 'published'
        AND s.is_active = true
        AND (sc.id IS NULL OR sc.is_active = true)
        AND (NOT v_has_q OR s.id IN (SELECT id FROM cand))
        AND (v_category_slug IS NULL OR c.slug = v_category_slug)
        AND (v_subcategory_slug IS NULL OR sc.slug = v_subcategory_slug)
        AND (
          v_city_aliases IS NULL
          OR app_private.location_matches(
            v_city_aliases,
            f.s_city,
            app_private.normalize_search_text(pp.city),
            app_private.normalize_search_text(pub.city)
          )
        )
        AND (
          v_area_aliases IS NULL
          OR app_private.location_matches(
            v_area_aliases,
            f.s_area,
            app_private.normalize_search_text(pp.area),
            app_private.normalize_search_text(pub.area)
          )
        )
        AND (
          v_delivery_type IS NULL
          OR (
            COALESCE(
              s.delivery_type::text,
              CASE s.delivery_mode::text
                WHEN 'remote' THEN 'remote'
                WHEN 'onsite' THEN 'in_person'
                ELSE 'both'
              END
            ) = v_delivery_type
            OR (
              v_delivery_type IN ('remote', 'in_person')
              AND COALESCE(
                s.delivery_type::text,
                CASE s.delivery_mode::text
                  WHEN 'remote' THEN 'remote'
                  WHEN 'onsite' THEN 'in_person'
                  ELSE 'both'
                END
              ) = 'both'
            )
          )
        )
        AND (p_min_price IS NULL OR (s.price_amount IS NOT NULL AND s.price_amount >= p_min_price))
        AND (p_max_price IS NULL OR (s.price_amount IS NOT NULL AND s.price_amount <= p_max_price))
        AND (p_min_experience IS NULL OR pp.years_of_experience >= p_min_experience)
        AND (
          p_min_rating IS NULL
          OR (COALESCE(rt.review_count, 0) > 0 AND rt.avg_rating >= p_min_rating)
        )
    ),
    scored AS (
      SELECT
        b.*,
        m.c_name, m.c_provider, m.c_spec, m.c_sub, m.c_cat, m.c_kw, m.c_skill, m.c_loc, m.cov_all, m.phrase,
        CASE
          WHEN NOT v_has_q THEN CASE WHEN b.verified THEN 110 ELSE 100 END
          ELSE
            45 * m.c_name + 45 * m.c_provider + 36 * m.c_spec + 32 * m.c_sub
            + 28 * m.c_cat + 18 * m.c_kw + 30 * m.c_skill + 14 * m.c_loc
            + CASE WHEN m.phrase THEN 45 ELSE 0 END
            + CASE WHEN cardinality(v_core) > 1 AND m.cov_all = cardinality(v_core) THEN 20 ELSE 0 END
            + CASE WHEN b.verified THEN 5 ELSE 0 END
        END AS score
      FROM base b
      CROSS JOIN LATERAL (
        SELECT
          app_private.token_coverage(v_core, b.t_ar, b.t_en) AS c_name,
          app_private.token_coverage(v_core, b.p_name) AS c_provider,
          app_private.token_coverage(v_core, b.p_spec, b.h_ar, b.h_en) AS c_spec,
          app_private.token_coverage(v_core, b.sc_ar, b.sc_en) AS c_sub,
          app_private.token_coverage(v_core, b.c_ar, b.c_en) AS c_cat,
          app_private.token_coverage(v_core, b.d_ar, b.d_en) AS c_kw,
          app_private.token_coverage(v_core, b.p_skills) AS c_skill,
          app_private.token_coverage(v_core, b.s_city, b.s_area, b.pu) AS c_loc,
          app_private.token_coverage(
            v_core,
            b.t_ar, b.t_en, b.d_ar, b.d_en, b.pu, b.s_city, b.s_area,
            b.p_name, b.p_spec, b.h_ar, b.h_en, b.p_skills, b.sc_ar, b.sc_en, b.c_ar, b.c_en
          ) AS cov_all,
          (v_nq <> '' AND (b.t_ar LIKE '%' || app_private.escape_like(v_nq) || '%'
            OR b.t_en LIKE '%' || app_private.escape_like(v_nq) || '%')) AS phrase
      ) m
    ),
    filtered AS (
      SELECT * FROM scored
      WHERE NOT v_has_q OR (cov_all >= v_needed AND score > 0)
    ),
    paged AS (
      SELECT
        f.*,
        row_number() OVER (
          ORDER BY
            CASE WHEN v_sort = 'price_asc' THEN f.price_amount END ASC NULLS LAST,
            CASE WHEN v_sort = 'price_desc' THEN f.price_amount END DESC NULLS LAST,
            CASE WHEN v_sort = 'experience' THEN f.exp END DESC,
            CASE WHEN v_sort = 'rating' THEN f.avg_rating END DESC NULLS LAST,
            CASE WHEN v_sort = 'rating' THEN f.review_count END DESC,
            CASE WHEN v_sort <> 'newest' THEN f.score END DESC,
            f.created_at DESC,
            f.id
        ) AS rn
      FROM filtered f
      ORDER BY rn
      OFFSET v_offset
      LIMIT v_size
    )
    SELECT
      (SELECT count(*)::int FROM filtered),
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', p.id,
              'score', p.score,
              'avg_rating', p.avg_rating,
              'review_count', p.review_count,
              'reasons', to_jsonb(array_remove(ARRAY[
                CASE WHEN p.c_name > 0 THEN 'serviceName' END,
                CASE WHEN p.c_provider > 0 THEN 'providerName' END,
                CASE WHEN p.c_spec > 0 THEN 'specialty' END,
                CASE WHEN p.c_sub > 0 THEN 'subcategory' END,
                CASE WHEN p.c_cat > 0 THEN 'category' END,
                CASE WHEN p.c_kw > 0 OR p.c_skill > 0 OR p.c_loc > 0 THEN 'keyword' END
              ], NULL))
            )
            ORDER BY p.rn
          )
          FROM paged p
        ),
        '[]'::jsonb
      )
    INTO v_services_total, v_services_items;
  END IF;

  -- ------------------------------------------------------------------------
  -- Providers
  -- ------------------------------------------------------------------------
  IF p_scope IN ('all', 'providers') THEN
    WITH rt AS (
      SELECT
        rv.provider_id,
        round(avg(rv.rating)::numeric, 2) AS avg_rating,
        count(*)::int AS review_count
      FROM public.reviews rv
      WHERE rv.is_visible = true
      GROUP BY rv.provider_id
    ),
    cand AS (
      SELECT p2.id
      FROM public.provider_profiles p2
      WHERE v_has_q
        AND app_private.provider_search_doc(
          p2.display_name, p2.headline_ar, p2.headline_en, p2.primary_specialization,
          p2.bio_ar, p2.bio_en, p2.experience_summary, p2.skills, p2.city, p2.area
        ) LIKE ANY (v_patterns)
      UNION
      SELECT s3.provider_id
      FROM public.services s3
      WHERE v_has_q
        AND app_private.service_search_doc(
          s3.title_ar, s3.title_en, s3.description_ar, s3.description_en,
          s3.pricing_unit, s3.city, s3.area
        ) LIKE ANY (v_patterns)
      UNION
      SELECT p4.id
      FROM public.provider_profiles p4
      JOIN public.categories c4 ON c4.id = p4.primary_category_id
      WHERE v_has_q
        AND (
          app_private.normalize_search_text(c4.name_ar) LIKE ANY (v_patterns)
          OR app_private.normalize_search_text(c4.name_en) LIKE ANY (v_patterns)
        )
      UNION
      SELECT s5.provider_id
      FROM public.services s5
      JOIN public.categories c5 ON c5.id = s5.category_id
      WHERE v_has_q
        AND (
          app_private.normalize_search_text(c5.name_ar) LIKE ANY (v_patterns)
          OR app_private.normalize_search_text(c5.name_en) LIKE ANY (v_patterns)
        )
      UNION
      SELECT s6.provider_id
      FROM public.services s6
      JOIN public.subcategories sc6 ON sc6.id = s6.subcategory_id
      WHERE v_has_q
        AND (
          app_private.normalize_search_text(sc6.name_ar) LIKE ANY (v_patterns)
          OR app_private.normalize_search_text(sc6.name_en) LIKE ANY (v_patterns)
        )
    ),
    base AS (
      SELECT
        pp.id,
        pp.created_at,
        pp.years_of_experience AS exp,
        (pp.verification_status::text = 'verified') AS verified,
        rt.avg_rating,
        COALESCE(rt.review_count, 0) AS review_count,
        sv.min_price,
        sv.max_price,
        f.p_name, f.p_spec, f.h_ar, f.h_en, f.p_skills, f.bio_ar, f.bio_en, f.exp_sum,
        f.p_city, f.p_area, f.c0_ar, f.c0_en,
        sv.svc_titles, sv.svc_descs, sv.svc_cats
      FROM public.provider_profiles pp
      JOIN public.public_profiles pub ON pub.id = pp.user_id
      LEFT JOIN public.categories c0 ON c0.id = pp.primary_category_id AND c0.is_active = true
      LEFT JOIN rt ON rt.provider_id = pp.id
      CROSS JOIN LATERAL (
        SELECT
          min(s.price_amount) FILTER (WHERE s.price_amount IS NOT NULL) AS min_price,
          max(s.price_amount) FILTER (WHERE s.price_amount IS NOT NULL) AS max_price,
          COALESCE(array_agg(DISTINCT c.slug), ARRAY[]::text[]) AS cat_slugs,
          COALESCE(array_agg(DISTINCT sc.slug) FILTER (WHERE sc.slug IS NOT NULL), ARRAY[]::text[]) AS sub_slugs,
          COALESCE(bool_or(
            s.price_amount IS NOT NULL
            AND (p_min_price IS NULL OR s.price_amount >= p_min_price)
            AND (p_max_price IS NULL OR s.price_amount <= p_max_price)
          ), false) AS in_price,
          CASE WHEN v_has_q THEN string_agg(
            app_private.normalize_search_text(s.title_ar || ' ' || coalesce(s.title_en, '')), ' '
          ) END AS svc_titles,
          CASE WHEN v_has_q THEN string_agg(
            app_private.normalize_search_text(coalesce(s.description_ar, '') || ' ' || coalesce(s.description_en, '')), ' '
          ) END AS svc_descs,
          CASE WHEN v_has_q THEN string_agg(
            app_private.normalize_search_text(
              c.name_ar || ' ' || coalesce(c.name_en, '') || ' ' ||
              coalesce(sc.name_ar, '') || ' ' || coalesce(sc.name_en, '')
            ), ' '
          ) END AS svc_cats
        FROM public.services s
        JOIN public.categories c ON c.id = s.category_id AND c.is_active = true
        LEFT JOIN public.subcategories sc ON sc.id = s.subcategory_id AND sc.is_active = true
        WHERE s.provider_id = pp.id
          AND s.status = 'published'
          AND s.is_active = true
      ) sv
      CROSS JOIN LATERAL (
        SELECT
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.display_name) END AS p_name,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.primary_specialization) END AS p_spec,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.headline_ar) END AS h_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.headline_en) END AS h_en,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(app_private.immutable_array_text(pp.skills)) END AS p_skills,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.bio_ar) END AS bio_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.bio_en) END AS bio_en,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.experience_summary) END AS exp_sum,
          app_private.normalize_search_text(pp.city) AS p_city,
          app_private.normalize_search_text(pp.area) AS p_area,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(c0.name_ar) END AS c0_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(c0.name_en) END AS c0_en
      ) f
      WHERE pp.is_published = true
        AND (NOT v_has_q OR pp.id IN (SELECT id FROM cand))
        AND (
          v_category_slug IS NULL
          OR c0.slug = v_category_slug
          OR v_category_slug = ANY (sv.cat_slugs)
        )
        AND (v_subcategory_slug IS NULL OR v_subcategory_slug = ANY (sv.sub_slugs))
        AND (
          v_city_aliases IS NULL
          OR app_private.location_matches(
            v_city_aliases, f.p_city, app_private.normalize_search_text(pub.city)
          )
        )
        AND (
          v_area_aliases IS NULL
          OR app_private.location_matches(
            v_area_aliases, f.p_area, app_private.normalize_search_text(pub.area)
          )
        )
        AND (
          v_delivery_type IS NULL
          OR pp.delivery_preference::text = v_delivery_type
          OR (v_delivery_type IN ('remote', 'in_person') AND pp.delivery_preference::text = 'both')
        )
        AND (p_min_experience IS NULL OR pp.years_of_experience >= p_min_experience)
        AND ((p_min_price IS NULL AND p_max_price IS NULL) OR sv.in_price)
        AND (
          p_min_rating IS NULL
          OR (COALESCE(rt.review_count, 0) > 0 AND rt.avg_rating >= p_min_rating)
        )
    ),
    scored AS (
      SELECT
        b.*,
        m.c_name, m.c_spec, m.c_cat, m.c_svc, m.c_kw, m.c_skill, m.c_loc, m.cov_all,
        CASE
          WHEN NOT v_has_q THEN CASE WHEN b.verified THEN 110 ELSE 100 END
          ELSE
            45 * m.c_name + 36 * m.c_spec + 28 * m.c_cat + 34 * m.c_svc
            + 18 * m.c_kw + 30 * m.c_skill + 14 * m.c_loc
            + CASE WHEN cardinality(v_core) > 1 AND m.cov_all = cardinality(v_core) THEN 20 ELSE 0 END
            + CASE WHEN b.verified THEN 5 ELSE 0 END
        END AS score
      FROM base b
      CROSS JOIN LATERAL (
        SELECT
          app_private.token_coverage(v_core, b.p_name) AS c_name,
          app_private.token_coverage(v_core, b.p_spec, b.h_ar, b.h_en) AS c_spec,
          app_private.token_coverage(v_core, b.c0_ar, b.c0_en, b.svc_cats) AS c_cat,
          app_private.token_coverage(v_core, b.svc_titles) AS c_svc,
          app_private.token_coverage(v_core, b.bio_ar, b.bio_en, b.exp_sum, b.svc_descs) AS c_kw,
          app_private.token_coverage(v_core, b.p_skills) AS c_skill,
          app_private.token_coverage(v_core, b.p_city, b.p_area) AS c_loc,
          app_private.token_coverage(
            v_core,
            b.p_name, b.p_spec, b.h_ar, b.h_en, b.p_skills, b.bio_ar, b.bio_en, b.exp_sum,
            b.p_city, b.p_area, b.c0_ar, b.c0_en, b.svc_titles, b.svc_descs, b.svc_cats
          ) AS cov_all
      ) m
    ),
    filtered AS (
      SELECT * FROM scored
      WHERE NOT v_has_q OR (cov_all >= v_needed AND score > 0)
    ),
    paged AS (
      SELECT
        f.*,
        row_number() OVER (
          ORDER BY
            CASE WHEN v_sort = 'price_asc' THEN f.min_price END ASC NULLS LAST,
            CASE WHEN v_sort = 'price_desc' THEN f.max_price END DESC NULLS LAST,
            CASE WHEN v_sort = 'experience' THEN f.exp END DESC,
            CASE WHEN v_sort = 'rating' THEN f.avg_rating END DESC NULLS LAST,
            CASE WHEN v_sort = 'rating' THEN f.review_count END DESC,
            CASE WHEN v_sort <> 'newest' THEN f.score END DESC,
            f.created_at DESC,
            f.id
        ) AS rn
      FROM filtered f
      ORDER BY rn
      OFFSET v_offset
      LIMIT v_size
    )
    SELECT
      (SELECT count(*)::int FROM filtered),
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', p.id,
              'score', p.score,
              'avg_rating', p.avg_rating,
              'review_count', p.review_count,
              'reasons', to_jsonb(array_remove(ARRAY[
                CASE WHEN p.c_name > 0 THEN 'providerName' END,
                CASE WHEN p.c_spec > 0 THEN 'specialty' END,
                CASE WHEN p.c_cat > 0 THEN 'category' END,
                CASE WHEN p.c_svc > 0 THEN 'serviceName' END,
                CASE WHEN p.c_kw > 0 OR p.c_skill > 0 OR p.c_loc > 0 THEN 'keyword' END
              ], NULL))
            )
            ORDER BY p.rn
          )
          FROM paged p
        ),
        '[]'::jsonb
      )
    INTO v_providers_total, v_providers_items;
  END IF;

  -- ------------------------------------------------------------------------
  -- Catalog metadata (data-driven filter suppression)
  -- ------------------------------------------------------------------------
  SELECT jsonb_build_object(
    'has_ratings', EXISTS (SELECT 1 FROM public.reviews rv WHERE rv.is_visible = true),
    'min_price', (
      SELECT min(s.price_amount)
      FROM public.services s
      WHERE s.status = 'published' AND s.is_active = true AND s.price_amount > 0
    ),
    'max_price', (
      SELECT max(s.price_amount)
      FROM public.services s
      WHERE s.status = 'published' AND s.is_active = true AND s.price_amount > 0
    ),
    'max_experience', COALESCE((
      SELECT max(pp.years_of_experience)
      FROM public.provider_profiles pp
      WHERE pp.is_published = true
    ), 0),
    'city_counts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('city', x.city, 'count', x.cnt))
      FROM (
        SELECT pp.city, count(*)::int AS cnt
        FROM public.provider_profiles pp
        WHERE pp.is_published = true AND pp.city IS NOT NULL AND btrim(pp.city) <> ''
        GROUP BY pp.city
      ) x
    ), '[]'::jsonb)
  )
  INTO v_metadata;

  RETURN jsonb_build_object(
    'page', v_page,
    'page_size', v_size,
    'services', jsonb_build_object('total', v_services_total, 'items', v_services_items),
    'providers', jsonb_build_object('total', v_providers_total, 'items', v_providers_items),
    'metadata', v_metadata
  );
END;
$$;

COMMENT ON FUNCTION public.search_marketplace(
  text, text[], text[], text, text, text, text[], text[], text, numeric, numeric, integer, numeric, text, integer, integer
) IS
  'Indexed, paginated marketplace search over published services and providers with bounded token/alias/pagination DoS guards (SEC-02). SECURITY INVOKER (RLS applies).';

REVOKE ALL ON FUNCTION public.search_marketplace(
  text, text[], text[], text, text, text, text[], text[], text, numeric, numeric, integer, numeric, text, integer, integer
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_marketplace(
  text, text[], text[], text, text, text, text[], text[], text, numeric, numeric, integer, numeric, text, integer, integer
) TO anon, authenticated, service_role;

-- ============================================================================
-- 2. SEC-05: Isolate Internal Active-Account Check & Restrict Public RPC
-- ============================================================================

-- Internal helper living in non-exposed `app_private` schema (not callable via
-- Supabase PostgREST `/rest/v1/rpc/*`). Used by cross-user RLS policies so
-- authenticated browsing & request creation continue filtering suspended
-- providers cleanly without exposing an arbitrary-UUID enumeration oracle.
CREATE OR REPLACE FUNCTION app_private.is_account_active(check_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = check_user_id
      AND p.is_active = true
      AND p.account_status = 'active'
  );
$$;

COMMENT ON FUNCTION app_private.is_account_active(uuid) IS
  'Internal non-RPC active-account check for RLS policies evaluating another user (SEC-05).';

REVOKE ALL ON FUNCTION app_private.is_account_active(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.is_account_active(uuid) TO authenticated, service_role;

-- Update the 3 cross-user RESTRICTIVE RLS policies from migration 030 to call
-- `app_private.is_account_active(...)`. All other ~45 RLS policies across
-- migrations 026, 030, and 034 strictly pass `(select auth.uid())` (self-check)
-- and therefore keep working identically through `public.is_account_active`.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'provider_profiles'
  ) THEN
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
        OR app_private.is_account_active(user_id)
      );
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'services'
  ) THEN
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
            AND (pp.user_id = (select auth.uid()) OR app_private.is_account_active(pp.user_id))
        )
      );
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'service_requests'
  ) THEN
    DROP POLICY IF EXISTS "service_requests_restrict_suspended_insert" ON public.service_requests;
    CREATE POLICY "service_requests_restrict_suspended_insert"
      ON public.service_requests
      AS RESTRICTIVE
      FOR INSERT
      TO authenticated
      WITH CHECK (
        app_private.is_account_active((select auth.uid()))
        AND EXISTS (
          SELECT 1
          FROM public.provider_profiles pp
          WHERE pp.id = service_requests.provider_id
            AND app_private.is_account_active(pp.user_id)
        )
      );
  END IF;
END
$$;

-- Restrict `public.is_account_active(check_user_id uuid)` while preserving its
-- exact signature for backward compatibility (`src/types/database.ts` and all
-- self-check RLS policies):
-- - Regular authenticated callers probing any `check_user_id <> auth.uid()`
--   always receive `false` without disclosing target suspension state.
-- - Self-checks (`check_user_id = auth.uid()`), active admins, and internal
--   non-JWT (`service_role`/`postgres`) callers delegate to `app_private`.
CREATE OR REPLACE FUNCTION public.is_account_active(check_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, app_private, pg_catalog
AS $$
  SELECT
    check_user_id IS NOT NULL
    AND (
      (
        (select auth.uid()) IS NULL
        AND COALESCE(
          NULLIF(current_setting('request.jwt.claim.role', true), ''),
          (select auth.jwt() ->> 'role'),
          ''
        ) NOT IN ('authenticated', 'anon')
      )
      OR check_user_id = (select auth.uid())
      OR public.is_active_admin()
    )
    AND app_private.is_account_active(check_user_id);
$$;

COMMENT ON FUNCTION public.is_account_active(uuid) IS
  'Checks whether an account is active. Restricted to self, active admins, or internal non-JWT callers to prevent cross-user suspension enumeration (SEC-05).';

REVOKE ALL ON FUNCTION public.is_account_active(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_account_active(uuid) TO authenticated, service_role;

-- ============================================================================
-- 3. BUG-08: Multilingual (`ar` / `en`) Request & Review Notification Triggers
-- ============================================================================

CREATE OR REPLACE FUNCTION public.handle_service_request_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_provider_user_id uuid;
  v_service_title_ar text;
  v_service_title_en text;
  v_customer_locale text := 'ar';
  v_provider_locale text := 'ar';
  v_recipient_locale text := 'ar';
  v_recipient_id uuid;
  v_notif_type text;
  v_title text;
  v_message text;
  v_is_system_auto_cancel boolean := false;
  v_auto_cancel_days_raw text;
  v_auto_cancel_days integer;
  v_days_label_ar text;
  v_days_label_en text;
  v_customer_service_title text;
  v_provider_service_title text;
  v_recipient_service_title text;
BEGIN
  -- Resolve provider's user_id and localized service titles (public metadata only)
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  SELECT NULLIF(btrim(s.title_ar), ''), NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = NEW.service_id;

  -- Event A: Provider receives a new service request
  IF TG_OP = 'INSERT' THEN
    IF v_provider_user_id IS NULL THEN
      RETURN NEW;
    END IF;

    v_recipient_id := v_provider_user_id;
    v_notif_type := 'request_received';

    SELECT p.preferred_locale
    INTO v_provider_locale
    FROM public.profiles p
    WHERE p.id = v_recipient_id;
    v_provider_locale := COALESCE(v_provider_locale, 'ar');

    v_provider_service_title := CASE
      WHEN v_provider_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
      ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
    END;

    IF v_provider_locale = 'en' THEN
      v_title := 'New service request';
      v_message := format(
        'You received a new request for "%s". Review the details and respond to the client.',
        v_provider_service_title
      );
    ELSE
      v_title := 'طلب خدمة جديد';
      v_message := format(
        'وصلك طلب جديد على خدمة "%s". يمكنك مراجعة التفاصيل والرد على الطلب.',
        v_provider_service_title
      );
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.notifications n
      WHERE n.recipient_id = v_recipient_id
        AND n.type = v_notif_type
        AND n.related_entity_id = NEW.id
        AND n.created_at >= timezone('utc', now()) - interval '5 minutes'
    ) THEN
      INSERT INTO public.notifications (
        recipient_id,
        type,
        title,
        message,
        related_entity_id,
        is_read
      ) VALUES (
        v_recipient_id,
        v_notif_type,
        v_title,
        v_message,
        NEW.id,
        false
      );
    END IF;

    RETURN NEW;
  END IF;

  -- Event B: Request status updated
  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    -- Special handling: System automatic cancellation after provider non-acceptance timeout
    v_is_system_auto_cancel := (
      auth.uid() IS NULL
      AND OLD.status = 'pending'
      AND NEW.status = 'cancelled'
      AND current_setting('app.request_auto_cancel_active', true) = 'true'
    );

    IF v_is_system_auto_cancel THEN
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

      SELECT p.preferred_locale
      INTO v_customer_locale
      FROM public.profiles p
      WHERE p.id = NEW.customer_id;
      v_customer_locale := COALESCE(v_customer_locale, 'ar');

      v_customer_service_title := CASE
        WHEN v_customer_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
        ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
      END;

      -- 1. Notify customer (`request_auto_cancelled` routes to /customer/requests/[id])
      IF NOT EXISTS (
        SELECT 1
        FROM public.notifications n
        WHERE n.recipient_id = NEW.customer_id
          AND n.related_entity_id = NEW.id
          AND n.type = 'request_auto_cancelled'
      ) THEN
        IF v_customer_locale = 'en' THEN
          v_title := 'Service request expired automatically';
          v_message := format(
            'Your request for "%s" was automatically cancelled because the provider did not accept it within %s.',
            v_customer_service_title,
            v_days_label_en
          );
        ELSE
          v_title := 'تم إلغاء طلب الخدمة تلقائياً';
          v_message := format(
            'تم إلغاء طلبك لخدمة "%s" تلقائياً لانتهاء مدة الانتظار (%s) دون قبول مقدم الخدمة.',
            v_customer_service_title,
            v_days_label_ar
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
          NEW.customer_id,
          'request_auto_cancelled',
          v_title,
          v_message,
          NEW.id,
          false
        );
      END IF;

      -- 2. Notify provider (`request_cancelled` routes to /provider/requests/[id])
      IF v_provider_user_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.notifications n
        WHERE n.recipient_id = v_provider_user_id
          AND n.related_entity_id = NEW.id
          AND n.type = 'request_cancelled'
      ) THEN
        SELECT p.preferred_locale
        INTO v_provider_locale
        FROM public.profiles p
        WHERE p.id = v_provider_user_id;
        v_provider_locale := COALESCE(v_provider_locale, 'ar');

        v_provider_service_title := CASE
          WHEN v_provider_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
          ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
        END;

        IF v_provider_locale = 'en' THEN
          v_title := 'Pending service request expired';
          v_message := format(
            'A pending request for "%s" was automatically cancelled because it was not accepted within %s.',
            v_provider_service_title,
            v_days_label_en
          );
        ELSE
          v_title := 'انتهاء صلاحية طلب خدمة معلق';
          v_message := format(
            'تم إلغاء الطلب المعلّق على خدمة "%s" تلقائياً لعدم قبوله خلال مدة الانتظار (%s).',
            v_provider_service_title,
            v_days_label_ar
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
          'request_cancelled',
          v_title,
          v_message,
          NEW.id,
          false
        );
      END IF;

      RETURN NEW;
    END IF;

    -- Standard participant-driven status transitions (localized by recipient preferred_locale)
    IF NEW.status = 'cancelled' THEN
      IF v_provider_user_id IS NULL THEN
        RETURN NEW;
      END IF;
      v_recipient_id := v_provider_user_id;
      v_notif_type := 'request_cancelled';
    ELSIF NEW.status = 'accepted' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_accepted';
    ELSIF NEW.status IN ('rejected', 'declined') THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_rejected';
    ELSIF NEW.status = 'in_progress' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_in_progress';
    ELSIF NEW.status = 'completed' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_completed';
    ELSE
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_status_changed';
    END IF;

    SELECT p.preferred_locale
    INTO v_recipient_locale
    FROM public.profiles p
    WHERE p.id = v_recipient_id;
    v_recipient_locale := COALESCE(v_recipient_locale, 'ar');

    v_recipient_service_title := CASE
      WHEN v_recipient_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
      ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
    END;

    IF v_notif_type = 'request_cancelled' THEN
      IF v_recipient_locale = 'en' THEN
        v_title := 'Service request cancelled';
        v_message := format('The client cancelled the request for "%s".', v_recipient_service_title);
      ELSE
        v_title := 'تم إلغاء طلب الخدمة';
        v_message := format('قام العميل بإلغاء الطلب المتعلق بخدمة "%s".', v_recipient_service_title);
      END IF;
    ELSIF v_notif_type = 'request_accepted' THEN
      IF v_recipient_locale = 'en' THEN
        v_title := 'Your request was accepted';
        v_message := format('The provider accepted your request for "%s".', v_recipient_service_title);
      ELSE
        v_title := 'تم قبول طلبك';
        v_message := format('وافق مقدم الخدمة على طلبك لخدمة "%s".', v_recipient_service_title);
      END IF;
    ELSIF v_notif_type = 'request_rejected' THEN
      IF v_recipient_locale = 'en' THEN
        v_title := 'Update on your service request';
        v_message := format('The provider declined your request for "%s".', v_recipient_service_title);
      ELSE
        v_title := 'تحديث حول طلب الخدمة';
        v_message := format('اعتذر مقدم الخدمة عن قبول طلبك لخدمة "%s".', v_recipient_service_title);
      END IF;
    ELSIF v_notif_type = 'request_in_progress' THEN
      IF v_recipient_locale = 'en' THEN
        v_title := 'Your request is now in progress';
        v_message := format('The provider has started working on your request for "%s".', v_recipient_service_title);
      ELSE
        v_title := 'طلبك قيد التنفيذ الآن';
        v_message := format('بدأ مقدم الخدمة العمل على طلبك لخدمة "%s".', v_recipient_service_title);
      END IF;
    ELSIF v_notif_type = 'request_completed' THEN
      IF v_recipient_locale = 'en' THEN
        v_title := 'Your request is completed';
        v_message := format('Your request for "%s" has been completed successfully.', v_recipient_service_title);
      ELSE
        v_title := 'اكتمل تنفيذ طلبك';
        v_message := format('تم إتمام طلبك لخدمة "%s" بنجاح.', v_recipient_service_title);
      END IF;
    ELSE
      IF v_recipient_locale = 'en' THEN
        v_title := 'Request status updated';
        v_message := format('The status of your request for "%s" has been updated.', v_recipient_service_title);
      ELSE
        v_title := 'تحديث حالة الطلب';
        v_message := format('تم تحديث حالة طلبك لخدمة "%s".', v_recipient_service_title);
      END IF;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.notifications n
      WHERE n.recipient_id = v_recipient_id
        AND n.related_entity_id = NEW.id
        AND (
          n.type = v_notif_type
          OR n.type = 'request_status_changed'
        )
        AND n.created_at >= timezone('utc', now()) - interval '5 minutes'
    ) THEN
      INSERT INTO public.notifications (
        recipient_id,
        type,
        title,
        message,
        related_entity_id,
        is_read
      ) VALUES (
        v_recipient_id,
        v_notif_type,
        v_title,
        v_message,
        NEW.id,
        false
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_service_request_notification() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.handle_review_created_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_provider_user_id uuid;
  v_provider_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
  v_service_title text;
  v_title text;
  v_message text;
BEGIN
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  IF v_provider_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT p.preferred_locale
  INTO v_provider_locale
  FROM public.profiles p
  WHERE p.id = v_provider_user_id;
  v_provider_locale := COALESCE(v_provider_locale, 'ar');

  SELECT NULLIF(btrim(s.title_ar), ''), NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.service_requests sr
  JOIN public.services s ON s.id = sr.service_id
  WHERE sr.id = NEW.service_request_id;

  v_service_title := CASE
    WHEN v_provider_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
    ELSE COALESCE(v_service_title_ar, v_service_title_en, 'الخدمة')
  END;

  IF v_provider_locale = 'en' THEN
    v_title := 'New review on a completed service';
    v_message := format('The client left a %s/5 review on your "%s" request.', NEW.rating, v_service_title);
  ELSE
    v_title := 'تقييم جديد على خدمة مكتملة';
    v_message := format('أضاف العميل تقييماً (%s/5) على طلب خدمة "%s".', NEW.rating, v_service_title);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.notifications n
    WHERE n.recipient_id = v_provider_user_id
      AND n.type = 'review_received'
      AND n.related_entity_id = NEW.service_request_id
      AND n.created_at >= timezone('utc', now()) - interval '5 minutes'
  ) THEN
    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    ) VALUES (
      v_provider_user_id,
      'review_received',
      v_title,
      v_message,
      NEW.service_request_id,
      false
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_review_created_notification() FROM PUBLIC, anon, authenticated;

COMMIT;

-- ============================================================================
-- ROLLBACK REFERENCE (Manual — execute only if reverting migration 037)
-- ============================================================================
-- 1. Restore previous `public.is_account_active(uuid)` (from migration 030)
--    and restore the 3 RESTRICTIVE policies (`provider_profiles_restrict_suspended_select`,
--    `services_restrict_suspended_select`, `service_requests_restrict_suspended_insert`)
--    to call `public.is_account_active(...)`, then `DROP FUNCTION IF EXISTS app_private.is_account_active(uuid);`.
-- 2. Restore previous `public.search_marketplace(...)` from migration 033, then
--    `DROP FUNCTION IF EXISTS app_private.sanitize_search_array(text[], integer, integer);`.
-- 3. Restore previous `public.handle_service_request_notification()` from migration 036
--    and `public.handle_review_created_notification()` from migration 027.
-- ============================================================================
