-- ============================================================================
-- Migration: 20261204000054_wp02_provider_readiness_enforcement.sql
-- Work Package: WP02 — Provider Readiness, Mandatory Requirements & Service
--               Publication Enforcement
--
-- Purpose (Strictly Additive & Backward-Compatible — Zero Data Deletion /
--          Zero Mass Unpublishing of Legacy Production Services):
--   1. Add provider terms acceptance & service restriction metadata columns to
--      `public.provider_profiles`:
--        - `provider_terms_accepted_at`, `provider_terms_version`
--        - `service_creation_restricted`, `service_publication_restricted`,
--          `service_restriction_reason`, `service_restricted_at`,
--          `service_restricted_by`
--   2. Seed `provider_readiness_policy` in `public.platform_settings`
--      (`current_terms_version`, `require_payment_method`,
--      `enforcement_effective_at`, `legacy_auto_unpublish = false`).
--   3. Extend `public.protect_provider_privileged_columns()` and
--      `"provider_profiles_insert_owner"` so providers cannot spoof terms
--      timestamps or clear administrative service restrictions via PostgREST,
--      while preserving 100% of WP01 identity column protections.
--   4. Implement the authoritative SQL readiness evaluator:
--        - `public.get_provider_readiness_policy()`
--        - `public.evaluate_provider_readiness_internal(uuid)`
--        - `public.get_provider_readiness(uuid DEFAULT NULL)`
--        - `public.accept_provider_terms(text DEFAULT NULL)`
--   5. Enforce service creation, draft publication, and inactive-service
--      reactivation eligibility directly at the database layer via
--      `BEFORE INSERT OR UPDATE` trigger + tightened RLS on `public.services`,
--      while preserving:
--        - Existing legacy services & drafts (never deleted or mass-unpublished)
--        - Safe editing of existing drafts (while still draft) and safe pausing
--        - Full access to existing active orders (`service_requests`,
--          `payment_receipts`, `request_messages`, `request_deliveries`)
--        - Customer read visibility for services linked to their existing orders
--   6. Integrate administrative visibility & reasoned, audited service
--      restrictions without any silent bypass of identity or security rules:
--        - `public.admin_set_provider_service_restriction(...)`
--        - Updated `public.admin_get_provider_detail(...)` (includes readiness)
--        - Updated `public.admin_reactivate_service(...)`,
--          `public.admin_list_services(...)`, and
--          `public.admin_get_service_detail(...)` (preserving WP04 order states)
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Additive Columns & Constraints on `public.provider_profiles`
-- ============================================================================
ALTER TABLE public.provider_profiles
  ADD COLUMN IF NOT EXISTS provider_terms_accepted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS provider_terms_version text NULL,
  ADD COLUMN IF NOT EXISTS service_creation_restricted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS service_publication_restricted boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS service_restriction_reason text NULL,
  ADD COLUMN IF NOT EXISTS service_restricted_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS service_restricted_by uuid NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_provider_profiles_service_restricted_by'
      AND conrelid = 'public.provider_profiles'::regclass
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT fk_provider_profiles_service_restricted_by
      FOREIGN KEY (service_restricted_by)
      REFERENCES public.profiles (id)
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_provider_profiles_terms_pair'
      AND conrelid = 'public.provider_profiles'::regclass
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT chk_provider_profiles_terms_pair
      CHECK (
        (provider_terms_accepted_at IS NULL AND provider_terms_version IS NULL)
        OR (
          provider_terms_accepted_at IS NOT NULL
          AND provider_terms_version IS NOT NULL
          AND char_length(btrim(provider_terms_version)) BETWEEN 3 AND 40
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_provider_profiles_service_restriction_reason'
      AND conrelid = 'public.provider_profiles'::regclass
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT chk_provider_profiles_service_restriction_reason
      CHECK (
        service_restriction_reason IS NULL
        OR char_length(btrim(service_restriction_reason)) BETWEEN 5 AND 1000
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_provider_profiles_service_restrictions
  ON public.provider_profiles (service_creation_restricted, service_publication_restricted)
  WHERE service_creation_restricted = true OR service_publication_restricted = true;

CREATE INDEX IF NOT EXISTS idx_provider_profiles_service_restricted_by
  ON public.provider_profiles (service_restricted_by)
  WHERE service_restricted_by IS NOT NULL;

COMMENT ON COLUMN public.provider_profiles.provider_terms_accepted_at IS
  'Server-recorded UTC timestamp when the provider accepted the current provider terms via accept_provider_terms().';
COMMENT ON COLUMN public.provider_profiles.provider_terms_version IS
  'Version identifier of the accepted provider terms (e.g. 2026-12-v1).';
COMMENT ON COLUMN public.provider_profiles.service_creation_restricted IS
  'Administrative restriction preventing the provider from creating new services while keeping existing orders accessible.';
COMMENT ON COLUMN public.provider_profiles.service_publication_restricted IS
  'Administrative restriction preventing the provider from publishing/reactivating services and hiding public discovery while preserving existing orders.';

-- ============================================================================
-- 2. Default Readiness Policy Configuration in `public.platform_settings`
-- ============================================================================
INSERT INTO public.platform_settings (key, value, description)
VALUES (
  'provider_readiness_policy',
  jsonb_build_object(
    'current_terms_version', '2026-12-v1',
    'require_payment_method', true,
    'enforcement_effective_at', timezone('utc', now()),
    'legacy_auto_unpublish', false
  ),
  'WP02 centralized provider readiness policy: current terms version, payment method requirement flag, and non-destructive legacy transition metadata.'
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_provider_readiness_policy()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_raw jsonb;
  v_terms_version text := '2026-12-v1';
  v_require_payment boolean := true;
  v_effective_at text := '2026-12-04T00:00:00Z';
  v_legacy_auto_unpublish boolean := false;
BEGIN
  SELECT ps.value
  INTO v_raw
  FROM public.platform_settings ps
  WHERE ps.key = 'provider_readiness_policy';

  IF v_raw IS NOT NULL AND jsonb_typeof(v_raw) = 'object' THEN
    IF NULLIF(btrim(COALESCE(v_raw->>'current_terms_version', '')), '') IS NOT NULL THEN
      v_terms_version := btrim(v_raw->>'current_terms_version');
    END IF;
    IF v_raw ? 'require_payment_method' AND jsonb_typeof(v_raw->'require_payment_method') = 'boolean' THEN
      v_require_payment := (v_raw->>'require_payment_method')::boolean;
    END IF;
    IF NULLIF(btrim(COALESCE(v_raw->>'enforcement_effective_at', '')), '') IS NOT NULL THEN
      v_effective_at := btrim(v_raw->>'enforcement_effective_at');
    END IF;
    IF v_raw ? 'legacy_auto_unpublish' AND jsonb_typeof(v_raw->'legacy_auto_unpublish') = 'boolean' THEN
      v_legacy_auto_unpublish := (v_raw->>'legacy_auto_unpublish')::boolean;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'current_terms_version', v_terms_version,
    'require_payment_method', v_require_payment,
    'enforcement_effective_at', v_effective_at,
    'legacy_auto_unpublish', v_legacy_auto_unpublish
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_provider_readiness_policy() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_provider_readiness_policy() TO authenticated, service_role;

-- ============================================================================
-- 3. Protect Terms & Restriction Columns on `public.provider_profiles`
--    (Preserves ALL WP01 identity and verification protections)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.protect_provider_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  -- 1. Qualification/profile verification columns: require `providers:verify`
  IF auth.uid() IS NOT NULL AND NOT public.has_admin_permission('providers:verify') THEN
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
       OR NEW.verification_notes IS DISTINCT FROM OLD.verification_notes
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
      RAISE EXCEPTION 'FORBIDDEN: providers:verify permission required to modify provider verification status or review metadata.';
    END IF;
  END IF;

  -- 2. WP01 Identity verification columns: trusted identity RPCs or service_role only
  IF auth.uid() IS NOT NULL
     AND COALESCE(current_setting('app.identity_rpc_context', true), '') <> '1' THEN
    IF NEW.identity_verification_status IS DISTINCT FROM OLD.identity_verification_status
       OR NEW.identity_verified_at IS DISTINCT FROM OLD.identity_verified_at
       OR NEW.identity_submission_id IS DISTINCT FROM OLD.identity_submission_id THEN
      RAISE EXCEPTION 'FORBIDDEN: identity verification status can only be modified through authorized identity verification workflows.';
    END IF;
  END IF;

  -- 3. WP02 Provider terms acceptance columns: accept_provider_terms() RPC or service_role only
  IF auth.uid() IS NOT NULL
     AND COALESCE(current_setting('app.provider_terms_rpc_context', true), '') <> '1' THEN
    IF NEW.provider_terms_accepted_at IS DISTINCT FROM OLD.provider_terms_accepted_at
       OR NEW.provider_terms_version IS DISTINCT FROM OLD.provider_terms_version THEN
      RAISE EXCEPTION 'FORBIDDEN: provider terms acceptance must be recorded through accept_provider_terms().';
    END IF;
  END IF;

  -- 4. WP02 Administrative service restriction columns: admin_set_provider_service_restriction() RPC or service_role only
  IF auth.uid() IS NOT NULL
     AND COALESCE(current_setting('app.provider_restriction_rpc_context', true), '') <> '1' THEN
    IF NEW.service_creation_restricted IS DISTINCT FROM OLD.service_creation_restricted
       OR NEW.service_publication_restricted IS DISTINCT FROM OLD.service_publication_restricted
       OR NEW.service_restriction_reason IS DISTINCT FROM OLD.service_restriction_reason
       OR NEW.service_restricted_at IS DISTINCT FROM OLD.service_restricted_at
       OR NEW.service_restricted_by IS DISTINCT FROM OLD.service_restricted_by THEN
      RAISE EXCEPTION 'FORBIDDEN: service restriction controls can only be modified through audited administrative workflows.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP POLICY IF EXISTS "provider_profiles_insert_owner" ON public.provider_profiles;
CREATE POLICY "provider_profiles_insert_owner"
  ON public.provider_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND app_private.is_account_active((select auth.uid()))
    AND verification_status = 'unverified'
    AND verified_at IS NULL
    AND verified_by IS NULL
    AND verification_notes IS NULL
    AND rejection_reason IS NULL
    AND identity_verification_status = 'not_submitted'
    AND identity_verified_at IS NULL
    AND identity_submission_id IS NULL
    AND provider_terms_accepted_at IS NULL
    AND provider_terms_version IS NULL
    AND service_creation_restricted = false
    AND service_publication_restricted = false
    AND service_restriction_reason IS NULL
    AND service_restricted_at IS NULL
    AND service_restricted_by IS NULL
  );

-- ============================================================================
-- 4. Centralized Authoritative Provider Readiness Evaluator (SQL)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.evaluate_provider_readiness_internal(
  p_provider_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_policy jsonb := public.get_provider_readiness_policy();
  v_terms_version text := COALESCE(v_policy->>'current_terms_version', '2026-12-v1');
  v_require_payment boolean := COALESCE((v_policy->>'require_payment_method')::boolean, true);
  v_pp public.provider_profiles%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_cat_active boolean := false;
  v_active_payment_methods integer := 0;
  v_qualifications_count integer := 0;
  v_portfolio_count integer := 0;
  v_published_services_count integer := 0;
  v_draft_services_count integer := 0;
  v_inactive_services_count integer := 0;
  v_identity_rejection_reason text := NULL;
  v_identity_resubmission_instructions text := NULL;

  -- Requirement evaluations
  v_req_active_account boolean := false;
  v_req_personal_info boolean := false;
  v_req_professional_info boolean := false;
  v_req_specialization_category boolean := false;
  v_req_identity_status text := 'missing';
  v_req_identity_detail text := 'identity_not_submitted';
  v_req_terms boolean := false;
  v_req_terms_detail text := 'terms_not_accepted';
  v_req_payment boolean := false;
  v_req_no_restriction boolean := true;
  v_req_restriction_detail text := NULL;

  v_mandatory jsonb := '[]'::jsonb;
  v_completed text[] := ARRAY[]::text[];
  v_missing text[] := ARRAY[]::text[];
  v_pending_admin text[] := ARRAY[]::text[];
  v_blocked text[] := ARRAY[]::text[];
  v_blocking_reasons text[] := ARRAY[]::text[];
  v_total_mandatory integer := 8;
  v_completed_count integer := 0;
  v_percentage integer := 0;
  v_can_create boolean := false;
  v_can_publish boolean := false;
  v_can_access_orders boolean := false;
  v_has_clean_skills boolean := false;
  v_has_headline boolean := false;
  v_has_bio boolean := false;
  v_has_experience boolean := false;
BEGIN
  IF p_provider_id IS NULL THEN
    RETURN jsonb_build_object(
      'has_provider_profile', false,
      'provider_id', NULL,
      'completion_percentage', 0,
      'can_create_service', false,
      'can_publish_service', false,
      'can_access_existing_orders', false,
      'completed_requirements', '[]'::jsonb,
      'missing_requirements', jsonb_build_array('professional_info'),
      'pending_admin_requirements', '[]'::jsonb,
      'blocked_requirements', '[]'::jsonb,
      'blocking_reasons', jsonb_build_array('provider_profile_missing'),
      'current_terms_version', v_terms_version,
      'require_payment_method', v_require_payment
    );
  END IF;

  SELECT *
  INTO v_pp
  FROM public.provider_profiles
  WHERE id = p_provider_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'has_provider_profile', false,
      'provider_id', p_provider_id,
      'completion_percentage', 0,
      'can_create_service', false,
      'can_publish_service', false,
      'can_access_existing_orders', false,
      'completed_requirements', '[]'::jsonb,
      'missing_requirements', jsonb_build_array('professional_info'),
      'pending_admin_requirements', '[]'::jsonb,
      'blocked_requirements', '[]'::jsonb,
      'blocking_reasons', jsonb_build_array('provider_profile_missing'),
      'current_terms_version', v_terms_version,
      'require_payment_method', v_require_payment
    );
  END IF;

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_pp.user_id;

  IF v_pp.primary_category_id IS NOT NULL THEN
    SELECT COALESCE(c.is_active, false)
    INTO v_cat_active
    FROM public.categories c
    WHERE c.id = v_pp.primary_category_id;
  END IF;

  SELECT count(*)::integer
  INTO v_active_payment_methods
  FROM public.provider_payment_methods pm
  WHERE pm.provider_id = v_pp.id
    AND pm.is_active = true;

  SELECT count(*)::integer
  INTO v_qualifications_count
  FROM public.qualifications q
  WHERE q.provider_id = v_pp.id;

  SELECT count(*)::integer
  INTO v_portfolio_count
  FROM public.portfolio_items pi
  WHERE pi.provider_id = v_pp.id;

  SELECT
    count(*) FILTER (WHERE s.status = 'published')::integer,
    count(*) FILTER (WHERE s.status = 'draft')::integer,
    count(*) FILTER (WHERE s.status = 'inactive')::integer
  INTO v_published_services_count, v_draft_services_count, v_inactive_services_count
  FROM public.services s
  WHERE s.provider_id = v_pp.id;

  IF v_pp.identity_submission_id IS NOT NULL THEN
    SELECT s.rejection_reason, s.resubmission_instructions
    INTO v_identity_rejection_reason, v_identity_resubmission_instructions
    FROM public.provider_identity_submissions s
    WHERE s.id = v_pp.identity_submission_id;
  END IF;

  -- 1. Active account
  v_req_active_account := (
    v_profile.id IS NOT NULL
    AND COALESCE(v_profile.is_active, false) = true
    AND COALESCE(v_profile.account_status, 'suspended') = 'active'
  );

  -- 2. Required personal info
  v_req_personal_info := (
    v_profile.id IS NOT NULL
    AND char_length(btrim(COALESCE(v_profile.full_name, ''))) >= 2
  );

  -- 3. Required professional info
  v_has_headline := (
    char_length(btrim(COALESCE(v_pp.headline_ar, ''))) >= 5
    OR char_length(btrim(COALESCE(v_pp.headline_en, ''))) >= 5
  );
  v_has_bio := (
    char_length(btrim(COALESCE(v_pp.bio_ar, ''))) >= 20
    OR char_length(btrim(COALESCE(v_pp.bio_en, ''))) >= 20
  );
  SELECT EXISTS (
    SELECT 1
    FROM unnest(COALESCE(v_pp.skills, ARRAY[]::text[])) AS sk
    WHERE char_length(btrim(sk)) > 0
  ) INTO v_has_clean_skills;

  v_req_professional_info := (
    char_length(btrim(COALESCE(v_pp.display_name, ''))) >= 2
    AND char_length(btrim(COALESCE(v_pp.city, ''))) >= 2
    AND char_length(btrim(COALESCE(v_pp.area, ''))) >= 2
    AND v_has_headline
    AND v_has_bio
    AND v_has_clean_skills
  );

  -- 4. Valid active category & specialization
  v_req_specialization_category := (
    v_pp.primary_category_id IS NOT NULL
    AND COALESCE(v_cat_active, false) = true
    AND char_length(btrim(COALESCE(v_pp.primary_specialization, ''))) >= 2
  );

  -- 5. Approved identity verification
  IF COALESCE(v_pp.identity_verification_status, 'not_submitted') = 'approved' THEN
    v_req_identity_status := 'completed';
    v_req_identity_detail := 'identity_approved';
  ELSIF v_pp.identity_verification_status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review') THEN
    v_req_identity_status := 'pending_admin';
    v_req_identity_detail := 'identity_pending_review';
  ELSIF v_pp.identity_verification_status = 'resubmission_required' THEN
    v_req_identity_status := 'missing';
    v_req_identity_detail := 'identity_resubmission_required';
  ELSIF v_pp.identity_verification_status = 'rejected' THEN
    v_req_identity_status := 'missing';
    v_req_identity_detail := 'identity_rejected';
  ELSE
    v_req_identity_status := 'missing';
    v_req_identity_detail := 'identity_not_submitted';
  END IF;

  -- 6. Acceptance of current provider terms
  IF v_pp.provider_terms_accepted_at IS NOT NULL
     AND v_pp.provider_terms_version = v_terms_version THEN
    v_req_terms := true;
    v_req_terms_detail := 'terms_accepted';
  ELSIF v_pp.provider_terms_accepted_at IS NOT NULL THEN
    v_req_terms := false;
    v_req_terms_detail := 'terms_version_outdated';
  ELSE
    v_req_terms := false;
    v_req_terms_detail := 'terms_not_accepted';
  END IF;

  -- 7. Eligible active payment method (where required by policy)
  v_req_payment := (NOT v_require_payment) OR (v_active_payment_methods >= 1);

  -- 8. Absence of active administrative service-creation or publication restriction
  v_req_no_restriction := (
    COALESCE(v_pp.service_creation_restricted, false) = false
    AND COALESCE(v_pp.service_publication_restricted, false) = false
  );
  IF v_pp.service_creation_restricted AND v_pp.service_publication_restricted THEN
    v_req_restriction_detail := 'service_creation_and_publication_restricted';
  ELSIF v_pp.service_creation_restricted THEN
    v_req_restriction_detail := 'service_creation_restricted';
  ELSIF v_pp.service_publication_restricted THEN
    v_req_restriction_detail := 'service_publication_restricted';
  END IF;

  -- Aggregate statuses & blocking reasons
  IF v_req_active_account THEN
    v_completed := array_append(v_completed, 'active_account');
  ELSE
    v_blocked := array_append(v_blocked, 'active_account');
    v_blocking_reasons := array_append(v_blocking_reasons, 'account_suspended');
  END IF;

  IF v_req_personal_info THEN
    v_completed := array_append(v_completed, 'personal_info');
  ELSE
    v_missing := array_append(v_missing, 'personal_info');
    v_blocking_reasons := array_append(v_blocking_reasons, 'personal_info_incomplete');
  END IF;

  IF v_req_professional_info THEN
    v_completed := array_append(v_completed, 'professional_info');
  ELSE
    v_missing := array_append(v_missing, 'professional_info');
    v_blocking_reasons := array_append(v_blocking_reasons, 'professional_info_incomplete');
  END IF;

  IF v_req_specialization_category THEN
    v_completed := array_append(v_completed, 'specialization_category');
  ELSE
    v_missing := array_append(v_missing, 'specialization_category');
    IF v_pp.primary_category_id IS NOT NULL AND NOT COALESCE(v_cat_active, false) THEN
      v_blocking_reasons := array_append(v_blocking_reasons, 'category_inactive');
    ELSE
      v_blocking_reasons := array_append(v_blocking_reasons, 'specialization_category_incomplete');
    END IF;
  END IF;

  IF v_req_identity_status = 'completed' THEN
    v_completed := array_append(v_completed, 'identity_verification');
  ELSIF v_req_identity_status = 'pending_admin' THEN
    v_pending_admin := array_append(v_pending_admin, 'identity_verification');
    v_blocking_reasons := array_append(v_blocking_reasons, 'identity_pending_review');
  ELSE
    v_missing := array_append(v_missing, 'identity_verification');
    v_blocking_reasons := array_append(v_blocking_reasons, v_req_identity_detail);
  END IF;

  IF v_req_terms THEN
    v_completed := array_append(v_completed, 'provider_terms');
  ELSE
    v_missing := array_append(v_missing, 'provider_terms');
    v_blocking_reasons := array_append(v_blocking_reasons, v_req_terms_detail);
  END IF;

  IF v_req_payment THEN
    v_completed := array_append(v_completed, 'payment_method');
  ELSE
    v_missing := array_append(v_missing, 'payment_method');
    v_blocking_reasons := array_append(v_blocking_reasons, 'payment_method_required');
  END IF;

  IF v_req_no_restriction THEN
    v_completed := array_append(v_completed, 'no_active_restriction');
  ELSE
    v_blocked := array_append(v_blocked, 'no_active_restriction');
    v_blocking_reasons := array_append(v_blocking_reasons, v_req_restriction_detail);
  END IF;

  v_completed_count := COALESCE(array_length(v_completed, 1), 0);
  v_percentage := ROUND((v_completed_count::numeric / v_total_mandatory::numeric) * 100)::integer;

  v_can_create := (
    v_req_active_account
    AND v_req_personal_info
    AND v_req_professional_info
    AND v_req_specialization_category
    AND v_req_identity_status = 'completed'
    AND v_req_terms
    AND v_req_payment
    AND COALESCE(v_pp.service_creation_restricted, false) = false
  );

  v_can_publish := (
    v_can_create
    AND COALESCE(v_pp.service_publication_restricted, false) = false
  );

  -- Existing active orders remain accessible for active (non-suspended) providers
  -- even when restricted from creating or publishing new services.
  v_can_access_orders := v_req_active_account;

  v_has_experience := (
    COALESCE(v_pp.years_of_experience, 0) > 0
    OR char_length(btrim(COALESCE(v_pp.experience_summary, ''))) >= 10
  );

  v_mandatory := jsonb_build_array(
    jsonb_build_object(
      'key', 'active_account',
      'status', CASE WHEN v_req_active_account THEN 'completed' ELSE 'blocked' END,
      'detail_code', CASE WHEN v_req_active_account THEN 'account_active' ELSE 'account_suspended' END
    ),
    jsonb_build_object(
      'key', 'personal_info',
      'status', CASE WHEN v_req_personal_info THEN 'completed' ELSE 'missing' END,
      'detail_code', CASE WHEN v_req_personal_info THEN 'personal_info_complete' ELSE 'personal_info_incomplete' END
    ),
    jsonb_build_object(
      'key', 'professional_info',
      'status', CASE WHEN v_req_professional_info THEN 'completed' ELSE 'missing' END,
      'detail_code', CASE WHEN v_req_professional_info THEN 'professional_info_complete' ELSE 'professional_info_incomplete' END
    ),
    jsonb_build_object(
      'key', 'specialization_category',
      'status', CASE WHEN v_req_specialization_category THEN 'completed' ELSE 'missing' END,
      'detail_code', CASE
        WHEN v_req_specialization_category THEN 'specialization_category_complete'
        WHEN v_pp.primary_category_id IS NOT NULL AND NOT COALESCE(v_cat_active, false) THEN 'category_inactive'
        ELSE 'specialization_category_incomplete'
      END
    ),
    jsonb_build_object(
      'key', 'identity_verification',
      'status', v_req_identity_status,
      'detail_code', v_req_identity_detail,
      'reason_text', CASE
        WHEN v_req_identity_detail = 'identity_rejected' THEN v_identity_rejection_reason
        WHEN v_req_identity_detail = 'identity_resubmission_required' THEN v_identity_resubmission_instructions
        ELSE NULL
      END
    ),
    jsonb_build_object(
      'key', 'provider_terms',
      'status', CASE WHEN v_req_terms THEN 'completed' ELSE 'missing' END,
      'detail_code', v_req_terms_detail
    ),
    jsonb_build_object(
      'key', 'payment_method',
      'status', CASE WHEN v_req_payment THEN 'completed' ELSE 'missing' END,
      'detail_code', CASE
        WHEN NOT v_require_payment THEN 'payment_method_optional'
        WHEN v_req_payment THEN 'payment_method_active'
        ELSE 'payment_method_required'
      END
    ),
    jsonb_build_object(
      'key', 'no_active_restriction',
      'status', CASE WHEN v_req_no_restriction THEN 'completed' ELSE 'blocked' END,
      'detail_code', COALESCE(v_req_restriction_detail, 'no_active_restriction'),
      'reason_text', CASE WHEN NOT v_req_no_restriction THEN v_pp.service_restriction_reason ELSE NULL END
    )
  );

  RETURN jsonb_build_object(
    'has_provider_profile', true,
    'provider_id', v_pp.id,
    'completion_percentage', v_percentage,
    'completed_mandatory_count', v_completed_count,
    'total_mandatory_count', v_total_mandatory,
    'can_create_service', v_can_create,
    'can_publish_service', v_can_publish,
    'can_access_existing_orders', v_can_access_orders,
    'mandatory_requirements', v_mandatory,
    'completed_requirements', to_jsonb(v_completed),
    'missing_requirements', to_jsonb(v_missing),
    'pending_admin_requirements', to_jsonb(v_pending_admin),
    'blocked_requirements', to_jsonb(v_blocked),
    'blocking_reasons', to_jsonb(v_blocking_reasons),
    'optional_enhancements', jsonb_build_array(
      jsonb_build_object('key', 'qualifications', 'completed', (v_qualifications_count > 0), 'count', v_qualifications_count),
      jsonb_build_object('key', 'portfolio', 'completed', (v_portfolio_count > 0), 'count', v_portfolio_count),
      jsonb_build_object('key', 'experience', 'completed', v_has_experience, 'count', COALESCE(v_pp.years_of_experience, 0))
    ),
    'current_terms_version', v_terms_version,
    'accepted_terms_version', v_pp.provider_terms_version,
    'terms_accepted_at', v_pp.provider_terms_accepted_at,
    'require_payment_method', v_require_payment,
    'active_payment_methods_count', v_active_payment_methods,
    'identity_verification_status', COALESCE(v_pp.identity_verification_status, 'not_submitted'),
    'service_creation_restricted', COALESCE(v_pp.service_creation_restricted, false),
    'service_publication_restricted', COALESCE(v_pp.service_publication_restricted, false),
    'service_restriction_reason', v_pp.service_restriction_reason,
    'service_restricted_at', v_pp.service_restricted_at,
    'published_services_count', v_published_services_count,
    'draft_services_count', v_draft_services_count,
    'inactive_services_count', v_inactive_services_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.evaluate_provider_readiness_internal(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.evaluate_provider_readiness_internal(uuid) TO service_role;

-- Publicly callable authorized RPC for provider self-inspection or admin (`providers:read`)
CREATE OR REPLACE FUNCTION public.get_provider_readiness(
  p_provider_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_target_provider_id uuid := p_provider_id;
  v_owner_user_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: authentication required.';
  END IF;

  IF v_target_provider_id IS NULL THEN
    SELECT pp.id
    INTO v_target_provider_id
    FROM public.provider_profiles pp
    WHERE pp.user_id = v_uid;

    IF v_target_provider_id IS NULL THEN
      RETURN public.evaluate_provider_readiness_internal(NULL);
    END IF;

    RETURN public.evaluate_provider_readiness_internal(v_target_provider_id);
  END IF;

  SELECT pp.user_id
  INTO v_owner_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_target_provider_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: provider profile does not exist.';
  END IF;

  IF v_owner_user_id <> v_uid AND NOT public.can_read_admin_providers() THEN
    RAISE EXCEPTION 'FORBIDDEN: not authorized to inspect this provider readiness.';
  END IF;

  RETURN public.evaluate_provider_readiness_internal(v_target_provider_id);
END;
$$;

REVOKE ALL ON FUNCTION public.get_provider_readiness(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_provider_readiness(uuid) TO authenticated, service_role;

-- ============================================================================
-- 5. Provider Terms Acceptance RPC (`public.accept_provider_terms`)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.accept_provider_terms(
  p_terms_version text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_policy jsonb := public.get_provider_readiness_policy();
  v_current_version text := COALESCE(v_policy->>'current_terms_version', '2026-12-v1');
  v_requested_version text := NULLIF(btrim(COALESCE(p_terms_version, '')), '');
  v_provider_id uuid;
  v_now timestamptz := timezone('utc', now());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: authentication required.';
  END IF;

  IF NOT app_private.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'ACCOUNT_SUSPENDED: active account required to accept provider terms.';
  END IF;

  IF v_requested_version IS NOT NULL AND v_requested_version <> v_current_version THEN
    RAISE EXCEPTION 'TERMS_VERSION_MISMATCH: requested version "%" does not match current version "%".',
      v_requested_version, v_current_version;
  END IF;

  SELECT pp.id
  INTO v_provider_id
  FROM public.provider_profiles pp
  WHERE pp.user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROVIDER_PROFILE_REQUIRED: create your provider profile before accepting provider terms.';
  END IF;

  PERFORM set_config('app.provider_terms_rpc_context', '1', true);

  UPDATE public.provider_profiles
  SET
    provider_terms_accepted_at = v_now,
    provider_terms_version = v_current_version
  WHERE id = v_provider_id;

  RETURN jsonb_build_object(
    'provider_id', v_provider_id,
    'terms_version', v_current_version,
    'accepted_at', v_now,
    'readiness', public.evaluate_provider_readiness_internal(v_provider_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.accept_provider_terms(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accept_provider_terms(text) TO authenticated, service_role;

-- ============================================================================
-- 6. Database-Level Service Creation, Publication & Reactivation Enforcement
--    Blocks direct PostgREST mutations, Server Actions, and RPC bypasses
--    while preserving legacy services, drafts, safe pausing, and active orders.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.enforce_service_provider_eligibility()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_admin_manager boolean := false;
  v_eval jsonb;
  v_first_reason text;
  v_cat_active boolean := false;
  v_sub_valid boolean := true;
  v_is_publishing boolean := false;
  v_owner_user_id uuid;
BEGIN
  -- Explicit migration-only escape hatch (never set by application code)
  IF v_uid IS NULL AND COALESCE(current_setting('app.wp02_migration_bypass', true), '') = '1' THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NOT NULL THEN
    v_is_admin_manager := public.has_admin_permission('services:manage');
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_eval := public.evaluate_provider_readiness_internal(NEW.provider_id);

    IF NOT COALESCE((v_eval->>'can_create_service')::boolean, false) THEN
      v_first_reason := COALESCE(v_eval->'blocking_reasons'->>0, 'provider_requirements_incomplete');
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_CREATE:%: provider must complete mandatory readiness requirements before creating a service.', v_first_reason;
    END IF;

    IF NEW.status = 'published' AND NOT COALESCE((v_eval->>'can_publish_service')::boolean, false) THEN
      v_first_reason := COALESCE(v_eval->'blocking_reasons'->>0, 'provider_publication_restricted');
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:%: provider is not eligible to publish services.', v_first_reason;
    END IF;

    SELECT COALESCE(c.is_active, false)
    INTO v_cat_active
    FROM public.categories c
    WHERE c.id = NEW.category_id;

    IF NOT COALESCE(v_cat_active, false) THEN
      RAISE EXCEPTION 'CATEGORY_INACTIVE: cannot create service in an inactive category.';
    END IF;

    IF NEW.subcategory_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.subcategories sc
        WHERE sc.id = NEW.subcategory_id
          AND sc.category_id = NEW.category_id
          AND sc.is_active = true
      ) INTO v_sub_valid;

      IF NOT v_sub_valid THEN
        RAISE EXCEPTION 'SUBCATEGORY_INACTIVE: subcategory is inactive or does not belong to the selected category.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF NEW.provider_id IS DISTINCT FROM OLD.provider_id THEN
    RAISE EXCEPTION 'FORBIDDEN: service ownership cannot be transferred.';
  END IF;

  -- Non-admin owner must always hold an active, non-suspended account
  IF v_uid IS NOT NULL AND NOT v_is_admin_manager THEN
    SELECT pp.user_id
    INTO v_owner_user_id
    FROM public.provider_profiles pp
    WHERE pp.id = NEW.provider_id;

    IF v_owner_user_id IS NULL OR NOT app_private.is_account_active(v_owner_user_id) THEN
      RAISE EXCEPTION 'PROVIDER_ACCOUNT_SUSPENDED: suspended or inactive accounts cannot modify services.';
    END IF;
  END IF;

  -- Transitioning from draft/inactive into published (draft publication or reactivation)
  v_is_publishing := (
    (OLD.status IS DISTINCT FROM 'published' AND NEW.status = 'published')
    OR (OLD.is_active = false AND NEW.is_active = true)
  );

  IF v_is_publishing THEN
    v_eval := public.evaluate_provider_readiness_internal(NEW.provider_id);

    IF NOT COALESCE((v_eval->>'can_publish_service')::boolean, false) THEN
      v_first_reason := COALESCE(v_eval->'blocking_reasons'->>0, 'provider_requirements_incomplete');
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:%: provider must complete mandatory readiness requirements before publishing or reactivating a service.', v_first_reason;
    END IF;

    SELECT COALESCE(c.is_active, false)
    INTO v_cat_active
    FROM public.categories c
    WHERE c.id = NEW.category_id;

    IF NOT COALESCE(v_cat_active, false) THEN
      RAISE EXCEPTION 'CATEGORY_INACTIVE: cannot publish service while its category is inactive.';
    END IF;

    IF NEW.subcategory_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.subcategories sc
        WHERE sc.id = NEW.subcategory_id
          AND sc.category_id = NEW.category_id
          AND sc.is_active = true
      ) INTO v_sub_valid;

      IF NOT v_sub_valid THEN
        RAISE EXCEPTION 'SUBCATEGORY_INACTIVE: cannot publish service while its subcategory is inactive or mismatched.';
      END IF;
    END IF;
  ELSIF OLD.status = 'published' AND NEW.status = 'published' AND NOT v_is_admin_manager THEN
    -- Controlled protection for already-published services:
    -- Active providers may pause/unpublish anytime (`published -> inactive/draft`),
    -- and may maintain existing legacy published services unless restricted.
    IF EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = NEW.provider_id
        AND pp.service_publication_restricted = true
    ) THEN
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:service_publication_restricted: cannot update published service while a publication restriction is active.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_services_enforce_provider_eligibility ON public.services;
CREATE TRIGGER trg_services_enforce_provider_eligibility
  BEFORE INSERT OR UPDATE ON public.services
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_service_provider_eligibility();

-- Recursion-safe helper verifying whether a customer already holds a request
-- for a given service, guaranteeing active/historical order visibility even
-- when a provider later loses publication eligibility or is restricted.
CREATE OR REPLACE FUNCTION app_private.has_customer_request_for_service(
  p_service_id uuid,
  p_customer_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.service_requests sr
    WHERE sr.service_id = p_service_id
      AND sr.customer_id = p_customer_id
  );
$$;

REVOKE ALL ON FUNCTION app_private.has_customer_request_for_service(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.has_customer_request_for_service(uuid, uuid) TO authenticated, service_role;

-- Tighten `public.services` RLS policies (defense-in-depth alongside trigger,
-- controlled visibility for restricted providers, AND full preservation of
-- customer/provider access to existing orders).
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "services_insert_provider_owner" ON public.services;
CREATE POLICY "services_insert_provider_owner"
  ON public.services
  FOR INSERT
  TO authenticated
  WITH CHECK (
    app_private.is_account_active((select auth.uid()))
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = (select auth.uid())
        AND pp.identity_verification_status = 'approved'
        AND pp.provider_terms_accepted_at IS NOT NULL
        AND pp.service_creation_restricted = false
    )
  );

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
        AND pp.service_publication_restricted = false
        AND app_private.is_account_active(pp.user_id)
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
          AND pp.service_publication_restricted = false
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR app_private.has_customer_request_for_service(services.id, (select auth.uid()))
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
    OR app_private.has_customer_request_for_service(services.id, (select auth.uid()))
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

-- ============================================================================
-- 7. Administrative Integration: Reasoned, Audited Service Restrictions &
--    Eligibility-Aware Admin RPCs (Zero Silent Bypass of Identity/Security)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_set_provider_service_restriction(
  p_provider_id uuid,
  p_restrict_creation boolean,
  p_restrict_publication boolean,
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
  v_provider public.provider_profiles%ROWTYPE;
  v_owner_locale text := 'ar';
  v_now timestamptz := timezone('utc', now());
  v_has_any_restriction boolean := (COALESCE(p_restrict_creation, false) OR COALESCE(p_restrict_publication, false));
  v_action_type text;
  v_notif_title text;
  v_notif_message text;
  v_audit_id uuid;
  v_notification_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('providers:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:manage permission required.';
  END IF;

  IF p_provider_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: provider_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 10 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a clear administrative reason of at least 10 characters is required.';
  END IF;

  IF char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 1000 characters.';
  END IF;

  SELECT *
  INTO v_provider
  FROM public.provider_profiles
  WHERE id = p_provider_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: provider profile does not exist.';
  END IF;

  IF v_provider.service_creation_restricted = COALESCE(p_restrict_creation, false)
     AND v_provider.service_publication_restricted = COALESCE(p_restrict_publication, false) THEN
    RAISE EXCEPTION 'NO_STATUS_CHANGE: provider service restriction flags are already set to these values.';
  END IF;

  SELECT CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_owner_locale
  FROM public.profiles p
  WHERE p.id = v_provider.user_id;
  v_owner_locale := COALESCE(v_owner_locale, 'ar');

  v_action_type := CASE
    WHEN v_has_any_restriction THEN 'restrict_provider_services'
    ELSE 'lift_provider_service_restriction'
  END;

  PERFORM set_config('app.provider_restriction_rpc_context', '1', true);

  UPDATE public.provider_profiles
  SET
    service_creation_restricted = COALESCE(p_restrict_creation, false),
    service_publication_restricted = COALESCE(p_restrict_publication, false),
    service_restriction_reason = CASE WHEN v_has_any_restriction THEN v_clean_reason ELSE NULL END,
    service_restricted_at = CASE WHEN v_has_any_restriction THEN v_now ELSE NULL END,
    service_restricted_by = CASE WHEN v_has_any_restriction THEN v_admin_id ELSE NULL END
  WHERE id = v_provider.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'provider',
    v_provider.id::text,
    v_action_type,
    jsonb_build_object(
      'service_creation_restricted', v_provider.service_creation_restricted,
      'service_publication_restricted', v_provider.service_publication_restricted,
      'service_restriction_reason', v_provider.service_restriction_reason
    ),
    jsonb_build_object(
      'service_creation_restricted', COALESCE(p_restrict_creation, false),
      'service_publication_restricted', COALESCE(p_restrict_publication, false),
      'service_restriction_reason', CASE WHEN v_has_any_restriction THEN v_clean_reason ELSE NULL END
    ),
    v_clean_reason
  );

  IF v_has_any_restriction THEN
    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Service Creation or Publication Restricted';
      v_notif_message := left(
        format(
          'Administration has applied a service restriction on your provider account "%s". Existing active orders remain accessible so you can fulfill current commitments. Reason: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_notif_title := 'تقييد مؤقت لإضافة أو نشر الخدمات';
      v_notif_message := left(
        format(
          'قامت إدارة المنصة بتطبيق تقييد مؤقت على إضافة أو نشر الخدمات لحسابك "%s". يمكنك الاستمرار في متابعة وتنفيذ طلباتك الحالية دون انقطاع. السبب: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    END IF;
  ELSE
    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Service Restriction Lifted';
      v_notif_message := left(
        format(
          'The administrative service restriction on your provider account "%s" has been lifted. You may create and publish services once all mandatory requirements are satisfied.',
          v_provider.display_name
        ),
        1000
      );
    ELSE
      v_notif_title := 'تم رفع التقييد عن إضافة ونشر الخدمات';
      v_notif_message := left(
        format(
          'تم رفع التقييد الإداري عن حسابك "%s". يمكنك الآن إضافة ونشر الخدمات عند استيفاء جميع المتطلبات الإلزامية.',
          v_provider.display_name
        ),
        1000
      );
    END IF;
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
    'verification_updated',
    v_notif_title,
    v_notif_message,
    v_provider.id,
    false
  )
  RETURNING id INTO v_notification_id;

  RETURN jsonb_build_object(
    'provider_id', v_provider.id,
    'slug', v_provider.slug,
    'service_creation_restricted', COALESCE(p_restrict_creation, false),
    'service_publication_restricted', COALESCE(p_restrict_publication, false),
    'service_restriction_reason', CASE WHEN v_has_any_restriction THEN v_clean_reason ELSE NULL END,
    'audit_log_id', v_audit_id,
    'notification_id', v_notification_id,
    'readiness', public.evaluate_provider_readiness_internal(v_provider.id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_provider_service_restriction(uuid, boolean, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_provider_service_restriction(uuid, boolean, boolean, text) TO authenticated;

-- Update `public.admin_get_provider_detail` to return readiness & restriction metadata
CREATE OR REPLACE FUNCTION public.admin_get_provider_detail(
  p_provider_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_provider record;
  v_qualifications jsonb := '[]'::jsonb;
  v_qual_ids text[] := ARRAY[]::text[];
  v_audit_logs jsonb := '[]'::jsonb;
  v_services_count bigint := 0;
  v_published_services_count bigint := 0;
  v_portfolio_count bigint := 0;
  v_reviews_count bigint := 0;
  v_readiness jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_read_admin_providers() THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:read permission required.';
  END IF;

  IF p_provider_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    pp.*,
    p.full_name AS owner_full_name,
    COALESCE(p.email, au.email) AS owner_email,
    p.phone AS owner_phone,
    p.avatar_url AS owner_avatar_url,
    p.account_status AS owner_account_status,
    p.preferred_locale AS owner_preferred_locale,
    cat.slug AS category_slug,
    cat.name_ar AS category_name_ar,
    cat.name_en AS category_name_en,
    rv.full_name AS verified_by_name,
    COALESCE(rv.email, rvau.email) AS verified_by_email
  INTO v_provider
  FROM public.provider_profiles pp
  JOIN public.profiles p ON p.id = pp.user_id
  LEFT JOIN auth.users au ON au.id = pp.user_id
  LEFT JOIN public.categories cat ON cat.id = pp.primary_category_id
  LEFT JOIN public.profiles rv ON rv.id = pp.verified_by
  LEFT JOIN auth.users rvau ON rvau.id = pp.verified_by
  WHERE pp.id = p_provider_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', q.id,
          'provider_id', q.provider_id,
          'title', q.title,
          'institution_name', q.institution_name,
          'credential_type', q.credential_type::text,
          'issue_year', q.issue_year,
          'has_supporting_document', (q.document_storage_path IS NOT NULL),
          'document_file_name', q.document_file_name,
          'verification_status', q.verification_status::text,
          'verified_at', q.verified_at,
          'verified_by', q.verified_by,
          'verified_by_name', qrv.full_name,
          'rejection_reason', q.rejection_reason,
          'created_at', q.created_at,
          'updated_at', q.updated_at
        )
        ORDER BY
          CASE WHEN q.verification_status = 'pending' THEN 0 ELSE 1 END ASC,
          q.created_at DESC
      ),
      '[]'::jsonb
    ),
    COALESCE(array_agg(q.id::text), ARRAY[]::text[])
  INTO v_qualifications, v_qual_ids
  FROM public.qualifications q
  LEFT JOIN public.profiles qrv ON qrv.id = q.verified_by
  WHERE q.provider_id = p_provider_id;

  SELECT
    count(*)::bigint,
    count(*) FILTER (WHERE status = 'published' AND is_active = true)::bigint
  INTO v_services_count, v_published_services_count
  FROM public.services
  WHERE provider_id = p_provider_id;

  SELECT count(*)::bigint INTO v_portfolio_count
  FROM public.portfolio_items
  WHERE provider_id = p_provider_id;

  SELECT count(*)::bigint INTO v_reviews_count
  FROM public.reviews
  WHERE provider_id = p_provider_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', al.id,
        'admin_id', al.admin_id,
        'admin_name', ap.full_name,
        'admin_email', COALESCE(ap.email, aau.email),
        'entity_type', al.entity_type,
        'entity_id', al.entity_id,
        'action_type', al.action_type,
        'previous_data', al.previous_data,
        'new_data', al.new_data,
        'reason', al.reason,
        'created_at', al.created_at
      )
      ORDER BY al.created_at DESC, al.id DESC
    ),
    '[]'::jsonb
  )
  INTO v_audit_logs
  FROM (
    SELECT *
    FROM public.admin_activity_logs
    WHERE
      (entity_type = 'provider' AND entity_id = p_provider_id::text)
      OR (entity_type = 'qualification' AND entity_id = ANY(v_qual_ids))
    ORDER BY created_at DESC, id DESC
    LIMIT 30
  ) al
  LEFT JOIN public.profiles ap ON ap.id = al.admin_id
  LEFT JOIN auth.users aau ON aau.id = al.admin_id;

  v_readiness := public.evaluate_provider_readiness_internal(p_provider_id);

  RETURN jsonb_build_object(
    'provider', jsonb_build_object(
      'id', v_provider.id,
      'user_id', v_provider.user_id,
      'slug', v_provider.slug,
      'display_name', v_provider.display_name,
      'headline_ar', v_provider.headline_ar,
      'headline_en', v_provider.headline_en,
      'bio_ar', v_provider.bio_ar,
      'bio_en', v_provider.bio_en,
      'primary_category_id', v_provider.primary_category_id,
      'category_slug', v_provider.category_slug,
      'category_name_ar', v_provider.category_name_ar,
      'category_name_en', v_provider.category_name_en,
      'primary_specialization', v_provider.primary_specialization,
      'skills', COALESCE(v_provider.skills, ARRAY[]::text[]),
      'years_of_experience', v_provider.years_of_experience,
      'experience_summary', v_provider.experience_summary,
      'city', v_provider.city,
      'area', v_provider.area,
      'delivery_preference', v_provider.delivery_preference::text,
      'verification_status', v_provider.verification_status::text,
      'verified_at', v_provider.verified_at,
      'verified_by', v_provider.verified_by,
      'verified_by_name', v_provider.verified_by_name,
      'verified_by_email', v_provider.verified_by_email,
      'verification_notes', v_provider.verification_notes,
      'rejection_reason', v_provider.rejection_reason,
      'identity_verification_status', COALESCE(v_provider.identity_verification_status, 'not_submitted'),
      'identity_verified_at', v_provider.identity_verified_at,
      'provider_terms_accepted_at', v_provider.provider_terms_accepted_at,
      'provider_terms_version', v_provider.provider_terms_version,
      'service_creation_restricted', COALESCE(v_provider.service_creation_restricted, false),
      'service_publication_restricted', COALESCE(v_provider.service_publication_restricted, false),
      'service_restriction_reason', v_provider.service_restriction_reason,
      'service_restricted_at', v_provider.service_restricted_at,
      'is_available', v_provider.is_available,
      'is_published', v_provider.is_published,
      'created_at', v_provider.created_at,
      'updated_at', v_provider.updated_at
    ),
    'owner', jsonb_build_object(
      'id', v_provider.user_id,
      'full_name', v_provider.owner_full_name,
      'email', v_provider.owner_email,
      'phone', v_provider.owner_phone,
      'avatar_url', v_provider.owner_avatar_url,
      'account_status', v_provider.owner_account_status,
      'preferred_locale', CASE WHEN v_provider.owner_preferred_locale = 'en' THEN 'en' ELSE 'ar' END
    ),
    'counts', jsonb_build_object(
      'services_count', v_services_count,
      'published_services_count', v_published_services_count,
      'portfolio_count', v_portfolio_count,
      'reviews_count', v_reviews_count
    ),
    'readiness', v_readiness,
    'qualifications', v_qualifications,
    'audit_logs', v_audit_logs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_provider_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_provider_detail(uuid) TO authenticated;

-- Update `public.admin_reactivate_service` so admins CANNOT silently bypass
-- mandatory identity, terms, payment, or restriction requirements.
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
  v_readiness jsonb;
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

  SELECT
    pp.id,
    pp.user_id,
    pp.is_published,
    pp.identity_verification_status,
    pp.service_publication_restricted,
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

  -- Enforce centralized WP02 readiness (zero silent admin bypass of identity/security)
  v_readiness := public.evaluate_provider_readiness_internal(v_service.provider_id);

  IF COALESCE(v_provider.identity_verification_status, 'not_submitted') <> 'approved' THEN
    RAISE EXCEPTION 'PROVIDER_IDENTITY_UNAPPROVED: cannot reactivate service because provider identity verification is not approved.';
  END IF;

  IF COALESCE(v_provider.service_publication_restricted, false) = true THEN
    RAISE EXCEPTION 'PROVIDER_PUBLICATION_RESTRICTED: cannot reactivate service while an active service publication restriction applies to this provider.';
  END IF;

  IF NOT COALESCE((v_readiness->>'can_publish_service')::boolean, false) THEN
    RAISE EXCEPTION 'PROVIDER_REQUIREMENTS_INCOMPLETE: cannot reactivate service while mandatory provider readiness requirements are incomplete.';
  END IF;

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

-- Update `admin_list_services` and `admin_get_service_detail` (preserving all WP04
-- delivered/revision_requested counters!) to accurately reflect WP02 readiness blocks.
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
        WHEN COALESCE(pp.identity_verification_status, 'not_submitted') <> 'approved' THEN 'provider_identity_unapproved'
        WHEN COALESCE(pp.service_publication_restricted, false) = true THEN 'provider_publication_restricted'
        WHEN NOT COALESCE((public.evaluate_provider_readiness_internal(pp.id)->>'can_publish_service')::boolean, false) THEN 'provider_requirements_incomplete'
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
  v_readiness jsonb;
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
    pp.identity_verification_status AS prov_identity_status,
    pp.service_publication_restricted AS prov_pub_restricted,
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

  v_readiness := public.evaluate_provider_readiness_internal(v_row.prov_id);

  IF v_row.status::text = 'published' THEN
    v_block_reason := 'already_published';
  ELSIF v_row.prov_profile_is_active = false OR v_row.prov_account_status <> 'active' THEN
    v_block_reason := 'provider_suspended';
  ELSIF v_row.prov_is_published = false THEN
    v_block_reason := 'provider_unpublished';
  ELSIF COALESCE(v_row.prov_identity_status, 'not_submitted') <> 'approved' THEN
    v_block_reason := 'provider_identity_unapproved';
  ELSIF COALESCE(v_row.prov_pub_restricted, false) = true THEN
    v_block_reason := 'provider_publication_restricted';
  ELSIF NOT COALESCE((v_readiness->>'can_publish_service')::boolean, false) THEN
    v_block_reason := 'provider_requirements_incomplete';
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

COMMIT;
