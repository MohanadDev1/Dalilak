-- ============================================================================
-- Migration: 20261204000055_wp03_transaction_lifecycle_remote_disputes.sql
-- Work Package: WP03 — Secure Transaction Lifecycle, Remote Services,
--               Payment Confirmation, Delivery & Audited Dispute Holds
--
-- Purpose (Strictly Additive & Backward-Compatible — Zero Mutation of 001..054):
--   1. Payment-Method-Specific Account/Identifier Format Validation:
--        - `public.is_valid_provider_payment_method_identifier(text, text)`
--          supporting Yemeni local channels (`kuraimi`, `yemeni_bank`,
--          `exchange_company`, `local_network`) without assuming every channel
--          uses a conventional bank account number.
--        - `BEFORE INSERT OR UPDATE` trigger on `public.provider_payment_methods`
--          enforcing format validation on all new/updated methods.
--        - `public.provider_has_valid_active_payment_method(uuid)` helper used
--          across readiness, paid remote service publication, paid remote request
--          acceptance, and paid remote agreement proposals.
--   2. Remote Service Requirements & Conditional Location Validation:
--        - Enforce valid active payment method before publishing paid remote
--          services (`delivery_type IN ('remote', 'both')`) in
--          `enforce_service_provider_eligibility()` regardless of global toggle.
--        - Enforce valid active payment method before accepting paid remote
--          requests (`pending -> accepted`) and before proposing paid remote
--          agreements.
--        - Conditional request location validation on `INSERT` into
--          `public.service_requests`: `remote` requests normalize empty location
--          to `NULL` (never required); `in_person`/`both` require valid location.
--        - Stage-scoped payment instruction visibility in
--          `provider_payment_methods_select_authorized`: hide raw account
--          identifiers from customers until financial agreement is `approved`
--          (for non-free orders) or legacy active/completed orders, while
--          preserving `providers:read` and `can_read_admin_payments()` (AUDIT-06).
--   3. Two-Sided Payment Confirmation Hardening:
--        - Add `customer_transfer_confirmed_at` on `public.payment_receipts`
--          to explicitly separate customer transfer declaration from provider
--          receipt confirmation (`reviewed_at`).
--        - Verify actual existence of `receipt_storage_path` in private
--          `storage.objects` (`payment-receipts`) on authenticated INSERT.
--   4. Related Dispute & Evidence-Preservation Hold Subsystem:
--        - `public.request_disputes` table (immutable records, strict RLS,
--          one active open/under_review dispute per request) + fast guard flags
--          on `public.service_requests` (`has_active_dispute`,
--          `evidence_preservation_hold`, `active_dispute_id`).
--        - Blocks normal order completion (`confirm_request_delivery_and_complete`
--          and `validate_service_request_status_transition`) while any unresolved
--          dispute blocks the transaction.
--        - Protects temporary chat (`purge_ephemeral_order_chat_on_close`) from
--          deletion while an unresolved dispute or authorized evidence-preservation
--          hold exists, and atomically purges preserved chat when the hold is
--          lifted on an already-closed order (never touching financial, delivery,
--          status history, or dispute records).
--        - Audited atomic RPCs (strict lock order: `service_requests FOR UPDATE`
--          FIRST): `open_request_dispute`, `admin_resolve_request_dispute`, and
--          `admin_set_request_evidence_hold`. Admins NEVER gain unrestricted
--          completion or payment-confirmation powers.
--   5. Administrative Oversight Integration:
--        - Extend `admin_list_service_requests` and `admin_get_request_detail`
--          with disputes, active holds, completed_by_name, and payment gate.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Payment-Method-Specific Identifier Validation & Remote Eligibility Helpers
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_valid_provider_payment_method_identifier(
  p_method_type text,
  p_identifier text
)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_type text := lower(btrim(COALESCE(p_method_type, '')));
  v_raw text := btrim(COALESCE(p_identifier, ''));
  v_compact text;
  v_digits text;
  v_alnum_len integer;
BEGIN
  IF v_type NOT IN ('kuraimi', 'yemeni_bank', 'exchange_company', 'local_network') THEN
    RETURN false;
  END IF;

  IF char_length(v_raw) < 4 OR char_length(v_raw) > 120 THEN
    RETURN false;
  END IF;

  -- Reject control characters or pure punctuation/symbol placeholders
  IF v_raw ~ '[\r\n\t]' THEN
    RETURN false;
  END IF;

  v_compact := regexp_replace(v_raw, '[\s\-_/.()]+', '', 'g');
  IF char_length(v_compact) < 4 THEN
    RETURN false;
  END IF;

  -- Reject repeated single-character junk (e.g. "000000", "------", "aaaaaa")
  IF v_compact ~ '^(.)\1{3,}$' THEN
    RETURN false;
  END IF;

  v_digits := regexp_replace(v_raw, '[^0-9]+', '', 'g');

  IF v_type = 'kuraimi' THEN
    -- Al-Kuraimi supports numeric account numbers (6..20 digits),
    -- Yemeni mobile/Mfloos numbers ((+|00)?967? 7[01378]xxxxxxx),
    -- or Kuraimi alphanumeric identifiers containing at least 5 digits.
    IF v_raw ~ '^[0-9][0-9\s\-]{5,24}$' AND char_length(v_digits) BETWEEN 6 AND 20 THEN
      RETURN true;
    END IF;
    IF v_compact ~ '^(?:(?:\+|00)?967)?7[01378][0-9]{7}$' THEN
      RETURN true;
    END IF;
    IF v_raw ~ '^[A-Za-z0-9][A-Za-z0-9\s\-_]{4,35}$' AND char_length(v_digits) BETWEEN 5 AND 20 THEN
      RETURN true;
    END IF;
    RETURN false;

  ELSIF v_type = 'yemeni_bank' THEN
    -- Conventional bank account numbers (6..28 digits) OR international IBAN
    IF v_raw ~ '^[0-9][0-9\s\-]{5,34}$' AND char_length(v_digits) BETWEEN 6 AND 28 THEN
      RETURN true;
    END IF;
    IF upper(v_compact) ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$' THEN
      RETURN true;
    END IF;
    RETURN false;

  ELSIF v_type = 'local_network' THEN
    -- Yemeni mobile wallets & local networks (Jawali, Jaib, OneCash, Flosak, Cash, etc.):
    -- Yemeni mobile number, 5..20 digit wallet/merchant ID, or structured wallet handle.
    IF v_compact ~ '^(?:(?:\+|00)?967)?7[01378][0-9]{7}$' THEN
      RETURN true;
    END IF;
    IF v_raw ~ '^[0-9][0-9\s\-]{4,24}$' AND char_length(v_digits) BETWEEN 5 AND 20 THEN
      RETURN true;
    END IF;
    IF v_raw ~ '^[A-Za-z0-9][A-Za-z0-9\s\-_.@]{3,39}$' AND char_length(v_compact) BETWEEN 4 AND 32 THEN
      RETURN true;
    END IF;
    RETURN false;

  ELSIF v_type = 'exchange_company' THEN
    -- Yemeni remittance / exchange firms (Al-Najm, Al-Emtiaz, Al-Busairi, Swed, etc.):
    -- Does NOT require a conventional bank account number — supports recipient phone,
    -- exchange account number, or branch/transfer desk identifier (>= 4 meaningful chars).
    IF v_compact ~ '^\+?[0-9]{7,15}$' THEN
      RETURN true;
    END IF;
    IF v_raw ~ '^[0-9][0-9\s\-]{4,28}$' AND char_length(v_digits) BETWEEN 5 AND 24 THEN
      RETURN true;
    END IF;
    -- Count meaningful Arabic/Latin letters or digits for desk/remittance instructions
    v_alnum_len := char_length(regexp_replace(v_raw, '[^0-9A-Za-z\u0600-\u06FF]+', '', 'g'));
    IF v_alnum_len >= 4 THEN
      RETURN true;
    END IF;
    RETURN false;
  END IF;

  RETURN false;
END;
$$;

COMMENT ON FUNCTION public.is_valid_provider_payment_method_identifier(text, text) IS
  'WP03 payment-method-specific account/transfer identifier validator tailored for Yemeni banks, Al-Kuraimi, exchange/remittance companies, and local wallet networks.';

REVOKE ALL ON FUNCTION public.is_valid_provider_payment_method_identifier(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_valid_provider_payment_method_identifier(text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.validate_provider_payment_method_format()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF char_length(btrim(COALESCE(NEW.provider_name, ''))) < 2 THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Channel or institution name must be at least 2 characters.';
  END IF;

  IF char_length(btrim(COALESCE(NEW.beneficiary_name, ''))) < 2 THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Beneficiary full name must be at least 2 characters.';
  END IF;

  IF NOT public.is_valid_provider_payment_method_identifier(NEW.method_type, NEW.account_identifier) THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_ACCOUNT_FORMAT:%: Account or transfer identifier does not match the required format for this payment method.',
      NEW.method_type;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_provider_payment_method_format() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_provider_payment_methods_validate_format ON public.provider_payment_methods;
CREATE TRIGGER trg_provider_payment_methods_validate_format
  BEFORE INSERT OR UPDATE OF method_type, provider_name, beneficiary_name, account_identifier
  ON public.provider_payment_methods
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_provider_payment_method_format();

CREATE OR REPLACE FUNCTION public.provider_has_valid_active_payment_method(
  p_provider_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.provider_payment_methods pm
    WHERE pm.provider_id = p_provider_id
      AND pm.is_active = true
      AND char_length(btrim(COALESCE(pm.provider_name, ''))) >= 2
      AND char_length(btrim(COALESCE(pm.beneficiary_name, ''))) >= 2
      AND public.is_valid_provider_payment_method_identifier(
        pm.method_type,
        pm.account_identifier
      )
  );
$$;

COMMENT ON FUNCTION public.provider_has_valid_active_payment_method(uuid) IS
  'WP03 authoritative check: true iff provider has at least one active receiving payment method with a valid method-specific account/transfer identifier.';

REVOKE ALL ON FUNCTION public.provider_has_valid_active_payment_method(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.provider_has_valid_active_payment_method(uuid) TO authenticated, service_role;

-- Update WP02 readiness evaluator so `active_payment_methods` counts ONLY valid active methods
-- while preserving 100% of WP02 readiness semantics and return structure.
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

  -- WP03: Count strictly valid, active receiving payment methods with verified identifier format
  SELECT count(*)::integer
  INTO v_active_payment_methods
  FROM public.provider_payment_methods pm
  WHERE pm.provider_id = v_pp.id
    AND pm.is_active = true
    AND char_length(btrim(COALESCE(pm.provider_name, ''))) >= 2
    AND char_length(btrim(COALESCE(pm.beneficiary_name, ''))) >= 2
    AND public.is_valid_provider_payment_method_identifier(pm.method_type, pm.account_identifier);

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

  v_req_active_account := (
    v_profile.id IS NOT NULL
    AND COALESCE(v_profile.is_active, false) = true
    AND COALESCE(v_profile.account_status, 'suspended') = 'active'
  );

  v_req_personal_info := (
    v_profile.id IS NOT NULL
    AND char_length(btrim(COALESCE(v_profile.full_name, ''))) >= 2
  );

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

  v_req_specialization_category := (
    v_pp.primary_category_id IS NOT NULL
    AND COALESCE(v_cat_active, false) = true
    AND char_length(btrim(COALESCE(v_pp.primary_specialization, ''))) >= 2
  );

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

  v_req_payment := (NOT v_require_payment) OR (v_active_payment_methods >= 1);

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

-- Enforce valid active payment method unconditionally when publishing paid remote services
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
  v_is_paid_remote_service boolean := false;
BEGIN
  IF v_uid IS NULL AND COALESCE(current_setting('app.wp02_migration_bypass', true), '') = '1' THEN
    RETURN NEW;
  END IF;

  IF v_uid IS NOT NULL THEN
    v_is_admin_manager := public.has_admin_permission('services:manage');
  END IF;

  v_is_paid_remote_service := (
    COALESCE(NEW.delivery_type::text, 'in_person') IN ('remote', 'both')
    AND (NEW.price_amount IS NULL OR NEW.price_amount > 0)
  );

  IF TG_OP = 'INSERT' THEN
    v_eval := public.evaluate_provider_readiness_internal(NEW.provider_id);

    IF NOT COALESCE((v_eval->>'can_create_service')::boolean, false) THEN
      v_first_reason := COALESCE(v_eval->'blocking_reasons'->>0, 'provider_requirements_incomplete');
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_CREATE:%: provider must complete mandatory readiness requirements before creating a service.', v_first_reason;
    END IF;

    IF NEW.status = 'published' THEN
      IF NOT COALESCE((v_eval->>'can_publish_service')::boolean, false) THEN
        v_first_reason := COALESCE(v_eval->'blocking_reasons'->>0, 'provider_publication_restricted');
        RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:%: provider is not eligible to publish services.', v_first_reason;
      END IF;

      -- WP03: Paid remote-capable services ALWAYS require at least one valid active payment method
      IF v_is_paid_remote_service AND NOT public.provider_has_valid_active_payment_method(NEW.provider_id) THEN
        RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:remote_payment_method_required: paid remote services require at least one valid active payment-receiving method.';
      END IF;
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

  IF v_uid IS NOT NULL AND NOT v_is_admin_manager THEN
    SELECT pp.user_id
    INTO v_owner_user_id
    FROM public.provider_profiles pp
    WHERE pp.id = NEW.provider_id;

    IF v_owner_user_id IS NULL OR NOT app_private.is_account_active(v_owner_user_id) THEN
      RAISE EXCEPTION 'PROVIDER_ACCOUNT_SUSPENDED: suspended or inactive accounts cannot modify services.';
    END IF;
  END IF;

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

    IF v_is_paid_remote_service AND NOT public.provider_has_valid_active_payment_method(NEW.provider_id) THEN
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:remote_payment_method_required: paid remote services require at least one valid active payment-receiving method.';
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
    IF EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = NEW.provider_id
        AND pp.service_publication_restricted = true
    ) THEN
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:service_publication_restricted: cannot update published service while a publication restriction is active.';
    END IF;

    -- If converting an already-published on-site service into a paid remote service,
    -- require a valid active payment method before allowing the change.
    IF COALESCE(OLD.delivery_type::text, 'in_person') = 'in_person'
       AND v_is_paid_remote_service
       AND NOT public.provider_has_valid_active_payment_method(NEW.provider_id) THEN
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:remote_payment_method_required: paid remote services require at least one valid active payment-receiving method.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Stage-scoped payment account visibility:
-- Protect payment account identifiers from unnecessary exposure. Customers ONLY
-- see active provider receiving details once the financial agreement is approved
-- for a non-free transaction (or on legacy active/completed requests), while
-- preserving provider self-access, `payments:read`, and `providers:read` (AUDIT-06).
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
          AND sr.agreement_is_free = false
          AND sr.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested', 'completed')
          AND (
            sr.agreement_status = 'approved'
            OR (
              sr.agreement_status = 'not_set'
              AND sr.status IN ('in_progress', 'delivered', 'revision_requested', 'completed')
            )
          )
      )
    )
  );

-- ============================================================================
-- 2. Extend `public.payment_receipts` for Distinct Customer Transfer Declaration
--    & Storage Existence Verification
-- ============================================================================
ALTER TABLE public.payment_receipts
  ADD COLUMN IF NOT EXISTS customer_transfer_confirmed_at timestamptz NULL;

COMMENT ON COLUMN public.payment_receipts.customer_transfer_confirmed_at IS
  'UTC timestamp when the customer explicitly declared that the local transfer was sent (distinct from provider receipt confirmation in reviewed_at).';

-- ============================================================================
-- 3. Related Dispute & Evidence-Preservation Hold Subsystem
--    Avoids corrupting the authoritative 8-state order state machine while
--    blocking premature completion and deferring ephemeral chat deletion when
--    an unresolved dispute or authorized evidence-preservation hold exists.
-- ============================================================================
ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS has_active_dispute boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS evidence_preservation_hold boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS active_dispute_id uuid NULL;

COMMENT ON COLUMN public.service_requests.has_active_dispute IS
  'Authoritative guard flag true while an unresolved open/under_review dispute exists for this transaction. Blocks normal order completion.';
COMMENT ON COLUMN public.service_requests.evidence_preservation_hold IS
  'Authoritative evidence-preservation hold flag. When true, temporary chat messages are NOT purged on closure until the hold is explicitly lifted via audited workflow.';
COMMENT ON COLUMN public.service_requests.active_dispute_id IS
  'Reference to the currently open or under_review public.request_disputes record, if any.';

CREATE TABLE IF NOT EXISTS public.request_disputes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  opened_by uuid NOT NULL,
  opened_by_role text NOT NULL,
  reason_category text NOT NULL,
  summary text NOT NULL,
  status text NOT NULL DEFAULT 'open',
  preserve_evidence_hold boolean NOT NULL DEFAULT true,
  assigned_admin_id uuid NULL,
  resolution_outcome text NULL,
  resolution_note text NULL,
  resolved_by uuid NULL,
  resolved_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_request_disputes_request
    FOREIGN KEY (request_id)
    REFERENCES public.service_requests (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_request_disputes_opened_by
    FOREIGN KEY (opened_by)
    REFERENCES public.profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_request_disputes_assigned_admin
    FOREIGN KEY (assigned_admin_id)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL,
  CONSTRAINT fk_request_disputes_resolved_by
    FOREIGN KEY (resolved_by)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL,
  CONSTRAINT chk_request_disputes_opened_by_role
    CHECK (opened_by_role IN ('customer', 'provider')),
  CONSTRAINT chk_request_disputes_reason_category
    CHECK (
      reason_category IN (
        'delivery_quality',
        'non_delivery',
        'payment_disagreement',
        'unresponsive_party',
        'other'
      )
    ),
  CONSTRAINT chk_request_disputes_summary_len
    CHECK (char_length(btrim(summary)) BETWEEN 10 AND 2000),
  CONSTRAINT chk_request_disputes_status
    CHECK (
      status IN (
        'open',
        'under_review',
        'resolved_resume',
        'resolved_cancelled',
        'resolved_completed',
        'dismissed'
      )
    ),
  CONSTRAINT chk_request_disputes_resolution_outcome
    CHECK (
      resolution_outcome IS NULL
      OR resolution_outcome IN (
        'resume_normal_workflow',
        'admin_cancel_order',
        'exceptional_complete_order',
        'dismiss_dispute'
      )
    ),
  CONSTRAINT chk_request_disputes_resolution_note_len
    CHECK (
      resolution_note IS NULL
      OR char_length(btrim(resolution_note)) BETWEEN 10 AND 2000
    ),
  CONSTRAINT chk_request_disputes_resolution_consistency
    CHECK (
      (
        status IN ('open', 'under_review')
        AND resolution_outcome IS NULL
        AND resolved_by IS NULL
        AND resolved_at IS NULL
        AND preserve_evidence_hold = true
      )
      OR (
        status IN ('resolved_resume', 'resolved_cancelled', 'resolved_completed', 'dismissed')
        AND resolution_outcome IS NOT NULL
        AND resolution_note IS NOT NULL
        AND resolved_by IS NOT NULL
        AND resolved_at IS NOT NULL
      )
    )
);

COMMENT ON TABLE public.request_disputes IS
  'WP03 immutable transaction dispute and administrative assistance records. Preserved across chat cleanup and resolved strictly through audited administrative workflows.';

-- Link `service_requests.active_dispute_id` to `public.request_disputes`
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_service_requests_active_dispute'
      AND conrelid = 'public.service_requests'::regclass
  ) THEN
    ALTER TABLE public.service_requests
      ADD CONSTRAINT fk_service_requests_active_dispute
      FOREIGN KEY (active_dispute_id)
      REFERENCES public.request_disputes (id)
      ON DELETE SET NULL;
  END IF;
END
$$;

-- At most ONE active (`open` or `under_review`) dispute per service request
CREATE UNIQUE INDEX IF NOT EXISTS uq_request_disputes_one_active_per_request
  ON public.request_disputes (request_id)
  WHERE status IN ('open', 'under_review');

CREATE INDEX IF NOT EXISTS idx_request_disputes_request_created
  ON public.request_disputes (request_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_request_disputes_status_created
  ON public.request_disputes (status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_request_disputes_opened_by
  ON public.request_disputes (opened_by);

CREATE INDEX IF NOT EXISTS idx_request_disputes_assigned_admin
  ON public.request_disputes (assigned_admin_id)
  WHERE assigned_admin_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_request_disputes_resolved_by
  ON public.request_disputes (resolved_by)
  WHERE resolved_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_service_requests_active_dispute_id
  ON public.service_requests (active_dispute_id)
  WHERE active_dispute_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_service_requests_holds
  ON public.service_requests (has_active_dispute, evidence_preservation_hold)
  WHERE has_active_dispute = true OR evidence_preservation_hold = true;

DROP TRIGGER IF EXISTS trg_request_disputes_updated_at ON public.request_disputes;
CREATE TRIGGER trg_request_disputes_updated_at
  BEFORE UPDATE ON public.request_disputes
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- Strict immutability & trusted-RPC guard trigger on `public.request_disputes`
CREATE OR REPLACE FUNCTION public.guard_request_disputes_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_ctx text := COALESCE(current_setting('app.wp03_rpc_context', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DISPUTE_IMMUTABLE: Dispute records are permanently immutable and cannot be deleted.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL AND v_ctx <> 'open_dispute' THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Disputes must be opened via open_request_dispute RPC.';
    END IF;
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.opened_by IS DISTINCT FROM OLD.opened_by
     OR NEW.opened_by_role IS DISTINCT FROM OLD.opened_by_role
     OR NEW.reason_category IS DISTINCT FROM OLD.reason_category
     OR NEW.summary IS DISTINCT FROM OLD.summary
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'DISPUTE_CONTENT_IMMUTABLE: Core dispute submission details cannot be altered.';
  END IF;

  IF OLD.status NOT IN ('open', 'under_review') THEN
    -- Resolved disputes are immutable EXCEPT explicitly toggling `preserve_evidence_hold`
    -- via audited `admin_set_request_evidence_hold`.
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.resolution_outcome IS DISTINCT FROM OLD.resolution_outcome
       OR NEW.resolution_note IS DISTINCT FROM OLD.resolution_note
       OR NEW.resolved_by IS DISTINCT FROM OLD.resolved_by
       OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at THEN
      RAISE EXCEPTION 'DISPUTE_ALREADY_RESOLVED: Resolved dispute decisions cannot be altered.';
    END IF;
    IF auth.uid() IS NOT NULL AND v_ctx <> 'set_evidence_hold' THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Evidence hold changes must use admin_set_request_evidence_hold RPC.';
    END IF;
  ELSE
    IF auth.uid() IS NOT NULL AND v_ctx NOT IN ('resolve_dispute', 'set_evidence_hold') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Dispute updates must execute via authorized dispute RPCs.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_request_disputes_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_request_disputes_integrity ON public.request_disputes;
CREATE TRIGGER trg_request_disputes_integrity
  BEFORE INSERT OR UPDATE OR DELETE ON public.request_disputes
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_request_disputes_integrity();

-- RLS on `public.request_disputes`: read-only for order participants & authorized admins;
-- ALL direct writes strictly revoked.
ALTER TABLE public.request_disputes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.request_disputes FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.request_disputes FROM authenticated;
GRANT SELECT ON TABLE public.request_disputes TO authenticated;

DROP POLICY IF EXISTS "request_disputes_select_authorized" ON public.request_disputes;
CREATE POLICY "request_disputes_select_authorized"
  ON public.request_disputes
  FOR SELECT
  TO authenticated
  USING (
    public.can_read_admin_requests()
    OR public.can_read_admin_payments()
    OR EXISTS (
      SELECT 1
      FROM public.service_requests sr
      LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
      WHERE sr.id = request_disputes.request_id
        AND (
          sr.customer_id = (select auth.uid())
          OR pp.user_id = (select auth.uid())
        )
    )
  );

-- Extend `request_status_history` reason codes & `notifications` types
ALTER TABLE public.request_status_history
  DROP CONSTRAINT IF EXISTS chk_request_status_history_reason_code;

ALTER TABLE public.request_status_history
  ADD CONSTRAINT chk_request_status_history_reason_code
  CHECK (
    reason_code IS NULL
    OR reason_code IN (
      'auto_cancelled_unaccepted',
      'admin_force_cancelled',
      'delivery_submitted',
      'revision_requested',
      'customer_confirmed_delivery',
      'dispute_resolved_cancelled',
      'dispute_resolved_completed'
    )
  );

ALTER TABLE public.notifications
  DROP CONSTRAINT IF EXISTS chk_notifications_type;

ALTER TABLE public.notifications
  ADD CONSTRAINT chk_notifications_type
  CHECK (
    type IN (
      'request_received',
      'request_accepted',
      'request_rejected',
      'request_in_progress',
      'request_delivered',
      'delivery_revision_requested',
      'delivery_confirmed',
      'request_completed',
      'request_cancelled',
      'request_auto_cancelled',
      'request_status_changed',
      'payment_receipt_uploaded',
      'payment_confirmed',
      'payment_rejected',
      'payment_terms_updated',
      'agreement_approved',
      'order_message_for_customer',
      'order_message_for_provider',
      'dispute_opened_for_customer',
      'dispute_opened_for_provider',
      'dispute_resolved_for_customer',
      'dispute_resolved_for_provider',
      'review_received',
      'verification_updated',
      'system_announcement'
    )
  );

-- Align delivery evidence & status history SELECT policies so admins with `payments:read`
-- can also inspect linked order delivery evidence & status history on `/admin/payments/[id]`
DROP POLICY IF EXISTS "request_deliveries_select_authorized" ON public.request_deliveries;
CREATE POLICY "request_deliveries_select_authorized"
  ON public.request_deliveries
  FOR SELECT
  TO authenticated
  USING (
    public.can_read_admin_requests()
    OR public.can_read_admin_payments()
    OR EXISTS (
      SELECT 1
      FROM public.service_requests sr
      LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
      WHERE sr.id = request_deliveries.request_id
        AND (
          sr.customer_id = (select auth.uid())
          OR pp.user_id = (select auth.uid())
        )
    )
  );

DROP POLICY IF EXISTS "request_delivery_files_select_authorized" ON public.request_delivery_files;
CREATE POLICY "request_delivery_files_select_authorized"
  ON public.request_delivery_files
  FOR SELECT
  TO authenticated
  USING (
    public.can_read_admin_requests()
    OR public.can_read_admin_payments()
    OR EXISTS (
      SELECT 1
      FROM public.service_requests sr
      LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
      WHERE sr.id = request_delivery_files.request_id
        AND (
          sr.customer_id = (select auth.uid())
          OR pp.user_id = (select auth.uid())
        )
    )
  );

DROP POLICY IF EXISTS "request_status_history_select_participants_or_staff" ON public.request_status_history;
CREATE POLICY "request_status_history_select_participants_or_staff"
  ON public.request_status_history
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.id = request_status_history.request_id
        AND (
          sr.customer_id = (select auth.uid())
          OR EXISTS (
            SELECT 1
            FROM public.provider_profiles pp
            WHERE pp.id = sr.provider_id
              AND pp.user_id = (select auth.uid())
          )
        )
    )
    OR public.can_read_admin_requests()
    OR public.can_read_admin_payments()
  );

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "request_deliveries_storage_select_authorized" ON storage.objects;
    CREATE POLICY "request_deliveries_storage_select_authorized"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'request-deliveries'
        AND (
          public.can_read_admin_requests()
          OR public.can_read_admin_payments()
          OR EXISTS (
            SELECT 1
            FROM public.service_requests sr
            LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
            WHERE sr.id::text = (storage.foldername(name))[1]
              AND (
                sr.customer_id = (select auth.uid())
                OR pp.user_id = (select auth.uid())
              )
          )
        )
      );
  END IF;
END
$$;

-- ============================================================================
-- 4. Update Core Integrity, State Machine, Payment & Chat Purge Triggers
-- ============================================================================

-- 4.1 `protect_service_request_columns()`:
--   - Conditional location enforcement on INSERT (`remote` -> NULL allowed/normalized;
--     `in_person` / `both` -> location required 2..250 chars).
--   - Protects dispute & hold columns against direct client spoofing.
CREATE OR REPLACE FUNCTION public.protect_service_request_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
  v_wp03_ctx text := COALESCE(current_setting('app.wp03_rpc_context', true), '');
  v_financial_changed boolean := false;
  v_delivery_completion_changed boolean := false;
  v_hold_changed boolean := false;
  v_clean_location text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Conditional request location validation (WP03):
    -- Remote requests NEVER require a physical address/city and store absent location as NULL.
    -- On-site / hybrid (`in_person`, `both`) requests MUST provide a valid location (2..250 chars).
    v_clean_location := NULLIF(btrim(COALESCE(NEW.location, '')), '');

    IF NEW.delivery_type = 'remote' THEN
      NEW.location := v_clean_location;
    ELSIF NEW.delivery_type IN ('in_person', 'both') THEN
      IF v_clean_location IS NULL OR char_length(v_clean_location) < 2 OR char_length(v_clean_location) > 250 THEN
        RAISE EXCEPTION 'LOCATION_REQUIRED_FOR_ONSITE: A valid service location (2..250 characters) is required for in-person or hybrid requests.';
      END IF;
      NEW.location := v_clean_location;
    END IF;

    IF v_uid IS NOT NULL THEN
      NEW.agreed_amount := NULL;
      NEW.upfront_required_amount := 0;
      NEW.payment_timing := 'agreed_with_provider';
      NEW.payment_terms_note := NULL;
      NEW.agreement_status := 'not_set';
      NEW.agreement_version := 0;
      NEW.agreement_proposed_at := NULL;
      NEW.agreement_proposed_by := NULL;
      NEW.agreement_approved_at := NULL;
      NEW.agreement_approved_by := NULL;
      NEW.agreement_is_free := false;
      NEW.completed_at := NULL;
      NEW.completed_by := NULL;
      NEW.current_delivery_id := NULL;
      NEW.has_active_dispute := false;
      NEW.evidence_preservation_hold := false;
      NEW.active_dispute_id := NULL;
    END IF;
    RETURN NEW;
  END IF;

  -- Core immutable request columns
  IF NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.service_id IS DISTINCT FROM OLD.service_id
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.location IS DISTINCT FROM OLD.location
     OR NEW.delivery_type IS DISTINCT FROM OLD.delivery_type
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'IMMUTABLE_COLUMNS: Core service request details cannot be modified after submission.';
  END IF;

  v_financial_changed := (
    NEW.agreed_amount IS DISTINCT FROM OLD.agreed_amount
    OR NEW.agreed_currency IS DISTINCT FROM OLD.agreed_currency
    OR NEW.payment_timing IS DISTINCT FROM OLD.payment_timing
    OR NEW.payment_terms_note IS DISTINCT FROM OLD.payment_terms_note
    OR NEW.upfront_required_amount IS DISTINCT FROM OLD.upfront_required_amount
    OR NEW.agreement_status IS DISTINCT FROM OLD.agreement_status
    OR NEW.agreement_version IS DISTINCT FROM OLD.agreement_version
    OR NEW.agreement_proposed_at IS DISTINCT FROM OLD.agreement_proposed_at
    OR NEW.agreement_proposed_by IS DISTINCT FROM OLD.agreement_proposed_by
    OR NEW.agreement_approved_at IS DISTINCT FROM OLD.agreement_approved_at
    OR NEW.agreement_approved_by IS DISTINCT FROM OLD.agreement_approved_by
    OR NEW.agreement_is_free IS DISTINCT FROM OLD.agreement_is_free
  );

  v_delivery_completion_changed := (
    NEW.current_delivery_id IS DISTINCT FROM OLD.current_delivery_id
    OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
    OR NEW.completed_by IS DISTINCT FROM OLD.completed_by
  );

  v_hold_changed := (
    NEW.has_active_dispute IS DISTINCT FROM OLD.has_active_dispute
    OR NEW.evidence_preservation_hold IS DISTINCT FROM OLD.evidence_preservation_hold
    OR NEW.active_dispute_id IS DISTINCT FROM OLD.active_dispute_id
  );

  IF v_financial_changed AND v_uid IS NOT NULL THEN
    IF v_ctx NOT IN ('propose_agreement', 'approve_agreement') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Financial agreement fields can only be updated via authorized agreement RPCs.';
    END IF;
    IF OLD.agreement_status = 'approved' THEN
      RAISE EXCEPTION 'AGREEMENT_LOCKED: Approved financial agreements are permanently immutable.';
    END IF;
  END IF;

  IF v_delivery_completion_changed AND v_uid IS NOT NULL THEN
    IF v_ctx NOT IN ('submit_delivery', 'confirm_delivery')
       AND v_wp03_ctx <> 'resolve_dispute' THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Delivery and completion metadata can only be updated via authorized delivery or audited dispute RPCs.';
    END IF;
  END IF;

  IF v_hold_changed AND v_uid IS NOT NULL THEN
    IF v_wp03_ctx NOT IN ('open_dispute', 'resolve_dispute', 'set_evidence_hold') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Dispute and evidence-preservation hold flags can only be updated via authorized dispute RPCs.';
    END IF;
  END IF;

  -- Terminal completed orders cannot be mutated EXCEPT audited evidence-hold toggle
  IF OLD.status = 'completed' AND v_uid IS NOT NULL THEN
    IF NOT (
      v_wp03_ctx = 'set_evidence_hold'
      AND NEW.status = OLD.status
      AND NOT v_financial_changed
      AND NOT v_delivery_completion_changed
    ) THEN
      RAISE EXCEPTION 'COMPLETED_ORDER_LOCKED: Completed orders cannot be modified.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_service_request_columns() FROM PUBLIC, anon, authenticated;

-- 4.2 `validate_service_request_status_transition()`:
--   - Enforces valid active payment method before accepting paid `remote` requests.
--   - Blocks normal completion while an unresolved dispute blocks the transaction.
--   - Permits audited dispute resolution outcomes strictly under `app.wp03_rpc_context = 'resolve_dispute'`
--     with `requests:manage` (never unrestricted admin completion).
CREATE OR REPLACE FUNCTION public.validate_service_request_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
  v_wp03_ctx text := COALESCE(current_setting('app.wp03_rpc_context', true), '');
  v_is_customer boolean := false;
  v_is_provider boolean := false;
  v_is_admin_force_cancel boolean := false;
  v_is_system_auto_cancel boolean := false;
  v_is_audited_dispute_resolution boolean := false;
  v_service_price numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'INVALID_INITIAL_STATUS: New service requests must start in pending status.';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = NEW.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status IN ('completed', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'TERMINAL_STATUS_LOCKED: Cannot transition request out of terminal status %.', OLD.status;
  END IF;

  IF NEW.status = 'completed' AND OLD.status <> 'delivered' THEN
    RAISE EXCEPTION 'DIRECT_COMPLETION_FORBIDDEN: Orders cannot transition directly from % to completed without delivery and customer confirmation.', OLD.status;
  END IF;

  -- Trusted Admin Emergency Force Cancel (active non-terminal -> cancelled ONLY)
  v_is_admin_force_cancel := (
    NEW.status = 'cancelled'
    AND current_setting('app.admin_force_cancel_active', true) = 'true'
    AND v_actor_id IS NOT NULL
    AND public.has_admin_permission('requests:manage')
  );

  IF v_is_admin_force_cancel THEN
    RETURN NEW;
  END IF;

  -- Trusted Audited Dispute Resolution (strictly inside `admin_resolve_request_dispute`)
  v_is_audited_dispute_resolution := (
    v_wp03_ctx = 'resolve_dispute'
    AND v_actor_id IS NOT NULL
    AND public.has_admin_permission('requests:manage')
    AND (
      NEW.status = 'cancelled'
      OR (OLD.status = 'delivered' AND NEW.status = 'completed')
    )
  );

  IF v_is_audited_dispute_resolution THEN
    RETURN NEW;
  END IF;

  -- Trusted System Auto-Cancel (`pending` -> `cancelled` ONLY)
  v_is_system_auto_cancel := (
    v_actor_id IS NULL
    AND OLD.status = 'pending'
    AND NEW.status = 'cancelled'
    AND current_setting('app.request_auto_cancel_active', true) = 'true'
  );

  IF v_is_system_auto_cancel THEN
    RETURN NEW;
  END IF;

  IF v_actor_id IS NOT NULL THEN
    v_is_customer := (OLD.customer_id = v_actor_id);

    SELECT EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = OLD.provider_id
        AND pp.user_id = v_actor_id
    ) INTO v_is_provider;
  END IF;

  IF OLD.status = 'pending' THEN
    IF NEW.status IN ('accepted', 'rejected') THEN
      IF v_actor_id IS NOT NULL AND NOT v_is_provider THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can accept or reject a pending request.';
      END IF;

      -- WP03: Accepting a paid remote request requires at least one valid, active payment method
      IF NEW.status = 'accepted' AND NEW.delivery_type = 'remote' THEN
        SELECT s.price_amount
        INTO v_service_price
        FROM public.services s
        WHERE s.id = NEW.service_id;

        IF (v_service_price IS NULL OR v_service_price > 0)
           AND NOT public.provider_has_valid_active_payment_method(NEW.provider_id) THEN
          RAISE EXCEPTION 'REMOTE_PAYMENT_METHOD_REQUIRED: Provider must configure at least one valid active payment-receiving method before accepting a paid remote request.';
        END IF;
      END IF;
    ELSIF NEW.status = 'cancelled' THEN
      IF v_actor_id IS NOT NULL AND NOT v_is_customer THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the customer who submitted the request can cancel a pending request.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition from pending to %.', NEW.status;
    END IF;

  ELSIF OLD.status = 'accepted' THEN
    IF NEW.status = 'in_progress' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_provider OR v_ctx <> 'start_execution') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Starting execution requires the assigned provider and start_service_request_execution RPC.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition from accepted to %.', NEW.status;
    END IF;

  ELSIF OLD.status = 'in_progress' THEN
    IF NEW.status = 'delivered' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_provider OR v_ctx <> 'submit_delivery') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Submitting work delivery requires the assigned provider and submit_request_delivery RPC.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition from in_progress to %.', NEW.status;
    END IF;

  ELSIF OLD.status = 'delivered' THEN
    IF NEW.status = 'revision_requested' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_customer OR v_ctx <> 'request_revision') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Requesting delivery revisions requires the customer owner and request_delivery_revision RPC.';
      END IF;
    ELSIF NEW.status = 'completed' THEN
      IF OLD.has_active_dispute = true THEN
        RAISE EXCEPTION 'DISPUTE_HOLD_ACTIVE: Cannot complete an order while an unresolved dispute is active.';
      END IF;
      IF v_actor_id IS NOT NULL AND (NOT v_is_customer OR v_ctx <> 'confirm_delivery') THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the customer owner may confirm delivery receipt and complete the order via confirm_request_delivery_and_complete.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition from delivered to %.', NEW.status;
    END IF;

  ELSIF OLD.status = 'revision_requested' THEN
    IF NEW.status = 'in_progress' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_provider OR v_ctx <> 'start_execution') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Resuming work on revisions requires the assigned provider and start_service_request_execution RPC.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition from revision_requested to %.', NEW.status;
    END IF;

  ELSE
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Unsupported transition from % to %.', OLD.status, NEW.status;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_service_request_status_transition() FROM PUBLIC, anon, authenticated;

-- 4.3 Harden `validate_payment_receipt_lifecycle()` to verify staged object existence
--     in `storage.objects` (`payment-receipts`) and stamp `customer_transfer_confirmed_at`.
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

    IF v_uid IS NOT NULL THEN
      IF v_uid IS DISTINCT FROM v_req.customer_id OR NEW.uploaded_by IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'Only the customer who owns the service request may upload a transfer receipt.';
      END IF;
    END IF;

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

    -- WP03: Verify the uploaded receipt file actually exists in private `payment-receipts` storage
    IF v_uid IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1
        FROM storage.objects o
        WHERE o.bucket_id = 'payment-receipts'
          AND o.name = v_clean_path
      ) THEN
        RAISE EXCEPTION 'STAGED_RECEIPT_MISSING: Uploaded payment receipt file could not be verified in private storage.';
      END IF;
    END IF;

    IF NEW.status <> 'pending_review'
       OR NEW.reviewed_by IS NOT NULL
       OR NEW.reviewed_at IS NOT NULL
       OR NEW.rejection_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Newly uploaded receipts must start in pending_review status.';
    END IF;

    -- Record distinct customer transfer declaration timestamp
    NEW.customer_transfer_confirmed_at := COALESCE(NEW.customer_transfer_confirmed_at, timezone('utc', now()));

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
     OR NEW.customer_transfer_confirmed_at IS DISTINCT FROM OLD.customer_transfer_confirmed_at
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

-- 4.4 Update `record_service_request_status_history()` for audited dispute resolutions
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
  v_is_system_auto_cancel boolean := false;
  v_is_admin_force_cancel boolean := false;
  v_is_dispute_resolution boolean := false;
  v_auto_cancel_days_raw text;
  v_auto_cancel_days integer;
  v_admin_reason text;
  v_dispute_id_raw text := NULLIF(current_setting('app.wp03_dispute_id', true), '');
  v_dispute_note text := NULLIF(btrim(COALESCE(current_setting('app.wp03_dispute_resolution_note', true), '')), '');
  v_wp01_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
  v_wp03_ctx text := COALESCE(current_setting('app.wp03_rpc_context', true), '');
  v_delivery_ver text := NULLIF(current_setting('app.wp01_delivery_version', true), '');
  v_revision_reason text := NULLIF(btrim(COALESCE(current_setting('app.wp01_revision_reason', true), '')), '');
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

    v_is_system_auto_cancel := (
      v_actor_id IS NULL
      AND OLD.status = 'pending'
      AND NEW.status = 'cancelled'
      AND current_setting('app.request_auto_cancel_active', true) = 'true'
    );

    v_is_admin_force_cancel := (
      v_actor_id IS NOT NULL
      AND NEW.status = 'cancelled'
      AND current_setting('app.admin_force_cancel_active', true) = 'true'
      AND public.has_admin_permission('requests:manage')
    );

    v_is_dispute_resolution := (
      v_actor_id IS NOT NULL
      AND v_wp03_ctx = 'resolve_dispute'
      AND public.has_admin_permission('requests:manage')
    );

    IF v_is_system_auto_cancel THEN
      v_auto_cancel_days_raw := current_setting('app.request_auto_cancel_days', true);
      v_auto_cancel_days := CASE
        WHEN v_auto_cancel_days_raw ~ '^[0-9]+$' THEN v_auto_cancel_days_raw::integer
        ELSE public.get_request_auto_cancel_days()
      END;

      v_actor_id := NULL;
      v_actor_type := 'system';
      v_reason_code := 'auto_cancelled_unaccepted';
      v_reason := format(
        'Automatically cancelled by the system because the provider did not accept the request within %s.',
        CASE
          WHEN v_auto_cancel_days = 1 THEN '1 day'
          ELSE format('%s days', v_auto_cancel_days)
        END
      );
      v_metadata := jsonb_build_object(
        'expiration_days', v_auto_cancel_days,
        'policy_key', 'request_auto_cancel_days'
      );

    ELSIF v_is_admin_force_cancel THEN
      v_admin_reason := NULLIF(btrim(COALESCE(current_setting('app.admin_force_cancel_reason', true), '')), '');
      v_actor_type := 'admin';
      v_reason_code := 'admin_force_cancelled';
      v_reason := CASE WHEN v_admin_reason IS NOT NULL THEN left(v_admin_reason, 500) ELSE NULL END;
      v_metadata := jsonb_build_object(
        'intervention', 'admin_force_cancel',
        'previous_status', OLD.status,
        'admin_id', v_actor_id
      );

    ELSIF v_is_dispute_resolution THEN
      v_actor_type := 'admin';
      v_reason_code := CASE
        WHEN NEW.status = 'completed' THEN 'dispute_resolved_completed'
        ELSE 'dispute_resolved_cancelled'
      END;
      v_reason := CASE WHEN v_dispute_note IS NOT NULL THEN left(v_dispute_note, 2000) ELSE NULL END;
      v_metadata := jsonb_build_object(
        'intervention', 'dispute_resolution',
        'dispute_id', v_dispute_id_raw,
        'previous_status', OLD.status,
        'admin_id', v_actor_id
      );

    ELSE
      SELECT pp.user_id INTO v_provider_user_id
      FROM public.provider_profiles pp
      WHERE pp.id = NEW.provider_id;

      IF v_actor_id IS NULL THEN
        IF NEW.status IN ('accepted', 'rejected', 'in_progress', 'delivered') THEN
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

      IF v_wp01_ctx = 'submit_delivery' AND NEW.status = 'delivered' THEN
        v_reason_code := 'delivery_submitted';
        v_metadata := jsonb_build_object(
          'delivery_id', NEW.current_delivery_id,
          'version_number', CASE WHEN v_delivery_ver ~ '^[0-9]+$' THEN v_delivery_ver::integer ELSE NULL END
        );
      ELSIF v_wp01_ctx = 'request_revision' AND NEW.status = 'revision_requested' THEN
        v_reason_code := 'revision_requested';
        v_reason := CASE WHEN v_revision_reason IS NOT NULL THEN left(v_revision_reason, 2000) ELSE NULL END;
        v_metadata := jsonb_build_object(
          'delivery_id', NEW.current_delivery_id
        );
      ELSIF v_wp01_ctx = 'confirm_delivery' AND NEW.status = 'completed' THEN
        v_reason_code := 'customer_confirmed_delivery';
        v_metadata := jsonb_build_object(
          'delivery_id', NEW.current_delivery_id,
          'version_number', CASE WHEN v_delivery_ver ~ '^[0-9]+$' THEN v_delivery_ver::integer ELSE NULL END
        );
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

-- 4.5 Hold-Aware Ephemeral Chat Hard-Delete Trigger (WP03 Section 8):
--   - NEVER deletes temporary chat on `delivered` or while any unresolved dispute
--     OR authorized `evidence_preservation_hold` exists.
--   - Immediately hard-deletes temporary chat rows (`request_messages` and
--     `request_chat_read_states`) atomically when:
--       (a) order transitions to a terminal status (`completed`, `rejected`, `cancelled`)
--           with NO unresolved dispute and NO evidence-preservation hold, OR
--       (b) an evidence-preservation hold is explicitly lifted on an already-closed order
--           with NO remaining unresolved dispute.
--   - NEVER touches financial records, delivery evidence, status history, or disputes.
CREATE OR REPLACE FUNCTION public.purge_ephemeral_order_chat_on_close()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_has_blocking_dispute_or_hold boolean := false;
BEGIN
  IF NEW.status NOT IN ('completed', 'rejected', 'cancelled') THEN
    RETURN NEW;
  END IF;

  -- Check both fast flags on `service_requests` AND authoritative `request_disputes` rows
  IF COALESCE(NEW.has_active_dispute, false) = true
     OR COALESCE(NEW.evidence_preservation_hold, false) = true THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.request_disputes d
    WHERE d.request_id = NEW.id
      AND (
        d.status IN ('open', 'under_review')
        OR d.preserve_evidence_hold = true
      )
  ) INTO v_has_blocking_dispute_or_hold;

  IF v_has_blocking_dispute_or_hold THEN
    RETURN NEW;
  END IF;

  PERFORM set_config('app.wp02_chat_purge_active', 'true', true);

  DELETE FROM public.request_chat_read_states
  WHERE request_id = NEW.id;

  DELETE FROM public.request_messages
  WHERE request_id = NEW.id;

  UPDATE public.notifications
  SET is_read = true
  WHERE related_entity_id = NEW.id
    AND is_read = false
    AND type IN ('order_message_for_customer', 'order_message_for_provider');

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.purge_ephemeral_order_chat_on_close() IS
  'WP03 hold-aware atomic hard-delete trigger: permanently deletes temporary chat rows ONLY after transaction closure AND when no unresolved dispute or authorized evidence-preservation hold exists.';

REVOKE ALL ON FUNCTION public.purge_ephemeral_order_chat_on_close() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_service_requests_purge_ephemeral_chat ON public.service_requests;
CREATE TRIGGER trg_service_requests_purge_ephemeral_chat
  AFTER UPDATE OF status, has_active_dispute, evidence_preservation_hold
  ON public.service_requests
  FOR EACH ROW
  WHEN (
    NEW.status IN ('completed', 'rejected', 'cancelled')
    AND NEW.has_active_dispute = false
    AND NEW.evidence_preservation_hold = false
    AND (
      OLD.status IS DISTINCT FROM NEW.status
      OR OLD.has_active_dispute IS DISTINCT FROM NEW.has_active_dispute
      OR OLD.evidence_preservation_hold IS DISTINCT FROM NEW.evidence_preservation_hold
    )
  )
  EXECUTE FUNCTION public.purge_ephemeral_order_chat_on_close();

-- ============================================================================
-- 5. Update Existing Atomic Lifecycle RPCs (Remote Payment Gate + Dispute Gate)
-- ============================================================================

-- 5.1 `propose_request_financial_agreement`: require valid active payment method
--     when proposing a paid agreement on a remote request.
CREATE OR REPLACE FUNCTION public.propose_request_financial_agreement(
  p_request_id uuid,
  p_payment_timing text,
  p_agreed_amount numeric,
  p_agreed_currency text,
  p_upfront_required_amount numeric DEFAULT 0,
  p_payment_terms_note text DEFAULT NULL,
  p_is_free boolean DEFAULT false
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
  v_service_title_ar text;
  v_service_title_en text;
  v_customer_locale text := 'ar';
  v_clean_note text := NULLIF(btrim(COALESCE(p_payment_terms_note, '')), '');
  v_clean_currency text := upper(btrim(COALESCE(p_agreed_currency, 'YER')));
  v_clean_timing text := lower(btrim(COALESCE(p_payment_timing, '')));
  v_final_amount numeric(12, 2);
  v_final_upfront numeric(12, 2);
  v_final_is_free boolean := COALESCE(p_is_free, false);
  v_next_version integer;
  v_has_confirmed boolean := false;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_currency NOT IN ('YER', 'SAR', 'USD') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Unsupported currency code.';
  END IF;

  IF v_clean_timing NOT IN ('upfront_full', 'partial_deposit', 'upon_completion', 'free_service') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid payment_timing model. Use upfront_full, partial_deposit, upon_completion, or free_service.';
  END IF;

  IF v_clean_note IS NOT NULL AND char_length(v_clean_note) > 600 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: payment_terms_note cannot exceed 600 characters.';
  END IF;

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
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can propose financial agreement terms.';
  END IF;

  IF v_req.status NOT IN ('accepted', 'in_progress') THEN
    RAISE EXCEPTION 'REQUEST_NOT_ELIGIBLE: Financial agreement can only be proposed while the order is accepted (or legacy unapproved in_progress).';
  END IF;

  IF v_req.agreement_status = 'approved' THEN
    RAISE EXCEPTION 'AGREEMENT_ALREADY_APPROVED: Financial agreement is locked after customer approval.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.payment_receipts pr
    WHERE pr.request_id = p_request_id
      AND pr.status = 'confirmed'
  ) INTO v_has_confirmed;

  IF v_has_confirmed THEN
    RAISE EXCEPTION 'CONFIRMED_RECEIPT_EXISTS: Financial agreement cannot be modified after a transfer receipt has been confirmed.';
  END IF;

  IF v_clean_timing = 'free_service' THEN
    IF v_final_is_free IS NOT TRUE THEN
      RAISE EXCEPTION 'FREE_SERVICE_EXPLICIT_FLAG_REQUIRED: Free service agreements require explicit agreement confirmation.';
    END IF;
    v_final_amount := 0::numeric(12, 2);
    v_final_upfront := 0::numeric(12, 2);
  ELSE
    IF v_final_is_free = true THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Paid payment models cannot set is_free = true.';
    END IF;
    IF p_agreed_amount IS NULL OR p_agreed_amount <= 0 OR p_agreed_amount > 999999999 THEN
      RAISE EXCEPTION 'AGREED_AMOUNT_REQUIRED: A valid positive agreed amount is required.';
    END IF;

    -- WP03: Paid remote transactions require at least one valid active payment-receiving method
    IF v_req.delivery_type = 'remote'
       AND NOT public.provider_has_valid_active_payment_method(v_req.provider_id) THEN
      RAISE EXCEPTION 'REMOTE_PAYMENT_METHOD_REQUIRED: Provider must configure at least one valid active payment-receiving method for paid remote transactions.';
    END IF;

    v_final_amount := ROUND(p_agreed_amount, 2);

    IF v_clean_timing = 'upfront_full' THEN
      v_final_upfront := v_final_amount;
    ELSIF v_clean_timing = 'partial_deposit' THEN
      IF p_upfront_required_amount IS NULL
         OR ROUND(p_upfront_required_amount, 2) <= 0
         OR ROUND(p_upfront_required_amount, 2) >= v_final_amount THEN
        RAISE EXCEPTION 'INVALID_DEPOSIT_AMOUNT: Partial deposit must be greater than 0 and strictly less than the total agreed amount.';
      END IF;
      v_final_upfront := ROUND(p_upfront_required_amount, 2);
    ELSIF v_clean_timing = 'upon_completion' THEN
      v_final_upfront := 0::numeric(12, 2);
    END IF;
  END IF;

  v_next_version := COALESCE(v_req.agreement_version, 0) + 1;

  PERFORM set_config('app.wp01_rpc_context', 'propose_agreement', true);

  UPDATE public.service_requests
  SET
    agreed_amount = v_final_amount,
    agreed_currency = v_clean_currency,
    payment_timing = v_clean_timing,
    upfront_required_amount = v_final_upfront,
    payment_terms_note = v_clean_note,
    agreement_is_free = v_final_is_free,
    agreement_status = 'proposed',
    agreement_version = v_next_version,
    agreement_proposed_at = timezone('utc', now()),
    agreement_proposed_by = v_uid,
    agreement_approved_at = NULL,
    agreement_approved_by = NULL
  WHERE id = v_req.id;

  SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = v_req.service_id;

  SELECT COALESCE(p.preferred_locale, 'ar')
  INTO v_customer_locale
  FROM public.profiles p
  WHERE p.id = v_req.customer_id;

  INSERT INTO public.notifications (
    recipient_id, type, title, message, related_entity_id, is_read
  ) VALUES (
    v_req.customer_id,
    'payment_terms_updated',
    CASE
      WHEN v_customer_locale = 'en' THEN 'Financial agreement proposed for your approval'
      ELSE 'تم اقتراح الاتفاق المالي بانتظار موافقتك'
    END,
    left(
      CASE
        WHEN v_customer_locale = 'en' THEN format(
          'The provider proposed financial terms for "%s" (%s %s). Review and approve the agreement before payment or execution.',
          COALESCE(v_service_title_en, v_service_title_ar, 'Service'),
          v_final_amount,
          v_clean_currency
        )
        ELSE format(
          'اقترح مقدم الخدمة شروط الاتفاق المالي لخدمة "%s" (%s %s). يرجى مراجعتها والموافقة عليها قبل التحويل أو بدء التنفيذ.',
          COALESCE(v_service_title_ar, v_service_title_en, 'خدمة'),
          v_final_amount,
          v_clean_currency
        )
      END,
      1000
    ),
    v_req.id,
    false
  );

  RETURN public.compute_request_payment_gate(v_req.id);
END;
$$;

REVOKE ALL ON FUNCTION public.propose_request_financial_agreement(uuid, text, numeric, text, numeric, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.propose_request_financial_agreement(uuid, text, numeric, text, numeric, text, boolean) TO authenticated;

-- 5.2 `confirm_request_delivery_and_complete`: atomically enforce NO unresolved dispute hold
CREATE OR REPLACE FUNCTION public.confirm_request_delivery_and_complete(
  p_request_id uuid,
  p_expected_delivery_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_req public.service_requests%ROWTYPE;
  v_delivery public.request_deliveries%ROWTYPE;
  v_gate jsonb;
  v_completed_at timestamptz := timezone('utc', now());
  v_has_open_dispute boolean := false;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL OR p_expected_delivery_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id and expected_delivery_id are required.';
  END IF;

  -- Lock parent service_requests FIRST (serializes double-click, dispute open & receipt confirm)
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  IF v_req.customer_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the customer owner can confirm delivery receipt and complete this order.';
  END IF;

  IF v_req.status = 'completed' THEN
    RAISE EXCEPTION 'ALREADY_COMPLETED: This order has already been completed.';
  END IF;

  IF v_req.status <> 'delivered' THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Order must be in delivered status before customer receipt confirmation.';
  END IF;

  -- WP03: Block completion while any unresolved dispute blocks the transaction
  SELECT EXISTS (
    SELECT 1
    FROM public.request_disputes d
    WHERE d.request_id = v_req.id
      AND d.status IN ('open', 'under_review')
  ) INTO v_has_open_dispute;

  IF COALESCE(v_req.has_active_dispute, false) = true OR v_has_open_dispute THEN
    RAISE EXCEPTION 'DISPUTE_HOLD_ACTIVE: Cannot complete this order while an unresolved administrative dispute is open.';
  END IF;

  IF v_req.current_delivery_id IS NULL OR v_req.current_delivery_id IS DISTINCT FROM p_expected_delivery_id THEN
    RAISE EXCEPTION 'STALE_DELIVERY_VERSION: A newer delivery version exists. Please refresh and review the latest delivery.';
  END IF;

  SELECT *
  INTO v_delivery
  FROM public.request_deliveries
  WHERE id = p_expected_delivery_id
    AND request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DELIVERY_NOT_FOUND: Valid delivery submission was not found.';
  END IF;

  IF v_delivery.review_status <> 'pending_review' THEN
    RAISE EXCEPTION 'DELIVERY_NOT_PENDING_REVIEW: This delivery has already been reviewed or has a pending revision.';
  END IF;

  v_gate := public.compute_request_payment_gate(v_req.id);

  IF COALESCE((v_gate->>'can_complete_order')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'PAYMENT_GATE_BLOCKED:%', COALESCE(v_gate->>'complete_block_reason', 'full_payment_required');
  END IF;

  PERFORM set_config('app.wp01_rpc_context', 'confirm_delivery', true);
  PERFORM set_config('app.wp01_delivery_version', v_delivery.version_number::text, true);

  UPDATE public.request_deliveries
  SET
    review_status = 'accepted',
    reviewed_by = v_uid,
    reviewed_at = v_completed_at
  WHERE id = v_delivery.id;

  UPDATE public.service_requests
  SET
    status = 'completed',
    completed_at = v_completed_at,
    completed_by = v_uid
  WHERE id = v_req.id
    AND status = 'delivered';

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'delivery_id', v_delivery.id,
    'version_number', v_delivery.version_number,
    'status', 'completed',
    'completed_at', v_completed_at,
    'payment_gate', v_gate
  );
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_request_delivery_and_complete(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_request_delivery_and_complete(uuid, uuid) TO authenticated;

-- ============================================================================
-- 6. New Atomic Dispute & Evidence-Hold RPCs
--    Lock order: `service_requests` FOR UPDATE FIRST, then `request_disputes`.
-- ============================================================================

-- 6.1 Participant opens a dispute / requests administrative assistance
CREATE OR REPLACE FUNCTION public.open_request_dispute(
  p_request_id uuid,
  p_reason_category text,
  p_summary text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_category text := lower(btrim(COALESCE(p_reason_category, '')));
  v_clean_summary text := NULLIF(btrim(COALESCE(p_summary, '')), '');
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_actor_role text;
  v_counterparty_id uuid;
  v_counterparty_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
  v_dispute_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_category NOT IN ('delivery_quality', 'non_delivery', 'payment_disagreement', 'unresponsive_party', 'other') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid dispute reason category.';
  END IF;

  IF v_clean_summary IS NULL OR char_length(v_clean_summary) < 10 OR char_length(v_clean_summary) > 2000 THEN
    RAISE EXCEPTION 'DISPUTE_SUMMARY_REQUIRED: Please explain the issue clearly (10..2000 characters).';
  END IF;

  -- Lock parent service_requests row FIRST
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

  IF v_uid = v_req.customer_id THEN
    v_actor_role := 'customer';
    v_counterparty_id := v_provider_user_id;
  ELSIF v_provider_user_id IS NOT NULL AND v_uid = v_provider_user_id THEN
    v_actor_role := 'provider';
    v_counterparty_id := v_req.customer_id;
  ELSE
    RAISE EXCEPTION 'FORBIDDEN: Only the customer or assigned provider of this request can request administrative assistance.';
  END IF;

  IF v_req.status NOT IN ('accepted', 'in_progress', 'delivered', 'revision_requested') THEN
    RAISE EXCEPTION 'REQUEST_NOT_ELIGIBLE: Administrative assistance disputes can only be opened on active post-acceptance orders.';
  END IF;

  IF COALESCE(v_req.has_active_dispute, false) = true
     OR EXISTS (
       SELECT 1
       FROM public.request_disputes d
       WHERE d.request_id = v_req.id
         AND d.status IN ('open', 'under_review')
     ) THEN
    RAISE EXCEPTION 'DISPUTE_ALREADY_OPEN: An active administrative dispute already exists for this request.';
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'open_dispute', true);

  INSERT INTO public.request_disputes (
    request_id,
    opened_by,
    opened_by_role,
    reason_category,
    summary,
    status,
    preserve_evidence_hold
  ) VALUES (
    v_req.id,
    v_uid,
    v_actor_role,
    v_clean_category,
    v_clean_summary,
    'open',
    true
  )
  RETURNING id INTO v_dispute_id;

  UPDATE public.service_requests
  SET
    has_active_dispute = true,
    evidence_preservation_hold = true,
    active_dispute_id = v_dispute_id
  WHERE id = v_req.id;

  -- Notify counterparty without leaking private chat text
  IF v_counterparty_id IS NOT NULL AND v_counterparty_id <> v_uid THEN
    SELECT COALESCE(p.preferred_locale, 'ar')
    INTO v_counterparty_locale
    FROM public.profiles p
    WHERE p.id = v_counterparty_id;

    SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
    INTO v_service_title_ar, v_service_title_en
    FROM public.services s
    WHERE s.id = v_req.service_id;

    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_counterparty_id,
      CASE
        WHEN v_actor_role = 'customer' THEN 'dispute_opened_for_provider'
        ELSE 'dispute_opened_for_customer'
      END,
      CASE
        WHEN v_counterparty_locale = 'en' THEN 'Administrative review requested on order'
        ELSE 'تم فتح طلب مساعدة إدارية على الطلب'
      END,
      left(
        CASE
          WHEN v_counterparty_locale = 'en' THEN format(
            'Administrative assistance was requested for "%s". Order completion is paused and transaction evidence is preserved pending review.',
            COALESCE(v_service_title_en, v_service_title_ar, 'Service')
          )
          ELSE format(
            'تم فتح طلب مساعدة إدارية على طلب خدمة "%s". تم تعليق إكمال الطلب مؤقتاً وحفظ كافة الأدلة لحين مراجعة الإدارة.',
            COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
          )
        END,
        1000
      ),
      v_req.id,
      false
    );
  END IF;

  RETURN jsonb_build_object(
    'dispute_id', v_dispute_id,
    'request_id', v_req.id,
    'status', 'open',
    'has_active_dispute', true,
    'evidence_preservation_hold', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.open_request_dispute(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_request_dispute(uuid, text, text) TO authenticated;

-- 6.2 Audited Administrative Dispute Resolution (NO unrestricted order completion!)
CREATE OR REPLACE FUNCTION public.admin_resolve_request_dispute(
  p_dispute_id uuid,
  p_resolution_outcome text,
  p_resolution_note text,
  p_keep_evidence_hold boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_outcome text := lower(btrim(COALESCE(p_resolution_outcome, '')));
  v_clean_note text := NULLIF(btrim(COALESCE(p_resolution_note, '')), '');
  v_keep_hold boolean := COALESCE(p_keep_evidence_hold, false);
  v_target_request_id uuid;
  v_req public.service_requests%ROWTYPE;
  v_dispute public.request_disputes%ROWTYPE;
  v_delivery public.request_deliveries%ROWTYPE;
  v_provider_user_id uuid;
  v_gate jsonb;
  v_next_dispute_status text;
  v_next_order_status text;
  v_now timestamptz := timezone('utc', now());
  v_audit_id uuid;
  v_customer_locale text := 'ar';
  v_provider_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('requests:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: requests:manage permission required.';
  END IF;

  IF p_dispute_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: dispute_id is required.';
  END IF;

  IF v_outcome NOT IN ('resume_normal_workflow', 'admin_cancel_order', 'exceptional_complete_order', 'dismiss_dispute') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid dispute resolution outcome.';
  END IF;

  IF v_clean_note IS NULL OR char_length(v_clean_note) < 10 OR char_length(v_clean_note) > 2000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: A documented administrative resolution note (10..2000 characters) is required.';
  END IF;

  SELECT d.request_id
  INTO v_target_request_id
  FROM public.request_disputes d
  WHERE d.id = p_dispute_id;

  IF v_target_request_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute record was not found.';
  END IF;

  -- Lock parent `service_requests` FIRST, then `request_disputes` SECOND
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = v_target_request_id
  FOR UPDATE;

  SELECT *
  INTO v_dispute
  FROM public.request_disputes
  WHERE id = p_dispute_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute record was not found.';
  END IF;

  IF v_dispute.status NOT IN ('open', 'under_review') THEN
    RAISE EXCEPTION 'DISPUTE_ALREADY_RESOLVED: This dispute has already been resolved.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  -- Conflict-of-interest safeguard: an admin who is customer/provider on the order cannot resolve its dispute
  IF v_admin_id = v_req.customer_id
     OR (v_provider_user_id IS NOT NULL AND v_admin_id = v_provider_user_id) THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: An administrator cannot resolve a dispute on their own transaction.';
  END IF;

  v_next_order_status := v_req.status;

  IF v_outcome = 'resume_normal_workflow' THEN
    v_next_dispute_status := 'resolved_resume';
  ELSIF v_outcome = 'dismiss_dispute' THEN
    v_next_dispute_status := 'dismissed';
  ELSIF v_outcome = 'admin_cancel_order' THEN
    IF v_req.status IN ('completed', 'rejected', 'cancelled') THEN
      RAISE EXCEPTION 'TERMINAL_STATUS_FORBIDDEN:%', v_req.status;
    END IF;
    v_next_dispute_status := 'resolved_cancelled';
    v_next_order_status := 'cancelled';
  ELSIF v_outcome = 'exceptional_complete_order' THEN
    -- Strictly guarded exceptional completion ONLY inside an active dispute:
    -- Requires `delivered` status + valid latest delivery + full payment gate satisfied.
    IF v_req.status <> 'delivered' THEN
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Exceptional dispute completion is only permitted when valid delivery evidence has been submitted (delivered status).';
    END IF;
    IF v_req.current_delivery_id IS NULL THEN
      RAISE EXCEPTION 'DELIVERY_NOT_FOUND: Valid delivery evidence is required before exceptional dispute completion.';
    END IF;

    SELECT *
    INTO v_delivery
    FROM public.request_deliveries
    WHERE id = v_req.current_delivery_id
      AND request_id = v_req.id
    FOR UPDATE;

    IF NOT FOUND OR v_delivery.review_status <> 'pending_review' THEN
      RAISE EXCEPTION 'DELIVERY_NOT_PENDING_REVIEW: Latest delivery must be valid and pending review.';
    END IF;

    v_gate := public.compute_request_payment_gate(v_req.id);
    IF COALESCE((v_gate->>'can_complete_order')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'PAYMENT_GATE_BLOCKED:%', COALESCE(v_gate->>'complete_block_reason', 'full_payment_required');
    END IF;

    v_next_dispute_status := 'resolved_completed';
    v_next_order_status := 'completed';
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'resolve_dispute', true);
  PERFORM set_config('app.wp03_dispute_id', v_dispute.id::text, true);
  PERFORM set_config('app.wp03_dispute_resolution_note', left(v_clean_note, 1800), true);

  UPDATE public.request_disputes
  SET
    status = v_next_dispute_status,
    preserve_evidence_hold = v_keep_hold,
    resolution_outcome = v_outcome,
    resolution_note = v_clean_note,
    resolved_by = v_admin_id,
    resolved_at = v_now
  WHERE id = v_dispute.id;

  IF v_outcome = 'exceptional_complete_order' THEN
    PERFORM set_config('app.wp01_rpc_context', 'confirm_delivery', true);
    UPDATE public.request_deliveries
    SET
      review_status = 'accepted',
      reviewed_by = v_admin_id,
      reviewed_at = v_now
    WHERE id = v_delivery.id;
    PERFORM set_config('app.wp01_rpc_context', '', true);

    UPDATE public.service_requests
    SET
      status = 'completed',
      completed_at = v_now,
      completed_by = v_admin_id,
      has_active_dispute = false,
      evidence_preservation_hold = v_keep_hold,
      active_dispute_id = NULL
    WHERE id = v_req.id;
  ELSIF v_outcome = 'admin_cancel_order' THEN
    UPDATE public.service_requests
    SET
      status = 'cancelled',
      has_active_dispute = false,
      evidence_preservation_hold = v_keep_hold,
      active_dispute_id = NULL
    WHERE id = v_req.id;
  ELSE
    UPDATE public.service_requests
    SET
      has_active_dispute = false,
      evidence_preservation_hold = v_keep_hold,
      active_dispute_id = NULL
    WHERE id = v_req.id;
  END IF;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service_request',
    v_req.id::text,
    'resolve_request_dispute',
    jsonb_build_object(
      'dispute_id', v_dispute.id,
      'previous_dispute_status', v_dispute.status,
      'previous_order_status', v_req.status,
      'previous_evidence_hold', v_req.evidence_preservation_hold
    ),
    jsonb_build_object(
      'dispute_id', v_dispute.id,
      'new_dispute_status', v_next_dispute_status,
      'resolution_outcome', v_outcome,
      'new_order_status', v_next_order_status,
      'evidence_preservation_hold', v_keep_hold
    ),
    v_clean_note
  );

  -- Notify both customer and provider about the audited dispute resolution
  SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = v_req.service_id;

  SELECT COALESCE(p.preferred_locale, 'ar')
  INTO v_customer_locale
  FROM public.profiles p
  WHERE p.id = v_req.customer_id;

  INSERT INTO public.notifications (
    recipient_id, type, title, message, related_entity_id, is_read
  ) VALUES (
    v_req.customer_id,
    'dispute_resolved_for_customer',
    CASE
      WHEN v_customer_locale = 'en' THEN 'Administrative dispute review completed'
      ELSE 'تم حسم طلب المساعدة الإدارية'
    END,
    left(
      CASE
        WHEN v_customer_locale = 'en' THEN format(
          'Administration resolved the dispute on "%s". Note: %s',
          COALESCE(v_service_title_en, v_service_title_ar, 'Service'),
          v_clean_note
        )
        ELSE format(
          'حسمت إدارة المنصة طلب المساعدة الإدارية على خدمة "%s". ملاحظة القرار: %s',
          COALESCE(v_service_title_ar, v_service_title_en, 'خدمة'),
          v_clean_note
        )
      END,
      1000
    ),
    v_req.id,
    false
  );

  IF v_provider_user_id IS NOT NULL AND v_provider_user_id <> v_req.customer_id THEN
    SELECT COALESCE(p.preferred_locale, 'ar')
    INTO v_provider_locale
    FROM public.profiles p
    WHERE p.id = v_provider_user_id;

    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_provider_user_id,
      'dispute_resolved_for_provider',
      CASE
        WHEN v_provider_locale = 'en' THEN 'Administrative dispute review completed'
        ELSE 'تم حسم طلب المساعدة الإدارية'
      END,
      left(
        CASE
          WHEN v_provider_locale = 'en' THEN format(
            'Administration resolved the dispute on "%s". Note: %s',
            COALESCE(v_service_title_en, v_service_title_ar, 'Service'),
            v_clean_note
          )
          ELSE format(
            'حسمت إدارة المنصة طلب المساعدة الإدارية على خدمة "%s". ملاحظة القرار: %s',
            COALESCE(v_service_title_ar, v_service_title_en, 'خدمة'),
            v_clean_note
          )
        END,
        1000
      ),
      v_req.id,
      false
    );
  END IF;

  RETURN jsonb_build_object(
    'dispute_id', v_dispute.id,
    'request_id', v_req.id,
    'dispute_status', v_next_dispute_status,
    'resolution_outcome', v_outcome,
    'order_status', v_next_order_status,
    'evidence_preservation_hold', v_keep_hold,
    'audit_log_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_resolve_request_dispute(uuid, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_resolve_request_dispute(uuid, text, text, boolean) TO authenticated;

-- 6.3 Audited Evidence-Preservation Hold Toggle
--     Lifting a hold on an already-closed order automatically triggers the
--     atomic hard-delete of preserved temporary chat messages!
CREATE OR REPLACE FUNCTION public.admin_set_request_evidence_hold(
  p_request_id uuid,
  p_hold boolean,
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
  v_next_hold boolean := COALESCE(p_hold, false);
  v_req public.service_requests%ROWTYPE;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('requests:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: requests:manage permission required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 10 OR char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: A documented reason (10..1000 characters) is required.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  IF v_next_hold = false
     AND (
       COALESCE(v_req.has_active_dispute, false) = true
       OR EXISTS (
         SELECT 1
         FROM public.request_disputes d
         WHERE d.request_id = v_req.id
           AND d.status IN ('open', 'under_review')
       )
     ) THEN
    RAISE EXCEPTION 'ACTIVE_DISPUTE_REQUIRES_HOLD: Evidence preservation hold cannot be lifted while an unresolved dispute is still open.';
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'set_evidence_hold', true);

  IF v_next_hold = false THEN
    UPDATE public.request_disputes
    SET preserve_evidence_hold = false
    WHERE request_id = v_req.id
      AND status NOT IN ('open', 'under_review')
      AND preserve_evidence_hold = true;
  END IF;

  UPDATE public.service_requests
  SET evidence_preservation_hold = v_next_hold
  WHERE id = v_req.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service_request',
    v_req.id::text,
    CASE WHEN v_next_hold THEN 'enable_evidence_hold' ELSE 'lift_evidence_hold' END,
    jsonb_build_object('evidence_preservation_hold', v_req.evidence_preservation_hold),
    jsonb_build_object('evidence_preservation_hold', v_next_hold),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'evidence_preservation_hold', v_next_hold,
    'audit_log_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_request_evidence_hold(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_request_evidence_hold(uuid, boolean, text) TO authenticated;

-- ============================================================================
-- 7. Update Admin Oversight RPCs with Holds, Disputes & Customer Confirmation
--    (Preserves exact function signatures for 100% backward compatibility)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_list_service_requests(
  p_search text DEFAULT NULL,
  p_status text DEFAULT 'all',
  p_expiry_state text DEFAULT 'all',
  p_customer_id uuid DEFAULT NULL,
  p_provider_id uuid DEFAULT NULL,
  p_date_from timestamptz DEFAULT NULL,
  p_date_to timestamptz DEFAULT NULL,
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
  v_expiry text := lower(btrim(COALESCE(p_expiry_state, 'all')));
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
  v_offset integer := GREATEST(0, COALESCE(p_offset, 0));
  v_auto_cancel_days integer := public.get_request_auto_cancel_days();
  v_warning_hours integer;
  v_now timestamptz := timezone('utc', now());
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
  v_stats jsonb;
  v_customers jsonb := '[]'::jsonb;
  v_providers jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_read_admin_requests() THEN
    RAISE EXCEPTION 'FORBIDDEN: requests:read permission required.';
  END IF;

  IF v_status NOT IN ('all', 'pending', 'accepted', 'in_progress', 'delivered', 'revision_requested', 'completed', 'rejected', 'cancelled') THEN
    v_status := 'all';
  END IF;

  IF v_expiry NOT IN ('all', 'overdue', 'expiring_soon') THEN
    v_expiry := 'all';
  END IF;

  v_warning_hours := LEAST(72, GREATEST(24, (v_auto_cancel_days * 24) / 4));

  SELECT jsonb_build_object(
    'total', count(*)::bigint,
    'pending', count(*) FILTER (WHERE sr.status = 'pending')::bigint,
    'accepted', count(*) FILTER (WHERE sr.status = 'accepted')::bigint,
    'in_progress', count(*) FILTER (WHERE sr.status = 'in_progress')::bigint,
    'delivered', count(*) FILTER (WHERE sr.status = 'delivered')::bigint,
    'revision_requested', count(*) FILTER (WHERE sr.status = 'revision_requested')::bigint,
    'completed', count(*) FILTER (WHERE sr.status = 'completed')::bigint,
    'rejected', count(*) FILTER (WHERE sr.status IN ('rejected', 'declined'))::bigint,
    'cancelled', count(*) FILTER (WHERE sr.status = 'cancelled')::bigint,
    'active_disputes', count(*) FILTER (WHERE COALESCE(sr.has_active_dispute, false) = true)::bigint,
    'evidence_holds', count(*) FILTER (WHERE COALESCE(sr.evidence_preservation_hold, false) = true)::bigint,
    'overdue_pending', count(*) FILTER (
      WHERE sr.status = 'pending'
        AND (sr.created_at + make_interval(days => v_auto_cancel_days)) <= v_now
    )::bigint,
    'expiring_soon_pending', count(*) FILTER (
      WHERE sr.status = 'pending'
        AND (sr.created_at + make_interval(days => v_auto_cancel_days)) > v_now
        AND (sr.created_at + make_interval(days => v_auto_cancel_days)) <= (v_now + make_interval(hours => v_warning_hours))
    )::bigint
  )
  INTO v_stats
  FROM public.service_requests sr;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('id', p.id, 'full_name', p.full_name, 'email', p.email)
      ORDER BY p.full_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_customers
  FROM public.profiles p
  WHERE EXISTS (SELECT 1 FROM public.service_requests sr WHERE sr.customer_id = p.id);

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('id', pp.id, 'display_name', pp.display_name)
      ORDER BY pp.display_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_providers
  FROM public.provider_profiles pp
  WHERE EXISTS (SELECT 1 FROM public.service_requests sr WHERE sr.provider_id = pp.id);

  WITH receipt_agg AS (
    SELECT
      pr.request_id,
      count(*)::integer AS receipts_count,
      count(*) FILTER (WHERE pr.status = 'pending_review')::integer AS pending_receipts_count,
      count(*) FILTER (WHERE pr.status = 'confirmed')::integer AS confirmed_receipts_count,
      (ARRAY_AGG(pr.status ORDER BY pr.created_at DESC))[1] AS latest_receipt_status
    FROM public.payment_receipts pr
    GROUP BY pr.request_id
  ),
  delivery_agg AS (
    SELECT
      rd.request_id,
      count(*)::integer AS deliveries_count
    FROM public.request_deliveries rd
    GROUP BY rd.request_id
  ),
  dispute_agg AS (
    SELECT
      d.request_id,
      count(*)::integer AS disputes_count
    FROM public.request_disputes d
    GROUP BY d.request_id
  ),
  base AS (
    SELECT
      sr.id,
      sr.status,
      sr.delivery_type,
      sr.location,
      sr.description,
      sr.agreed_amount,
      sr.agreed_currency,
      sr.payment_timing,
      sr.agreement_status,
      COALESCE(sr.has_active_dispute, false) AS has_active_dispute,
      COALESCE(sr.evidence_preservation_hold, false) AS evidence_preservation_hold,
      sr.created_at,
      sr.updated_at,
      cp.id AS customer_id,
      cp.full_name AS customer_name,
      cp.email AS customer_email,
      cp.avatar_url AS customer_avatar_url,
      COALESCE(cp.account_status, 'active') AS customer_account_status,
      pp.id AS provider_id,
      pp.user_id AS provider_user_id,
      pp.display_name AS provider_name,
      pp.slug AS provider_slug,
      pp.verification_status::text AS provider_verification_status,
      ppr.avatar_url AS provider_avatar_url,
      s.id AS service_id,
      s.slug AS service_slug,
      s.title_ar AS service_title_ar,
      s.title_en AS service_title_en,
      COALESCE(ra.receipts_count, 0) AS receipts_count,
      COALESCE(ra.pending_receipts_count, 0) AS pending_receipts_count,
      COALESCE(ra.confirmed_receipts_count, 0) AS confirmed_receipts_count,
      COALESCE(da.deliveries_count, 0) AS deliveries_count,
      COALESCE(dpa.disputes_count, 0) AS disputes_count,
      CASE
        WHEN COALESCE(ra.receipts_count, 0) = 0 THEN 'not_uploaded'
        WHEN COALESCE(ra.pending_receipts_count, 0) > 0 THEN 'pending_review'
        WHEN ra.latest_receipt_status = 'rejected' THEN 'rejected'
        WHEN COALESCE(ra.confirmed_receipts_count, 0) > 0 THEN 'confirmed'
        ELSE 'rejected'
      END AS payment_status,
      CASE
        WHEN sr.status = 'pending' THEN (sr.created_at + make_interval(days => v_auto_cancel_days))
        ELSE NULL
      END AS auto_cancel_at,
      CASE
        WHEN sr.status <> 'pending' THEN 'none'
        WHEN (sr.created_at + make_interval(days => v_auto_cancel_days)) <= v_now THEN 'overdue'
        WHEN (sr.created_at + make_interval(days => v_auto_cancel_days)) <= (v_now + make_interval(hours => v_warning_hours)) THEN 'expiring_soon'
        ELSE 'within_window'
      END AS expiry_state,
      (sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')) AS can_force_cancel
    FROM public.service_requests sr
    INNER JOIN public.profiles cp ON cp.id = sr.customer_id
    INNER JOIN public.provider_profiles pp ON pp.id = sr.provider_id
    INNER JOIN public.profiles ppr ON ppr.id = pp.user_id
    INNER JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN receipt_agg ra ON ra.request_id = sr.id
    LEFT JOIN delivery_agg da ON da.request_id = sr.id
    LEFT JOIN dispute_agg dpa ON dpa.request_id = sr.id
  ),
  filtered AS (
    SELECT b.*, count(*) OVER() AS full_count
    FROM base b
    WHERE
      (
        v_status = 'all'
        OR (v_status = 'rejected' AND b.status IN ('rejected', 'declined'))
        OR b.status = v_status
      )
      AND (v_expiry = 'all' OR b.expiry_state = v_expiry)
      AND (p_customer_id IS NULL OR b.customer_id = p_customer_id)
      AND (p_provider_id IS NULL OR b.provider_id = p_provider_id)
      AND (p_date_from IS NULL OR b.created_at >= p_date_from)
      AND (p_date_to IS NULL OR b.created_at <= p_date_to)
      AND (
        v_search IS NULL
        OR b.id::text ILIKE '%' || v_search || '%'
        OR b.customer_name ILIKE '%' || v_search || '%'
        OR COALESCE(b.customer_email, '') ILIKE '%' || v_search || '%'
        OR b.provider_name ILIKE '%' || v_search || '%'
        OR b.service_title_ar ILIKE '%' || v_search || '%'
        OR COALESCE(b.service_title_en, '') ILIKE '%' || v_search || '%'
        OR COALESCE(b.location, '') ILIKE '%' || v_search || '%'
        OR b.description ILIKE '%' || v_search || '%'
      )
    ORDER BY
      CASE WHEN b.has_active_dispute THEN 0 ELSE 1 END ASC,
      CASE b.expiry_state
        WHEN 'overdue' THEN 0
        WHEN 'expiring_soon' THEN 1
        ELSE 2
      END ASC,
      b.created_at DESC,
      b.id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(MAX(f.full_count), 0),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', f.id,
          'status', CASE WHEN f.status = 'declined' THEN 'rejected' ELSE f.status END,
          'delivery_type', f.delivery_type,
          'location', f.location,
          'description', left(f.description, 220),
          'agreed_amount', f.agreed_amount,
          'agreed_currency', f.agreed_currency,
          'payment_timing', f.payment_timing,
          'agreement_status', f.agreement_status,
          'payment_status', f.payment_status,
          'receipts_count', f.receipts_count,
          'pending_receipts_count', f.pending_receipts_count,
          'deliveries_count', f.deliveries_count,
          'disputes_count', f.disputes_count,
          'has_active_dispute', f.has_active_dispute,
          'evidence_preservation_hold', f.evidence_preservation_hold,
          'created_at', f.created_at,
          'updated_at', f.updated_at,
          'auto_cancel_at', f.auto_cancel_at,
          'expiry_state', f.expiry_state,
          'can_force_cancel', f.can_force_cancel,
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
            'display_name', f.provider_name,
            'slug', f.provider_slug,
            'verification_status', f.provider_verification_status,
            'avatar_url', f.provider_avatar_url
          ),
          'service', jsonb_build_object(
            'id', f.service_id,
            'slug', f.service_slug,
            'title_ar', f.service_title_ar,
            'title_en', f.service_title_en
          )
        )
        ORDER BY
          CASE WHEN f.has_active_dispute THEN 0 ELSE 1 END ASC,
          CASE f.expiry_state
            WHEN 'overdue' THEN 0
            WHEN 'expiring_soon' THEN 1
            ELSE 2
          END ASC,
          f.created_at DESC,
          f.id DESC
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
    'auto_cancel_days', v_auto_cancel_days,
    'warning_hours', v_warning_hours,
    'stats', COALESCE(
      v_stats,
      jsonb_build_object(
        'total', 0, 'pending', 0, 'accepted', 0, 'in_progress', 0,
        'delivered', 0, 'revision_requested', 0, 'completed', 0,
        'rejected', 0, 'cancelled', 0, 'active_disputes', 0, 'evidence_holds', 0,
        'overdue_pending', 0, 'expiring_soon_pending', 0
      )
    ),
    'filter_options', jsonb_build_object(
      'customers', v_customers,
      'providers', v_providers
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_service_requests(text, text, text, uuid, uuid, timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_service_requests(text, text, text, uuid, uuid, timestamptz, timestamptz, integer, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_get_request_detail(
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_row record;
  v_auto_cancel_days integer := public.get_request_auto_cancel_days();
  v_warning_hours integer;
  v_now timestamptz := timezone('utc', now());
  v_auto_cancel_at timestamptz := NULL;
  v_expiry_state text := 'none';
  v_history jsonb := '[]'::jsonb;
  v_receipts jsonb := '[]'::jsonb;
  v_deliveries jsonb := '[]'::jsonb;
  v_disputes jsonb := '[]'::jsonb;
  v_payment_status text := 'not_uploaded';
  v_payment_gate jsonb := NULL;
  v_audit_logs jsonb := '[]'::jsonb;
  v_can_read_audit boolean := false;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_read_admin_requests() THEN
    RAISE EXCEPTION 'FORBIDDEN: requests:read permission required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  v_warning_hours := LEAST(72, GREATEST(24, (v_auto_cancel_days * 24) / 4));

  SELECT
    sr.*,
    cp.full_name AS customer_name,
    cp.email AS customer_email,
    cp.avatar_url AS customer_avatar_url,
    COALESCE(cp.account_status, 'active') AS customer_account_status,
    cp.city AS customer_city,
    comp_p.full_name AS completed_by_name,
    pp.user_id AS provider_user_id,
    pp.display_name AS provider_name,
    pp.slug AS provider_slug,
    pp.verification_status::text AS provider_verification_status,
    pp.is_published AS provider_is_published,
    pp.city AS provider_city,
    ppr.avatar_url AS provider_avatar_url,
    COALESCE(ppr.account_status, 'active') AS provider_account_status,
    s.slug AS service_slug,
    s.title_ar AS service_title_ar,
    s.title_en AS service_title_en,
    s.pricing_model::text AS service_pricing_model,
    s.price_amount AS service_price_amount,
    s.currency_code AS service_currency_code,
    s.pricing_unit AS service_pricing_unit,
    s.status::text AS service_status,
    c.name_ar AS category_name_ar,
    c.name_en AS category_name_en
  INTO v_row
  FROM public.service_requests sr
  INNER JOIN public.profiles cp ON cp.id = sr.customer_id
  LEFT JOIN public.profiles comp_p ON comp_p.id = sr.completed_by
  INNER JOIN public.provider_profiles pp ON pp.id = sr.provider_id
  INNER JOIN public.profiles ppr ON ppr.id = pp.user_id
  INNER JOIN public.services s ON s.id = sr.service_id
  LEFT JOIN public.categories c ON c.id = s.category_id
  WHERE sr.id = p_request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service request does not exist.';
  END IF;

  IF v_row.status = 'pending' THEN
    v_auto_cancel_at := v_row.created_at + make_interval(days => v_auto_cancel_days);
    IF v_auto_cancel_at <= v_now THEN
      v_expiry_state := 'overdue';
    ELSIF v_auto_cancel_at <= (v_now + make_interval(hours => v_warning_hours)) THEN
      v_expiry_state := 'expiring_soon';
    ELSE
      v_expiry_state := 'within_window';
    END IF;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', rsh.id,
        'previous_status', CASE WHEN rsh.previous_status = 'declined' THEN 'rejected' ELSE rsh.previous_status END,
        'new_status', CASE WHEN rsh.new_status = 'declined' THEN 'rejected' ELSE rsh.new_status END,
        'actor_type', rsh.actor_type,
        'changed_by', rsh.changed_by,
        'actor_name', COALESCE(ap.full_name, CASE WHEN rsh.actor_type = 'system' THEN NULL ELSE 'User' END),
        'reason_code', rsh.reason_code,
        'reason', rsh.reason,
        'metadata', rsh.metadata,
        'created_at', rsh.created_at
      )
      ORDER BY rsh.created_at ASC, rsh.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_history
  FROM public.request_status_history rsh
  LEFT JOIN public.profiles ap ON ap.id = rsh.changed_by
  WHERE rsh.request_id = p_request_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', pr.id,
        'sender_name', pr.sender_name,
        'transfer_channel_name', pr.transfer_channel_name,
        'transferred_amount', pr.transferred_amount,
        'currency_code', pr.currency_code,
        'transfer_reference', pr.transfer_reference,
        'transfer_date', pr.transfer_date,
        'customer_note', pr.customer_note,
        'customer_transfer_confirmed_at', pr.customer_transfer_confirmed_at,
        'receipt_file_name', pr.receipt_file_name,
        'receipt_mime_type', pr.receipt_mime_type,
        'receipt_file_size', pr.receipt_file_size,
        'status', pr.status,
        'reviewed_at', pr.reviewed_at,
        'reviewer_name', rp.full_name,
        'provider_review_note', pr.provider_review_note,
        'rejection_reason', pr.rejection_reason,
        'created_at', pr.created_at
      )
      ORDER BY pr.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_receipts
  FROM public.payment_receipts pr
  LEFT JOIN public.profiles rp ON rp.id = pr.reviewed_by
  WHERE pr.request_id = p_request_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', rd.id,
        'version_number', rd.version_number,
        'delivery_mode', rd.delivery_mode,
        'summary', rd.summary,
        'completion_proof_note', rd.completion_proof_note,
        'external_links', rd.external_links,
        'review_status', rd.review_status,
        'customer_feedback', rd.customer_feedback,
        'submitted_by_name', sp.full_name,
        'reviewed_by_name', rvp.full_name,
        'reviewed_at', rd.reviewed_at,
        'created_at', rd.created_at,
        'files', COALESCE(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', rdf.id,
                'file_name', rdf.file_name,
                'mime_type', rdf.mime_type,
                'file_size', rdf.file_size,
                'created_at', rdf.created_at
              )
              ORDER BY rdf.created_at ASC
            )
            FROM public.request_delivery_files rdf
            WHERE rdf.delivery_id = rd.id
          ),
          '[]'::jsonb
        )
      )
      ORDER BY rd.version_number DESC
    ),
    '[]'::jsonb
  )
  INTO v_deliveries
  FROM public.request_deliveries rd
  LEFT JOIN public.profiles sp ON sp.id = rd.submitted_by
  LEFT JOIN public.profiles rvp ON rvp.id = rd.reviewed_by
  WHERE rd.request_id = p_request_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', d.id,
        'request_id', d.request_id,
        'opened_by', d.opened_by,
        'opened_by_name', op.full_name,
        'opened_by_role', d.opened_by_role,
        'reason_category', d.reason_category,
        'summary', d.summary,
        'status', d.status,
        'preserve_evidence_hold', d.preserve_evidence_hold,
        'resolution_outcome', d.resolution_outcome,
        'resolution_note', d.resolution_note,
        'resolved_by', d.resolved_by,
        'resolved_by_name', resp.full_name,
        'resolved_at', d.resolved_at,
        'created_at', d.created_at,
        'updated_at', d.updated_at
      )
      ORDER BY d.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_disputes
  FROM public.request_disputes d
  LEFT JOIN public.profiles op ON op.id = d.opened_by
  LEFT JOIN public.profiles resp ON resp.id = d.resolved_by
  WHERE d.request_id = p_request_id;

  SELECT
    CASE
      WHEN count(*) = 0 THEN 'not_uploaded'
      WHEN count(*) FILTER (WHERE pr.status = 'pending_review') > 0 THEN 'pending_review'
      WHEN (ARRAY_AGG(pr.status ORDER BY pr.created_at DESC))[1] = 'rejected' THEN 'rejected'
      WHEN count(*) FILTER (WHERE pr.status = 'confirmed') > 0 THEN 'confirmed'
      ELSE 'rejected'
    END
  INTO v_payment_status
  FROM public.payment_receipts pr
  WHERE pr.request_id = p_request_id;

  v_payment_gate := public.compute_request_payment_gate(p_request_id);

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
      WHERE aal.entity_type = 'service_request'
        AND aal.entity_id = p_request_id::text
      ORDER BY aal.created_at DESC
      LIMIT 25
    ) l
    LEFT JOIN public.profiles ap ON ap.id = l.admin_id;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'status', CASE WHEN v_row.status = 'declined' THEN 'rejected' ELSE v_row.status END,
    'description', v_row.description,
    'location', v_row.location,
    'delivery_type', v_row.delivery_type,
    'created_at', v_row.created_at,
    'updated_at', v_row.updated_at,
    'completed_at', v_row.completed_at,
    'completed_by', v_row.completed_by,
    'completed_by_name', v_row.completed_by_name,
    'has_active_dispute', COALESCE(v_row.has_active_dispute, false),
    'evidence_preservation_hold', COALESCE(v_row.evidence_preservation_hold, false),
    'active_dispute_id', v_row.active_dispute_id,
    'auto_cancel_days', v_auto_cancel_days,
    'warning_hours', v_warning_hours,
    'auto_cancel_at', v_auto_cancel_at,
    'expiry_state', v_expiry_state,
    'can_force_cancel', (v_row.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')),
    'customer', jsonb_build_object(
      'id', v_row.customer_id,
      'full_name', v_row.customer_name,
      'email', v_row.customer_email,
      'avatar_url', v_row.customer_avatar_url,
      'account_status', v_row.customer_account_status,
      'city', v_row.customer_city
    ),
    'provider', jsonb_build_object(
      'id', v_row.provider_id,
      'user_id', v_row.provider_user_id,
      'display_name', v_row.provider_name,
      'slug', v_row.provider_slug,
      'verification_status', v_row.provider_verification_status,
      'is_published', v_row.provider_is_published,
      'avatar_url', v_row.provider_avatar_url,
      'account_status', v_row.provider_account_status,
      'city', v_row.provider_city
    ),
    'service', jsonb_build_object(
      'id', v_row.service_id,
      'slug', v_row.service_slug,
      'title_ar', v_row.service_title_ar,
      'title_en', v_row.service_title_en,
      'pricing_model', v_row.service_pricing_model,
      'price_amount', v_row.service_price_amount,
      'currency_code', v_row.service_currency_code,
      'pricing_unit', v_row.service_pricing_unit,
      'status', v_row.service_status,
      'category_name_ar', v_row.category_name_ar,
      'category_name_en', v_row.category_name_en
    ),
    'payment', jsonb_build_object(
      'agreed_amount', v_row.agreed_amount,
      'agreed_currency', v_row.agreed_currency,
      'payment_timing', v_row.payment_timing,
      'upfront_required_amount', v_row.upfront_required_amount,
      'agreement_status', v_row.agreement_status,
      'agreement_version', v_row.agreement_version,
      'agreement_is_free', v_row.agreement_is_free,
      'agreement_approved_at', v_row.agreement_approved_at,
      'payment_terms_note', v_row.payment_terms_note,
      'overall_status', v_payment_status,
      'payment_gate', v_payment_gate,
      'receipts', v_receipts
    ),
    'deliveries', v_deliveries,
    'disputes', v_disputes,
    'history', v_history,
    'can_read_audit', v_can_read_audit,
    'audit_logs', v_audit_logs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_request_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_request_detail(uuid) TO authenticated, service_role;

COMMIT;
