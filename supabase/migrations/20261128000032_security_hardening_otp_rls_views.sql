-- ============================================================================
-- Migration: 20261128000032_security_hardening_otp_rls_views.sql
-- Purpose:   Close high-severity OTP concurrency, RLS exposure, and Supabase
--            Security Advisor vulnerabilities:
--            1. Atomic 4-digit OTP attempt/consumption RPC
--               `public.verify_or_increment_otp_attempt` (service_role only)
--               eliminating Node.js Read-Modify-Write TOCTOU race conditions.
--            2. Replace SECURITY DEFINER views `public.public_profiles` and
--               `public.public_qualifications` with `security_invoker = true`
--               views backed by non-exposed `app_private` security-definer
--               projection functions (0 Security Advisor ERRORs while
--               preserving guest/authenticated public browsing).
--            3. Restrict `SELECT` on `public.qualifications` strictly to the
--               owning provider and active staff (`REVOKE ALL ... FROM anon`)
--               so `document_storage_path` is never exposed to guests.
--            4. Drop permissive `notifications_insert_participant` RLS policy
--               and revoke direct `INSERT` on `public.notifications` from
--               `anon` / `authenticated` (SECURITY DEFINER triggers + server-only
--               service_role handle notification inserts).
--            5. Pin `SET search_path = public` on `sync_service_publication_status`.
--            6. Split public SELECT policies (`TO anon` vs `TO authenticated`)
--               and `REVOKE EXECUTE` from `PUBLIC`/`anon` (and `authenticated`
--               for triggers/internal helpers) on internal SECURITY DEFINER
--               functions.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Atomic 4-Digit OTP Verification & Attempt Counter RPC (`service_role` ONLY)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.verify_or_increment_otp_attempt(
  p_challenge_id uuid,
  p_code_hash text
)
RETURNS TABLE (
  status text,
  attempts integer,
  max_attempts integer,
  consumed_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_matched boolean;
  v_attempts integer;
  v_max_attempts integer;
  v_consumed_at timestamptz;
  v_existing_expires_at timestamptz;
  v_existing_consumed_at timestamptz;
  v_existing_attempts integer;
  v_existing_max_attempts integer;
BEGIN
  IF p_challenge_id IS NULL OR p_code_hash IS NULL OR length(btrim(p_code_hash)) = 0 THEN
    RETURN QUERY SELECT 'not_found'::text, 0, 0, NULL::timestamptz;
    RETURN;
  END IF;

  -- Single atomic UPDATE ... RETURNING serializes concurrent verification attempts
  -- at the row lock level, preventing TOCTOU brute-force bypasses on the 4-digit OTP space.
  UPDATE public.email_otp_challenges AS c
  SET
    attempts = CASE
      WHEN c.code_hash = p_code_hash THEN c.attempts
      ELSE c.attempts + 1
    END,
    consumed_at = CASE
      WHEN c.code_hash = p_code_hash THEN timezone('utc', now())
      WHEN (c.attempts + 1) >= c.max_attempts THEN timezone('utc', now())
      ELSE c.consumed_at
    END
  WHERE c.id = p_challenge_id
    AND c.consumed_at IS NULL
    AND c.expires_at > timezone('utc', now())
    AND c.attempts < c.max_attempts
  RETURNING
    (c.code_hash = p_code_hash),
    c.attempts,
    c.max_attempts,
    c.consumed_at
  INTO
    v_matched,
    v_attempts,
    v_max_attempts,
    v_consumed_at;

  IF FOUND THEN
    IF v_matched THEN
      RETURN QUERY SELECT 'matched'::text, v_attempts, v_max_attempts, v_consumed_at;
    ELSIF v_attempts >= v_max_attempts OR v_consumed_at IS NOT NULL THEN
      RETURN QUERY SELECT 'locked'::text, v_attempts, v_max_attempts, v_consumed_at;
    ELSE
      RETURN QUERY SELECT 'invalid'::text, v_attempts, v_max_attempts, v_consumed_at;
    END IF;
    RETURN;
  END IF;

  -- Row was not eligible for active attempt (missing, already consumed, expired, or locked).
  SELECT
    c.expires_at,
    c.consumed_at,
    c.attempts,
    c.max_attempts
  INTO
    v_existing_expires_at,
    v_existing_consumed_at,
    v_existing_attempts,
    v_existing_max_attempts
  FROM public.email_otp_challenges AS c
  WHERE c.id = p_challenge_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, 0, 0, NULL::timestamptz;
    RETURN;
  END IF;

  IF v_existing_consumed_at IS NULL AND (
    v_existing_expires_at <= timezone('utc', now())
    OR v_existing_attempts >= v_existing_max_attempts
  ) THEN
    UPDATE public.email_otp_challenges AS c
    SET consumed_at = timezone('utc', now())
    WHERE c.id = p_challenge_id
      AND c.consumed_at IS NULL
    RETURNING c.consumed_at
    INTO v_existing_consumed_at;
  END IF;

  IF v_existing_attempts >= v_existing_max_attempts THEN
    RETURN QUERY SELECT 'locked'::text, v_existing_attempts, v_existing_max_attempts, v_existing_consumed_at;
  ELSE
    RETURN QUERY SELECT 'expired'::text, v_existing_attempts, v_existing_max_attempts, v_existing_consumed_at;
  END IF;
END;
$$;

COMMENT ON FUNCTION public.verify_or_increment_otp_attempt(uuid, text) IS
  'Atomically verifies a hashed 4-digit OTP attempt or increments attempts / locks out exhausted challenges in a single row-locked UPDATE. Strictly service_role only.';

REVOKE ALL ON FUNCTION public.verify_or_increment_otp_attempt(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_or_increment_otp_attempt(uuid, text) TO service_role;

-- ============================================================================
-- 2. Fix `security_definer_view` on `public_profiles` & `public_qualifications`
--    via non-exposed `app_private` projection helpers + `security_invoker = true`
-- ============================================================================
CREATE SCHEMA IF NOT EXISTS app_private;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC;
GRANT USAGE ON SCHEMA app_private TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.list_public_profiles()
RETURNS TABLE (
  id uuid,
  full_name text,
  avatar_url text,
  location_id uuid,
  created_at timestamptz,
  bio text,
  city text,
  area text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    p.id,
    p.full_name,
    p.avatar_url,
    p.location_id,
    p.created_at,
    p.bio,
    p.city,
    p.area
  FROM public.profiles p
  WHERE p.is_active = true
    AND p.account_status = 'active';
$$;

COMMENT ON FUNCTION app_private.list_public_profiles() IS
  'Internal sanitized public projection backing public.public_profiles (never exposes phone, contact_email, role, or privacy flags). Lives in non-exposed app_private schema.';

REVOKE ALL ON FUNCTION app_private.list_public_profiles() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.list_public_profiles() TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION app_private.list_public_qualifications()
RETURNS TABLE (
  id uuid,
  provider_id uuid,
  title text,
  institution_name text,
  credential_type public.qualification_type,
  issue_year smallint,
  has_supporting_document boolean,
  verification_status public.qualification_verification_status,
  verified_at timestamptz,
  created_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    q.id,
    q.provider_id,
    q.title,
    q.institution_name,
    q.credential_type,
    q.issue_year,
    (q.document_storage_path IS NOT NULL) AS has_supporting_document,
    q.verification_status,
    q.verified_at,
    q.created_at
  FROM public.qualifications q
  JOIN public.provider_profiles pp ON pp.id = q.provider_id
  JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.is_published = true
    AND p.is_active = true
    AND p.account_status = 'active';
$$;

COMMENT ON FUNCTION app_private.list_public_qualifications() IS
  'Internal sanitized public projection backing public.public_qualifications (strictly omits document_storage_path, document_file_name, and verified_by). Lives in non-exposed app_private schema.';

REVOKE ALL ON FUNCTION app_private.list_public_qualifications() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_private.list_public_qualifications() TO anon, authenticated, service_role;

CREATE OR REPLACE VIEW public.public_profiles
WITH (security_invoker = true) AS
SELECT
  id,
  full_name,
  avatar_url,
  location_id,
  created_at,
  bio,
  city,
  area
FROM app_private.list_public_profiles();

COMMENT ON VIEW public.public_profiles IS
  'Security-invoker sanitized public projection of active public.profiles. Excludes private contact details (phone, contact_email), privacy flags, roles, and locale preferences.';

REVOKE ALL ON public.public_profiles FROM PUBLIC;
GRANT SELECT ON public.public_profiles TO anon, authenticated, service_role;

CREATE OR REPLACE VIEW public.public_qualifications
WITH (security_invoker = true) AS
SELECT
  id,
  provider_id,
  title,
  institution_name,
  credential_type,
  issue_year,
  has_supporting_document,
  verification_status,
  verified_at,
  created_at
FROM app_private.list_public_qualifications();

COMMENT ON VIEW public.public_qualifications IS
  'Security-invoker sanitized public projection of published active provider qualifications. Never exposes private document_storage_path or document_file_name.';

REVOKE ALL ON public.public_qualifications FROM PUBLIC;
GRANT SELECT ON public.public_qualifications TO anon, authenticated, service_role;

-- ============================================================================
-- 3. Restrict `public.qualifications` Strictly to Owner & Staff (Zero `anon` Access)
-- ============================================================================
REVOKE ALL ON TABLE public.qualifications FROM anon;

DROP POLICY IF EXISTS "qualifications_select_published_provider_or_owner_or_staff" ON public.qualifications;
DROP POLICY IF EXISTS "qualifications_select_owner_or_staff" ON public.qualifications;
CREATE POLICY "qualifications_select_owner_or_staff"
  ON public.qualifications
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_active_admin()
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "qualifications_insert_provider_owner" ON public.qualifications;
CREATE POLICY "qualifications_insert_provider_owner"
  ON public.qualifications
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = (select auth.uid())
    )
    AND verification_status = 'pending'
    AND verified_at IS NULL
  );

DROP POLICY IF EXISTS "qualifications_update_provider_owner_or_staff" ON public.qualifications;
CREATE POLICY "qualifications_update_provider_owner_or_staff"
  ON public.qualifications
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_active_admin()
    OR public.is_moderator_or_admin()
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_active_admin()
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "qualifications_delete_provider_owner_or_admin" ON public.qualifications;
CREATE POLICY "qualifications_delete_provider_owner_or_admin"
  ON public.qualifications
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_active_admin()
    OR public.is_admin()
  );

-- ============================================================================
-- 4. Lock Down Direct Client `INSERT` on `public.notifications`
--    (DB SECURITY DEFINER triggers & server-only service_role insert notifications)
-- ============================================================================
DROP POLICY IF EXISTS "notifications_insert_participant" ON public.notifications;
REVOKE INSERT ON TABLE public.notifications FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 5. Pin `SET search_path = public` on `public.sync_service_publication_status()`
-- ============================================================================
CREATE OR REPLACE FUNCTION public.sync_service_publication_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  NEW.is_active := (NEW.status = 'published');
  RETURN NEW;
END;
$$;

-- ============================================================================
-- 6. Separate `TO anon` vs `TO authenticated` Public SELECT Policies so `anon`
--    Never Invokes `is_moderator_or_admin()`, and Revoke Excess Function EXECUTE
-- ============================================================================

-- 6a. locations
DROP POLICY IF EXISTS "locations_select_public_active_anon" ON public.locations;
CREATE POLICY "locations_select_public_active_anon"
  ON public.locations
  FOR SELECT
  TO anon
  USING (is_active = true);

DROP POLICY IF EXISTS "locations_select_public_active_or_staff" ON public.locations;
CREATE POLICY "locations_select_public_active_or_staff"
  ON public.locations
  FOR SELECT
  TO authenticated
  USING (is_active = true OR public.is_moderator_or_admin());

-- 6b. categories
DROP POLICY IF EXISTS "categories_select_public_active_anon" ON public.categories;
CREATE POLICY "categories_select_public_active_anon"
  ON public.categories
  FOR SELECT
  TO anon
  USING (is_active = true);

DROP POLICY IF EXISTS "categories_select_public_active_or_staff" ON public.categories;
CREATE POLICY "categories_select_public_active_or_staff"
  ON public.categories
  FOR SELECT
  TO authenticated
  USING (is_active = true OR public.is_moderator_or_admin());

-- 6c. subcategories
DROP POLICY IF EXISTS "subcategories_select_public_active_anon" ON public.subcategories;
CREATE POLICY "subcategories_select_public_active_anon"
  ON public.subcategories
  FOR SELECT
  TO anon
  USING (
    is_active = true
    AND EXISTS (
      SELECT 1
      FROM public.categories c
      WHERE c.id = subcategories.category_id
        AND c.is_active = true
    )
  );

DROP POLICY IF EXISTS "subcategories_select_public_active_or_staff" ON public.subcategories;
CREATE POLICY "subcategories_select_public_active_or_staff"
  ON public.subcategories
  FOR SELECT
  TO authenticated
  USING (
    (
      is_active = true
      AND EXISTS (
        SELECT 1
        FROM public.categories c
        WHERE c.id = subcategories.category_id
          AND c.is_active = true
      )
    )
    OR public.is_moderator_or_admin()
  );

-- 6d. provider_profiles
DROP POLICY IF EXISTS "provider_profiles_select_published_anon" ON public.provider_profiles;
CREATE POLICY "provider_profiles_select_published_anon"
  ON public.provider_profiles
  FOR SELECT
  TO anon
  USING (is_published = true);

DROP POLICY IF EXISTS "provider_profiles_select_published_or_owner_or_staff" ON public.provider_profiles;
CREATE POLICY "provider_profiles_select_published_or_owner_or_staff"
  ON public.provider_profiles
  FOR SELECT
  TO authenticated
  USING (
    is_published = true
    OR user_id = (select auth.uid())
    OR public.is_moderator_or_admin()
  );

-- 6e. services
DROP POLICY IF EXISTS "services_select_active_published_anon" ON public.services;
CREATE POLICY "services_select_active_published_anon"
  ON public.services
  FOR SELECT
  TO anon
  USING (
    status = 'published'
    AND is_active = true
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.is_published = true
    )
  );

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
    OR public.is_moderator_or_admin()
  );

-- 6f. portfolio_items
DROP POLICY IF EXISTS "portfolio_items_select_anon" ON public.portfolio_items;
CREATE POLICY "portfolio_items_select_anon"
  ON public.portfolio_items
  FOR SELECT
  TO anon
  USING (
    is_published = true
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = portfolio_items.provider_id
        AND pp.is_published = true
    )
  );

DROP POLICY IF EXISTS "portfolio_items_select" ON public.portfolio_items;
CREATE POLICY "portfolio_items_select"
  ON public.portfolio_items
  FOR SELECT
  TO authenticated
  USING (
    (
      is_published = true
      AND EXISTS (
        SELECT 1
        FROM public.provider_profiles pp
        WHERE pp.id = portfolio_items.provider_id
          AND pp.is_published = true
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = portfolio_items.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_moderator_or_admin()
  );

-- 6g. reviews
DROP POLICY IF EXISTS "reviews_select_public_anon" ON public.reviews;
CREATE POLICY "reviews_select_public_anon"
  ON public.reviews
  FOR SELECT
  TO anon
  USING (is_visible = true);

DROP POLICY IF EXISTS "reviews_select_public" ON public.reviews;
CREATE POLICY "reviews_select_public"
  ON public.reviews
  FOR SELECT
  TO authenticated
  USING (
    is_visible = true
    OR customer_id = (select auth.uid())
    OR public.is_moderator_or_admin()
  );

-- 6h. Revoke EXECUTE on trigger functions (Postgres invokes triggers directly)
REVOKE ALL ON FUNCTION public.handle_service_request_notification() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_provider_privileged_columns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.protect_qualification_privileged_columns() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_updated_at() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_service_publication_status() FROM PUBLIC, anon, authenticated;

-- 6i. Revoke EXECUTE on internal-only helper (only invoked inside SECURITY DEFINER helpers)
REVOKE ALL ON FUNCTION public.current_user_role() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.current_user_role() TO service_role;

-- 6j. Revoke EXECUTE from PUBLIC & anon on authenticated-only role helpers
REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;

REVOKE ALL ON FUNCTION public.is_moderator_or_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_moderator_or_admin() TO authenticated, service_role;

COMMIT;
