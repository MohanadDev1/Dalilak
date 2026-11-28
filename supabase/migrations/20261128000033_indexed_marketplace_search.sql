-- ============================================================================
-- Migration: 20261128000033_indexed_marketplace_search.sql
-- Purpose:   Replace the in-memory (latest 100 rows) marketplace search with an
--            indexed, paginated PostgreSQL search RPC `public.search_marketplace`:
--            1. Arabic/English text normalization helpers in non-exposed
--               `app_private` schema (mirrors `normalizeSearchText` in TypeScript).
--            2. Trigram (`pg_trgm`) GIN expression indexes on normalized search
--               documents for `services` and `provider_profiles`.
--            3. Real `average_rating` / `review_count` aggregated from visible
--               `public.reviews` powering rating filters and rating sorting.
--            4. Accurate `total` counts, `page`/`page_size` pagination, and
--               filters: q, category, subcategory, city, area, deliveryType,
--               price range, min experience, min rating, and sort.
--            The RPC is SECURITY INVOKER so existing RLS (published-only for
--            guests) keeps applying; it never exposes private profile fields.
-- ============================================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS app_private;
GRANT USAGE ON SCHEMA app_private TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 1. Normalization & matching helpers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION app_private.normalize_search_text(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT btrim(
    regexp_replace(
      translate(
        regexp_replace(lower(coalesce(p_text, '')), '[\u0640\u064B-\u065F\u0670\u06D6-\u06ED]', '', 'g'),
        'أإآٱؤئىة٠١٢٣٤٥٦٧٨٩',
        'ااااوييه0123456789'
      ),
      '[[:space:][:punct:]،؛؟«»]+',
      ' ',
      'g'
    )
  );
$$;

CREATE OR REPLACE FUNCTION app_private.immutable_array_text(p_values text[])
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT array_to_string(p_values, ' ');
$$;

CREATE OR REPLACE FUNCTION app_private.escape_like(p_text text)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT replace(replace(replace(coalesce(p_text, ''), '\', '\\'), '%', '\%'), '_', '\_');
$$;

-- Builds LIKE patterns for every token plus its Arabic definite-article stem.
CREATE OR REPLACE FUNCTION app_private.token_patterns(p_tokens text[])
RETURNS text[]
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT COALESCE(array_agg(DISTINCT pat), ARRAY[]::text[])
  FROM (
    SELECT '%' || app_private.escape_like(t.tok) || '%' AS pat
    FROM unnest(p_tokens) AS t(tok)
    WHERE t.tok <> ''
    UNION
    SELECT '%' || app_private.escape_like(substr(t.tok, 3)) || '%'
    FROM unnest(p_tokens) AS t(tok)
    WHERE t.tok LIKE 'ال%' AND char_length(t.tok) >= 5
  ) AS x;
$$;

-- Counts how many tokens match at least one of the (already normalized) fields.
CREATE OR REPLACE FUNCTION app_private.token_coverage(p_tokens text[], VARIADIC p_fields text[])
RETURNS integer
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT count(*)::int
  FROM unnest(p_tokens) AS t(tok)
  WHERE t.tok <> ''
    AND EXISTS (
      SELECT 1
      FROM unnest(p_fields) AS f(val)
      WHERE f.val IS NOT NULL
        AND f.val <> ''
        AND (
          f.val LIKE '%' || app_private.escape_like(t.tok) || '%'
          OR (
            t.tok LIKE 'ال%'
            AND char_length(t.tok) >= 5
            AND f.val LIKE '%' || app_private.escape_like(substr(t.tok, 3)) || '%'
          )
        )
    );
$$;

-- Matches normalized location columns against normalized aliases (slug, Arabic, English names).
CREATE OR REPLACE FUNCTION app_private.location_matches(p_aliases text[], VARIADIC p_columns text[])
RETURNS boolean
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM unnest(p_columns) AS c(val)
    CROSS JOIN unnest(p_aliases) AS a(alias)
    WHERE c.val IS NOT NULL
      AND c.val <> ''
      AND a.alias <> ''
      AND (
        c.val = a.alias
        OR c.val LIKE '%' || app_private.escape_like(a.alias) || '%'
        OR a.alias LIKE '%' || app_private.escape_like(c.val) || '%'
      )
  );
$$;

CREATE OR REPLACE FUNCTION app_private.service_search_doc(
  p_title_ar text,
  p_title_en text,
  p_description_ar text,
  p_description_en text,
  p_pricing_unit text,
  p_city text,
  p_area text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT app_private.normalize_search_text(
    coalesce(p_title_ar, '') || ' ' || coalesce(p_title_en, '') || ' ' ||
    coalesce(p_description_ar, '') || ' ' || coalesce(p_description_en, '') || ' ' ||
    coalesce(p_pricing_unit, '') || ' ' || coalesce(p_city, '') || ' ' || coalesce(p_area, '')
  );
$$;

CREATE OR REPLACE FUNCTION app_private.provider_search_doc(
  p_display_name text,
  p_headline_ar text,
  p_headline_en text,
  p_specialization text,
  p_bio_ar text,
  p_bio_en text,
  p_experience_summary text,
  p_skills text[],
  p_city text,
  p_area text
)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT app_private.normalize_search_text(
    coalesce(p_display_name, '') || ' ' || coalesce(p_headline_ar, '') || ' ' ||
    coalesce(p_headline_en, '') || ' ' || coalesce(p_specialization, '') || ' ' ||
    coalesce(p_bio_ar, '') || ' ' || coalesce(p_bio_en, '') || ' ' ||
    coalesce(p_experience_summary, '') || ' ' ||
    coalesce(app_private.immutable_array_text(p_skills), '') || ' ' ||
    coalesce(p_city, '') || ' ' || coalesce(p_area, '')
  );
$$;

GRANT EXECUTE ON FUNCTION
  app_private.normalize_search_text(text),
  app_private.immutable_array_text(text[]),
  app_private.escape_like(text),
  app_private.token_patterns(text[]),
  app_private.token_coverage(text[], text[]),
  app_private.location_matches(text[], text[]),
  app_private.service_search_doc(text, text, text, text, text, text, text),
  app_private.provider_search_doc(text, text, text, text, text, text, text, text[], text, text)
TO anon, authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 2. Indexes (trigram GIN on normalized search documents + filter b-trees)
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_services_search_doc_trgm
  ON public.services
  USING gin (
    app_private.service_search_doc(
      title_ar, title_en, description_ar, description_en, pricing_unit, city, area
    ) gin_trgm_ops
  );

CREATE INDEX IF NOT EXISTS idx_provider_profiles_search_doc_trgm
  ON public.provider_profiles
  USING gin (
    app_private.provider_search_doc(
      display_name, headline_ar, headline_en, primary_specialization,
      bio_ar, bio_en, experience_summary, skills, city, area
    ) gin_trgm_ops
  );

CREATE INDEX IF NOT EXISTS idx_categories_name_ar_norm_trgm
  ON public.categories
  USING gin (app_private.normalize_search_text(name_ar) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_categories_name_en_norm_trgm
  ON public.categories
  USING gin (app_private.normalize_search_text(name_en) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_subcategories_name_ar_norm_trgm
  ON public.subcategories
  USING gin (app_private.normalize_search_text(name_ar) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_subcategories_name_en_norm_trgm
  ON public.subcategories
  USING gin (app_private.normalize_search_text(name_en) gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_services_published_provider
  ON public.services (provider_id)
  WHERE status = 'published' AND is_active = true;

CREATE INDEX IF NOT EXISTS idx_services_published_category
  ON public.services (category_id, created_at DESC)
  WHERE status = 'published' AND is_active = true;

CREATE INDEX IF NOT EXISTS idx_reviews_visible_provider_rating
  ON public.reviews (provider_id, rating)
  WHERE is_visible = true;

-- ----------------------------------------------------------------------------
-- 3. Unified search RPC
-- ----------------------------------------------------------------------------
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
  v_page integer := GREATEST(COALESCE(p_page, 1), 1);
  v_size integer := LEAST(GREATEST(COALESCE(p_page_size, 12), 1), 48);
  v_offset integer := (GREATEST(COALESCE(p_page, 1), 1) - 1) * LEAST(GREATEST(COALESCE(p_page_size, 12), 1), 48);
  v_sort text := CASE
    WHEN p_sort IN ('relevance', 'price_asc', 'price_desc', 'experience', 'rating', 'newest') THEN p_sort
    ELSE 'relevance'
  END;
  v_tokens text[] := COALESCE(p_tokens, ARRAY[]::text[]);
  v_core text[] := CASE
    WHEN cardinality(COALESCE(p_core_tokens, ARRAY[]::text[])) > 0 THEN p_core_tokens
    ELSE COALESCE(p_tokens, ARRAY[]::text[])
  END;
  v_has_q boolean := cardinality(COALESCE(p_tokens, ARRAY[]::text[])) > 0;
  v_needed integer;
  v_patterns text[] := app_private.token_patterns(COALESCE(p_tokens, ARRAY[]::text[]));
  v_nq text := app_private.normalize_search_text(p_normalized_query);
  v_services_total integer := 0;
  v_services_items jsonb := '[]'::jsonb;
  v_providers_total integer := 0;
  v_providers_items jsonb := '[]'::jsonb;
  v_metadata jsonb;
BEGIN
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
        AND (p_category_slug IS NULL OR c.slug = p_category_slug)
        AND (p_subcategory_slug IS NULL OR sc.slug = p_subcategory_slug)
        AND (
          p_city_aliases IS NULL
          OR app_private.location_matches(
            p_city_aliases,
            f.s_city,
            app_private.normalize_search_text(pp.city),
            app_private.normalize_search_text(pub.city)
          )
        )
        AND (
          p_area_aliases IS NULL
          OR app_private.location_matches(
            p_area_aliases,
            f.s_area,
            app_private.normalize_search_text(pp.area),
            app_private.normalize_search_text(pub.area)
          )
        )
        AND (
          p_delivery_type IS NULL
          OR (
            COALESCE(
              s.delivery_type::text,
              CASE s.delivery_mode::text
                WHEN 'remote' THEN 'remote'
                WHEN 'onsite' THEN 'in_person'
                ELSE 'both'
              END
            ) = p_delivery_type
            OR (
              p_delivery_type IN ('remote', 'in_person')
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
          p_category_slug IS NULL
          OR c0.slug = p_category_slug
          OR p_category_slug = ANY (sv.cat_slugs)
        )
        AND (p_subcategory_slug IS NULL OR p_subcategory_slug = ANY (sv.sub_slugs))
        AND (
          p_city_aliases IS NULL
          OR app_private.location_matches(
            p_city_aliases, f.p_city, app_private.normalize_search_text(pub.city)
          )
        )
        AND (
          p_area_aliases IS NULL
          OR app_private.location_matches(
            p_area_aliases, f.p_area, app_private.normalize_search_text(pub.area)
          )
        )
        AND (
          p_delivery_type IS NULL
          OR pp.delivery_preference::text = p_delivery_type
          OR (p_delivery_type IN ('remote', 'in_person') AND pp.delivery_preference::text = 'both')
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

COMMENT ON FUNCTION public.search_marketplace IS
  'Indexed, paginated marketplace search over published services and providers with real review aggregates. SECURITY INVOKER (RLS applies).';

REVOKE ALL ON FUNCTION public.search_marketplace(
  text, text[], text[], text, text, text, text[], text[], text, numeric, numeric, integer, numeric, text, integer, integer
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_marketplace(
  text, text[], text[], text, text, text, text[], text[], text, numeric, numeric, integer, numeric, text, integer, integer
) TO anon, authenticated, service_role;

COMMIT;
