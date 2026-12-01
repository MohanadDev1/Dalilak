-- ============================================================================
-- Migration: 20261201000044_admin_reviews_management.sql
-- Purpose:   WP-07 — Reviews Management & Moderation (`/admin/reviews`):
--            1. Extend `public.reviews` with moderation metadata columns
--               (`moderated_by`, `moderated_at`, `moderation_reason`) and
--               supporting constraints & targeted indexes (backwards-compatible
--               with all existing review rows).
--            2. Add granular RBAC helper `public.can_read_admin_reviews()`,
--               align `reviews_select_public` & `reviews_insert_customer` RLS
--               policies, and verify `reviews_update_customer_or_admin` (resolves
--               ADM-BUG-05 without duplicate permissive policies).
--            3. Upgrade `public.guard_review_moderation_columns()` BEFORE UPDATE
--               trigger so administrators holding `reviews:manage` may ONLY
--               update moderation fields (`is_visible`, `moderated_by`,
--               `moderated_at`, `moderation_reason`) and can NEVER modify
--               original content (`rating`, `comment`, `customer_id`,
--               `provider_id`, `service_request_id`, `created_at`), while
--               review authors can NEVER tamper with moderation fields.
--            4. Implement optimized read RPC `public.admin_list_reviews(...)`
--               returning paginated reviews, unfiltered visibility/star
--               distribution stats, and provider/customer filter options in one
--               round-trip.
--            5. Implement atomic transactional moderation RPCs (DB mutation +
--               immutable `admin_activity_logs` entry + live provider rating
--               recalculation in ONE transaction):
--               - `public.admin_hide_review(p_review_id, p_reason)`
--               - `public.admin_unhide_review(p_review_id, p_reason)`
--               - `public.admin_delete_review(p_review_id, p_reason)`
--
-- Prerequisites:
--   Migrations 20261201000038 (WP-01), 20261201000039 (WP-02), and
--   20261201000043 (RLS policy deduplication) MUST be applied.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Extend `public.reviews` with Moderation Metadata Columns & Indexes
-- ============================================================================
ALTER TABLE public.reviews
  ADD COLUMN IF NOT EXISTS moderated_by uuid NULL,
  ADD COLUMN IF NOT EXISTS moderated_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS moderation_reason text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_reviews_moderated_by'
      AND conrelid = 'public.reviews'::regclass
  ) THEN
    ALTER TABLE public.reviews
      ADD CONSTRAINT fk_reviews_moderated_by
      FOREIGN KEY (moderated_by)
      REFERENCES public.profiles (id)
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_reviews_moderation_reason_length'
      AND conrelid = 'public.reviews'::regclass
  ) THEN
    ALTER TABLE public.reviews
      ADD CONSTRAINT chk_reviews_moderation_reason_length
      CHECK (
        moderation_reason IS NULL
        OR char_length(btrim(moderation_reason)) <= 500
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_reviews_moderated_by
  ON public.reviews (moderated_by)
  WHERE moderated_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_reviews_admin_visibility_rating_created
  ON public.reviews (is_visible, rating, created_at DESC);

-- ============================================================================
-- 2. Granular RBAC Helper & Tightened `public.reviews` RLS Policies
-- ============================================================================
CREATE OR REPLACE FUNCTION public.can_read_admin_reviews()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT
    public.has_admin_permission('reviews:read')
    OR public.has_admin_permission('reviews:manage');
$$;

REVOKE ALL ON FUNCTION public.can_read_admin_reviews() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_admin_reviews() TO authenticated, service_role;

ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

-- Replace authenticated SELECT policy with granular `reviews:read` / `reviews:manage`
-- while keeping public visible reviews, customer self-access, and anon policy intact.
DROP POLICY IF EXISTS "reviews_select_public" ON public.reviews;
CREATE POLICY "reviews_select_public"
  ON public.reviews
  FOR SELECT
  TO authenticated
  USING (
    is_visible = true
    OR customer_id = (select auth.uid())
    OR public.can_read_admin_reviews()
  );

-- Ensure customers cannot forge moderation metadata when creating a review.
DROP POLICY IF EXISTS "reviews_insert_customer" ON public.reviews;
CREATE POLICY "reviews_insert_customer"
  ON public.reviews
  FOR INSERT
  TO authenticated
  WITH CHECK (
    customer_id = (select auth.uid())
    AND service_request_id IS NOT NULL
    AND moderated_by IS NULL
    AND moderated_at IS NULL
    AND moderation_reason IS NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = reviews.provider_id
        AND pp.user_id = (select auth.uid())
    )
    AND EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.id = reviews.service_request_id
        AND sr.customer_id = (select auth.uid())
        AND sr.provider_id = reviews.provider_id
        AND sr.status = 'completed'
    )
  );

-- Single consolidated permissive UPDATE policy covering customers & authorized
-- moderators/admins (resolves ADM-BUG-05 without triggering duplicate permissive
-- policy warnings). Column-level immutability is strictly enforced below.
DROP POLICY IF EXISTS "reviews_update_customer" ON public.reviews;
DROP POLICY IF EXISTS "reviews_update_admin_moderation" ON public.reviews;
DROP POLICY IF EXISTS "reviews_update_moderator_or_admin" ON public.reviews;
DROP POLICY IF EXISTS "reviews_update_customer_or_admin" ON public.reviews;

CREATE POLICY "reviews_update_customer_or_admin"
  ON public.reviews
  FOR UPDATE
  TO authenticated
  USING (
    customer_id = (select auth.uid())
    OR public.has_admin_permission('reviews:manage')
  )
  WITH CHECK (
    customer_id = (select auth.uid())
    OR public.has_admin_permission('reviews:manage')
  );

-- ============================================================================
-- 3. Column-Level Immutability & Moderation Protection Trigger
-- ============================================================================
-- Strictly enforces:
--   - Administrators (`reviews:manage`) may ONLY update moderation columns:
--     `is_visible`, `moderated_by`, `moderated_at`, `moderation_reason`
--     (and `updated_at`). They can NEVER alter `rating`, `comment`,
--     `customer_id`, `provider_id`, `service_request_id`, `id`, or `created_at`.
--   - Customers updating their own review may update `rating` and `comment`
--     but can NEVER alter `is_visible`, `moderated_by`, `moderated_at`, or
--     `moderation_reason`.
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
  v_content_changed boolean := false;
  v_moderation_changed boolean := false;
BEGIN
  -- Background migrations / service_role calls (`auth.uid() IS NULL`) remain permitted.
  IF v_actor_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_is_owner := (OLD.customer_id = v_actor_id);
  v_can_moderate := public.has_admin_permission('reviews:manage');

  v_content_changed := (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
    OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
    OR NEW.service_request_id IS DISTINCT FROM OLD.service_request_id
    OR NEW.rating IS DISTINCT FROM OLD.rating
    OR NEW.comment IS DISTINCT FROM OLD.comment
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  );

  v_moderation_changed := (
    NEW.is_visible IS DISTINCT FROM OLD.is_visible
    OR NEW.moderated_by IS DISTINCT FROM OLD.moderated_by
    OR NEW.moderated_at IS DISTINCT FROM OLD.moderated_at
    OR NEW.moderation_reason IS DISTINCT FROM OLD.moderation_reason
  );

  IF NOT v_is_owner THEN
    IF NOT v_can_moderate THEN
      RAISE EXCEPTION 'FORBIDDEN: reviews:manage permission required to moderate reviews.';
    END IF;

    IF v_content_changed THEN
      RAISE EXCEPTION 'FORBIDDEN: administrators may only update review moderation fields (is_visible, moderated_by, moderated_at, moderation_reason) and cannot alter rating, comment, or ownership fields.';
    END IF;

    RETURN NEW;
  END IF;

  -- Review author path: never allow touching moderation fields unless authorized
  -- AND never allow combining content edits with moderation changes in one update.
  IF v_moderation_changed THEN
    IF NOT v_can_moderate THEN
      RAISE EXCEPTION 'FORBIDDEN: review authors cannot modify moderation visibility or metadata.';
    END IF;
    IF v_content_changed THEN
      RAISE EXCEPTION 'FORBIDDEN: moderation actions cannot alter original review rating, comment, or ownership fields.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_review_moderation_columns() IS
  'Enforces strict column separation on public.reviews: admins with reviews:manage may only modify moderation metadata (is_visible, moderated_by, moderated_at, moderation_reason) and never original content (rating, comment, customer_id); customers may never tamper with moderation fields.';

REVOKE ALL ON FUNCTION public.guard_review_moderation_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reviews_guard_moderation_columns ON public.reviews;
CREATE TRIGGER trg_reviews_guard_moderation_columns
  BEFORE UPDATE ON public.reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_review_moderation_columns();

-- ============================================================================
-- 4. Read RPC: `public.admin_list_reviews`
--    Requires `reviews:read` (or `reviews:manage`).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_list_reviews(
  p_search text DEFAULT NULL,
  p_rating integer DEFAULT NULL,
  p_visibility text DEFAULT 'all',
  p_provider_id uuid DEFAULT NULL,
  p_customer_id uuid DEFAULT NULL,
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
  v_rating integer := CASE WHEN p_rating BETWEEN 1 AND 5 THEN p_rating ELSE NULL END;
  v_visibility text := lower(btrim(COALESCE(p_visibility, 'all')));
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
  v_stats jsonb;
  v_providers jsonb := '[]'::jsonb;
  v_customers jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_read_admin_reviews() THEN
    RAISE EXCEPTION 'FORBIDDEN: reviews:read permission required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;

  IF v_visibility NOT IN ('all', 'visible', 'hidden') THEN
    v_visibility := 'all';
  END IF;

  -- Global unfiltered stats (total, visible, hidden, average visible rating, 1..5 distribution)
  SELECT jsonb_build_object(
    'total', count(*)::bigint,
    'visible', count(*) FILTER (WHERE r.is_visible = true)::bigint,
    'hidden', count(*) FILTER (WHERE r.is_visible = false)::bigint,
    'average_visible_rating', COALESCE(
      ROUND(AVG(r.rating) FILTER (WHERE r.is_visible = true)::numeric, 2),
      0
    ),
    'rating_distribution', jsonb_build_object(
      '1', count(*) FILTER (WHERE r.rating = 1)::bigint,
      '2', count(*) FILTER (WHERE r.rating = 2)::bigint,
      '3', count(*) FILTER (WHERE r.rating = 3)::bigint,
      '4', count(*) FILTER (WHERE r.rating = 4)::bigint,
      '5', count(*) FILTER (WHERE r.rating = 5)::bigint
    )
  )
  INTO v_stats
  FROM public.reviews r;

  -- Distinct filter dropdown options (only entities with at least 1 review)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', pp.id,
        'display_name', pp.display_name
      )
      ORDER BY pp.display_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_providers
  FROM public.provider_profiles pp
  WHERE EXISTS (
    SELECT 1 FROM public.reviews r WHERE r.provider_id = pp.id
  );

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'full_name', p.full_name,
        'email', p.email
      )
      ORDER BY p.full_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_customers
  FROM public.profiles p
  WHERE EXISTS (
    SELECT 1 FROM public.reviews r WHERE r.customer_id = p.id
  );

  -- Paginated filtered review rows with single CTE + window count
  WITH prov_rating_agg AS (
    SELECT
      r2.provider_id,
      COALESCE(ROUND(AVG(r2.rating)::numeric, 2), 0) AS average_rating,
      count(*)::integer AS visible_reviews_count
    FROM public.reviews r2
    WHERE r2.is_visible = true
    GROUP BY r2.provider_id
  ),
  filtered AS (
    SELECT
      r.id,
      r.rating,
      r.comment,
      r.is_visible,
      r.service_request_id,
      r.moderated_by,
      mp.full_name AS moderated_by_name,
      r.moderated_at,
      r.moderation_reason,
      r.created_at,
      r.updated_at,
      -- Customer identity
      cp.id AS customer_id,
      cp.full_name AS customer_name,
      cp.email AS customer_email,
      cp.avatar_url AS customer_avatar_url,
      COALESCE(cp.account_status, 'active') AS customer_account_status,
      -- Provider identity & live visible rating summary
      pp.id AS provider_id,
      pp.user_id AS provider_user_id,
      pp.display_name AS provider_display_name,
      pp.slug AS provider_slug,
      ppr.avatar_url AS provider_avatar_url,
      pp.verification_status::text AS provider_verification_status,
      COALESCE(pra.average_rating, 0) AS provider_average_rating,
      COALESCE(pra.visible_reviews_count, 0) AS provider_visible_reviews_count,
      -- Optional linked service metadata
      s.id AS service_id,
      s.slug AS service_slug,
      s.title_ar AS service_title_ar,
      s.title_en AS service_title_en,
      count(*) OVER()::bigint AS _full_count
    FROM public.reviews r
    INNER JOIN public.profiles cp ON cp.id = r.customer_id
    INNER JOIN public.provider_profiles pp ON pp.id = r.provider_id
    INNER JOIN public.profiles ppr ON ppr.id = pp.user_id
    LEFT JOIN public.profiles mp ON mp.id = r.moderated_by
    LEFT JOIN public.service_requests sr ON sr.id = r.service_request_id
    LEFT JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN prov_rating_agg pra ON pra.provider_id = pp.id
    WHERE
      (v_rating IS NULL OR r.rating = v_rating)
      AND (
        v_visibility = 'all'
        OR (v_visibility = 'visible' AND r.is_visible = true)
        OR (v_visibility = 'hidden' AND r.is_visible = false)
      )
      AND (p_provider_id IS NULL OR r.provider_id = p_provider_id)
      AND (p_customer_id IS NULL OR r.customer_id = p_customer_id)
      AND (
        v_search IS NULL
        OR r.comment ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR cp.full_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(cp.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR pp.display_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(s.title_ar, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(s.title_en, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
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
      (SELECT MAX(_full_count) FROM paged),
      (SELECT count(*)::bigint FROM filtered)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', f.id,
            'rating', f.rating,
            'comment', f.comment,
            'is_visible', f.is_visible,
            'service_request_id', f.service_request_id,
            'moderated_by', f.moderated_by,
            'moderated_by_name', f.moderated_by_name,
            'moderated_at', f.moderated_at,
            'moderation_reason', f.moderation_reason,
            'created_at', f.created_at,
            'updated_at', f.updated_at,
            'customer', jsonb_build_object(
              'id', f.customer_id,
              'full_name', f.customer_name,
              'email', f.customer_email,
              'avatar_url', f.customer_avatar_url,
              'account_status', f.customer_account_status
            ),
            'provider', jsonb_build_object(
              'id', f.provider_id,
              'user_id', f.provider_user_id,
              'display_name', f.provider_display_name,
              'slug', f.provider_slug,
              'avatar_url', f.provider_avatar_url,
              'verification_status', f.provider_verification_status,
              'average_rating', f.provider_average_rating,
              'visible_reviews_count', f.provider_visible_reviews_count
            ),
            'service', CASE
              WHEN f.service_id IS NOT NULL THEN jsonb_build_object(
                'id', f.service_id,
                'slug', f.service_slug,
                'title_ar', f.service_title_ar,
                'title_en', f.service_title_en
              )
              ELSE NULL
            END
          )
          ORDER BY f.created_at DESC, f.id DESC
        )
        FROM paged f
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total_count,
    'limit', v_limit,
    'offset', v_offset,
    'stats', COALESCE(
      v_stats,
      jsonb_build_object(
        'total', 0,
        'visible', 0,
        'hidden', 0,
        'average_visible_rating', 0,
        'rating_distribution', jsonb_build_object('1', 0, '2', 0, '3', 0, '4', 0, '5', 0)
      )
    ),
    'filter_options', jsonb_build_object(
      'providers', v_providers,
      'customers', v_customers
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_reviews(text, integer, text, uuid, uuid, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_reviews(text, integer, text, uuid, uuid, integer, integer) TO authenticated, service_role;

-- ============================================================================
-- 5. Atomic RPC: `public.admin_hide_review`
--    Requires `reviews:manage` + mandatory reason (5..500 chars).
--    Updates ONLY moderation fields, logs immutable audit entry, and returns
--    recomputed live provider average rating & slug for cache revalidation.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_hide_review(
  p_review_id uuid,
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
  v_now timestamptz := timezone('utc', now());
  v_review public.reviews%ROWTYPE;
  v_provider_slug text;
  v_avg_rating numeric := 0;
  v_visible_count integer := 0;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('reviews:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: reviews:manage permission required.';
  END IF;

  IF p_review_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: review_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a moderation reason of at least 5 characters is required.';
  END IF;

  IF char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: moderation reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_review
  FROM public.reviews
  WHERE id = p_review_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: review does not exist.';
  END IF;

  IF v_review.is_visible = false THEN
    RAISE EXCEPTION 'ALREADY_HIDDEN: review is already hidden.';
  END IF;

  UPDATE public.reviews
  SET
    is_visible = false,
    moderated_by = v_admin_id,
    moderated_at = v_now,
    moderation_reason = v_clean_reason
  WHERE id = v_review.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'review',
    v_review.id::text,
    'hide_review',
    jsonb_build_object(
      'is_visible', v_review.is_visible,
      'moderated_by', v_review.moderated_by,
      'moderated_at', v_review.moderated_at,
      'moderation_reason', v_review.moderation_reason,
      'provider_id', v_review.provider_id,
      'customer_id', v_review.customer_id,
      'rating', v_review.rating
    ),
    jsonb_build_object(
      'is_visible', false,
      'moderated_by', v_admin_id,
      'moderated_at', v_now,
      'moderation_reason', v_clean_reason,
      'provider_id', v_review.provider_id,
      'customer_id', v_review.customer_id,
      'rating', v_review.rating
    ),
    v_clean_reason
  );

  SELECT pp.slug INTO v_provider_slug
  FROM public.provider_profiles pp
  WHERE pp.id = v_review.provider_id;

  SELECT
    COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0),
    count(*)::integer
  INTO v_avg_rating, v_visible_count
  FROM public.reviews r
  WHERE r.provider_id = v_review.provider_id
    AND r.is_visible = true;

  RETURN jsonb_build_object(
    'review_id', v_review.id,
    'provider_id', v_review.provider_id,
    'provider_slug', v_provider_slug,
    'service_request_id', v_review.service_request_id,
    'is_visible', false,
    'moderated_by', v_admin_id,
    'moderated_at', v_now,
    'moderation_reason', v_clean_reason,
    'provider_average_rating', v_avg_rating,
    'provider_visible_reviews_count', v_visible_count,
    'audit_log_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_hide_review(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_hide_review(uuid, text) TO authenticated, service_role;

-- ============================================================================
-- 6. Atomic RPC: `public.admin_unhide_review`
--    Requires `reviews:manage`. Restores visibility, records audit entry, and
--    returns recomputed live provider average rating & slug.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_unhide_review(
  p_review_id uuid,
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
  v_now timestamptz := timezone('utc', now());
  v_review public.reviews%ROWTYPE;
  v_provider_slug text;
  v_avg_rating numeric := 0;
  v_visible_count integer := 0;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('reviews:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: reviews:manage permission required.';
  END IF;

  IF p_review_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: review_id is required.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_review
  FROM public.reviews
  WHERE id = p_review_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: review does not exist.';
  END IF;

  IF v_review.is_visible = true THEN
    RAISE EXCEPTION 'ALREADY_VISIBLE: review is already visible.';
  END IF;

  UPDATE public.reviews
  SET
    is_visible = true,
    moderated_by = v_admin_id,
    moderated_at = v_now,
    moderation_reason = v_clean_reason
  WHERE id = v_review.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'review',
    v_review.id::text,
    'unhide_review',
    jsonb_build_object(
      'is_visible', v_review.is_visible,
      'moderated_by', v_review.moderated_by,
      'moderated_at', v_review.moderated_at,
      'moderation_reason', v_review.moderation_reason,
      'provider_id', v_review.provider_id,
      'customer_id', v_review.customer_id,
      'rating', v_review.rating
    ),
    jsonb_build_object(
      'is_visible', true,
      'moderated_by', v_admin_id,
      'moderated_at', v_now,
      'moderation_reason', v_clean_reason,
      'provider_id', v_review.provider_id,
      'customer_id', v_review.customer_id,
      'rating', v_review.rating
    ),
    v_clean_reason
  );

  SELECT pp.slug INTO v_provider_slug
  FROM public.provider_profiles pp
  WHERE pp.id = v_review.provider_id;

  SELECT
    COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0),
    count(*)::integer
  INTO v_avg_rating, v_visible_count
  FROM public.reviews r
  WHERE r.provider_id = v_review.provider_id
    AND r.is_visible = true;

  RETURN jsonb_build_object(
    'review_id', v_review.id,
    'provider_id', v_review.provider_id,
    'provider_slug', v_provider_slug,
    'service_request_id', v_review.service_request_id,
    'is_visible', true,
    'moderated_by', v_admin_id,
    'moderated_at', v_now,
    'moderation_reason', v_clean_reason,
    'provider_average_rating', v_avg_rating,
    'provider_visible_reviews_count', v_visible_count,
    'audit_log_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_unhide_review(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_unhide_review(uuid, text) TO authenticated, service_role;

-- ============================================================================
-- 7. Atomic RPC: `public.admin_delete_review`
--    Requires `reviews:manage` + mandatory reason (5..500 chars).
--    Captures full immutable snapshot in `admin_activity_logs` before permanent
--    deletion, and returns recomputed live provider average rating & slug.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_delete_review(
  p_review_id uuid,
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
  v_review public.reviews%ROWTYPE;
  v_provider_slug text;
  v_avg_rating numeric := 0;
  v_visible_count integer := 0;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('reviews:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: reviews:manage permission required.';
  END IF;

  IF p_review_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: review_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a deletion reason of at least 5 characters is required.';
  END IF;

  IF char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: deletion reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_review
  FROM public.reviews
  WHERE id = p_review_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: review does not exist.';
  END IF;

  SELECT pp.slug INTO v_provider_slug
  FROM public.provider_profiles pp
  WHERE pp.id = v_review.provider_id;

  DELETE FROM public.reviews
  WHERE id = v_review.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'review',
    v_review.id::text,
    'delete_review',
    jsonb_build_object(
      'id', v_review.id,
      'customer_id', v_review.customer_id,
      'provider_id', v_review.provider_id,
      'service_request_id', v_review.service_request_id,
      'rating', v_review.rating,
      'comment', v_review.comment,
      'is_visible', v_review.is_visible,
      'moderated_by', v_review.moderated_by,
      'moderated_at', v_review.moderated_at,
      'moderation_reason', v_review.moderation_reason,
      'created_at', v_review.created_at
    ),
    NULL,
    v_clean_reason
  );

  SELECT
    COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0),
    count(*)::integer
  INTO v_avg_rating, v_visible_count
  FROM public.reviews r
  WHERE r.provider_id = v_review.provider_id
    AND r.is_visible = true;

  RETURN jsonb_build_object(
    'review_id', v_review.id,
    'provider_id', v_review.provider_id,
    'provider_slug', v_provider_slug,
    'service_request_id', v_review.service_request_id,
    'deleted', true,
    'provider_average_rating', v_avg_rating,
    'provider_visible_reviews_count', v_visible_count,
    'audit_log_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_delete_review(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_review(uuid, text) TO authenticated, service_role;

COMMIT;
