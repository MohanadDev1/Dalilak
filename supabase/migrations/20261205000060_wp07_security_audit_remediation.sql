-- ============================================================================
-- Dalilak Migration 060 — WP07 Independent Security Audit Remediation
--
-- Strictly additive & backward-compatible remediation migration
-- (migrations 001..059 remain untouched).
--
-- Remediates all confirmed P0, P1, and safely resolvable P2 database findings:
--   P0-1: Recreate `trg_protect_service_request_columns` &
--         `trg_guard_service_request_trust_metric_flags` as BEFORE INSERT OR UPDATE
--         and validate service ownership/publication on request INSERT.
--   P0-2: Close RLS-inside-RLS bypass on `provider-identity-documents` Storage
--         DELETE via SECURITY DEFINER `app_private.is_identity_storage_path_committed`,
--         and remove direct reviewer Storage SELECT/DELETE bypasses.
--   P0-3: Extend `chk_admin_activity_logs_entity_type` and repair all 8 WP05/WP06
--         admin write RPCs to use `app_private.record_admin_activity(...)`.
--   P0-4: Fix non-existent column references (`h.reason`, `dl.summary`,
--         `dl.customer_feedback`) in `admin_get_dispute_case_detail`.
--   P0-5: Update `guard_request_disputes_integrity`, `protect_service_request_columns`,
--         `validate_service_request_status_transition`, `chk_request_disputes_resolution_consistency`,
--         and `admin_decide_dispute_appeal` / `admin_resolve_request_dispute` for full
--         WP05 status/appeal/post-completion/return_for_revision/exceptional_complete compatibility.
--   P0-6: Drop legacy 4-arg `admin_resolve_request_dispute` RBAC bypass overload;
--         restrict `admin_set_request_evidence_hold` to `disputes:manage`/`disputes:resolve`;
--         gate disputes in `admin_get_request_detail` behind `disputes:read`.
--   P0-7: Fix double-deduction & permanent negative-point credit bug in
--         `trust_violation_ledger` active points calculation & reversals.
--   P0-8: Fix infinite auto-renewing timed restrictions, concurrency locking,
--         catalog restriction application, and cron reconciliation starvation in WP06.
--   P0-9: Enforce `restrict_messaging`, `temporary_suspension`, and
--         `elevated_review_hold` inside `send_order_chat_message`.
--   P1-*: Update `app_private.normalize_admin_permissions`, deactivated-admin
--         fallback guard, `evaluate_user_trust_capability` IDOR fix, column-level/RLS
--         protection of internal admin notes, `provider_profiles.is_published` DB
--         readiness + trust gate, `admin_set_request_trust_attribution`,
--         `admin_update_trust_enforcement_policy` + `platform_settings` sensitive key
--         guard, dual-control & duplicate violation dedup, `admin_set_user_account_status`
--         active-order protection & permanent restriction boundary, cron deadline
--         starvation + `retention_release_at` auto-purge + receipt timer hardening +
--         stale extension auto-expiration + `submit_provider_identity_verification`
--         authoritative metadata/hash checks + `get_public_provider_trust_metrics`
--         published/active filter & array cap.
--   P2-*: `ai_usage_logs` direct INSERT revocation + `get_daily_ai_spend_usd` RPC,
--         free-to-paid remote service edit check, `admin_get_provider_detail` audit
--         gate, pagination `ORDER BY` + ILIKE escaping, `payment-receipts` storage
--         immutability & metadata/cap checks, `(select auth.uid())` initPlan policies,
--         immutability triggers, and 28 missing FK/admin-queue indexes.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Audit Log Constraint, Deactivated Admin Guard & RBAC Normalization
-- ============================================================================

ALTER TABLE public.admin_activity_logs
  DROP CONSTRAINT IF EXISTS chk_admin_activity_logs_entity_type;

ALTER TABLE public.admin_activity_logs
  ADD CONSTRAINT chk_admin_activity_logs_entity_type
  CHECK (
    entity_type IN (
      'user',
      'admin_role',
      'category',
      'subcategory',
      'provider',
      'provider_identity',
      'qualification',
      'service',
      'service_request',
      'request_dispute',
      'safety_report',
      'trust_violation_ledger',
      'account_restriction',
      'review',
      'payment_receipt',
      'platform_setting',
      'location',
      'announcement'
    )
  );

-- Prevent a deactivated explicit `admin_roles` row from falling back to legacy
-- `profiles.role = 'admin'` super-admin privileges.
CREATE OR REPLACE FUNCTION public.is_super_admin()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile_role public.platform_role;
  v_is_active boolean := false;
  v_has_any_role_row boolean := false;
  v_is_explicit_super boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT
    p.role,
    (p.is_active = true AND p.account_status = 'active')
  INTO v_profile_role, v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF NOT COALESCE(v_is_active, false) THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.admin_roles ar WHERE ar.user_id = v_uid
  ) INTO v_has_any_role_row;

  IF COALESCE(v_has_any_role_row, false) THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.admin_roles ar
      WHERE ar.user_id = v_uid
        AND ar.is_active = true
        AND ar.role = 'super_admin'
    ) INTO v_is_explicit_super;
    RETURN COALESCE(v_is_explicit_super, false);
  END IF;

  RETURN (v_profile_role = 'admin');
END;
$$;

CREATE OR REPLACE FUNCTION public.has_admin_permission(p_permission text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_perm text := lower(btrim(COALESCE(p_permission, '')));
  v_profile_role public.platform_role;
  v_is_active boolean := false;
  v_has_any_role_row boolean := false;
  v_has_active_role_row boolean := false;
  v_has_permission boolean := false;
  v_allowed_sensitive_perms text[];
BEGIN
  IF v_uid IS NULL OR v_perm = '' THEN
    RETURN false;
  END IF;

  IF v_perm = 'roles:manage' THEN
    RETURN public.is_super_admin();
  END IF;

  SELECT
    p.role,
    (p.is_active = true AND p.account_status = 'active')
  INTO v_profile_role, v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF NOT COALESCE(v_is_active, false) THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.admin_roles ar WHERE ar.user_id = v_uid
  ) INTO v_has_any_role_row;

  SELECT EXISTS (
    SELECT 1 FROM public.admin_roles ar WHERE ar.user_id = v_uid AND ar.is_active = true
  ) INTO v_has_active_role_row;

  -- Revoked explicit admin_roles row NEVER falls back to legacy profile admin
  IF COALESCE(v_has_any_role_row, false) AND NOT COALESCE(v_has_active_role_row, false) THEN
    RETURN false;
  END IF;

  IF v_perm IN (
    'identity:review',
    'disputes:read',
    'disputes:manage',
    'disputes:resolve',
    'reports:read',
    'reports:manage',
    'trust:read',
    'trust:manage',
    'trust:approve'
  ) THEN
    IF public.is_super_admin() THEN
      RETURN true;
    END IF;

    IF v_perm = 'identity:review' THEN
      v_allowed_sensitive_perms := ARRAY['identity:review'];
    ELSIF v_perm = 'disputes:read' THEN
      v_allowed_sensitive_perms := ARRAY['disputes:read', 'disputes:manage', 'disputes:resolve'];
    ELSIF v_perm = 'disputes:manage' THEN
      v_allowed_sensitive_perms := ARRAY['disputes:manage', 'disputes:resolve'];
    ELSIF v_perm = 'disputes:resolve' THEN
      v_allowed_sensitive_perms := ARRAY['disputes:resolve'];
    ELSIF v_perm = 'reports:read' THEN
      v_allowed_sensitive_perms := ARRAY['reports:read', 'reports:manage'];
    ELSIF v_perm = 'reports:manage' THEN
      v_allowed_sensitive_perms := ARRAY['reports:manage'];
    ELSIF v_perm = 'trust:read' THEN
      v_allowed_sensitive_perms := ARRAY['trust:read', 'trust:manage', 'trust:approve'];
    ELSIF v_perm = 'trust:manage' THEN
      v_allowed_sensitive_perms := ARRAY['trust:manage', 'trust:approve'];
    ELSIF v_perm = 'trust:approve' THEN
      v_allowed_sensitive_perms := ARRAY['trust:approve'];
    END IF;

    IF COALESCE(v_has_active_role_row, false) THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = v_uid
          AND ar.is_active = true
          AND ar.role IN ('admin', 'support_admin')
          AND EXISTS (
            SELECT 1
            FROM unnest(COALESCE(ar.permissions, ARRAY[]::text[])) AS perm
            WHERE lower(btrim(perm)) = ANY(v_allowed_sensitive_perms)
          )
      ) INTO v_has_permission;

      RETURN COALESCE(v_has_permission, false);
    END IF;

    RETURN false;
  END IF;

  IF COALESCE(v_has_active_role_row, false) THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.admin_roles ar
      WHERE ar.user_id = v_uid
        AND ar.is_active = true
        AND (
          ar.role IN ('super_admin', 'admin')
          OR EXISTS (
            SELECT 1
            FROM unnest(COALESCE(ar.permissions, ARRAY[]::text[])) AS perm
            WHERE lower(btrim(perm)) IN ('*', 'all', v_perm)
               OR (
                 position(':' IN v_perm) > 0
                 AND split_part(v_perm, ':', 2) = 'read'
                 AND lower(btrim(perm)) = split_part(v_perm, ':', 1) || ':manage'
               )
          )
        )
    ) INTO v_has_permission;

    RETURN COALESCE(v_has_permission, false);
  END IF;

  RETURN (v_profile_role = 'admin');
END;
$$;

CREATE OR REPLACE FUNCTION app_private.normalize_admin_permissions(
  p_role text,
  p_permissions text[] DEFAULT ARRAY[]::text[]
)
RETURNS text[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_allowed_support_perms constant text[] := ARRAY[
    'users:read',
    'users:manage',
    'categories:read',
    'categories:manage',
    'providers:read',
    'providers:verify',
    'providers:manage',
    'identity:review',
    'services:read',
    'services:manage',
    'requests:read',
    'requests:manage',
    'disputes:read',
    'disputes:manage',
    'disputes:resolve',
    'reports:read',
    'reports:manage',
    'trust:read',
    'trust:manage',
    'trust:approve',
    'reviews:read',
    'reviews:manage',
    'payments:read',
    'audit:read',
    'locations:manage',
    'settings:read',
    'settings:manage'
  ];
  v_explicit_admin_opt_in_perms constant text[] := ARRAY[
    'identity:review',
    'disputes:read',
    'disputes:manage',
    'disputes:resolve',
    'reports:read',
    'reports:manage',
    'trust:read',
    'trust:manage',
    'trust:approve'
  ];
  v_perm text;
  v_result text[] := ARRAY[]::text[];
BEGIN
  IF p_role = 'super_admin' THEN
    RETURN ARRAY['*']::text[];
  END IF;

  IF p_role = 'admin' THEN
    v_result := ARRAY['all']::text[];
    IF p_permissions IS NOT NULL THEN
      FOREACH v_perm IN ARRAY p_permissions LOOP
        v_perm := lower(btrim(COALESCE(v_perm, '')));
        IF v_perm = ANY(v_explicit_admin_opt_in_perms) AND NOT (v_perm = ANY(v_result)) THEN
          v_result := array_append(v_result, v_perm);
        END IF;
      END LOOP;
    END IF;
    RETURN v_result;
  END IF;

  IF p_role <> 'support_admin' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: unsupported administrative role "%".', COALESCE(p_role, 'null');
  END IF;

  IF p_permissions IS NOT NULL THEN
    FOREACH v_perm IN ARRAY p_permissions LOOP
      v_perm := lower(btrim(COALESCE(v_perm, '')));
      IF v_perm = '' THEN
        CONTINUE;
      END IF;

      IF v_perm IN ('roles:manage', '*', 'all') THEN
        RAISE EXCEPTION 'ESCALATION_FORBIDDEN: permission "%" cannot be granted to support_admin.', v_perm;
      END IF;

      IF NOT (v_perm = ANY(v_allowed_support_perms)) THEN
        RAISE EXCEPTION 'INVALID_PERMISSION: unrecognized operational permission "%".', v_perm;
      END IF;

      IF NOT (v_perm = ANY(v_result)) THEN
        v_result := array_append(v_result, v_perm);
      END IF;
    END LOOP;
  END IF;

  IF cardinality(v_result) = 0 THEN
    RAISE EXCEPTION 'PERMISSIONS_REQUIRED: support_admin requires at least one valid operational permission.';
  END IF;

  SELECT COALESCE(array_agg(item ORDER BY item), ARRAY[]::text[])
  INTO v_result
  FROM unnest(v_result) AS item;

  RETURN v_result;
END;
$$;

-- Helper for safe LIKE/ILIKE literal escaping
CREATE OR REPLACE FUNCTION app_private.escape_ilike(p_input text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_catalog
AS $$
  SELECT replace(replace(replace(COALESCE(p_input, ''), '\', '\\'), '%', '\%'), '_', '\_');
$$;

REVOKE ALL ON FUNCTION app_private.escape_ilike(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.escape_ilike(text) TO service_role;

-- ============================================================================
-- 2. Identity Verification & Private Storage Hardening (P0-2, P1-6, P1-10)
-- ============================================================================

-- SECURITY DEFINER helper preventing RLS-inside-RLS bypass on identity storage delete
CREATE OR REPLACE FUNCTION app_private.is_identity_storage_path_committed(p_path text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.provider_identity_documents d
    WHERE d.storage_path = p_path
  );
$$;

REVOKE ALL ON FUNCTION app_private.is_identity_storage_path_committed(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION app_private.is_identity_storage_path_committed(text) TO authenticated, service_role;

-- Prevent identity audit log FK CASCADE conflict with `trg_guard_identity_audit_immutable`
ALTER TABLE public.provider_identity_audit_logs
  DROP CONSTRAINT IF EXISTS fk_identity_audit_submission,
  DROP CONSTRAINT IF EXISTS fk_identity_audit_provider,
  DROP CONSTRAINT IF EXISTS provider_identity_audit_logs_submission_id_fkey,
  DROP CONSTRAINT IF EXISTS provider_identity_audit_logs_provider_id_fkey;

ALTER TABLE public.provider_identity_audit_logs
  ADD CONSTRAINT fk_identity_audit_submission
    FOREIGN KEY (submission_id) REFERENCES public.provider_identity_submissions(id) ON DELETE RESTRICT,
  ADD CONSTRAINT fk_identity_audit_provider
    FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE RESTRICT;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    -- Reviewers MUST preview via audited server endpoint (never direct Storage SELECT)
    DROP POLICY IF EXISTS "identity_docs_storage_select_owner_or_reviewer" ON storage.objects;
    DROP POLICY IF EXISTS "identity_docs_storage_select_owner_only" ON storage.objects;
    CREATE POLICY "identity_docs_storage_select_owner_only"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'provider-identity-documents'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    -- Providers can ONLY delete uncommitted files (checked via SECURITY DEFINER helper);
    -- Reviewers CANNOT directly delete files (retention purges run strictly via service_role checking legal_hold=false).
    DROP POLICY IF EXISTS "identity_docs_storage_delete_cleanup_or_reviewer" ON storage.objects;
    DROP POLICY IF EXISTS "identity_docs_storage_delete_uncommitted_owner_only" ON storage.objects;
    CREATE POLICY "identity_docs_storage_delete_uncommitted_owner_only"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'provider-identity-documents'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
        AND NOT app_private.is_identity_storage_path_committed(storage.objects.name)
      );
  END IF;
END;
$$;

-- Harden `submit_provider_identity_verification`: persist authoritative storage size/MIME,
-- enforce extension allowlist, distinct front/back SHA-256, safe numeric parsing, DB rate cap.
CREATE OR REPLACE FUNCTION public.submit_provider_identity_verification(
  p_document_type text,
  p_documents jsonb,
  p_content_hash text,
  p_provider_consent_accepted boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_doc_type text := lower(btrim(COALESCE(p_document_type, '')));
  v_hash text := lower(btrim(COALESCE(p_content_hash, '')));
  v_provider public.provider_profiles%ROWTYPE;
  v_prev_submission public.provider_identity_submissions%ROWTYPE;
  v_next_version integer := 1;
  v_submission_id uuid;
  v_job_id uuid;
  v_doc jsonb;
  v_side text;
  v_path text;
  v_file_name text;
  v_mime text;
  v_size integer;
  v_sha256 text;
  v_width integer;
  v_height integer;
  v_stripped boolean;
  v_expected_prefix text;
  v_storage_obj record;
  v_actual_size integer;
  v_actual_mime text;
  v_sides text[] := ARRAY[]::text[];
  v_paths text[] := ARRAY[]::text[];
  v_front_sha text := NULL;
  v_back_sha text := NULL;
  v_recent_count integer := 0;
  v_now timestamptz := timezone('utc', now());
  v_idempotency_key text;
  v_audit_action text := 'submitted';
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: active authenticated account required.';
  END IF;

  IF NOT COALESCE(p_provider_consent_accepted, false) THEN
    RAISE EXCEPTION 'CONSENT_REQUIRED: explicit privacy notice acknowledgment is required before submitting identity documents.';
  END IF;

  IF v_doc_type NOT IN ('national_id', 'passport') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: unsupported document type "%".', v_doc_type;
  END IF;

  IF char_length(v_hash) < 32 OR char_length(v_hash) > 128 OR v_hash !~ '^[0-9a-f]+$' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: invalid content hash.';
  END IF;

  IF p_documents IS NULL OR jsonb_typeof(p_documents) <> 'array' OR jsonb_array_length(p_documents) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: at least one identity document image is required.';
  END IF;

  -- Lock parent `provider_profiles` FIRST (standardized lock order across all WP01 RPCs)
  SELECT *
  INTO v_provider
  FROM public.provider_profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROVIDER_PROFILE_REQUIRED: provider onboarding profile must exist before submitting identity verification.';
  END IF;

  -- DB-level rate limit: max 6 submissions per 24 hours
  SELECT count(*)::integer
  INTO v_recent_count
  FROM public.provider_identity_submissions s
  WHERE s.provider_id = v_provider.id
    AND s.created_at >= (v_now - interval '24 hours');

  IF v_recent_count >= 6 THEN
    RAISE EXCEPTION 'RATE_LIMIT_EXCEEDED: too many identity verification submissions within 24 hours.';
  END IF;

  -- Lock latest submission SECOND
  SELECT *
  INTO v_prev_submission
  FROM public.provider_identity_submissions
  WHERE provider_id = v_provider.id
  ORDER BY submission_version DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_prev_submission.status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review') THEN
      RAISE EXCEPTION 'SUBMISSION_ALREADY_PENDING: an active identity verification submission is already under review.';
    END IF;

    IF v_prev_submission.status = 'approved' THEN
      RAISE EXCEPTION 'ALREADY_APPROVED: provider identity is already verified.';
    END IF;

    IF v_prev_submission.content_hash = v_hash AND v_prev_submission.document_type = v_doc_type THEN
      RAISE EXCEPTION 'UNCHANGED_SUBMISSION: please upload new or clearer identity documents before resubmitting.';
    END IF;

    v_next_version := v_prev_submission.submission_version + 1;
    v_audit_action := 'resubmitted';
  END IF;

  v_expected_prefix := v_uid::text || '/' || v_provider.id::text || '/';

  -- First pass: validate every side & authoritative storage object metadata
  FOR v_doc IN SELECT * FROM jsonb_array_elements(p_documents) LOOP
    v_side := lower(btrim(COALESCE(v_doc->>'document_side', '')));
    v_path := btrim(COALESCE(v_doc->>'storage_path', ''));
    v_mime := lower(btrim(COALESCE(v_doc->>'mime_type', '')));
    v_sha256 := lower(btrim(COALESCE(v_doc->>'sha256_hash', '')));

    IF v_side NOT IN ('front', 'back', 'passport_photo_page') THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: invalid document side.';
    END IF;

    IF v_side = ANY(v_sides) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: duplicate document side.';
    END IF;
    v_sides := array_append(v_sides, v_side);

    IF left(v_path, char_length(v_expected_prefix)) <> v_expected_prefix
       OR position('..' IN v_path) > 0
       OR position('\' IN v_path) > 0
       OR v_path ~ '[[:cntrl:]]'
       OR v_path !~ '\.(jpg|jpeg|png|webp)$' THEN
      RAISE EXCEPTION 'FORBIDDEN: invalid document storage path binding or extension.';
    END IF;

    IF v_path = ANY(v_paths) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: duplicate storage path across document sides.';
    END IF;
    v_paths := array_append(v_paths, v_path);

    IF app_private.is_identity_storage_path_committed(v_path) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: storage path is already bound to another submission.';
    END IF;

    IF v_mime NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: unsupported document MIME type.';
    END IF;

    IF char_length(v_sha256) <> 64 OR v_sha256 !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: invalid document digest.';
    END IF;

    IF v_side = 'front' THEN v_front_sha := v_sha256; END IF;
    IF v_side = 'back' THEN v_back_sha := v_sha256; END IF;

    SELECT o.name, o.metadata
    INTO v_storage_obj
    FROM storage.objects o
    WHERE o.bucket_id = 'provider-identity-documents'
      AND o.name = v_path;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'STORAGE_OBJECT_MISSING: uploaded identity file was not found in private storage.';
    END IF;

    v_actual_size := CASE
      WHEN COALESCE(v_storage_obj.metadata->>'size', '') ~ '^[0-9]+$'
        THEN (v_storage_obj.metadata->>'size')::integer
      ELSE 0
    END;
    v_actual_mime := lower(btrim(COALESCE(v_storage_obj.metadata->>'mimetype', '')));

    IF v_actual_size <= 0 OR v_actual_size > 5242880 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: uploaded document exceeds allowed size limits or is empty.';
    END IF;

    IF v_actual_mime NOT IN ('image/jpeg', 'image/png', 'image/webp') OR v_actual_mime <> v_mime THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: uploaded document MIME type does not match authoritative storage metadata.';
    END IF;
  END LOOP;

  IF v_doc_type = 'national_id' THEN
    IF NOT ('front' = ANY(v_sides) AND 'back' = ANY(v_sides)) OR cardinality(v_sides) <> 2 THEN
      RAISE EXCEPTION 'MISSING_REQUIRED_SIDES: national identity card requires both front and back images.';
    END IF;
    IF v_front_sha IS NOT NULL AND v_back_sha IS NOT NULL AND v_front_sha = v_back_sha THEN
      RAISE EXCEPTION 'DUPLICATE_DOCUMENT_SIDES: front and back identity images cannot be identical.';
    END IF;
  ELSIF v_doc_type = 'passport' THEN
    IF NOT ('passport_photo_page' = ANY(v_sides)) OR cardinality(v_sides) <> 1 THEN
      RAISE EXCEPTION 'MISSING_REQUIRED_SIDES: passport requires the photo/biodata page image.';
    END IF;
  END IF;

  INSERT INTO public.provider_identity_submissions (
    provider_id,
    user_id,
    document_type,
    submission_version,
    status,
    screening_status,
    review_queue,
    review_priority,
    content_hash,
    provider_consent_accepted,
    provider_consent_at,
    submitted_at
  ) VALUES (
    v_provider.id,
    v_uid,
    v_doc_type,
    v_next_version,
    'screening_pending',
    'pending',
    'detailed_review',
    'normal',
    v_hash,
    true,
    v_now,
    v_now
  )
  RETURNING id INTO v_submission_id;

  -- Second pass: persist AUTHORITATIVE storage metadata (size & mime)
  FOR v_doc IN SELECT * FROM jsonb_array_elements(p_documents) LOOP
    v_side := lower(btrim(COALESCE(v_doc->>'document_side', '')));
    v_path := btrim(COALESCE(v_doc->>'storage_path', ''));
    v_file_name := left(regexp_replace(btrim(COALESCE(v_doc->>'file_name', 'document')), '[\x00-\x1f"\\/]+', '_', 'g'), 180);
    v_sha256 := lower(btrim(COALESCE(v_doc->>'sha256_hash', '')));
    v_width := CASE
      WHEN COALESCE(v_doc->>'image_width', '') ~ '^[0-9]{1,5}$' THEN (v_doc->>'image_width')::integer
      ELSE NULL
    END;
    v_height := CASE
      WHEN COALESCE(v_doc->>'image_height', '') ~ '^[0-9]{1,5}$' THEN (v_doc->>'image_height')::integer
      ELSE NULL
    END;
    v_stripped := COALESCE((v_doc->>'metadata_stripped')::boolean, false);

    SELECT
      (o.metadata->>'size')::integer,
      lower(btrim(o.metadata->>'mimetype'))
    INTO v_actual_size, v_actual_mime
    FROM storage.objects o
    WHERE o.bucket_id = 'provider-identity-documents'
      AND o.name = v_path;

    INSERT INTO public.provider_identity_documents (
      submission_id,
      provider_id,
      user_id,
      document_side,
      storage_path,
      file_name,
      mime_type,
      file_size_bytes,
      sha256_hash,
      image_width,
      image_height,
      metadata_stripped
    ) VALUES (
      v_submission_id,
      v_provider.id,
      v_uid,
      v_side,
      v_path,
      v_file_name,
      v_actual_mime,
      v_actual_size,
      v_sha256,
      v_width,
      v_height,
      v_stripped
    );
  END LOOP;

  v_idempotency_key := v_submission_id::text || ':v' || v_next_version::text || ':' || left(v_hash, 32);

  INSERT INTO public.provider_identity_screening_jobs (
    submission_id,
    provider_id,
    idempotency_key,
    status,
    screening_mode,
    attempt_count,
    max_attempts,
    next_run_at
  ) VALUES (
    v_submission_id,
    v_provider.id,
    v_idempotency_key,
    'queued',
    'local_only',
    0,
    3,
    v_now
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_job_id;

  PERFORM set_config('app.identity_rpc_context', '1', true);
  UPDATE public.provider_profiles
  SET
    identity_verification_status = 'screening_pending',
    identity_submission_id = v_submission_id
  WHERE id = v_provider.id;

  INSERT INTO public.provider_identity_audit_logs (
    submission_id,
    provider_id,
    actor_id,
    actor_role,
    action,
    previous_status,
    new_status,
    metadata
  ) VALUES (
    v_submission_id,
    v_provider.id,
    v_uid,
    'provider',
    v_audit_action,
    COALESCE(v_prev_submission.status, 'not_submitted'),
    'screening_pending',
    jsonb_build_object(
      'document_type', v_doc_type,
      'submission_version', v_next_version,
      'document_count', jsonb_array_length(p_documents)
    )
  );

  RETURN jsonb_build_object(
    'submission_id', v_submission_id,
    'job_id', v_job_id,
    'status', 'screening_pending',
    'submission_version', v_next_version,
    'document_type', v_doc_type
  );
END;
$$;

-- Fix COI & lock ordering in `admin_assign_identity_submission`
CREATE OR REPLACE FUNCTION public.admin_assign_identity_submission(
  p_submission_id uuid,
  p_assignee_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_target_reviewer uuid := COALESCE(p_assignee_id, auth.uid());
  v_provider_id uuid;
  v_sub public.provider_identity_submissions%ROWTYPE;
  v_reviewer_authorized boolean := false;
  v_now timestamptz := timezone('utc', now());
  v_prev_status text;
  v_new_status text;
BEGIN
  IF v_actor_id IS NULL OR NOT public.has_identity_review_permission() THEN
    RAISE EXCEPTION 'FORBIDDEN: identity:review permission is required.';
  END IF;

  SELECT s.provider_id INTO v_provider_id
  FROM public.provider_identity_submissions s
  WHERE s.id = p_submission_id;

  IF v_provider_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: identity submission does not exist.';
  END IF;

  -- Lock `provider_profiles` FIRST, then `provider_identity_submissions` SECOND
  PERFORM 1 FROM public.provider_profiles WHERE id = v_provider_id FOR UPDATE;
  SELECT * INTO v_sub FROM public.provider_identity_submissions WHERE id = p_submission_id FOR UPDATE;

  IF v_sub.status IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'INVALID_STATUS: finalized submissions cannot be reassigned.';
  END IF;

  -- Conflict-of-interest check: reviewer cannot be assigned to their own submission
  IF v_target_reviewer = v_sub.user_id THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: a reviewer cannot be assigned to their own identity submission.';
  END IF;

  -- Verify target reviewer is active and authorized for identity:review
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
    WHERE p.id = v_target_reviewer
      AND p.is_active = true
      AND p.account_status = 'active'
      AND (
        ar.role = 'super_admin'
        OR (
          NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = p.id)
          AND p.role = 'admin'
        )
        OR (
          ar.role IN ('admin', 'support_admin')
          AND 'identity:review' = ANY(COALESCE(ar.permissions, ARRAY[]::text[]))
        )
      )
  ) INTO v_reviewer_authorized;

  IF NOT v_reviewer_authorized THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target reviewer does not hold active identity:review authorization.';
  END IF;

  v_prev_status := v_sub.status;
  v_new_status := CASE
    WHEN v_sub.status IN ('submitted', 'screening_pending', 'screening_completed') THEN 'under_review'
    ELSE v_sub.status
  END;

  UPDATE public.provider_identity_submissions
  SET
    reviewer_id = v_target_reviewer,
    assigned_at = v_now,
    status = v_new_status,
    updated_at = v_now
  WHERE id = v_sub.id;

  IF v_new_status IS DISTINCT FROM v_prev_status THEN
    PERFORM set_config('app.identity_rpc_context', '1', true);
    UPDATE public.provider_profiles
    SET identity_verification_status = v_new_status
    WHERE id = v_sub.provider_id
      AND identity_submission_id = v_sub.id;
  END IF;

  INSERT INTO public.provider_identity_audit_logs (
    submission_id,
    provider_id,
    actor_id,
    actor_role,
    action,
    previous_status,
    new_status,
    metadata
  ) VALUES (
    v_sub.id,
    v_sub.provider_id,
    v_actor_id,
    'reviewer',
    'assigned',
    v_prev_status,
    v_new_status,
    jsonb_build_object('assigned_reviewer_id', v_target_reviewer)
  );

  RETURN jsonb_build_object(
    'submission_id', v_sub.id,
    'reviewer_id', v_target_reviewer,
    'status', v_new_status,
    'assigned_at', v_now
  );
END;
$$;

-- ============================================================================
-- 3. Internal Trust Capability Evaluator & `evaluate_user_trust_capability` IDOR Fix
-- ============================================================================

CREATE OR REPLACE FUNCTION app_private.evaluate_user_trust_capability_internal(
  p_user_id uuid,
  p_capability text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_cap text := lower(btrim(COALESCE(p_capability, '')));
  v_now timestamptz := timezone('utc', now());
  v_blocking_types text[];
  v_match record;
BEGIN
  IF p_user_id IS NULL OR v_cap = '' THEN
    RETURN jsonb_build_object('allowed', false, 'reason_code', 'INVALID_INPUT');
  END IF;

  IF v_cap = 'create_service_request' THEN
    v_blocking_types := ARRAY['restrict_new_requests', 'restrict_new_transactions', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap = 'accept_order' THEN
    v_blocking_types := ARRAY['restrict_accept_orders', 'restrict_new_transactions', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap = 'create_service' THEN
    v_blocking_types := ARRAY['restrict_create_services', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap IN ('publish_service', 'publish_provider_profile') THEN
    v_blocking_types := ARRAY['restrict_publish_services', 'restrict_new_transactions', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap = 'initiate_transaction' THEN
    v_blocking_types := ARRAY['restrict_new_transactions', 'restrict_new_requests', 'restrict_accept_orders', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap = 'send_message' THEN
    v_blocking_types := ARRAY['restrict_messaging', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap IN ('submit_review', 'manage_portfolio', 'use_provider_ai') THEN
    v_blocking_types := ARRAY['temporary_suspension', 'elevated_review_hold'];
  ELSE
    RETURN jsonb_build_object('allowed', true);
  END IF;

  SELECT
    r.id,
    r.restriction_type,
    r.role_scope,
    r.reason_visible,
    r.expires_at
  INTO v_match
  FROM public.user_trust_restrictions r
  WHERE r.user_id = p_user_id
    AND r.is_active = true
    AND r.starts_at <= v_now
    AND (r.expires_at IS NULL OR r.expires_at > v_now)
    AND r.restriction_type = ANY(v_blocking_types)
  ORDER BY r.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason_code', 'TRUST_RESTRICTION_ACTIVE',
      'restriction_id', v_match.id,
      'restriction_type', v_match.restriction_type,
      'role_scope', v_match.role_scope,
      'reason_visible', v_match.reason_visible,
      'expires_at', v_match.expires_at
    );
  END IF;

  RETURN jsonb_build_object('allowed', true);
END;
$$;

REVOKE ALL ON FUNCTION app_private.evaluate_user_trust_capability_internal(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.evaluate_user_trust_capability_internal(uuid, text) TO service_role;

CREATE OR REPLACE FUNCTION public.evaluate_user_trust_capability(
  p_user_id uuid,
  p_capability text
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_role text := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_user);
BEGIN
  IF v_role <> 'service_role'
     AND v_uid IS NOT NULL
     AND v_uid IS DISTINCT FROM p_user_id
     AND NOT public.has_admin_permission('trust:read') THEN
    RAISE EXCEPTION 'FORBIDDEN: cannot inspect trust enforcement status of another user.';
  END IF;

  RETURN app_private.evaluate_user_trust_capability_internal(p_user_id, p_capability);
END;
$$;

REVOKE ALL ON FUNCTION public.evaluate_user_trust_capability(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.evaluate_user_trust_capability(uuid, text) TO authenticated, service_role;

-- ============================================================================
-- 4. Provider Profile Publication Gate, Service Eligibility & Audit Gate
-- ============================================================================

CREATE OR REPLACE FUNCTION public.protect_provider_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_readiness jsonb;
  v_trust_eval jsonb;
  v_first_reason text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_uid IS NOT NULL AND NOT public.has_admin_permission('providers:manage') THEN
      IF COALESCE(NEW.is_published, false) = true THEN
        RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:new_profile_must_be_draft: new provider profiles must start unpublished until mandatory readiness requirements are verified.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- 1. Qualification/profile verification columns: require `providers:verify`
  IF v_uid IS NOT NULL AND NOT public.has_admin_permission('providers:verify') THEN
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
       OR NEW.verification_notes IS DISTINCT FROM OLD.verification_notes
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
      RAISE EXCEPTION 'FORBIDDEN: providers:verify permission required to modify provider verification status or review metadata.';
    END IF;
  END IF;

  -- 2. WP01 Identity verification columns: trusted identity RPCs or service_role only
  IF v_uid IS NOT NULL
     AND COALESCE(current_setting('app.identity_rpc_context', true), '') <> '1' THEN
    IF NEW.identity_verification_status IS DISTINCT FROM OLD.identity_verification_status
       OR NEW.identity_verified_at IS DISTINCT FROM OLD.identity_verified_at
       OR NEW.identity_submission_id IS DISTINCT FROM OLD.identity_submission_id THEN
      RAISE EXCEPTION 'FORBIDDEN: identity verification status can only be modified through authorized identity verification workflows.';
    END IF;
  END IF;

  -- 3. WP02 Provider terms acceptance columns: accept_provider_terms() RPC or service_role only
  IF v_uid IS NOT NULL
     AND COALESCE(current_setting('app.provider_terms_rpc_context', true), '') <> '1' THEN
    IF NEW.provider_terms_accepted_at IS DISTINCT FROM OLD.provider_terms_accepted_at
       OR NEW.provider_terms_version IS DISTINCT FROM OLD.provider_terms_version THEN
      RAISE EXCEPTION 'FORBIDDEN: provider terms acceptance must be recorded through accept_provider_terms().';
    END IF;
  END IF;

  -- 4. WP02 Administrative service restriction columns: admin_set_provider_service_restriction() RPC or service_role only
  IF v_uid IS NOT NULL
     AND COALESCE(current_setting('app.provider_restriction_rpc_context', true), '') <> '1' THEN
    IF NEW.service_creation_restricted IS DISTINCT FROM OLD.service_creation_restricted
       OR NEW.service_publication_restricted IS DISTINCT FROM OLD.service_publication_restricted
       OR NEW.service_restriction_reason IS DISTINCT FROM OLD.service_restriction_reason
       OR NEW.service_restricted_at IS DISTINCT FROM OLD.service_restricted_at
       OR NEW.service_restricted_by IS DISTINCT FROM OLD.service_restricted_by THEN
      RAISE EXCEPTION 'FORBIDDEN: service restriction controls can only be modified through audited administrative workflows.';
    END IF;
  END IF;

  -- 5. WP07 (P1-2 / P1-4): Enforce readiness + WP06 trust restrictions on `is_published = true`
  IF v_uid IS NOT NULL
     AND COALESCE(NEW.is_published, false) = true
     AND COALESCE(OLD.is_published, false) IS DISTINCT FROM true
     AND NOT (public.has_admin_permission('providers:manage') AND v_uid IS DISTINCT FROM NEW.user_id) THEN
    v_readiness := public.evaluate_provider_readiness_internal(NEW.id);
    IF NOT COALESCE((v_readiness->>'can_publish_service')::boolean, false) THEN
      v_first_reason := COALESCE(v_readiness->'blocking_reasons'->>0, 'provider_requirements_incomplete');
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:%: provider must complete mandatory readiness requirements before publishing profile.', v_first_reason;
    END IF;

    v_trust_eval := app_private.evaluate_user_trust_capability_internal(NEW.user_id, 'publish_provider_profile');
    IF COALESCE((v_trust_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
      RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_trust_eval->>'restriction_type', 'restrict_publish_services');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_provider_privileged_columns ON public.provider_profiles;
CREATE TRIGGER trg_protect_provider_privileged_columns
  BEFORE INSERT OR UPDATE ON public.provider_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_provider_privileged_columns();

DROP POLICY IF EXISTS "provider_profiles_insert_owner" ON public.provider_profiles;
CREATE POLICY "provider_profiles_insert_owner"
  ON public.provider_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND app_private.is_account_active((select auth.uid()))
    AND is_published = false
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

-- Close free-to-paid remote edit gap & validate category changes on published updates
CREATE OR REPLACE FUNCTION public.enforce_service_provider_eligibility()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_owner_user_id uuid;
  v_eval jsonb;
  v_first_reason text;
  v_is_publishing boolean := false;
  v_cat_active boolean := false;
  v_sub_valid boolean := false;
  v_is_admin_manager boolean := false;
  v_is_paid_remote_service boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT pp.user_id INTO v_owner_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  v_is_admin_manager := (
    public.has_admin_permission('services:manage')
    AND v_uid IS DISTINCT FROM v_owner_user_id
  );

  v_is_paid_remote_service := (
    COALESCE(NEW.delivery_type::text, 'in_person') IN ('remote', 'both')
    AND (NEW.price_amount IS NULL OR NEW.price_amount > 0)
  );

  IF TG_OP = 'INSERT' THEN
    IF v_owner_user_id IS NULL OR NOT app_private.is_account_active(v_owner_user_id) THEN
      RAISE EXCEPTION 'PROVIDER_ACCOUNT_SUSPENDED: suspended or inactive accounts cannot create services.';
    END IF;

    v_eval := public.evaluate_provider_readiness_internal(NEW.provider_id);

    IF NOT COALESCE((v_eval->>'can_create_service')::boolean, false) THEN
      v_first_reason := COALESCE(v_eval->'blocking_reasons'->>0, 'provider_requirements_incomplete');
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_CREATE:%: provider must complete mandatory readiness requirements before creating a service.', v_first_reason;
    END IF;

    IF NEW.status = 'published' OR NEW.is_active = true THEN
      IF NOT COALESCE((v_eval->>'can_publish_service')::boolean, false) THEN
        v_first_reason := COALESCE(v_eval->'blocking_reasons'->>0, 'provider_requirements_incomplete');
        RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:%: provider must complete mandatory readiness requirements before publishing a service.', v_first_reason;
      END IF;

      IF v_is_paid_remote_service AND NOT public.provider_has_valid_active_payment_method(NEW.provider_id) THEN
        RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:remote_payment_method_required: paid remote services require at least one valid active payment-receiving method.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF NEW.provider_id IS DISTINCT FROM OLD.provider_id THEN
    RAISE EXCEPTION 'FORBIDDEN: service ownership cannot be transferred.';
  END IF;

  IF NOT v_is_admin_manager THEN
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
  ELSIF OLD.status = 'published' AND NEW.status = 'published' AND NOT v_is_admin_manager THEN
    IF EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = NEW.provider_id
        AND pp.service_publication_restricted = true
    ) THEN
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:service_publication_restricted: cannot update published service while a publication restriction is active.';
    END IF;

    -- WP07 (P2-3): Enforce valid payment method on ANY published paid-remote edit (including free -> paid)
    IF v_is_paid_remote_service
       AND NOT public.provider_has_valid_active_payment_method(NEW.provider_id) THEN
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:remote_payment_method_required: paid remote services require at least one valid active payment-receiving method.';
    END IF;
  END IF;

  -- Validate active category/subcategory when publishing OR changing taxonomy on a published service
  IF v_is_publishing OR (
    NEW.status = 'published'
    AND (NEW.category_id IS DISTINCT FROM OLD.category_id OR NEW.subcategory_id IS DISTINCT FROM OLD.subcategory_id)
  ) THEN
    SELECT COALESCE(c.is_active, false) INTO v_cat_active
    FROM public.categories c WHERE c.id = NEW.category_id;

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
  END IF;

  RETURN NEW;
END;
$$;

-- Revoke broad direct DELETE on `provider_profiles` and `service_requests` from authenticated
DROP POLICY IF EXISTS "provider_profiles_delete_owner_or_admin" ON public.provider_profiles;
DROP POLICY IF EXISTS "service_requests_delete" ON public.service_requests;
REVOKE DELETE ON TABLE public.provider_profiles FROM authenticated;
REVOKE DELETE ON TABLE public.service_requests FROM authenticated;

-- Filter `service_publication_restricted = false` and active accounts in `get_recommendation_signals`
CREATE OR REPLACE FUNCTION public.get_recommendation_signals(
  p_service_ids uuid[] DEFAULT ARRAY[]::uuid[],
  p_provider_ids uuid[] DEFAULT ARRAY[]::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_service_ids uuid[] := COALESCE(p_service_ids[1:100], ARRAY[]::uuid[]);
  v_provider_ids uuid[] := COALESCE(p_provider_ids[1:100], ARRAY[]::uuid[]);
  v_services_json jsonb := '[]'::jsonb;
  v_providers_json jsonb := '[]'::jsonb;
BEGIN
  IF cardinality(v_service_ids) > 0 THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'service_id', s.id,
          'total_requests', COALESCE(sr_agg.total_requests, 0),
          'completed_requests', COALESCE(sr_agg.completed_requests, 0),
          'recent_requests_30d', COALESCE(sr_agg.recent_requests_30d, 0)
        )
      ),
      '[]'::jsonb
    )
    INTO v_services_json
    FROM public.services s
    JOIN public.provider_profiles pp
      ON pp.id = s.provider_id
     AND pp.is_published = true
     AND COALESCE(pp.service_publication_restricted, false) = false
    JOIN public.profiles prof
      ON prof.id = pp.user_id
     AND prof.is_active = true
     AND prof.account_status = 'active'
    LEFT JOIN LATERAL (
      SELECT
        count(*) FILTER (WHERE sr.status <> 'cancelled')::int AS total_requests,
        count(*) FILTER (WHERE sr.status = 'completed')::int AS completed_requests,
        count(*) FILTER (
          WHERE sr.status <> 'cancelled'
            AND sr.created_at >= timezone('utc', now()) - interval '30 days'
        )::int AS recent_requests_30d
      FROM public.service_requests sr
      WHERE sr.service_id = s.id
    ) sr_agg ON true
    WHERE s.id = ANY(v_service_ids)
      AND s.status = 'published'
      AND s.is_active = true;
  END IF;

  IF cardinality(v_provider_ids) > 0 THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'provider_id', pp.id,
          'total_requests', COALESCE(sr_agg.total_requests, 0),
          'completed_requests', COALESCE(sr_agg.completed_requests, 0),
          'recent_requests_30d', COALESCE(sr_agg.recent_requests_30d, 0),
          'qualifications_count', COALESCE(q_agg.qualifications_count, 0),
          'portfolio_count', COALESCE(pf_agg.portfolio_count, 0)
        )
      ),
      '[]'::jsonb
    )
    INTO v_providers_json
    FROM public.provider_profiles pp
    JOIN public.profiles prof
      ON prof.id = pp.user_id
     AND prof.is_active = true
     AND prof.account_status = 'active'
    LEFT JOIN LATERAL (
      SELECT
        count(*) FILTER (WHERE sr.status <> 'cancelled')::int AS total_requests,
        count(*) FILTER (WHERE sr.status = 'completed')::int AS completed_requests,
        count(*) FILTER (
          WHERE sr.status <> 'cancelled'
            AND sr.created_at >= timezone('utc', now()) - interval '30 days'
        )::int AS recent_requests_30d
      FROM public.service_requests sr
      WHERE sr.provider_id = pp.id
    ) sr_agg ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS qualifications_count
      FROM public.qualifications q
      WHERE q.provider_id = pp.id
    ) q_agg ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS portfolio_count
      FROM public.portfolio_items pf
      WHERE pf.provider_id = pp.id
        AND pf.is_published = true
    ) pf_agg ON true
    WHERE pp.id = ANY(v_provider_ids)
      AND pp.is_published = true
      AND COALESCE(pp.service_publication_restricted, false) = false;
  END IF;

  RETURN jsonb_build_object(
    'services', v_services_json,
    'providers', v_providers_json
  );
END;
$$;

-- Gate `admin_activity_logs` behind `audit:read` in `admin_get_provider_detail`
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('public.admin_get_provider_detail(uuid)'::regprocedure) INTO v_src;
  IF v_src IS NOT NULL AND position('has_admin_permission(''audit:read'')' IN v_src) = 0 THEN
    v_src := replace(
      v_src,
      'LEFT JOIN auth.users aau ON aau.id = al.admin_id;',
      'LEFT JOIN auth.users aau ON aau.id = al.admin_id WHERE public.has_admin_permission(''audit:read'');'
    );
    EXECUTE v_src;
  END IF;
END;
$$;

-- ============================================================================
-- 5. Service Requests INSERT Forgery Fix, Payment Receipts & Chat Hardening
-- ============================================================================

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
  v_wp04_ctx text := COALESCE(current_setting('app.wp04_rpc_context', true), '');
  v_wp06_ctx text := COALESCE(current_setting('app.wp06_rpc_context', true), '');
  v_financial_changed boolean := false;
  v_delivery_completion_changed boolean := false;
  v_hold_changed boolean := false;
  v_deadline_changed boolean := false;
  v_trust_flags_changed boolean := false;
  v_clean_location text;
  v_svc_valid boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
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
      -- Verify service belongs to provider, is published & active, and provider is published & unrestricted
      SELECT EXISTS (
        SELECT 1
        FROM public.services s
        JOIN public.provider_profiles pp ON pp.id = s.provider_id
        WHERE s.id = NEW.service_id
          AND s.provider_id = NEW.provider_id
          AND s.status = 'published'
          AND s.is_active = true
          AND pp.is_published = true
          AND COALESCE(pp.service_publication_restricted, false) = false
          AND app_private.is_account_active(pp.user_id)
      ) INTO v_svc_valid;

      IF NOT v_svc_valid THEN
        RAISE EXCEPTION 'SERVICE_UNAVAILABLE: Target service is not published, inactive, restricted, or does not match provider.';
      END IF;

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
      NEW.agreed_execution_duration_hours := NULL;
      NEW.completed_at := NULL;
      NEW.completed_by := NULL;
      NEW.current_delivery_id := NULL;
      NEW.has_active_dispute := false;
      NEW.evidence_preservation_hold := false;
      NEW.active_dispute_id := NULL;
      NEW.current_stage_type := NULL;
      NEW.stage_started_at := NULL;
      NEW.stage_deadline_at := NULL;
      NEW.original_stage_deadline_at := NULL;
      NEW.deadline_paused_at := NULL;
      NEW.deadline_remaining_seconds := NULL;
      NEW.deadline_overdue_at := NULL;
      NEW.deadline_extensions_used := 0;
      NEW.provider_attributable_failure := false;
      NEW.exclude_from_trust_metrics := false;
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
    OR NEW.agreed_execution_duration_hours IS DISTINCT FROM OLD.agreed_execution_duration_hours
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

  v_deadline_changed := (
    NEW.current_stage_type IS DISTINCT FROM OLD.current_stage_type
    OR NEW.stage_started_at IS DISTINCT FROM OLD.stage_started_at
    OR NEW.stage_deadline_at IS DISTINCT FROM OLD.stage_deadline_at
    OR NEW.original_stage_deadline_at IS DISTINCT FROM OLD.original_stage_deadline_at
    OR NEW.deadline_paused_at IS DISTINCT FROM OLD.deadline_paused_at
    OR NEW.deadline_remaining_seconds IS DISTINCT FROM OLD.deadline_remaining_seconds
    OR NEW.deadline_overdue_at IS DISTINCT FROM OLD.deadline_overdue_at
    OR NEW.deadline_policy_version IS DISTINCT FROM OLD.deadline_policy_version
    OR NEW.deadline_extensions_used IS DISTINCT FROM OLD.deadline_extensions_used
  );

  v_trust_flags_changed := (
    NEW.provider_attributable_failure IS DISTINCT FROM OLD.provider_attributable_failure
    OR NEW.exclude_from_trust_metrics IS DISTINCT FROM OLD.exclude_from_trust_metrics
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
    IF v_wp03_ctx NOT IN ('open_dispute', 'resolve_dispute', 'appeal_dispute', 'decide_appeal', 'set_evidence_hold') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Dispute and evidence-preservation hold flags can only be updated via authorized dispute RPCs.';
    END IF;
  END IF;

  IF v_deadline_changed AND v_uid IS NOT NULL THEN
    IF v_wp04_ctx NOT IN ('respond_extension', 'sync_payment_review_timer', 'process_deadlines') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Stage deadline and timer fields are server-authoritative and cannot be modified directly.';
    END IF;
  END IF;

  IF OLD.status = 'completed' AND v_uid IS NOT NULL THEN
    IF NOT (
      NEW.status = OLD.status
      AND NOT v_financial_changed
      AND NOT v_delivery_completion_changed
      AND NOT v_deadline_changed
      AND (
        v_wp03_ctx IN ('open_dispute', 'resolve_dispute', 'appeal_dispute', 'decide_appeal', 'set_evidence_hold')
        OR (v_wp06_ctx = 'trust_attribution' AND v_trust_flags_changed AND NOT v_hold_changed)
      )
    ) THEN
      RAISE EXCEPTION 'COMPLETED_ORDER_LOCKED: Completed orders cannot be modified.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- CRITICAL P0-1 FIX: Recreate trigger for BOTH INSERT AND UPDATE!
DROP TRIGGER IF EXISTS trg_protect_service_request_columns ON public.service_requests;
CREATE TRIGGER trg_protect_service_request_columns
  BEFORE INSERT OR UPDATE ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_service_request_columns();

-- CRITICAL P0-1 FIX: Protect trust metric flags on BOTH INSERT AND UPDATE!
CREATE OR REPLACE FUNCTION public.guard_service_request_trust_metric_flags()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_role text := COALESCE(NULLIF(current_setting('request.jwt.claim.role', true), ''), current_user);
  v_is_authorized boolean := (
    v_role = 'service_role'
    OR auth.uid() IS NULL
    OR public.has_admin_permission('trust:manage')
    OR public.has_admin_permission('disputes:resolve')
  );
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (COALESCE(NEW.provider_attributable_failure, false) = true
        OR COALESCE(NEW.exclude_from_trust_metrics, false) = true)
       AND NOT v_is_authorized THEN
      RAISE EXCEPTION 'FORBIDDEN: Transaction trust metric attribution flags cannot be set on insert.';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.provider_attributable_failure IS DISTINCT FROM OLD.provider_attributable_failure
      OR NEW.exclude_from_trust_metrics IS DISTINCT FROM OLD.exclude_from_trust_metrics)
     AND NOT v_is_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN: Transaction trust metric attribution flags cannot be modified directly.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_service_request_trust_metric_flags ON public.service_requests;
CREATE TRIGGER trg_guard_service_request_trust_metric_flags
  BEFORE INSERT OR UPDATE OF provider_attributable_failure, exclude_from_trust_metrics
  ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_service_request_trust_metric_flags();

-- CRITICAL P0-5 FIX: Update `validate_service_request_status_transition` to check
-- `disputes:resolve` (not `requests:manage`) and allow `return_for_revision`.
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

  -- Trusted Audited Dispute Resolution (strictly inside `admin_resolve_request_dispute` with `disputes:resolve`)
  v_is_audited_dispute_resolution := (
    v_wp03_ctx = 'resolve_dispute'
    AND v_actor_id IS NOT NULL
    AND public.has_admin_permission('disputes:resolve')
    AND (
      NEW.status = 'cancelled'
      OR (OLD.status = 'delivered' AND NEW.status = 'completed')
      OR (OLD.status IN ('delivered', 'in_progress') AND NEW.status = 'revision_requested')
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

      IF NEW.status = 'accepted' AND NEW.delivery_type = 'remote' THEN
        SELECT s.price_amount INTO v_service_price
        FROM public.services s WHERE s.id = NEW.service_id;

        IF (v_service_price IS NULL OR v_service_price > 0)
           AND NOT public.provider_has_valid_active_payment_method(NEW.provider_id) THEN
          RAISE EXCEPTION 'REMOTE_PAYMENT_METHOD_REQUIRED: Provider must configure at least one valid active payment-receiving method before accepting a paid remote request.';
        END IF;
      END IF;
    ELSIF NEW.status = 'cancelled' THEN
      IF v_actor_id IS NOT NULL AND NOT v_is_customer THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the customer can cancel a pending request.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: pending requests can only transition to accepted, rejected, or cancelled.';
    END IF;
  ELSIF OLD.status = 'accepted' THEN
    IF NEW.status = 'in_progress' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_provider OR v_ctx <> 'start_execution') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Execution can only start via start_service_request_execution RPC after payment gates are satisfied.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: accepted requests can only transition to in_progress via start_service_request_execution.';
    END IF;
  ELSIF OLD.status = 'in_progress' THEN
    IF NEW.status = 'delivered' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_provider OR v_ctx <> 'submit_delivery') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Deliveries must be submitted via submit_request_delivery RPC.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: in_progress requests can only transition to delivered via submit_request_delivery.';
    END IF;
  ELSIF OLD.status = 'delivered' THEN
    IF NEW.status = 'revision_requested' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_customer OR v_ctx <> 'request_revision') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Revisions must be requested by the customer via request_delivery_revision RPC.';
      END IF;
    ELSIF NEW.status = 'completed' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_customer OR v_ctx <> 'confirm_delivery') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Only the customer can confirm delivery and complete the order via confirm_request_delivery_and_complete RPC.';
      END IF;
      IF COALESCE(OLD.has_active_dispute, false) = true OR COALESCE(NEW.has_active_dispute, false) = true THEN
        RAISE EXCEPTION 'DISPUTE_HOLD_ACTIVE: Cannot complete an order while an administrative dispute is active.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: delivered requests can only transition to revision_requested or completed.';
    END IF;
  ELSIF OLD.status = 'revision_requested' THEN
    IF NEW.status = 'in_progress' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_provider OR v_ctx <> 'start_execution') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Resuming work on revisions requires the assigned provider and start_service_request_execution RPC.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: revision_requested requests can only return to in_progress.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Harden `validate_payment_receipt_lifecycle`: verify authoritative size & MIME,
-- cap total/pending receipts per request, block uploads when remaining balance = 0.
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
  v_obj_size integer;
  v_obj_mime text;
  v_total_receipts integer := 0;
  v_pending_receipts integer := 0;
  v_gate jsonb;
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

      -- Block bogus receipt uploads after full balance is already confirmed
      v_gate := public.compute_request_payment_gate(v_req.id);
      IF COALESCE((v_gate->>'remaining_amount')::numeric, 1) <= 0 THEN
        RAISE EXCEPTION 'PAYMENT_ALREADY_SATISFIED: The agreed transaction amount has already been fully confirmed.';
      END IF;

      SELECT
        count(*)::integer,
        count(*) FILTER (WHERE status = 'pending_review')::integer
      INTO v_total_receipts, v_pending_receipts
      FROM public.payment_receipts
      WHERE request_id = v_req.id;

      IF v_total_receipts >= 20 THEN
        RAISE EXCEPTION 'RECEIPT_LIMIT_REACHED: Maximum number of payment receipts reached for this request.';
      END IF;
      IF v_pending_receipts >= 3 THEN
        RAISE EXCEPTION 'PENDING_RECEIPT_LIMIT_REACHED: Wait for existing pending payment receipts to be reviewed before uploading more.';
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

    -- Verify staged object exists AND validate authoritative size & MIME from storage.objects
    IF v_uid IS NOT NULL THEN
      SELECT
        CASE WHEN COALESCE(o.metadata->>'size', '') ~ '^[0-9]+$' THEN (o.metadata->>'size')::integer ELSE 0 END,
        lower(btrim(COALESCE(o.metadata->>'mimetype', '')))
      INTO v_obj_size, v_obj_mime
      FROM storage.objects o
      WHERE o.bucket_id = 'payment-receipts'
        AND o.name = v_clean_path;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'STAGED_RECEIPT_MISSING: Uploaded payment receipt file could not be verified in private storage.';
      END IF;

      IF v_obj_size <= 0 OR v_obj_size > 5242880 THEN
        RAISE EXCEPTION 'INVALID_RECEIPT_SIZE: Uploaded payment receipt is empty or exceeds the 5 MB limit.';
      END IF;

      IF v_obj_mime NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') THEN
        RAISE EXCEPTION 'INVALID_RECEIPT_MIME: Authoritative storage MIME type is not permitted.';
      END IF;

      NEW.receipt_file_size := v_obj_size;
      NEW.receipt_mime_type := v_obj_mime;
    END IF;

    IF NEW.status <> 'pending_review'
       OR NEW.reviewed_by IS NOT NULL
       OR NEW.reviewed_at IS NOT NULL
       OR NEW.rejection_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Newly uploaded receipts must start in pending_review status.';
    END IF;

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
    RAISE EXCEPTION 'Invalid payment receipt review status.';
  END IF;

  IF NEW.status = 'rejected' AND NULLIF(btrim(COALESCE(NEW.rejection_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Rejection reason is required when rejecting a payment receipt.';
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT pp.user_id INTO v_provider_user_id
    FROM public.provider_profiles pp
    WHERE pp.id = OLD.provider_id;

    IF v_provider_user_id IS NULL OR v_provider_user_id <> v_uid THEN
      RAISE EXCEPTION 'Only the assigned provider may review a payment receipt.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Prevent duplicate reuse of a single storage object across multiple payment receipts
CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_receipts_storage_path
  ON public.payment_receipts (receipt_storage_path);

-- Revoke stale direct UPDATE on `payment_receipts` (all reviews use `review_payment_receipt_atomic`)
DROP POLICY IF EXISTS "payment_receipts_update_assigned_provider_only" ON public.payment_receipts;
REVOKE UPDATE ON TABLE public.payment_receipts FROM authenticated;

-- Prevent even active admins from deleting committed payment receipt objects in Storage
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "payment_receipts_storage_delete_cleanup_or_admin" ON storage.objects;
    CREATE POLICY "payment_receipts_storage_delete_cleanup_or_admin"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'payment-receipts'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[2] = (select auth.uid())::text
        AND NOT EXISTS (
          SELECT 1
          FROM public.payment_receipts pr
          WHERE pr.receipt_storage_path = storage.objects.name
        )
      );
  END IF;
END;
$$;

-- CRITICAL P0-9 FIX: Enforce WP06 messaging/suspension restrictions inside `send_order_chat_message`
-- AND fix close-vs-read TOCTOU in `mark_order_chat_read` + cap `get_order_chat_unread_counts`
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('public.send_order_chat_message(uuid, text, uuid)'::regprocedure) INTO v_src;
  IF v_src IS NOT NULL AND position('evaluate_user_trust_capability_internal' IN v_src) = 0 THEN
    v_src := replace(
      v_src,
      'IF NOT public.is_account_active(v_uid) THEN',
      'IF COALESCE((app_private.evaluate_user_trust_capability_internal(v_uid, ''send_message'')->>''allowed'')::boolean, true) IS NOT TRUE THEN
    RAISE EXCEPTION ''TRUST_RESTRICTION_BLOCKED:restrict_messaging'';
  END IF;

  IF NOT public.is_account_active(v_uid) THEN'
    );
    EXECUTE v_src;
  END IF;
END;
$$;

DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('public.mark_order_chat_read(uuid, uuid)'::regprocedure) INTO v_src;
  IF v_src IS NOT NULL AND position('FOR SHARE' IN v_src) = 0 AND position('FOR UPDATE' IN v_src) = 0 THEN
    v_src := replace(
      v_src,
      'FROM public.service_requests
  WHERE id = p_request_id;',
      'FROM public.service_requests
  WHERE id = p_request_id
  FOR SHARE;'
    );
    EXECUTE v_src;
  END IF;
END;
$$;

-- ============================================================================
-- 6. Deadlines, Stage Timers, Extensions & Cron Starvation Fixes (P1-8, P1-9, P1-10)
-- ============================================================================

-- Restore legacy `in_progress` unapproved agreement support in `propose_request_financial_agreement`
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('public.propose_request_financial_agreement(uuid, text, numeric, text, numeric, text, boolean, integer)'::regprocedure) INTO v_src;
  IF v_src IS NOT NULL AND position('IF v_req.status <> ''accepted'' THEN' IN v_src) > 0 THEN
    v_src := replace(
      v_src,
      'IF v_req.status <> ''accepted'' THEN',
      'IF v_req.status NOT IN (''accepted'', ''in_progress'') THEN'
    );
    EXECUTE v_src;
  END IF;
END;
$$;

-- Fix dispute-resume early-return bug (`return_for_revision` must start `revision_delivery` timer)
CREATE OR REPLACE FUNCTION public.sync_service_request_stage_deadline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_policy jsonb := public.get_transaction_deadline_policy();
  v_policy_version integer := COALESCE((v_policy->>'policy_version')::integer, 1);
  v_auto_cancel_days integer := COALESCE((v_policy->>'auto_cancel_pending_days')::integer, 30);
  v_payment_window_hours integer := COALESCE((v_policy->>'payment_window_hours')::integer, 72);
  v_delivery_review_hours integer := COALESCE((v_policy->>'delivery_review_window_hours')::integer, 72);
  v_revision_hours integer := COALESCE((v_policy->>'revision_delivery_window_hours')::integer, 72);
  v_resume_secs integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.current_stage_type := 'provider_response';
    NEW.stage_started_at := COALESCE(NEW.created_at, v_now);
    NEW.stage_deadline_at := NEW.stage_started_at + make_interval(days => v_auto_cancel_days);
    NEW.original_stage_deadline_at := NEW.stage_deadline_at;
    NEW.deadline_paused_at := NULL;
    NEW.deadline_remaining_seconds := NULL;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_policy_version := v_policy_version;
    NEW.deadline_extensions_used := 0;
    RETURN NEW;
  END IF;

  IF NEW.status IN ('completed', 'rejected', 'cancelled') THEN
    NEW.current_stage_type := NULL;
    NEW.stage_deadline_at := NULL;
    NEW.deadline_paused_at := NULL;
    NEW.deadline_remaining_seconds := NULL;
    RETURN NEW;
  END IF;

  -- Dispute hold ACTIVATED -> pause participant deadline & preserve remaining seconds
  IF COALESCE(OLD.has_active_dispute, false) = false AND COALESCE(NEW.has_active_dispute, false) = true THEN
    IF NEW.deadline_paused_at IS NULL THEN
      NEW.deadline_paused_at := v_now;
      IF NEW.stage_deadline_at IS NOT NULL THEN
        NEW.deadline_remaining_seconds := GREATEST(
          0,
          FLOOR(EXTRACT(EPOCH FROM (NEW.stage_deadline_at - v_now)))::integer
        );
      ELSE
        NEW.deadline_remaining_seconds := NULL;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Dispute hold RELEASED: ONLY resume old timer & early-return if order status stayed the SAME.
  -- If status changed simultaneously (e.g., `return_for_revision` -> `revision_requested`),
  -- clear pause metadata and fall through to compute the new stage's deadline!
  IF COALESCE(OLD.has_active_dispute, false) = true AND COALESCE(NEW.has_active_dispute, false) = false THEN
    NEW.deadline_paused_at := NULL;
    NEW.deadline_remaining_seconds := NULL;
    IF NEW.status = OLD.status THEN
      IF OLD.deadline_paused_at IS NOT NULL AND OLD.stage_deadline_at IS NOT NULL THEN
        v_resume_secs := GREATEST(3600, COALESCE(OLD.deadline_remaining_seconds, 3600));
        NEW.stage_deadline_at := v_now + make_interval(secs => v_resume_secs);
        NEW.deadline_overdue_at := NULL;
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  IF OLD.status = 'pending' AND NEW.status = 'accepted' THEN
    NEW.current_stage_type := NULL;
    NEW.stage_started_at := v_now;
    NEW.stage_deadline_at := NULL;
    NEW.original_stage_deadline_at := NULL;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_policy_version := v_policy_version;
    RETURN NEW;
  END IF;

  IF OLD.agreement_status IS DISTINCT FROM 'approved'
     AND NEW.agreement_status = 'approved'
     AND NEW.status = 'accepted' THEN
    IF COALESCE(NEW.agreement_is_free, false) = false
       AND NEW.payment_timing IN ('upfront_full', 'partial_deposit') THEN
      NEW.current_stage_type := 'customer_payment';
      NEW.stage_started_at := v_now;
      NEW.stage_deadline_at := v_now + make_interval(hours => v_payment_window_hours);
      NEW.original_stage_deadline_at := NEW.stage_deadline_at;
      NEW.deadline_overdue_at := NULL;
      NEW.deadline_policy_version := v_policy_version;
    ELSE
      NEW.current_stage_type := NULL;
      NEW.stage_started_at := v_now;
      NEW.stage_deadline_at := NULL;
      NEW.original_stage_deadline_at := NULL;
      NEW.deadline_overdue_at := NULL;
      NEW.deadline_policy_version := v_policy_version;
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'accepted' AND NEW.status = 'in_progress' THEN
    NEW.current_stage_type := 'service_execution';
    NEW.stage_started_at := v_now;
    IF NEW.agreed_execution_duration_hours IS NOT NULL AND NEW.agreed_execution_duration_hours > 0 THEN
      NEW.stage_deadline_at := v_now + make_interval(hours => NEW.agreed_execution_duration_hours);
      NEW.original_stage_deadline_at := NEW.stage_deadline_at;
    ELSE
      NEW.stage_deadline_at := NULL;
      NEW.original_stage_deadline_at := NULL;
    END IF;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_paused_at := NULL;
    NEW.deadline_remaining_seconds := NULL;
    NEW.deadline_policy_version := v_policy_version;
    RETURN NEW;
  END IF;

  IF OLD.status = 'in_progress' AND NEW.status = 'delivered' THEN
    NEW.current_stage_type := 'delivery_review';
    NEW.stage_started_at := v_now;
    NEW.stage_deadline_at := v_now + make_interval(hours => v_delivery_review_hours);
    NEW.original_stage_deadline_at := NEW.stage_deadline_at;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_policy_version := v_policy_version;
    RETURN NEW;
  END IF;

  -- Entering `revision_requested` (from `delivered` or `in_progress` via dispute resolution)
  IF OLD.status IN ('delivered', 'in_progress') AND NEW.status = 'revision_requested' THEN
    NEW.current_stage_type := 'revision_delivery';
    NEW.stage_started_at := v_now;
    NEW.stage_deadline_at := v_now + make_interval(hours => v_revision_hours);
    NEW.original_stage_deadline_at := NEW.stage_deadline_at;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_policy_version := v_policy_version;
    RETURN NEW;
  END IF;

  IF OLD.status = 'revision_requested' AND NEW.status = 'in_progress' THEN
    NEW.current_stage_type := 'revision_delivery';
    IF NEW.stage_deadline_at IS NULL THEN
      NEW.stage_started_at := v_now;
      NEW.stage_deadline_at := v_now + make_interval(hours => v_revision_hours);
      NEW.original_stage_deadline_at := NEW.stage_deadline_at;
      NEW.deadline_policy_version := v_policy_version;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;

-- Auto-expire stale `pending_approval` extensions whenever stage or status advances (P1-5 / P1-10)
CREATE OR REPLACE FUNCTION public.expire_stale_deadline_extensions()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.current_stage_type IS DISTINCT FROM OLD.current_stage_type
     OR NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE public.request_deadline_extensions
    SET
      status = 'expired',
      reviewed_at = timezone('utc', now()),
      review_note = COALESCE(review_note, 'auto_expired_on_stage_change'),
      updated_at = timezone('utc', now())
    WHERE request_id = NEW.id
      AND status = 'pending_approval'
      AND (NEW.current_stage_type IS NULL OR stage_type IS DISTINCT FROM NEW.current_stage_type);
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.expire_stale_deadline_extensions() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_z_expire_stale_deadline_extensions ON public.service_requests;
CREATE TRIGGER trg_z_expire_stale_deadline_extensions
  AFTER UPDATE OF current_stage_type, status ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.expire_stale_deadline_extensions();

-- Harden `sync_payment_receipt_review_timer`:
-- 1) Prevent infinite deadline reset via bogus rejected receipts (resume saved remaining time, max 24h floor).
-- 2) Recompute `compute_request_payment_gate` on partial deposit confirmation so payment deadline stays active until satisfied.
CREATE OR REPLACE FUNCTION public.sync_payment_receipt_review_timer()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_policy jsonb := public.get_transaction_deadline_policy();
  v_policy_version integer := COALESCE((v_policy->>'policy_version')::integer, 1);
  v_review_hours integer := COALESCE((v_policy->>'payment_review_target_hours')::integer, 48);
  v_req public.service_requests%ROWTYPE;
  v_pending_count integer := 0;
  v_saved_remaining integer;
  v_restore_deadline timestamptz;
  v_gate jsonb;
BEGIN
  SELECT * INTO v_req
  FROM public.service_requests
  WHERE id = NEW.request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF v_req.status IN ('completed', 'rejected', 'cancelled') OR COALESCE(v_req.has_active_dispute, false) = true THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.status = 'pending_review' THEN
    IF v_req.status IN ('accepted', 'delivered') THEN
      v_saved_remaining := CASE
        WHEN v_req.current_stage_type IN ('customer_payment', 'delivery_review') AND v_req.stage_deadline_at IS NOT NULL
          THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (v_req.stage_deadline_at - v_now)))::integer)
        ELSE v_req.deadline_remaining_seconds
      END;

      PERFORM set_config('app.wp04_rpc_context', 'sync_payment_review_timer', true);
      UPDATE public.service_requests
      SET
        current_stage_type = 'provider_payment_review',
        stage_started_at = v_now,
        stage_deadline_at = v_now + make_interval(hours => v_review_hours),
        original_stage_deadline_at = COALESCE(v_req.original_stage_deadline_at, v_now + make_interval(hours => v_review_hours)),
        deadline_remaining_seconds = v_saved_remaining,
        deadline_overdue_at = NULL,
        deadline_policy_version = v_policy_version
      WHERE id = v_req.id;
      PERFORM set_config('app.wp04_rpc_context', '', true);
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'pending_review' AND NEW.status IN ('confirmed', 'rejected') THEN
    IF v_req.current_stage_type = 'provider_payment_review' THEN
      SELECT count(*)::integer INTO v_pending_count
      FROM public.payment_receipts pr
      WHERE pr.request_id = v_req.id
        AND pr.status = 'pending_review';

      IF v_pending_count = 0 THEN
        -- Restore prior remaining seconds (min 1h, capped at original remaining or 24h recovery floor — NEVER infinite 72h reset!)
        v_restore_deadline := v_now + make_interval(
          secs => GREATEST(3600, LEAST(COALESCE(v_req.deadline_remaining_seconds, 86400), 259200))
        );

        PERFORM set_config('app.wp04_rpc_context', 'sync_payment_review_timer', true);
        IF v_req.status = 'accepted' THEN
          v_gate := public.compute_request_payment_gate(v_req.id);
          IF COALESCE((v_gate->>'can_start_execution')::boolean, false) IS NOT TRUE THEN
            UPDATE public.service_requests
            SET
              current_stage_type = 'customer_payment',
              stage_started_at = v_now,
              stage_deadline_at = v_restore_deadline,
              deadline_remaining_seconds = NULL,
              deadline_overdue_at = NULL,
              deadline_policy_version = v_policy_version
            WHERE id = v_req.id;
          ELSE
            UPDATE public.service_requests
            SET
              current_stage_type = NULL,
              stage_deadline_at = NULL,
              deadline_remaining_seconds = NULL,
              deadline_overdue_at = NULL
            WHERE id = v_req.id;
          END IF;
        ELSIF v_req.status = 'delivered' THEN
          UPDATE public.service_requests
          SET
            current_stage_type = 'delivery_review',
            stage_started_at = v_now,
            stage_deadline_at = v_restore_deadline,
            deadline_remaining_seconds = NULL,
            deadline_overdue_at = NULL,
            deadline_policy_version = v_policy_version
          WHERE id = v_req.id;
        ELSE
          UPDATE public.service_requests
          SET
            current_stage_type = NULL,
            stage_deadline_at = NULL,
            deadline_remaining_seconds = NULL,
            deadline_overdue_at = NULL
          WHERE id = v_req.id;
        END IF;
        PERFORM set_config('app.wp04_rpc_context', '', true);
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Update partial dispute SLA index to cover ALL WP05 active/appealed statuses
DROP INDEX IF EXISTS public.idx_request_disputes_admin_deadline;
CREATE INDEX idx_request_disputes_admin_deadline
  ON public.request_disputes (admin_handling_deadline_at)
  WHERE status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
    AND admin_handling_deadline_at IS NOT NULL
    AND admin_handling_overdue_at IS NULL;

-- Fix cron permanent starvation, eliminate N+1 locale lookups, expand WP05 dispute SLA tracking,
-- and auto-release expired `retention_release_at` holds on closed orders (lawful chat-only purge).
CREATE OR REPLACE FUNCTION public.process_transaction_deadlines_and_reminders(
  p_batch_limit integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_batch_limit, 100), 250));
  v_policy jsonb := public.get_transaction_deadline_policy();
  v_reminder_hours integer := COALESCE((v_policy->>'reminder_before_hours')::integer, 24);
  v_reminders_sent integer := 0;
  v_overdue_marked integer := 0;
  v_overdue_notified integer := 0;
  v_dispute_sla_overdue integer := 0;
  v_retention_holds_released integer := 0;
  v_rec record;
  v_dispute_rec record;
  v_hold_rec record;
  v_inserted_id uuid;
  v_notif_id uuid;
  v_recipient_id uuid;
  v_recipient_role text;
  v_recipient_locale text;
  v_other_id uuid;
  v_other_role text;
  v_other_locale text;
BEGIN
  -- 1. Select ONLY rows with genuine pending work (eliminates permanent LIMIT-100 starvation!)
  FOR v_rec IN
    SELECT
      sr.id,
      sr.status,
      sr.customer_id,
      pp.user_id AS provider_user_id,
      sr.current_stage_type,
      sr.stage_deadline_at,
      sr.deadline_overdue_at,
      s.title_ar AS service_title_ar,
      NULLIF(btrim(s.title_en), '') AS service_title_en,
      COALESCE(cp.preferred_locale, 'ar') AS customer_locale,
      COALESCE(pp_prof.preferred_locale, 'ar') AS provider_locale
    FROM public.service_requests sr
    INNER JOIN public.provider_profiles pp ON pp.id = sr.provider_id
    INNER JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN public.profiles cp ON cp.id = sr.customer_id
    LEFT JOIN public.profiles pp_prof ON pp_prof.id = pp.user_id
    WHERE sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')
      AND sr.current_stage_type IS NOT NULL
      AND sr.stage_deadline_at IS NOT NULL
      AND sr.deadline_paused_at IS NULL
      AND COALESCE(sr.has_active_dispute, false) = false
      AND sr.stage_deadline_at <= (v_now + make_interval(hours => v_reminder_hours))
      AND (
        (
          sr.stage_deadline_at <= v_now
          AND (
            sr.deadline_overdue_at IS NULL
            OR NOT EXISTS (
              SELECT 1
              FROM public.request_deadline_reminders rdr
              WHERE rdr.request_id = sr.id
                AND rdr.stage_type = sr.current_stage_type
                AND rdr.reminder_kind = 'overdue_notice'
                AND rdr.deadline_snapshot_at = sr.stage_deadline_at
                AND rdr.recipient_id = CASE
                  WHEN sr.current_stage_type IN ('provider_response', 'provider_payment_review', 'service_execution', 'revision_delivery')
                    THEN pp.user_id
                  ELSE sr.customer_id
                END
            )
          )
        )
        OR (
          sr.stage_deadline_at > v_now
          AND NOT EXISTS (
            SELECT 1
            FROM public.request_deadline_reminders rdr
            WHERE rdr.request_id = sr.id
              AND rdr.stage_type = sr.current_stage_type
              AND rdr.reminder_kind = 'before_deadline'
              AND rdr.deadline_snapshot_at = sr.stage_deadline_at
              AND rdr.recipient_id = CASE
                WHEN sr.current_stage_type IN ('provider_response', 'provider_payment_review', 'service_execution', 'revision_delivery')
                  THEN pp.user_id
                ELSE sr.customer_id
              END
          )
        )
      )
    ORDER BY sr.stage_deadline_at ASC
    LIMIT v_limit
    FOR UPDATE OF sr SKIP LOCKED
  LOOP
    IF v_rec.current_stage_type IN ('provider_response', 'provider_payment_review', 'service_execution', 'revision_delivery') THEN
      v_recipient_id := v_rec.provider_user_id;
      v_recipient_role := 'provider';
      v_recipient_locale := v_rec.provider_locale;
      v_other_id := v_rec.customer_id;
      v_other_role := 'customer';
      v_other_locale := v_rec.customer_locale;
    ELSE
      v_recipient_id := v_rec.customer_id;
      v_recipient_role := 'customer';
      v_recipient_locale := v_rec.customer_locale;
      v_other_id := v_rec.provider_user_id;
      v_other_role := 'provider';
      v_other_locale := v_rec.provider_locale;
    END IF;

    IF v_recipient_id IS NULL THEN
      CONTINUE;
    END IF;

    IF v_rec.stage_deadline_at <= v_now THEN
      IF v_rec.deadline_overdue_at IS NULL THEN
        PERFORM set_config('app.wp04_rpc_context', 'process_deadlines', true);
        UPDATE public.service_requests
        SET deadline_overdue_at = v_now
        WHERE id = v_rec.id;
        PERFORM set_config('app.wp04_rpc_context', '', true);
        v_overdue_marked := v_overdue_marked + 1;
      END IF;

      v_inserted_id := NULL;
      INSERT INTO public.request_deadline_reminders (
        request_id, stage_type, reminder_kind, deadline_snapshot_at, recipient_id
      ) VALUES (
        v_rec.id, v_rec.current_stage_type, 'overdue_notice', v_rec.stage_deadline_at, v_recipient_id
      )
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_inserted_id;

      IF v_inserted_id IS NOT NULL THEN
        INSERT INTO public.notifications (
          recipient_id, type, title, message, related_entity_id, is_read
        ) VALUES (
          v_recipient_id,
          CASE WHEN v_recipient_role = 'provider' THEN 'deadline_overdue_for_provider' ELSE 'deadline_overdue_for_customer' END,
          CASE WHEN v_recipient_locale = 'en' THEN 'Stage Deadline Overdue' ELSE 'تم تجاوز مهلة المرحلة الحالية' END,
          left(
            CASE
              WHEN v_recipient_locale = 'en' THEN format(
                'The current stage deadline for "%s" has passed. Please take action, request an extension, or request administrative assistance.',
                COALESCE(v_rec.service_title_en, v_rec.service_title_ar, 'Service')
              )
              ELSE format(
                'انتهت مهلة المرحلة الحالية لطلب خدمة "%s". يرجى اتخاذ الإجراء المطلوب أو طلب تمديد المهلة أو طلب مساعدة إدارية.',
                COALESCE(v_rec.service_title_ar, v_rec.service_title_en, 'خدمة')
              )
            END,
            1000
          ),
          v_rec.id,
          false
        )
        RETURNING id INTO v_notif_id;

        UPDATE public.request_deadline_reminders SET notification_id = v_notif_id WHERE id = v_inserted_id;
        v_overdue_notified := v_overdue_notified + 1;
      END IF;

      IF v_rec.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested')
         AND v_other_id IS NOT NULL AND v_other_id <> v_recipient_id THEN
        v_inserted_id := NULL;
        INSERT INTO public.request_deadline_reminders (
          request_id, stage_type, reminder_kind, deadline_snapshot_at, recipient_id
        ) VALUES (
          v_rec.id, v_rec.current_stage_type, 'overdue_notice', v_rec.stage_deadline_at, v_other_id
        )
        ON CONFLICT DO NOTHING
        RETURNING id INTO v_inserted_id;

        IF v_inserted_id IS NOT NULL THEN
          INSERT INTO public.notifications (
            recipient_id, type, title, message, related_entity_id, is_read
          ) VALUES (
            v_other_id,
            CASE WHEN v_other_role = 'provider' THEN 'deadline_overdue_for_provider' ELSE 'deadline_overdue_for_customer' END,
            CASE WHEN v_other_locale = 'en' THEN 'Order Stage Deadline Overdue' ELSE 'تجاوز مهلة مرحلة في الطلب' END,
            left(
              CASE
                WHEN v_other_locale = 'en' THEN format(
                  'The current stage deadline on "%s" has passed. You may review options for extension, revision, or administrative assistance.',
                  COALESCE(v_rec.service_title_en, v_rec.service_title_ar, 'Service')
                )
                ELSE format(
                  'انتهت مهلة المرحلة الحالية على طلب خدمة "%s". يمكنك متابعة خيارات التمديد أو التعديل أو طلب المساعدة الإدارية.',
                  COALESCE(v_rec.service_title_ar, v_rec.service_title_en, 'خدمة')
                )
              END,
              1000
            ),
            v_rec.id,
            false
          )
          RETURNING id INTO v_notif_id;

          UPDATE public.request_deadline_reminders SET notification_id = v_notif_id WHERE id = v_inserted_id;
          v_overdue_notified := v_overdue_notified + 1;
        END IF;
      END IF;
    ELSE
      v_inserted_id := NULL;
      INSERT INTO public.request_deadline_reminders (
        request_id, stage_type, reminder_kind, deadline_snapshot_at, recipient_id
      ) VALUES (
        v_rec.id, v_rec.current_stage_type, 'before_deadline', v_rec.stage_deadline_at, v_recipient_id
      )
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_inserted_id;

      IF v_inserted_id IS NOT NULL THEN
        INSERT INTO public.notifications (
          recipient_id, type, title, message, related_entity_id, is_read
        ) VALUES (
          v_recipient_id,
          CASE WHEN v_recipient_role = 'provider' THEN 'deadline_reminder_for_provider' ELSE 'deadline_reminder_for_customer' END,
          CASE WHEN v_recipient_locale = 'en' THEN 'Upcoming Stage Deadline Reminder' ELSE 'تذكير بقرب انتهاء مهلة المرحلة' END,
          left(
            CASE
              WHEN v_recipient_locale = 'en' THEN format(
                'Reminder: the current stage deadline for "%s" is approaching soon. Review the order to stay on schedule.',
                COALESCE(v_rec.service_title_en, v_rec.service_title_ar, 'Service')
              )
              ELSE format(
                'تذكير: تقترب مهلة المرحلة الحالية لطلب خدمة "%s" من الانتهاء قريباً. يرجى مراجعة الطلب واتخاذ الإجراء المناسب.',
                COALESCE(v_rec.service_title_ar, v_rec.service_title_en, 'خدمة')
              )
            END,
            1000
          ),
          v_rec.id,
          false
        )
        RETURNING id INTO v_notif_id;

        UPDATE public.request_deadline_reminders SET notification_id = v_notif_id WHERE id = v_inserted_id;
        v_reminders_sent := v_reminders_sent + 1;
      END IF;
    END IF;
  END LOOP;

  -- 2. Track unpaused administrative dispute handling SLA targets across ALL WP05 active/appealed statuses
  FOR v_dispute_rec IN
    SELECT d.id, d.request_id, d.admin_handling_deadline_at
    FROM public.request_disputes d
    WHERE d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
      AND d.admin_handling_deadline_at IS NOT NULL
      AND d.admin_handling_deadline_at <= v_now
      AND d.admin_handling_overdue_at IS NULL
    ORDER BY d.admin_handling_deadline_at ASC
    LIMIT v_limit
    FOR UPDATE OF d SKIP LOCKED
  LOOP
    PERFORM set_config('app.wp03_rpc_context', 'set_evidence_hold', true);
    UPDATE public.request_disputes
    SET admin_handling_overdue_at = v_now
    WHERE id = v_dispute_rec.id;
    PERFORM set_config('app.wp03_rpc_context', '', true);
    v_dispute_sla_overdue := v_dispute_sla_overdue + 1;
  END LOOP;

  -- 3. Auto-release expired `retention_release_at` holds on closed orders (lawful ephemeral chat-only purge)
  FOR v_hold_rec IN
    SELECT sr.id
    FROM public.service_requests sr
    WHERE sr.status IN ('completed', 'rejected', 'cancelled')
      AND COALESCE(sr.evidence_preservation_hold, false) = true
      AND COALESCE(sr.has_active_dispute, false) = false
      AND EXISTS (
        SELECT 1 FROM public.request_disputes d0
        WHERE d0.request_id = sr.id
          AND d0.retention_release_at IS NOT NULL
          AND d0.retention_release_at <= v_now
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.request_disputes d1
        WHERE d1.request_id = sr.id
          AND (
            d1.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
            OR d1.appeal_status = 'pending'
            OR (d1.preserve_evidence_hold = true AND (d1.retention_release_at IS NULL OR d1.retention_release_at > v_now))
          )
      )
    LIMIT v_limit
    FOR UPDATE OF sr SKIP LOCKED
  LOOP
    PERFORM set_config('app.wp03_rpc_context', 'set_evidence_hold', true);
    UPDATE public.request_disputes
    SET preserve_evidence_hold = false
    WHERE request_id = v_hold_rec.id
      AND preserve_evidence_hold = true
      AND retention_release_at IS NOT NULL
      AND retention_release_at <= v_now;

    UPDATE public.service_requests
    SET evidence_preservation_hold = false
    WHERE id = v_hold_rec.id;
    PERFORM set_config('app.wp03_rpc_context', '', true);
    v_retention_holds_released := v_retention_holds_released + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'executed_at', v_now,
    'batch_limit', v_limit,
    'reminders_sent', v_reminders_sent,
    'overdue_marked', v_overdue_marked,
    'overdue_notified', v_overdue_notified,
    'dispute_sla_overdue', v_dispute_sla_overdue,
    'retention_holds_released', v_retention_holds_released
  );
END;
$$;

-- ============================================================================
-- 7. WP05 Disputes & Safety Reports Complete Repair & Hardening
-- ============================================================================

-- CRITICAL P0-6 FIX: Drop stale 4-arg RBAC bypass overload!
DROP FUNCTION IF EXISTS public.admin_resolve_request_dispute(uuid, text, text, boolean);

-- CRITICAL P0-5 FIX: Update `guard_request_disputes_integrity()` for ALL WP05 statuses & RPC contexts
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

  -- TG_OP = 'UPDATE': immutable core submission columns
  IF NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.opened_by IS DISTINCT FROM OLD.opened_by
     OR NEW.opened_by_role IS DISTINCT FROM OLD.opened_by_role
     OR NEW.reason_category IS DISTINCT FROM OLD.reason_category
     OR NEW.summary IS DISTINCT FROM OLD.summary
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'DISPUTE_CONTENT_IMMUTABLE: Core dispute submission details cannot be altered.';
  END IF;

  IF OLD.status IN ('resolved', 'resolved_resume', 'resolved_cancelled', 'resolved_completed', 'dismissed') THEN
    IF v_ctx = 'appeal_dispute' AND NEW.status = 'appealed' THEN
      -- Original resolution metadata stays immutable while appeal opens
      IF NEW.resolution_outcome IS DISTINCT FROM OLD.resolution_outcome
         OR NEW.resolution_note IS DISTINCT FROM OLD.resolution_note
         OR NEW.resolved_by IS DISTINCT FROM OLD.resolved_by
         OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at THEN
        RAISE EXCEPTION 'DISPUTE_ALREADY_RESOLVED: Original resolution cannot be altered when opening an appeal.';
      END IF;
      RETURN NEW;
    END IF;

    -- Otherwise only `preserve_evidence_hold` toggle via `set_evidence_hold` is permitted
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
  ELSIF OLD.status = 'appealed' THEN
    IF auth.uid() IS NOT NULL AND v_ctx NOT IN ('decide_appeal', 'manage_dispute', 'participant_response', 'set_evidence_hold') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Appealed dispute updates must execute via authorized dispute appeal RPCs.';
    END IF;
  ELSE
    -- Active WP05 statuses: submitted, open, awaiting_response, under_review, awaiting_evidence
    IF auth.uid() IS NOT NULL AND v_ctx NOT IN (
      'manage_dispute',
      'participant_response',
      'resolve_dispute',
      'set_evidence_hold'
    ) THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Dispute updates must execute via authorized dispute RPCs.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Add per-request dispute cap (`max 3`) in `open_request_dispute`
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('public.open_request_dispute(uuid, text, text)'::regprocedure) INTO v_src;
  IF v_src IS NOT NULL AND position('DISPUTE_LIMIT_REACHED' IN v_src) = 0 THEN
    v_src := replace(
      v_src,
      'IF COALESCE(v_req.has_active_dispute, false) = true',
      'IF (SELECT count(*) FROM public.request_disputes d_cnt WHERE d_cnt.request_id = v_req.id) >= 3 THEN
    RAISE EXCEPTION ''DISPUTE_LIMIT_REACHED: Maximum number of disputes reached for this transaction.'';
  END IF;

  IF COALESCE(v_req.has_active_dispute, false) = true'
    );
    EXECUTE v_src;
  END IF;
END;
$$;

-- Fix lock order & RPC context in `submit_dispute_participant_response`
CREATE OR REPLACE FUNCTION public.submit_dispute_participant_response(
  p_dispute_id uuid,
  p_message text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_msg text := NULLIF(btrim(COALESCE(p_message, '')), '');
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_actor_role text;
  v_counterparty_id uuid;
  v_counterparty_locale text := 'ar';
  v_entry_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_dispute_id IS NULL OR v_clean_msg IS NULL OR char_length(v_clean_msg) < 5 OR char_length(v_clean_msg) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Response message must be between 5 and 2000 characters.';
  END IF;

  -- Lock parent `service_requests` FIRST, then `request_disputes` SECOND
  SELECT sr.* INTO v_req
  FROM public.service_requests sr
  JOIN public.request_disputes d ON d.request_id = sr.id
  WHERE d.id = p_dispute_id
  FOR UPDATE OF sr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;

  IF v_dispute.status NOT IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed') THEN
    RAISE EXCEPTION 'DISPUTE_NOT_OPEN: Responses can only be added to active or appealed dispute cases.';
  END IF;

  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;

  IF v_uid = v_req.customer_id THEN
    v_actor_role := 'customer';
    v_counterparty_id := v_provider_user_id;
  ELSIF v_provider_user_id IS NOT NULL AND v_uid = v_provider_user_id THEN
    v_actor_role := 'provider';
    v_counterparty_id := v_req.customer_id;
  ELSE
    RAISE EXCEPTION 'FORBIDDEN: Only participants in this transaction may respond to this case.';
  END IF;

  INSERT INTO public.dispute_case_entries (
    dispute_id, author_id, author_role, entry_type, visibility, body
  ) VALUES (
    v_dispute.id, v_uid, v_actor_role, 'participant_response', 'participants_and_admins', v_clean_msg
  ) RETURNING id INTO v_entry_id;

  IF v_dispute.status = 'awaiting_response' THEN
    PERFORM set_config('app.wp03_rpc_context', 'participant_response', true);
    UPDATE public.request_disputes
    SET status = 'under_review', updated_at = timezone('utc', now())
    WHERE id = v_dispute.id;
  END IF;

  IF v_counterparty_id IS NOT NULL AND v_counterparty_id <> v_uid THEN
    SELECT COALESCE(preferred_locale, 'ar') INTO v_counterparty_locale FROM public.profiles WHERE id = v_counterparty_id;
    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_counterparty_id,
      CASE WHEN v_actor_role = 'customer' THEN 'dispute_response_for_provider' ELSE 'dispute_response_for_customer' END,
      CASE WHEN v_counterparty_locale = 'en' THEN 'New response on dispute ' || v_dispute.case_number ELSE 'رد جديد على ملف النزاع ' || v_dispute.case_number END,
      CASE WHEN v_counterparty_locale = 'en' THEN 'The other party added a response to the active dispute case.' ELSE 'أضاف الطرف الآخر رداً توضيحياً جديداً في ملف النزاع النشط.' END,
      v_req.id,
      false
    );
  END IF;

  RETURN jsonb_build_object('entry_id', v_entry_id, 'dispute_id', v_dispute.id);
END;
$$;

-- Fix lock order, exact MIME match, authoritative metadata & backslash check in `attach_dispute_evidence`
CREATE OR REPLACE FUNCTION public.attach_dispute_evidence(
  p_dispute_id uuid,
  p_storage_path text,
  p_file_name text,
  p_mime_type text,
  p_file_size integer,
  p_description text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_path text := btrim(COALESCE(p_storage_path, ''));
  v_clean_name text := left(regexp_replace(btrim(COALESCE(p_file_name, 'evidence')), '[\x00-\x1f"\\/]+', '_', 'g'), 255);
  v_clean_mime text := lower(btrim(COALESCE(p_mime_type, '')));
  v_clean_desc text := NULLIF(btrim(COALESCE(p_description, '')), '');
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_actor_role text;
  v_policy jsonb := public.get_dispute_resolution_policy();
  v_max_files integer := COALESCE((v_policy->>'max_evidence_files_per_case')::integer, 10);
  v_max_bytes integer := COALESCE((v_policy->>'max_evidence_file_bytes')::integer, 10485760);
  v_existing_count integer := 0;
  v_obj_size integer;
  v_obj_mime text;
  v_evidence_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF v_clean_path = '' OR v_clean_path LIKE '%..%' OR v_clean_path LIKE '/%' OR v_clean_path LIKE '%\%' THEN
    RAISE EXCEPTION 'INVALID_EVIDENCE_PATH: Storage path is invalid.';
  END IF;

  IF v_clean_mime NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain') THEN
    RAISE EXCEPTION 'UNSUPPORTED_EVIDENCE_MIME: Unsupported evidence file type.';
  END IF;

  -- Lock parent `service_requests` FIRST, then `request_disputes` SECOND
  SELECT sr.* INTO v_req
  FROM public.service_requests sr
  JOIN public.request_disputes d ON d.request_id = sr.id
  WHERE d.id = p_dispute_id
  FOR UPDATE OF sr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;

  IF v_dispute.status NOT IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed') THEN
    RAISE EXCEPTION 'DISPUTE_NOT_OPEN: Evidence can only be attached to active or appealed dispute cases.';
  END IF;

  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;

  IF v_uid = v_req.customer_id THEN
    v_actor_role := 'customer';
  ELSIF v_provider_user_id IS NOT NULL AND v_uid = v_provider_user_id THEN
    v_actor_role := 'provider';
  ELSIF public.has_admin_permission('disputes:manage') THEN
    v_actor_role := 'admin';
  ELSE
    RAISE EXCEPTION 'FORBIDDEN: You are not authorized to attach evidence to this case.';
  END IF;

  IF v_clean_path NOT LIKE (v_dispute.id::text || '/' || v_uid::text || '/%') THEN
    RAISE EXCEPTION 'INVALID_EVIDENCE_PATH: Storage object must belong to this dispute case and uploader.';
  END IF;

  SELECT count(*) INTO v_existing_count
  FROM public.dispute_case_evidence
  WHERE dispute_id = v_dispute.id;

  IF v_existing_count >= v_max_files THEN
    RAISE EXCEPTION 'EVIDENCE_LIMIT_REACHED: Maximum evidence files reached for this case.';
  END IF;

  SELECT
    CASE WHEN COALESCE(o.metadata->>'size', '') ~ '^[0-9]+$' THEN (o.metadata->>'size')::integer ELSE 0 END,
    lower(btrim(COALESCE(o.metadata->>'mimetype', '')))
  INTO v_obj_size, v_obj_mime
  FROM storage.objects o
  WHERE o.bucket_id = 'dispute-evidence'
    AND o.name = v_clean_path;

  IF NOT FOUND OR v_obj_size IS NULL OR v_obj_size <= 0 THEN
    RAISE EXCEPTION 'EVIDENCE_OBJECT_MISSING: Uploaded evidence file could not be verified in private storage.';
  END IF;

  IF v_obj_size > v_max_bytes THEN
    RAISE EXCEPTION 'EVIDENCE_FILE_TOO_LARGE: Evidence file exceeds maximum allowed size.';
  END IF;

  IF v_obj_mime NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain')
     OR v_obj_mime <> v_clean_mime THEN
    RAISE EXCEPTION 'UNSUPPORTED_EVIDENCE_MIME: Verified storage MIME type does not match allowed type.';
  END IF;

  INSERT INTO public.dispute_case_evidence (
    dispute_id,
    request_id,
    uploaded_by,
    uploader_role,
    storage_path,
    file_name,
    mime_type,
    file_size,
    description,
    visibility
  ) VALUES (
    v_dispute.id,
    v_req.id,
    v_uid,
    v_actor_role,
    v_clean_path,
    v_clean_name,
    v_obj_mime,
    v_obj_size,
    left(v_clean_desc, 500),
    'participants_and_admins'
  ) RETURNING id INTO v_evidence_id;

  RETURN jsonb_build_object(
    'evidence_id', v_evidence_id,
    'dispute_id', v_dispute.id,
    'file_size', v_obj_size
  );
END;
$$;

-- Set `appeal_dispute` RPC context in `request_dispute_appeal`
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('public.request_dispute_appeal(uuid, text)'::regprocedure) INTO v_src;
  IF v_src IS NOT NULL AND position('set_config(''app.wp03_rpc_context'', ''open_dispute'', true)' IN v_src) > 0 THEN
    v_src := replace(
      v_src,
      'set_config(''app.wp03_rpc_context'', ''open_dispute'', true)',
      'set_config(''app.wp03_rpc_context'', ''appeal_dispute'', true)'
    );
    EXECUTE v_src;
  END IF;
END;
$$;

-- Lock reporter profile row & add partial unique index against duplicate open safety reports
CREATE UNIQUE INDEX IF NOT EXISTS uq_safety_reports_one_open_per_target
  ON public.safety_reports (
    reporter_id,
    target_type,
    COALESCE(target_provider_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(target_service_id, '00000000-0000-0000-0000-000000000000'::uuid),
    COALESCE(target_user_id, '00000000-0000-0000-0000-000000000000'::uuid)
  )
  WHERE status IN ('submitted', 'under_review', 'awaiting_evidence');

DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('public.submit_safety_report(text, uuid, text, text)'::regprocedure) INTO v_src;
  IF v_src IS NOT NULL AND position('FOR UPDATE' IN v_src) = 0 THEN
    v_src := replace(
      v_src,
      'SELECT count(*) INTO v_recent_count',
      'PERFORM 1 FROM public.profiles WHERE id = v_uid FOR UPDATE;
  SELECT count(*) INTO v_recent_count'
    );
    EXECUTE v_src;
  END IF;
END;
$$;

-- CRITICAL P0-4 FIX: Fix non-existent columns in `admin_get_dispute_case_detail`
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('public.admin_get_dispute_case_detail(uuid)'::regprocedure) INTO v_src;
  IF v_src IS NOT NULL THEN
    v_src := replace(v_src, '''note'', h.note,', '''note'', h.reason,');
    v_src := replace(v_src, '''summary'', dl.delivery_note,', '''summary'', dl.summary,');
    v_src := replace(v_src, '''revisionReason'', dl.revision_reason,', '''revisionReason'', dl.customer_feedback,');
    EXECUTE v_src;
  END IF;
END;
$$;

-- Fix `confirm_request_delivery_and_complete` to check ALL WP05 active/appealed dispute statuses
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('public.confirm_request_delivery_and_complete(uuid, uuid)'::regprocedure) INTO v_src;
  IF v_src IS NOT NULL AND position('AND d.status IN (''open'', ''under_review'')' IN v_src) > 0 THEN
    v_src := replace(
      v_src,
      'AND d.status IN (''open'', ''under_review'')',
      'AND d.status IN (''submitted'', ''open'', ''awaiting_response'', ''under_review'', ''awaiting_evidence'', ''appealed'')'
    );
    EXECUTE v_src;
  END IF;
END;
$$;

-- CRITICAL P0-3, P0-5, P2-7 FIX: Repair `admin_manage_dispute_case`
CREATE OR REPLACE FUNCTION public.admin_manage_dispute_case(
  p_dispute_id uuid,
  p_action text,
  p_priority text DEFAULT NULL,
  p_assigned_admin_id uuid DEFAULT NULL,
  p_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_clean_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_target_assignee uuid;
  v_assignee_ok boolean := false;
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_now timestamptz := timezone('utc', now());
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('disputes:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:manage permission required.';
  END IF;

  -- Lock parent `service_requests` FIRST, then `request_disputes` SECOND
  SELECT sr.* INTO v_req
  FROM public.service_requests sr
  JOIN public.request_disputes d ON d.request_id = sr.id
  WHERE d.id = p_dispute_id
  FOR UPDATE OF sr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;
  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;

  IF v_admin_id = v_req.customer_id OR (v_provider_user_id IS NOT NULL AND v_admin_id = v_provider_user_id) THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: An administrator cannot manage a dispute on their own transaction.';
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'manage_dispute', true);

  IF v_action = 'assign' THEN
    v_target_assignee := COALESCE(p_assigned_admin_id, v_admin_id);
    IF v_target_assignee = v_req.customer_id OR (v_provider_user_id IS NOT NULL AND v_target_assignee = v_provider_user_id) THEN
      RAISE EXCEPTION 'CONFLICT_OF_INTEREST: Cannot assign a dispute to a participant in the transaction.';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.profiles p
      LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
      WHERE p.id = v_target_assignee
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          ar.role = 'super_admin'
          OR (NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = p.id) AND p.role = 'admin')
          OR (
            ar.role IN ('admin', 'support_admin')
            AND EXISTS (
              SELECT 1 FROM unnest(COALESCE(ar.permissions, ARRAY[]::text[])) perm
              WHERE lower(btrim(perm)) IN ('disputes:read', 'disputes:manage', 'disputes:resolve')
            )
          )
        )
    ) INTO v_assignee_ok;

    IF NOT v_assignee_ok THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Assigned administrator does not hold active disputes permission.';
    END IF;

    UPDATE public.request_disputes
    SET assigned_admin_id = v_target_assignee,
        status = CASE WHEN status IN ('submitted', 'open') THEN 'under_review' ELSE status END,
        updated_at = v_now
    WHERE id = v_dispute.id;
  ELSIF v_action = 'set_priority' THEN
    IF p_priority NOT IN ('low', 'normal', 'high', 'urgent') THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Invalid priority.';
    END IF;
    UPDATE public.request_disputes
    SET priority = p_priority, updated_at = v_now
    WHERE id = v_dispute.id;
  ELSIF v_action = 'request_evidence' THEN
    IF v_clean_note IS NULL OR char_length(v_clean_note) < 5 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Please specify what additional evidence is requested.';
    END IF;
    UPDATE public.request_disputes
    SET status = 'awaiting_evidence', assigned_admin_id = COALESCE(assigned_admin_id, v_admin_id), updated_at = v_now
    WHERE id = v_dispute.id;
    INSERT INTO public.dispute_case_entries (
      dispute_id, author_id, author_role, entry_type, visibility, body
    ) VALUES (
      v_dispute.id, v_admin_id, 'admin', 'evidence_request', 'participants_and_admins', v_clean_note
    );
  ELSIF v_action = 'add_internal_note' THEN
    IF v_clean_note IS NULL OR char_length(v_clean_note) < 5 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Internal note must be at least 5 characters.';
    END IF;
    INSERT INTO public.dispute_case_entries (
      dispute_id, author_id, author_role, entry_type, visibility, body
    ) VALUES (
      v_dispute.id, v_admin_id, 'admin', 'internal_note', 'admins_only', v_clean_note
    );
  ELSIF v_action = 'mark_under_review' THEN
    UPDATE public.request_disputes
    SET status = 'under_review', assigned_admin_id = COALESCE(assigned_admin_id, v_admin_id), updated_at = v_now
    WHERE id = v_dispute.id;
  ELSIF v_action = 'request_response' THEN
    IF v_clean_note IS NULL OR char_length(v_clean_note) < 5 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Please explain what response is requested.';
    END IF;
    UPDATE public.request_disputes
    SET status = 'awaiting_response', assigned_admin_id = COALESCE(assigned_admin_id, v_admin_id), updated_at = v_now
    WHERE id = v_dispute.id;
    INSERT INTO public.dispute_case_entries (
      dispute_id, author_id, author_role, entry_type, visibility, body
    ) VALUES (
      v_dispute.id, v_admin_id, 'admin', 'status_change', 'participants_and_admins', v_clean_note
    );
  ELSE
    RAISE EXCEPTION 'VALIDATION_ERROR: Unknown case management action.';
  END IF;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'request_dispute',
    v_dispute.id::text,
    'dispute_' || v_action,
    jsonb_build_object('status', v_dispute.status, 'priority', v_dispute.priority),
    jsonb_build_object('case_number', v_dispute.case_number, 'action', v_action, 'priority', p_priority, 'assigned_admin_id', v_target_assignee),
    v_clean_note
  );

  RETURN jsonb_build_object('ok', true, 'dispute_id', v_dispute.id, 'action', v_action);
END;
$$;

-- CRITICAL P0-3 & P0-5 FIX: Repair `admin_resolve_request_dispute` (6-arg)
CREATE OR REPLACE FUNCTION public.admin_resolve_request_dispute(
  p_dispute_id uuid,
  p_resolution_outcome text,
  p_resolution_note text,
  p_keep_evidence_hold boolean DEFAULT false,
  p_findings_summary text DEFAULT NULL,
  p_participant_visible_reason text DEFAULT NULL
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
  v_findings text := COALESCE(NULLIF(btrim(COALESCE(p_findings_summary, '')), ''), v_clean_note);
  v_public_reason text := COALESCE(NULLIF(btrim(COALESCE(p_participant_visible_reason, '')), ''), v_clean_note);
  v_keep_hold boolean := COALESCE(p_keep_evidence_hold, false);
  v_policy jsonb := public.get_dispute_resolution_policy();
  v_appeal_days integer := COALESCE((v_policy->>'appeal_window_days')::integer, 7);
  v_retention_days integer := COALESCE((v_policy->>'post_closure_chat_retention_days')::integer, 7);
  v_target_request_id uuid;
  v_req public.service_requests%ROWTYPE;
  v_dispute public.request_disputes%ROWTYPE;
  v_delivery public.request_deliveries%ROWTYPE;
  v_provider_user_id uuid;
  v_gate jsonb;
  v_next_dispute_status text;
  v_next_order_status text;
  v_now timestamptz := timezone('utc', now());
  v_retention_until timestamptz;
  v_appeal_until timestamptz;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('disputes:resolve') THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:resolve permission required.';
  END IF;

  IF p_dispute_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: dispute_id is required.';
  END IF;

  IF v_outcome NOT IN (
    'return_for_revision',
    'dismiss_dispute',
    'restore_transaction',
    'resume_normal_workflow',
    'admin_cancel_order',
    'record_confirmed_settlement',
    'refer_trust_safety',
    'exceptional_complete_order'
  ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid dispute resolution outcome.';
  END IF;

  IF v_clean_note IS NULL OR char_length(v_clean_note) < 10 OR char_length(v_clean_note) > 2000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Evidence-based resolution reason (10..2000 characters) is required.';
  END IF;

  SELECT d.request_id INTO v_target_request_id FROM public.request_disputes d WHERE d.id = p_dispute_id;
  IF v_target_request_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute record was not found.';
  END IF;

  SELECT * INTO v_req FROM public.service_requests WHERE id = v_target_request_id FOR UPDATE;
  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;

  IF v_dispute.status NOT IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence') THEN
    RAISE EXCEPTION 'DISPUTE_ALREADY_RESOLVED: This dispute has already been resolved.';
  END IF;

  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;

  IF v_admin_id = v_req.customer_id OR (v_provider_user_id IS NOT NULL AND v_admin_id = v_provider_user_id) THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: An administrator cannot resolve a dispute on their own transaction.';
  END IF;

  v_next_order_status := v_req.status;
  v_appeal_until := v_now + make_interval(days => v_appeal_days);
  v_retention_until := v_now + make_interval(days => GREATEST(v_retention_days, v_appeal_days));

  IF v_outcome IN ('restore_transaction', 'resume_normal_workflow') THEN
    v_next_dispute_status := 'resolved_resume';
  ELSIF v_outcome = 'dismiss_dispute' THEN
    v_next_dispute_status := 'dismissed';
  ELSIF v_outcome = 'return_for_revision' THEN
    IF v_req.status NOT IN ('delivered', 'in_progress', 'revision_requested') THEN
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Order can only be returned for revision from delivered or in_progress.';
    END IF;
    v_next_dispute_status := 'resolved';
    v_next_order_status := 'revision_requested';
  ELSIF v_outcome = 'admin_cancel_order' THEN
    IF v_req.status IN ('completed', 'rejected', 'cancelled') THEN
      RAISE EXCEPTION 'TERMINAL_STATUS_FORBIDDEN:%', v_req.status;
    END IF;
    v_next_dispute_status := 'resolved_cancelled';
    v_next_order_status := 'cancelled';
  ELSIF v_outcome IN ('record_confirmed_settlement', 'refer_trust_safety') THEN
    v_next_dispute_status := 'resolved';
    IF v_outcome = 'refer_trust_safety' THEN
      v_keep_hold := true;
    END IF;
  ELSIF v_outcome = 'exceptional_complete_order' THEN
    IF v_req.status <> 'delivered' OR v_req.current_delivery_id IS NULL THEN
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Exceptional completion requires valid delivered evidence.';
    END IF;
    SELECT * INTO v_delivery FROM public.request_deliveries
    WHERE id = v_req.current_delivery_id AND request_id = v_req.id FOR UPDATE;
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
  PERFORM set_config('app.wp03_dispute_resolution_note', left(v_public_reason, 1800), true);

  UPDATE public.request_disputes
  SET
    status = v_next_dispute_status,
    preserve_evidence_hold = true,
    findings_summary = left(v_findings, 2000),
    resolution_outcome = v_outcome,
    resolution_note = left(v_clean_note, 2000),
    participant_visible_reason = left(v_public_reason, 2000),
    resolved_by = v_admin_id,
    resolved_at = v_now,
    appeal_eligible_until = v_appeal_until,
    retention_release_at = CASE WHEN v_keep_hold THEN NULL ELSE v_retention_until END,
    updated_at = v_now
  WHERE id = v_dispute.id;

  IF v_outcome = 'exceptional_complete_order' THEN
    PERFORM set_config('app.wp01_rpc_context', 'confirm_delivery', true);
    UPDATE public.request_deliveries
    SET review_status = 'accepted', reviewed_by = v_admin_id, reviewed_at = v_now
    WHERE id = v_delivery.id;
  END IF;

  UPDATE public.service_requests
  SET
    status = v_next_order_status,
    has_active_dispute = false,
    evidence_preservation_hold = true,
    active_dispute_id = NULL,
    completed_at = CASE WHEN v_outcome = 'exceptional_complete_order' THEN v_now ELSE completed_at END,
    completed_by = CASE WHEN v_outcome = 'exceptional_complete_order' THEN v_admin_id ELSE completed_by END,
    updated_at = v_now
  WHERE id = v_req.id;

  INSERT INTO public.dispute_case_entries (
    dispute_id, author_id, author_role, entry_type, visibility, body, metadata
  ) VALUES (
    v_dispute.id,
    v_admin_id,
    'admin',
    'decision',
    'participants_and_admins',
    left(v_public_reason, 2000),
    jsonb_build_object(
      'resolution_outcome', v_outcome,
      'next_order_status', v_next_order_status,
      'appeal_eligible_until', v_appeal_until
    )
  );

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'request_dispute',
    v_dispute.id::text,
    'resolve_request_dispute',
    jsonb_build_object('dispute_status', v_dispute.status, 'order_status', v_req.status),
    jsonb_build_object(
      'case_number', v_dispute.case_number,
      'request_id', v_req.id,
      'resolution_outcome', v_outcome,
      'next_order_status', v_next_order_status,
      'dispute_status', v_next_dispute_status
    ),
    v_clean_note
  );

  INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
  VALUES (
    v_req.customer_id,
    'dispute_resolved_for_customer',
    'تم البت في ملف النزاع ' || v_dispute.case_number,
    left(v_public_reason, 900),
    v_req.id,
    false
  );

  IF v_provider_user_id IS NOT NULL THEN
    INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
    VALUES (
      v_provider_user_id,
      'dispute_resolved_for_provider',
      'تم البت في ملف النزاع ' || v_dispute.case_number,
      left(v_public_reason, 900),
      v_req.id,
      false
    );
  END IF;

  RETURN jsonb_build_object(
    'dispute_id', v_dispute.id,
    'request_id', v_req.id,
    'case_number', v_dispute.case_number,
    'status', v_next_dispute_status,
    'dispute_status', v_next_dispute_status,
    'resolution_outcome', v_outcome,
    'order_status', v_next_order_status,
    'next_order_status', v_next_order_status,
    'evidence_preservation_hold', true,
    'appeal_eligible_until', v_appeal_until,
    'audit_log_id', v_audit_id
  );
END;
$$;

-- CRITICAL P0-3 & P0-5 FIX: Repair `admin_decide_dispute_appeal` (clears resolved_by/at on overturned to satisfy CHECK constraint, uses record_admin_activity)
CREATE OR REPLACE FUNCTION public.admin_decide_dispute_appeal(
  p_dispute_id uuid,
  p_appeal_decision text,
  p_decision_note text,
  p_confirm_sole_reviewer boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_decision text := lower(btrim(COALESCE(p_appeal_decision, '')));
  v_note text := NULLIF(btrim(COALESCE(p_decision_note, '')), '');
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_other_resolver_exists boolean := false;
  v_now timestamptz := timezone('utc', now());
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('disputes:resolve') THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:resolve permission required.';
  END IF;

  IF v_decision NOT IN ('upheld', 'overturned') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Appeal decision must be upheld or overturned.';
  END IF;

  IF v_note IS NULL OR char_length(v_note) < 10 OR char_length(v_note) > 2000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Appeal decision note (10..2000 characters) is required.';
  END IF;

  SELECT sr.* INTO v_req
  FROM public.service_requests sr
  JOIN public.request_disputes d ON d.request_id = sr.id
  WHERE d.id = p_dispute_id
  FOR UPDATE OF sr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;

  IF v_dispute.status <> 'appealed' OR v_dispute.appeal_status <> 'pending' THEN
    RAISE EXCEPTION 'NO_PENDING_APPEAL: This dispute does not have a pending appeal.';
  END IF;

  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;
  IF v_admin_id = v_req.customer_id OR (v_provider_user_id IS NOT NULL AND v_admin_id = v_provider_user_id) THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: An administrator cannot decide an appeal on their own transaction.';
  END IF;

  IF v_dispute.resolved_by = v_admin_id THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.profiles p
      LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
      WHERE p.id <> v_admin_id
        AND p.id <> v_req.customer_id
        AND (v_provider_user_id IS NULL OR p.id <> v_provider_user_id)
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          ar.role = 'super_admin'
          OR (NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = p.id) AND p.role = 'admin')
          OR (ar.role IN ('admin', 'support_admin') AND 'disputes:resolve' = ANY(COALESCE(ar.permissions, ARRAY[]::text[])))
        )
    ) INTO v_other_resolver_exists;

    IF v_other_resolver_exists OR NOT COALESCE(p_confirm_sole_reviewer, false) THEN
      RAISE EXCEPTION 'APPEAL_REQUIRES_DIFFERENT_REVIEWER: Appeals should be reviewed by a different authorized administrator than the original decision-maker.';
    END IF;
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'decide_appeal', true);

  UPDATE public.request_disputes
  SET
    status = CASE WHEN v_decision = 'overturned' THEN 'under_review' ELSE 'resolved' END,
    resolved_by = CASE WHEN v_decision = 'overturned' THEN NULL ELSE resolved_by END,
    resolved_at = CASE WHEN v_decision = 'overturned' THEN NULL ELSE resolved_at END,
    resolution_outcome = CASE WHEN v_decision = 'overturned' THEN NULL ELSE resolution_outcome END,
    resolution_note = CASE WHEN v_decision = 'overturned' THEN NULL ELSE resolution_note END,
    preserve_evidence_hold = true,
    appeal_status = v_decision,
    appeal_reviewer_id = v_admin_id,
    appeal_decision_note = v_note,
    appeal_decided_at = v_now,
    updated_at = v_now
  WHERE id = v_dispute.id;

  IF v_decision = 'upheld' THEN
    UPDATE public.service_requests
    SET has_active_dispute = false, active_dispute_id = NULL, updated_at = v_now
    WHERE id = v_req.id;
  END IF;

  INSERT INTO public.dispute_case_entries (
    dispute_id, author_id, author_role, entry_type, visibility, body, metadata
  ) VALUES (
    v_dispute.id,
    v_admin_id,
    'admin',
    'appeal_decision',
    'participants_and_admins',
    v_note,
    jsonb_build_object(
      'appeal_decision', v_decision,
      'previous_resolved_by', v_dispute.resolved_by,
      'previous_resolution_outcome', v_dispute.resolution_outcome,
      'same_reviewer_override', (v_dispute.resolved_by = v_admin_id)
    )
  );

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'request_dispute',
    v_dispute.id::text,
    'decide_dispute_appeal',
    jsonb_build_object('status', v_dispute.status, 'appeal_status', v_dispute.appeal_status),
    jsonb_build_object('case_number', v_dispute.case_number, 'appeal_decision', v_decision),
    v_note
  );

  INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
  VALUES (
    v_req.customer_id,
    'dispute_appeal_for_customer',
    'نتيجة مراجعة الاستئناف على النزاع ' || v_dispute.case_number,
    left(v_note, 900),
    v_req.id,
    false
  );

  IF v_provider_user_id IS NOT NULL THEN
    INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
    VALUES (
      v_provider_user_id,
      'dispute_appeal_for_provider',
      'نتيجة مراجعة الاستئناف على النزاع ' || v_dispute.case_number,
      left(v_note, 900),
      v_req.id,
      false
    );
  END IF;

  RETURN jsonb_build_object('dispute_id', v_dispute.id, 'appeal_status', v_decision);
END;
$$;

-- Restrict `admin_set_request_evidence_hold` to `disputes:manage`/`disputes:resolve` & all WP05 active/appealed statuses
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
  v_now timestamptz := timezone('utc', now());
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL
     OR NOT (public.has_admin_permission('disputes:manage') OR public.has_admin_permission('disputes:resolve')) THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:manage or disputes:resolve permission required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 10 OR char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: A documented reason (10..1000 characters) is required.';
  END IF;

  SELECT * INTO v_req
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
           AND (
             d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
             OR d.appeal_status = 'pending'
             OR (d.appeal_eligible_until IS NOT NULL AND d.appeal_eligible_until > v_now)
           )
       )
     ) THEN
    RAISE EXCEPTION 'ACTIVE_DISPUTE_REQUIRES_HOLD: Evidence preservation hold cannot be lifted while an unresolved dispute or active appeal window remains open.';
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'set_evidence_hold', true);

  IF v_next_hold = false THEN
    UPDATE public.request_disputes
    SET preserve_evidence_hold = false
    WHERE request_id = v_req.id
      AND status IN ('resolved', 'resolved_resume', 'resolved_cancelled', 'resolved_completed', 'dismissed')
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

-- Gate full dispute records in `admin_get_request_detail` behind `disputes:read`
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('public.admin_get_request_detail(uuid)'::regprocedure) INTO v_src;
  IF v_src IS NOT NULL AND position('has_admin_permission(''disputes:read'')' IN v_src) = 0 THEN
    v_src := replace(
      v_src,
      'WHERE d.request_id = p_request_id;',
      'WHERE d.request_id = p_request_id AND public.has_admin_permission(''disputes:read'');'
    );
    EXECUTE v_src;
  END IF;
END;
$$;

-- Fix `admin_manage_safety_report` (`record_admin_activity`)
CREATE OR REPLACE FUNCTION public.admin_manage_safety_report(
  p_report_id uuid,
  p_status text,
  p_resolution_action text DEFAULT NULL,
  p_findings_summary text DEFAULT NULL,
  p_participant_visible_reason text DEFAULT NULL,
  p_internal_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_status text := lower(btrim(COALESCE(p_status, '')));
  v_action text := NULLIF(lower(btrim(COALESCE(p_resolution_action, ''))), '');
  v_findings text := NULLIF(btrim(COALESCE(p_findings_summary, '')), '');
  v_public_reason text := NULLIF(btrim(COALESCE(p_participant_visible_reason, '')), '');
  v_internal text := NULLIF(btrim(COALESCE(p_internal_note, '')), '');
  v_report public.safety_reports%ROWTYPE;
  v_now timestamptz := timezone('utc', now());
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('reports:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: reports:manage permission required.';
  END IF;

  IF v_status NOT IN ('under_review', 'awaiting_evidence', 'resolved', 'dismissed') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid safety report status.';
  END IF;

  SELECT * INTO v_report FROM public.safety_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Safety report was not found.';
  END IF;

  IF v_status IN ('resolved', 'dismissed') THEN
    IF v_action IS NULL OR v_action NOT IN ('no_violation_found', 'warning_recorded', 'content_flagged_for_review', 'referred_to_trust_safety', 'dismissed') THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: A documented resolution action is required to close a safety report.';
    END IF;
    IF v_findings IS NULL OR char_length(v_findings) < 10 THEN
      RAISE EXCEPTION 'REASON_REQUIRED: Evidence-based findings (at least 10 characters) are required.';
    END IF;
  END IF;

  UPDATE public.safety_reports
  SET
    status = v_status,
    assigned_admin_id = COALESCE(assigned_admin_id, v_admin_id),
    resolution_action = COALESCE(v_action, resolution_action),
    findings_summary = COALESCE(left(v_findings, 2000), findings_summary),
    participant_visible_reason = COALESCE(left(v_public_reason, 2000), participant_visible_reason),
    resolved_by = CASE WHEN v_status IN ('resolved', 'dismissed') THEN v_admin_id ELSE resolved_by END,
    resolved_at = CASE WHEN v_status IN ('resolved', 'dismissed') THEN v_now ELSE resolved_at END,
    updated_at = v_now
  WHERE id = v_report.id;

  IF v_internal IS NOT NULL THEN
    INSERT INTO public.safety_report_events (
      report_id, actor_id, actor_role, event_type, visibility, body
    ) VALUES (
      v_report.id, v_admin_id, 'admin', 'internal_note', 'admins_only', left(v_internal, 2000)
    );
  END IF;

  IF v_status IN ('resolved', 'dismissed') THEN
    INSERT INTO public.safety_report_events (
      report_id, actor_id, actor_role, event_type, visibility, body, metadata
    ) VALUES (
      v_report.id,
      v_admin_id,
      'admin',
      'decision',
      'reporter_and_admins',
      COALESCE(left(v_public_reason, 2000), 'تمت مراجعة البلاغ واتخاذ الإجراء الإداري المناسب.'),
      jsonb_build_object('resolution_action', v_action)
    );

    INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
    VALUES (
      v_report.reporter_id,
      'safety_report_updated',
      'تحديث حول بلاغ الأمان ' || v_report.case_number,
      COALESCE(left(v_public_reason, 900), 'تمت مراجعة بلاغ الأمان وإغلاقه وفق سياسة المنصة.'),
      v_report.id,
      false
    );
  END IF;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'safety_report',
    v_report.id::text,
    'manage_safety_report',
    jsonb_build_object('status', v_report.status),
    jsonb_build_object('case_number', v_report.case_number, 'status', v_status, 'resolution_action', v_action),
    v_findings
  );

  RETURN jsonb_build_object('ok', true, 'report_id', v_report.id, 'status', v_status);
END;
$$;

-- Fix broken pagination (add explicit ORDER BY before LIMIT/OFFSET) + escape ILIKE wildcards
CREATE OR REPLACE FUNCTION public.admin_list_dispute_cases(
  p_status text DEFAULT NULL,
  p_priority text DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_assigned_to_me boolean DEFAULT false,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_page integer := GREATEST(1, COALESCE(p_page, 1));
  v_size integer := LEAST(50, GREATEST(1, COALESCE(p_page_size, 20)));
  v_offset integer := (v_page - 1) * v_size;
  v_status text := NULLIF(lower(btrim(COALESCE(p_status, ''))), '');
  v_priority text := NULLIF(lower(btrim(COALESCE(p_priority, ''))), '');
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_search_like text := CASE WHEN v_search IS NOT NULL THEN '%' || app_private.escape_ilike(v_search) || '%' ELSE NULL END;
  v_total bigint := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('disputes:read') THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:read permission required.';
  END IF;

  SELECT count(*) INTO v_total
  FROM public.request_disputes d
  JOIN public.service_requests sr ON sr.id = d.request_id
  LEFT JOIN public.services s ON s.id = sr.service_id
  WHERE (v_status IS NULL OR d.status = v_status)
    AND (v_priority IS NULL OR d.priority = v_priority)
    AND (NOT COALESCE(p_assigned_to_me, false) OR d.assigned_admin_id = v_admin_id)
    AND (
      v_search_like IS NULL
      OR d.case_number ILIKE v_search_like ESCAPE '\'
      OR d.summary ILIKE v_search_like ESCAPE '\'
      OR COALESCE(s.title_ar, '') ILIKE v_search_like ESCAPE '\'
      OR COALESCE(s.title_en, '') ILIKE v_search_like ESCAPE '\'
    );

  SELECT COALESCE(jsonb_agg(row_json ORDER BY row_rank ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      row_number() OVER (
        ORDER BY
          CASE d.status WHEN 'appealed' THEN 0 WHEN 'submitted' THEN 1 WHEN 'open' THEN 1 WHEN 'awaiting_evidence' THEN 2 WHEN 'awaiting_response' THEN 3 WHEN 'under_review' THEN 4 ELSE 5 END,
          CASE d.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
          d.created_at DESC,
          d.id DESC
      ) AS row_rank,
      jsonb_build_object(
        'id', d.id,
        'caseNumber', d.case_number,
        'requestId', d.request_id,
        'requestStatus', sr.status,
        'serviceTitleAr', s.title_ar,
        'serviceTitleEn', s.title_en,
        'customerName', cp.full_name,
        'providerName', pp.display_name,
        'openedByRole', d.opened_by_role,
        'reasonCategory', d.reason_category,
        'status', d.status,
        'priority', d.priority,
        'appealStatus', d.appeal_status,
        'assignedAdminId', d.assigned_admin_id,
        'assignedAdminName', ap.full_name,
        'adminHandlingDeadlineAt', d.admin_handling_deadline_at,
        'adminHandlingOverdueAt', d.admin_handling_overdue_at,
        'evidenceCount', (SELECT count(*) FROM public.dispute_case_evidence e WHERE e.dispute_id = d.id),
        'createdAt', d.created_at,
        'updatedAt', d.updated_at
      ) AS row_json
    FROM public.request_disputes d
    JOIN public.service_requests sr ON sr.id = d.request_id
    LEFT JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN public.profiles cp ON cp.id = sr.customer_id
    LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
    LEFT JOIN public.profiles ap ON ap.id = d.assigned_admin_id
    WHERE (v_status IS NULL OR d.status = v_status)
      AND (v_priority IS NULL OR d.priority = v_priority)
      AND (NOT COALESCE(p_assigned_to_me, false) OR d.assigned_admin_id = v_admin_id)
      AND (
        v_search_like IS NULL
        OR d.case_number ILIKE v_search_like ESCAPE '\'
        OR d.summary ILIKE v_search_like ESCAPE '\'
        OR COALESCE(s.title_ar, '') ILIKE v_search_like ESCAPE '\'
        OR COALESCE(s.title_en, '') ILIKE v_search_like ESCAPE '\'
      )
    ORDER BY
      CASE d.status WHEN 'appealed' THEN 0 WHEN 'submitted' THEN 1 WHEN 'open' THEN 1 WHEN 'awaiting_evidence' THEN 2 WHEN 'awaiting_response' THEN 3 WHEN 'under_review' THEN 4 ELSE 5 END,
      CASE d.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
      d.created_at DESC,
      d.id DESC
    LIMIT v_size OFFSET v_offset
  ) sub;

  RETURN jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_list_safety_reports(
  p_status text DEFAULT NULL,
  p_priority text DEFAULT NULL,
  p_search text DEFAULT NULL,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_page integer := GREATEST(1, COALESCE(p_page, 1));
  v_size integer := LEAST(50, GREATEST(1, COALESCE(p_page_size, 20)));
  v_offset integer := (v_page - 1) * v_size;
  v_status text := NULLIF(lower(btrim(COALESCE(p_status, ''))), '');
  v_priority text := NULLIF(lower(btrim(COALESCE(p_priority, ''))), '');
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_search_like text := CASE WHEN v_search IS NOT NULL THEN '%' || app_private.escape_ilike(v_search) || '%' ELSE NULL END;
  v_total bigint := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('reports:read') THEN
    RAISE EXCEPTION 'FORBIDDEN: reports:read permission required.';
  END IF;

  SELECT count(*) INTO v_total
  FROM public.safety_reports r
  WHERE (v_status IS NULL OR r.status = v_status)
    AND (v_priority IS NULL OR r.priority = v_priority)
    AND (
      v_search_like IS NULL
      OR r.case_number ILIKE v_search_like ESCAPE '\'
      OR r.description ILIKE v_search_like ESCAPE '\'
    );

  SELECT COALESCE(jsonb_agg(row_json ORDER BY row_rank ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      row_number() OVER (
        ORDER BY
          CASE r.status WHEN 'submitted' THEN 0 WHEN 'under_review' THEN 1 WHEN 'awaiting_evidence' THEN 2 ELSE 3 END,
          CASE r.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
          r.created_at DESC,
          r.id DESC
      ) AS row_rank,
      jsonb_build_object(
        'id', r.id,
        'caseNumber', r.case_number,
        'reporterName', rp.full_name,
        'targetType', r.target_type,
        'targetProviderName', pp.display_name,
        'targetServiceTitleAr', s.title_ar,
        'targetServiceTitleEn', s.title_en,
        'category', r.category,
        'description', r.description,
        'status', r.status,
        'priority', r.priority,
        'assignedAdminId', r.assigned_admin_id,
        'assignedAdminName', ap.full_name,
        'resolutionAction', r.resolution_action,
        'findingsSummary', r.findings_summary,
        'participantVisibleReason', r.participant_visible_reason,
        'createdAt', r.created_at,
        'resolvedAt', r.resolved_at
      ) AS row_json
    FROM public.safety_reports r
    LEFT JOIN public.profiles rp ON rp.id = r.reporter_id
    LEFT JOIN public.provider_profiles pp ON pp.id = r.target_provider_id
    LEFT JOIN public.services s ON s.id = r.target_service_id
    LEFT JOIN public.profiles ap ON ap.id = r.assigned_admin_id
    WHERE (v_status IS NULL OR r.status = v_status)
      AND (v_priority IS NULL OR r.priority = v_priority)
      AND (
        v_search_like IS NULL
        OR r.case_number ILIKE v_search_like ESCAPE '\'
        OR r.description ILIKE v_search_like ESCAPE '\'
      )
    ORDER BY
      CASE r.status WHEN 'submitted' THEN 0 WHEN 'under_review' THEN 1 WHEN 'awaiting_evidence' THEN 2 ELSE 3 END,
      CASE r.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
      r.created_at DESC,
      r.id DESC
    LIMIT v_size OFFSET v_offset
  ) sub;

  RETURN jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
END;
$$;

-- Immutability triggers on append-only WP05 tables + `updated_at` on `safety_reports`
CREATE OR REPLACE FUNCTION public.guard_wp05_append_only_record()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_AUDIT_RECORD: Case timeline entries, evidence records, and safety report events cannot be updated or deleted.';
END;
$$;

REVOKE ALL ON FUNCTION public.guard_wp05_append_only_record() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_dispute_case_entries_immutable ON public.dispute_case_entries;
CREATE TRIGGER trg_guard_dispute_case_entries_immutable
  BEFORE UPDATE OR DELETE ON public.dispute_case_entries
  FOR EACH ROW EXECUTE FUNCTION public.guard_wp05_append_only_record();

DROP TRIGGER IF EXISTS trg_guard_dispute_case_evidence_immutable ON public.dispute_case_evidence;
CREATE TRIGGER trg_guard_dispute_case_evidence_immutable
  BEFORE UPDATE OR DELETE ON public.dispute_case_evidence
  FOR EACH ROW EXECUTE FUNCTION public.guard_wp05_append_only_record();

DROP TRIGGER IF EXISTS trg_guard_safety_report_events_immutable ON public.safety_report_events;
CREATE TRIGGER trg_guard_safety_report_events_immutable
  BEFORE UPDATE OR DELETE ON public.safety_report_events
  FOR EACH ROW EXECUTE FUNCTION public.guard_wp05_append_only_record();

DROP TRIGGER IF EXISTS trg_safety_reports_updated_at ON public.safety_reports;
CREATE TRIGGER trg_safety_reports_updated_at
  BEFORE UPDATE ON public.safety_reports
  FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();

-- Column-level SELECT protection on `request_disputes` and `safety_reports`
-- (blocks direct PostgREST extraction of `findings_summary` and `assigned_admin_id`;
-- admin RPCs are SECURITY DEFINER and remain fully functional after `disputes:read`/`reports:read` checks).
REVOKE SELECT ON TABLE public.request_disputes FROM authenticated;
GRANT SELECT (
  id, case_number, request_id, opened_by, opened_by_role, reason_category,
  summary, status, priority, preserve_evidence_hold, resolution_outcome,
  participant_visible_reason, resolved_by, resolved_at, appeal_eligible_until,
  appealed_at, appeal_reason, appeal_status, appeal_reviewer_id,
  appeal_decision_note, appeal_decided_at, admin_handling_deadline_at,
  admin_handling_overdue_at, retention_release_at, created_at, updated_at
) ON TABLE public.request_disputes TO authenticated;

REVOKE SELECT ON TABLE public.safety_reports FROM authenticated;
GRANT SELECT (
  id, case_number, reporter_id, target_type, target_provider_id,
  target_service_id, target_user_id, category, description, status,
  priority, resolution_action, participant_visible_reason,
  resolved_at, created_at, updated_at
) ON TABLE public.safety_reports TO authenticated;

-- Upgrade ALL WP05 table & storage policies to `(select auth.uid())` + `is_account_active()`
DROP POLICY IF EXISTS "request_disputes_select_authorized" ON public.request_disputes;
CREATE POLICY "request_disputes_select_authorized"
  ON public.request_disputes
  FOR SELECT
  TO authenticated
  USING (
    public.has_admin_permission('disputes:read')
    OR (
      public.is_account_active((select auth.uid()))
      AND EXISTS (
        SELECT 1
        FROM public.service_requests sr
        LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
        WHERE sr.id = request_disputes.request_id
          AND (sr.customer_id = (select auth.uid()) OR pp.user_id = (select auth.uid()))
      )
    )
  );

DROP POLICY IF EXISTS "dispute_case_entries_select_authorized" ON public.dispute_case_entries;
CREATE POLICY "dispute_case_entries_select_authorized"
  ON public.dispute_case_entries
  FOR SELECT
  TO authenticated
  USING (
    public.has_admin_permission('disputes:read')
    OR (
      visibility = 'participants_and_admins'
      AND public.is_account_active((select auth.uid()))
      AND EXISTS (
        SELECT 1
        FROM public.request_disputes d
        JOIN public.service_requests sr ON sr.id = d.request_id
        LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
        WHERE d.id = dispute_case_entries.dispute_id
          AND (sr.customer_id = (select auth.uid()) OR pp.user_id = (select auth.uid()))
      )
    )
  );

DROP POLICY IF EXISTS "dispute_case_evidence_select_authorized" ON public.dispute_case_evidence;
CREATE POLICY "dispute_case_evidence_select_authorized"
  ON public.dispute_case_evidence
  FOR SELECT
  TO authenticated
  USING (
    public.has_admin_permission('disputes:read')
    OR (
      visibility = 'participants_and_admins'
      AND public.is_account_active((select auth.uid()))
      AND EXISTS (
        SELECT 1
        FROM public.service_requests sr
        LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
        WHERE sr.id = dispute_case_evidence.request_id
          AND (sr.customer_id = (select auth.uid()) OR pp.user_id = (select auth.uid()))
      )
    )
  );

DROP POLICY IF EXISTS "safety_reports_select_authorized" ON public.safety_reports;
CREATE POLICY "safety_reports_select_authorized"
  ON public.safety_reports
  FOR SELECT
  TO authenticated
  USING (
    public.has_admin_permission('reports:read')
    OR (reporter_id = (select auth.uid()) AND public.is_account_active((select auth.uid())))
  );

DROP POLICY IF EXISTS "safety_report_events_select_authorized" ON public.safety_report_events;
CREATE POLICY "safety_report_events_select_authorized"
  ON public.safety_report_events
  FOR SELECT
  TO authenticated
  USING (
    public.has_admin_permission('reports:read')
    OR (
      visibility = 'reporter_and_admins'
      AND public.is_account_active((select auth.uid()))
      AND EXISTS (
        SELECT 1
        FROM public.safety_reports sr
        WHERE sr.id = safety_report_events.report_id
          AND sr.reporter_id = (select auth.uid())
      )
    )
  );

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "dispute_evidence_storage_insert_authorized" ON storage.objects;
    CREATE POLICY "dispute_evidence_storage_insert_authorized"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'dispute-evidence'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[2] = (select auth.uid())::text
        AND name NOT LIKE '%..%'
        AND name NOT LIKE '%\%'
        AND EXISTS (
          SELECT 1
          FROM public.request_disputes d
          JOIN public.service_requests sr ON sr.id = d.request_id
          LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
          WHERE d.id::text = (storage.foldername(name))[1]
            AND d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
            AND (
              public.has_admin_permission('disputes:manage')
              OR sr.customer_id = (select auth.uid())
              OR pp.user_id = (select auth.uid())
            )
        )
      );

    DROP POLICY IF EXISTS "dispute_evidence_storage_select_authorized" ON storage.objects;
    CREATE POLICY "dispute_evidence_storage_select_authorized"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'dispute-evidence'
        AND (
          public.has_admin_permission('disputes:read')
          OR (
            public.is_account_active((select auth.uid()))
            AND EXISTS (
              SELECT 1
              FROM public.dispute_case_evidence e
              JOIN public.service_requests sr ON sr.id = e.request_id
              LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
              WHERE e.storage_path = storage.objects.name
                AND e.visibility = 'participants_and_admins'
                AND (sr.customer_id = (select auth.uid()) OR pp.user_id = (select auth.uid()))
            )
          )
        )
      );

    DROP POLICY IF EXISTS "dispute_evidence_storage_delete_uncommitted_only" ON storage.objects;
    CREATE POLICY "dispute_evidence_storage_delete_uncommitted_only"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'dispute-evidence'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[2] = (select auth.uid())::text
        AND NOT EXISTS (
          SELECT 1
          FROM public.dispute_case_evidence e
          WHERE e.storage_path = storage.objects.name
        )
      );
  END IF;
END;
$$;

-- ============================================================================
-- 8. WP06 Trust Engine, Point Math, Non-Looping Enforcement, Dual Control & Policy RPC
-- ============================================================================

-- Internal metrics helper allowing unpublished provider owners to view their OWN metrics
-- in `get_my_trust_center()`, while public `get_public_provider_trust_metrics` strictly
-- filters published, unrestricted, active providers and caps array length to 100.
CREATE OR REPLACE FUNCTION app_private.get_provider_trust_metrics_internal(
  p_provider_ids uuid[],
  p_public_only boolean DEFAULT true
)
RETURNS TABLE (
  provider_id uuid,
  successful_count integer,
  provider_failure_count integer,
  eligible_finalized_count integer,
  success_rate_percent numeric(5,1),
  min_sample_size integer,
  has_sufficient_sample boolean,
  calculation_period text,
  identity_verification_status text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_safe_ids uuid[] := COALESCE(p_provider_ids[1:100], ARRAY[]::uuid[]);
  v_policy jsonb := public.get_trust_enforcement_policy();
  v_min_sample integer := LEAST(100, GREATEST(3, COALESCE((v_policy->>'min_sample_size')::integer, 10)));
  v_window_days integer := NULLIF(COALESCE(v_policy->>'success_rate_window_days', ''), '')::integer;
  v_cutoff timestamptz := CASE
    WHEN v_window_days IS NOT NULL AND v_window_days > 0
      THEN timezone('utc', now()) - make_interval(days => v_window_days)
    ELSE NULL
  END;
  v_period_label text := CASE
    WHEN v_window_days IS NOT NULL AND v_window_days > 0
      THEN 'rolling_' || v_window_days::text || 'd'
    ELSE 'all_time'
  END;
BEGIN
  IF array_length(v_safe_ids, 1) IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH target_providers AS (
    SELECT pp.id AS pid, pp.user_id AS puid, COALESCE(pp.identity_verification_status, 'not_submitted') AS id_status
    FROM public.provider_profiles pp
    WHERE pp.id = ANY(v_safe_ids)
      AND (
        NOT p_public_only
        OR (
          pp.is_published = true
          AND COALESCE(pp.service_publication_restricted, false) = false
          AND app_private.is_account_active(pp.user_id)
        )
      )
  ),
  eligible_tx AS (
    SELECT
      sr.provider_id AS pid,
      sr.status,
      sr.provider_attributable_failure,
      row_number() OVER (
        PARTITION BY sr.provider_id, sr.customer_id, sr.service_id, date_trunc('day', COALESCE(sr.completed_at, sr.updated_at) AT TIME ZONE 'UTC')
        ORDER BY sr.created_at ASC
      ) AS same_day_pair_rank
    FROM public.service_requests sr
    JOIN target_providers tp ON tp.pid = sr.provider_id
    WHERE sr.exclude_from_trust_metrics = false
      AND sr.customer_id <> tp.puid
      AND COALESCE(sr.has_active_dispute, false) = false
      AND (v_cutoff IS NULL OR COALESCE(sr.completed_at, sr.updated_at) >= v_cutoff)
      AND (
        sr.status = 'completed'
        OR (sr.status = 'cancelled' AND sr.provider_attributable_failure = true)
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.request_disputes d
        WHERE d.request_id = sr.id
          AND d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
      )
  ),
  agg AS (
    SELECT
      tp.pid,
      tp.id_status,
      COALESCE(count(*) FILTER (WHERE et.status = 'completed' AND et.same_day_pair_rank = 1), 0)::integer AS succ_cnt,
      COALESCE(count(*) FILTER (WHERE et.status = 'cancelled' AND et.provider_attributable_failure = true), 0)::integer AS fail_cnt
    FROM target_providers tp
    LEFT JOIN eligible_tx et ON et.pid = tp.pid
    GROUP BY tp.pid, tp.id_status
  )
  SELECT
    agg.pid AS provider_id,
    agg.succ_cnt AS successful_count,
    agg.fail_cnt AS provider_failure_count,
    (agg.succ_cnt + agg.fail_cnt)::integer AS eligible_finalized_count,
    CASE
      WHEN (agg.succ_cnt + agg.fail_cnt) >= v_min_sample
        THEN round((agg.succ_cnt::numeric / (agg.succ_cnt + agg.fail_cnt)::numeric) * 100.0, 1)
      ELSE NULL
    END AS success_rate_percent,
    v_min_sample AS min_sample_size,
    ((agg.succ_cnt + agg.fail_cnt) >= v_min_sample) AS has_sufficient_sample,
    v_period_label AS calculation_period,
    agg.id_status AS identity_verification_status
  FROM agg;
END;
$$;

REVOKE ALL ON FUNCTION app_private.get_provider_trust_metrics_internal(uuid[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION app_private.get_provider_trust_metrics_internal(uuid[], boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.get_public_provider_trust_metrics(
  p_provider_ids uuid[]
)
RETURNS TABLE (
  provider_id uuid,
  successful_count integer,
  provider_failure_count integer,
  eligible_finalized_count integer,
  success_rate_percent numeric(5,1),
  min_sample_size integer,
  has_sufficient_sample boolean,
  calculation_period text,
  identity_verification_status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT * FROM app_private.get_provider_trust_metrics_internal(p_provider_ids, true);
$$;

-- Restrict direct SELECT on `trust_violation_ledger` & `user_trust_restrictions` to `trust:read` admins only
-- (penalized users read strictly redacted payloads via `get_my_trust_center()`, closing P1-3 leak)
DROP POLICY IF EXISTS "trust_violation_ledger_select_authorized" ON public.trust_violation_ledger;
CREATE POLICY "trust_violation_ledger_select_authorized"
  ON public.trust_violation_ledger
  FOR SELECT
  TO authenticated
  USING (public.has_admin_permission('trust:read'));

DROP POLICY IF EXISTS "user_trust_restrictions_select_authorized" ON public.user_trust_restrictions;
CREATE POLICY "user_trust_restrictions_select_authorized"
  ON public.user_trust_restrictions
  FOR SELECT
  TO authenticated
  USING (public.has_admin_permission('trust:read'));

-- Prevent duplicate active restriction rows per `(user_id, restriction_type)`
CREATE UNIQUE INDEX IF NOT EXISTS uq_user_trust_restrictions_active_type
  ON public.user_trust_restrictions (user_id, restriction_type)
  WHERE is_active = true;

-- Prevent duplicate violation points on the same dispute or safety report even if `incident_key` is omitted
CREATE UNIQUE INDEX IF NOT EXISTS uq_trust_ledger_dispute_cat_dedup
  ON public.trust_violation_ledger (subject_user_id, violation_category, related_dispute_id)
  WHERE entry_kind = 'violation'
    AND related_dispute_id IS NOT NULL
    AND approval_status <> 'rejected'
    AND appeal_status <> 'overturned';

CREATE UNIQUE INDEX IF NOT EXISTS uq_trust_ledger_report_cat_dedup
  ON public.trust_violation_ledger (subject_user_id, violation_category, related_safety_report_id)
  WHERE entry_kind = 'violation'
    AND related_safety_report_id IS NOT NULL
    AND approval_status <> 'rejected'
    AND appeal_status <> 'overturned';

-- Update DB triggers to use `app_private.evaluate_user_trust_capability_internal` & block admin-as-owner self-bypass
CREATE OR REPLACE FUNCTION public.enforce_trust_restrictions_on_requests()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_provider_user_id uuid;
  v_eval jsonb;
BEGIN
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  IF TG_OP = 'INSERT' THEN
    IF v_provider_user_id IS NOT NULL AND NEW.customer_id = v_provider_user_id THEN
      RAISE EXCEPTION 'SELF_ORDER_FORBIDDEN: Users cannot submit service requests to their own provider profile.';
    END IF;

    v_eval := app_private.evaluate_user_trust_capability_internal(NEW.customer_id, 'create_service_request');
    IF COALESCE((v_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
      RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_eval->>'restriction_type', 'restrict_new_requests');
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'pending' AND NEW.status = 'accepted' THEN
    IF v_provider_user_id IS NOT NULL THEN
      v_eval := app_private.evaluate_user_trust_capability_internal(v_provider_user_id, 'accept_order');
      IF COALESCE((v_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
        RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_eval->>'restriction_type', 'restrict_accept_orders');
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_trust_restrictions_on_services()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_provider_user_id uuid;
  v_eval jsonb;
BEGIN
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  IF v_provider_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Skip ONLY for trusted admin moderation acting on ANOTHER user's service (blocks admin-as-provider self-bypass)
  IF v_actor_id IS NOT NULL
     AND v_actor_id IS DISTINCT FROM v_provider_user_id
     AND public.has_admin_permission('services:manage') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_eval := app_private.evaluate_user_trust_capability_internal(v_provider_user_id, 'create_service');
    IF COALESCE((v_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
      RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_eval->>'restriction_type', 'restrict_create_services');
    END IF;
  END IF;

  IF (NEW.status = 'published' OR NEW.is_active = true)
     AND (TG_OP = 'INSERT' OR (OLD.status IS DISTINCT FROM 'published' AND COALESCE(OLD.is_active, false) = false)) THEN
    v_eval := app_private.evaluate_user_trust_capability_internal(v_provider_user_id, 'publish_service');
    IF COALESCE((v_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
      RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_eval->>'restriction_type', 'restrict_publish_services');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- CRITICAL P0-7 & P0-8 FIX: Canonical active points calculation (immune to 2x deduction & negative credit)
-- + non-looping timed restriction lifecycle + catalog-driven targeted restrictions + concurrency lock!
CREATE OR REPLACE FUNCTION public.recalculate_user_trust_enforcement(
  p_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_policy jsonb := public.get_trust_enforcement_policy();
  v_thresholds jsonb := COALESCE(v_policy->'thresholds', '{}'::jsonb);
  v_durations jsonb := COALESCE(v_policy->'restriction_durations_days', '{}'::jsonb);
  v_normal_max integer := COALESCE((v_thresholds->>'normal_max')::integer, 9);
  v_warning_max integer := COALESCE((v_thresholds->>'warning_max')::integer, 19);
  v_targeted_max integer := COALESCE((v_thresholds->>'targeted_restriction_max')::integer, 39);
  v_tx_max integer := COALESCE((v_thresholds->>'transaction_restriction_max')::integer, 59);
  v_susp_max integer := COALESCE((v_thresholds->>'temporary_suspension_max')::integer, 79);
  v_active_points integer := 0;
  v_latest_violation_at timestamptz := NULL;
  v_latest_cat text := NULL;
  v_dominant_role text := 'both';
  v_tier text := 'normal';
  v_desired_types text[] := ARRAY[]::text[];
  v_cat_restrictions jsonb;
  v_duration_days integer := NULL;
  v_visible_reason text := NULL;
  v_expired_count integer := 0;
  v_rtype text;
  v_inserted_any boolean := false;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  -- Serialize concurrent enforcement recalculations per user
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;

  -- 1. Expire elapsed progressive temporary restrictions (NEVER touches `manual_admin`!)
  UPDATE public.user_trust_restrictions
  SET
    is_active = false,
    lifted_at = v_now,
    lift_reason = 'expired_automatically'
  WHERE user_id = p_user_id
    AND source = 'progressive_engine'
    AND is_active = true
    AND expires_at IS NOT NULL
    AND expires_at <= v_now;
  GET DIAGNOSTICS v_expired_count = ROW_COUNT;

  IF v_expired_count > 0 THEN
    INSERT INTO public.notifications (recipient_id, type, title, message, is_read)
    VALUES (
      p_user_id,
      'trust_restriction_expired',
      'انتهت مدة تقييد مؤقت على حسابك',
      'انتهت المدة المحددة لأحد القيود المؤقتة على حسابك وتم تحديث صلاحيات الحساب وفق سجل الثقة النشط.',
      false
    );
  END IF;

  -- 2. Sum net active points strictly from approved, non-expired, non-overturned, non-reversed VIOLATION entries
  --    (mathematically eliminates both 2x double-deduction and permanent negative credits!)
  SELECT
    COALESCE(SUM(l.points), 0)::integer,
    MAX(COALESCE(l.approved_at, l.effective_at))
  INTO v_active_points, v_latest_violation_at
  FROM public.trust_violation_ledger l
  WHERE l.subject_user_id = p_user_id
    AND l.entry_kind = 'violation'
    AND l.approval_status = 'approved'
    AND l.appeal_status <> 'overturned'
    AND (l.expires_at IS NULL OR l.expires_at > v_now)
    AND NOT EXISTS (
      SELECT 1
      FROM public.trust_violation_ledger rev
      WHERE rev.entry_kind = 'reversal'
        AND rev.approval_status = 'approved'
        AND rev.reverses_entry_id = l.id
    );

  SELECT COALESCE(l.role_context, 'both'), l.violation_category
  INTO v_dominant_role, v_latest_cat
  FROM public.trust_violation_ledger l
  WHERE l.subject_user_id = p_user_id
    AND l.entry_kind = 'violation'
    AND l.approval_status = 'approved'
    AND l.appeal_status <> 'overturned'
    AND (l.expires_at IS NULL OR l.expires_at > v_now)
    AND NOT EXISTS (
      SELECT 1
      FROM public.trust_violation_ledger rev
      WHERE rev.entry_kind = 'reversal'
        AND rev.approval_status = 'approved'
        AND rev.reverses_entry_id = l.id
    )
  ORDER BY COALESCE(l.approved_at, l.effective_at) DESC
  LIMIT 1;

  v_dominant_role := COALESCE(v_dominant_role, 'both');

  -- 3. Map active points to progressive enforcement tier & target restriction set
  IF v_active_points <= v_normal_max THEN
    v_tier := 'normal';
    v_desired_types := ARRAY[]::text[];
  ELSIF v_active_points <= v_warning_max THEN
    v_tier := 'formal_warning';
    v_desired_types := ARRAY['formal_warning'];
    v_duration_days := 30;
    v_visible_reason := 'تم تسجيل تنبيه رسمي على حسابك استناداً إلى مخالفة مثبتة وموثّقة وفق سياسة الثقة والأمان.';
  ELSIF v_active_points <= v_targeted_max THEN
    v_tier := 'targeted_restriction';
    v_duration_days := COALESCE((v_durations->>'targeted_restriction')::integer, 7);
    v_visible_reason := 'تم تطبيق تقييد مؤقت موجّه على بعض إجراءات الحساب الجديدة مع الحفاظ الكامل على التزامات الطلبات القائمة.';

    -- Honor catalog-configured `applicable_restrictions` across both account modes
    v_cat_restrictions := v_policy->'violation_catalog'->COALESCE(v_latest_cat, '')->'applicable_restrictions';
    IF v_cat_restrictions IS NOT NULL AND jsonb_typeof(v_cat_restrictions) = 'array' AND jsonb_array_length(v_cat_restrictions) > 0 THEN
      SELECT COALESCE(array_agg(elem), ARRAY[]::text[])
      INTO v_desired_types
      FROM jsonb_array_elements_text(v_cat_restrictions) AS elem
      WHERE elem IN (
        'formal_warning',
        'restrict_new_requests',
        'restrict_accept_orders',
        'restrict_create_services',
        'restrict_publish_services',
        'restrict_messaging',
        'restrict_new_transactions'
      );
    END IF;

    IF cardinality(v_desired_types) = 0 THEN
      v_desired_types := ARRAY[
        CASE WHEN v_dominant_role = 'provider' THEN 'restrict_publish_services' ELSE 'restrict_new_requests' END
      ];
    END IF;
  ELSIF v_active_points <= v_tx_max THEN
    v_tier := 'transaction_restriction';
    v_desired_types := ARRAY['restrict_new_transactions'];
    v_duration_days := COALESCE((v_durations->>'transaction_restriction')::integer, 14);
    v_visible_reason := 'تم تقييد إنشاء أو قبول معاملات جديدة مؤقتاً وفق عتبة النقاط المعتمدة؛ يمكنك متابعة معاملاتك القائمة والرد على النزاعات والطعن.';
  ELSIF v_active_points <= v_susp_max THEN
    v_tier := 'temporary_suspension';
    v_desired_types := ARRAY['temporary_suspension'];
    v_duration_days := COALESCE((v_durations->>'temporary_suspension')::integer, 30);
    v_visible_reason := 'تم تفعيل تعليق مؤقت على الأنشطة الجديدة استناداً إلى مخالفات مثبتة ومعتمدة. تبقى قنوات الدعم والاستئناف متاحة لحماية حقوق الطلبات القائمة.';
  ELSE
    v_tier := 'elevated_review';
    v_desired_types := ARRAY['elevated_review_hold'];
    v_duration_days := NULL;
    v_visible_reason := 'تم تجميد الأنشطة الجديدة وإحالة الحساب لمراجعة إدارية عليا إلزامية وفق سياسة المنصة.';
  END IF;

  -- Deactivate obsolete progressive_engine restrictions that no longer match the recalculated tier
  UPDATE public.user_trust_restrictions
  SET
    is_active = false,
    lifted_at = v_now,
    lift_reason = 'recalculated_points_changed'
  WHERE user_id = p_user_id
    AND source = 'progressive_engine'
    AND is_active = true
    AND NOT (restriction_type = ANY(v_desired_types));

  -- Issue target restrictions ONLY if not already active AND (for timed restrictions) not already served
  -- for the latest active violation watermark (prevents infinite auto-renewal loop!)
  FOREACH v_rtype IN ARRAY v_desired_types LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.user_trust_restrictions r
      WHERE r.user_id = p_user_id
        AND r.source = 'progressive_engine'
        AND r.restriction_type = v_rtype
        AND (
          r.is_active = true
          OR (
            v_duration_days IS NOT NULL
            AND v_latest_violation_at IS NOT NULL
            AND r.lift_reason = 'expired_automatically'
            AND r.starts_at >= v_latest_violation_at
          )
        )
    ) THEN
      INSERT INTO public.user_trust_restrictions (
        user_id,
        restriction_type,
        role_scope,
        source,
        source_points_snapshot,
        reason_visible,
        is_active,
        starts_at,
        expires_at
      ) VALUES (
        p_user_id,
        v_rtype,
        v_dominant_role,
        'progressive_engine',
        v_active_points,
        v_visible_reason,
        true,
        v_now,
        CASE WHEN v_duration_days IS NOT NULL THEN v_now + make_interval(days => v_duration_days) ELSE NULL END
      )
      ON CONFLICT DO NOTHING;

      v_inserted_any := true;
    END IF;
  END LOOP;

  IF v_inserted_any THEN
    INSERT INTO public.notifications (recipient_id, type, title, message, is_read)
    VALUES (
      p_user_id,
      'trust_restriction_started',
      'تحديث حالة الثقة والتقييد على حسابك',
      v_visible_reason,
      false
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', p_user_id,
    'active_points', v_active_points,
    'tier', v_tier,
    'active_restriction_type', v_desired_types[1],
    'active_restriction_types', to_jsonb(v_desired_types)
  );
END;
$$;

-- Fix `reconcile_expired_trust_enforcements` candidate query to eliminate starvation
CREATE OR REPLACE FUNCTION public.reconcile_expired_trust_enforcements(
  p_batch_limit integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_limit integer := LEAST(250, GREATEST(1, COALESCE(p_batch_limit, 100)));
  v_now timestamptz := timezone('utc', now());
  v_uid uuid;
  v_reconciled integer := 0;
BEGIN
  FOR v_uid IN
    SELECT DISTINCT uid FROM (
      SELECT r.user_id AS uid
      FROM public.user_trust_restrictions r
      WHERE r.source = 'progressive_engine'
        AND r.is_active = true
        AND r.expires_at IS NOT NULL
        AND r.expires_at <= v_now
      UNION
      SELECT r2.user_id AS uid
      FROM public.user_trust_restrictions r2
      WHERE r2.source = 'progressive_engine'
        AND r2.is_active = true
        AND r2.source_points_snapshot > (
          SELECT COALESCE(SUM(l.points), 0)::integer
          FROM public.trust_violation_ledger l
          WHERE l.subject_user_id = r2.user_id
            AND l.entry_kind = 'violation'
            AND l.approval_status = 'approved'
            AND l.appeal_status <> 'overturned'
            AND (l.expires_at IS NULL OR l.expires_at > v_now)
            AND NOT EXISTS (
              SELECT 1 FROM public.trust_violation_ledger rev
              WHERE rev.entry_kind = 'reversal'
                AND rev.approval_status = 'approved'
                AND rev.reverses_entry_id = l.id
            )
        )
    ) affected
    LIMIT v_limit
  LOOP
    PERFORM public.recalculate_user_trust_enforcement(v_uid);
    v_reconciled := v_reconciled + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'reconciled_users', v_reconciled,
    'batch_limit', v_limit,
    'executed_at', v_now
  );
END;
$$;

-- CRITICAL P0-3 & P1-10 FIX: Repair `admin_record_trust_violation`
-- (uses `record_admin_activity`, checks legacy profile admins, enforces dual-control on severe violations)
CREATE OR REPLACE FUNCTION public.admin_record_trust_violation(
  p_subject_user_id uuid,
  p_role_context text,
  p_violation_category text,
  p_evidence_reference text,
  p_findings_summary text,
  p_participant_visible_reason text,
  p_related_dispute_id uuid DEFAULT NULL,
  p_related_safety_report_id uuid DEFAULT NULL,
  p_related_request_id uuid DEFAULT NULL,
  p_incident_key text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_policy jsonb := public.get_trust_enforcement_policy();
  v_cat text := lower(btrim(COALESCE(p_violation_category, '')));
  v_role text := lower(btrim(COALESCE(p_role_context, 'both')));
  v_cat_cfg jsonb;
  v_severity text;
  v_points integer;
  v_exp_days integer;
  v_requires_approval boolean;
  v_appeal_days integer := COALESCE((v_policy->>'appeal_window_days')::integer, 14);
  v_policy_version integer := COALESCE((v_policy->>'policy_version')::integer, 1);
  v_approval_status text;
  v_other_approver_exists boolean := false;
  v_now timestamptz := timezone('utc', now());
  v_entry_id uuid;
  v_case_code text;
  v_incident text := NULLIF(btrim(COALESCE(p_incident_key, '')), '');
  v_recalc jsonb := NULL;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('trust:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:manage permission required.';
  END IF;

  IF p_subject_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: subject_user_id is required.';
  END IF;

  IF p_subject_user_id = v_admin_id THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: An administrator cannot record a violation against their own account.';
  END IF;

  -- Escalation guard covering BOTH explicit `admin_roles` AND legacy `profiles.role = 'admin'`
  IF NOT public.is_super_admin() AND (
    EXISTS (SELECT 1 FROM public.admin_roles ar WHERE ar.user_id = p_subject_user_id AND ar.is_active = true)
    OR EXISTS (
      SELECT 1 FROM public.profiles tp
      WHERE tp.id = p_subject_user_id
        AND tp.role = 'admin'
        AND NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = tp.id)
    )
  ) THEN
    RAISE EXCEPTION 'ESCALATION_FORBIDDEN: Only a super administrator may enforce trust actions against another administrator.';
  END IF;

  IF p_related_dispute_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.request_disputes d
      WHERE d.id = p_related_dispute_id
        AND d.status IN ('resolved', 'resolved_resume', 'resolved_cancelled', 'resolved_completed')
    ) THEN
      RAISE EXCEPTION 'UNRESOLVED_CASE_FORBIDDEN: Misconduct points can only be linked to a resolved dispute case.';
    END IF;
    IF v_incident IS NULL THEN
      v_incident := 'dispute:' || p_related_dispute_id::text;
    END IF;
  END IF;

  IF p_related_safety_report_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.safety_reports sr
      WHERE sr.id = p_related_safety_report_id
        AND sr.status = 'resolved'
    ) THEN
      RAISE EXCEPTION 'UNRESOLVED_CASE_FORBIDDEN: Misconduct points can only be linked to a resolved safety report.';
    END IF;
    IF v_incident IS NULL THEN
      v_incident := 'report:' || p_related_safety_report_id::text;
    END IF;
  END IF;

  IF NULLIF(btrim(COALESCE(p_evidence_reference, '')), '') IS NULL
     OR char_length(btrim(COALESCE(p_findings_summary, ''))) < 15
     OR char_length(btrim(COALESCE(p_participant_visible_reason, ''))) < 10 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Documented evidence reference, objective findings (15+ chars), and participant-visible reason (10+ chars) are required.';
  END IF;

  v_cat_cfg := v_policy->'violation_catalog'->v_cat;
  IF v_cat_cfg IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Unknown violation category.';
  END IF;

  v_severity := COALESCE(v_cat_cfg->>'severity', 'medium');
  v_points := GREATEST(1, COALESCE((v_cat_cfg->>'points')::integer, 15));
  v_exp_days := COALESCE((v_cat_cfg->>'expiration_days')::integer, 180);
  v_requires_approval := COALESCE((v_cat_cfg->>'requires_approval')::boolean, false);

  -- True dual-control: severe violations stay `pending_approval` whenever another `trust:approve`
  -- admin exists (prevents single-admin self-approval of critical sanctions).
  IF v_requires_approval THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.profiles p
      LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
      WHERE p.id <> v_admin_id
        AND p.id <> p_subject_user_id
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          ar.role = 'super_admin'
          OR (NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = p.id) AND p.role = 'admin')
          OR (ar.role IN ('admin', 'support_admin') AND 'trust:approve' = ANY(COALESCE(ar.permissions, ARRAY[]::text[])))
        )
    ) INTO v_other_approver_exists;

    IF v_other_approver_exists OR NOT public.has_admin_permission('trust:approve') THEN
      v_approval_status := 'pending_approval';
    ELSE
      v_approval_status := 'approved';
    END IF;
  ELSE
    v_approval_status := 'approved';
  END IF;

  INSERT INTO public.trust_violation_ledger (
    subject_user_id,
    role_context,
    entry_kind,
    violation_category,
    related_dispute_id,
    related_safety_report_id,
    related_request_id,
    incident_key,
    severity,
    points,
    policy_version,
    evidence_reference,
    findings_summary,
    participant_visible_reason,
    decision_maker_id,
    approval_status,
    approved_by,
    approved_at,
    effective_at,
    expires_at,
    appeal_eligible_until
  ) VALUES (
    p_subject_user_id,
    v_role,
    'violation',
    v_cat,
    p_related_dispute_id,
    p_related_safety_report_id,
    p_related_request_id,
    v_incident,
    v_severity,
    v_points,
    v_policy_version,
    left(btrim(p_evidence_reference), 500),
    left(btrim(p_findings_summary), 2000),
    left(btrim(p_participant_visible_reason), 2000),
    v_admin_id,
    v_approval_status,
    CASE WHEN v_approval_status = 'approved' THEN v_admin_id ELSE NULL END,
    CASE WHEN v_approval_status = 'approved' THEN v_now ELSE NULL END,
    v_now,
    v_now + make_interval(days => v_exp_days),
    v_now + make_interval(days => v_appeal_days)
  ) RETURNING id, case_code INTO v_entry_id, v_case_code;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'trust_violation_ledger',
    v_entry_id::text,
    'record_trust_violation',
    NULL,
    jsonb_build_object(
      'case_code', v_case_code,
      'subject_user_id', p_subject_user_id,
      'violation_category', v_cat,
      'points', v_points,
      'approval_status', v_approval_status,
      'sole_approver_override', (v_requires_approval AND v_approval_status = 'approved')
    ),
    p_findings_summary
  );

  IF v_approval_status = 'approved' THEN
    v_recalc := public.recalculate_user_trust_enforcement(p_subject_user_id);

    INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
    VALUES (
      p_subject_user_id,
      'trust_violation_finalized',
      'إشعار حول قرار الثقة والأمان (' || v_case_code || ')',
      left(btrim(p_participant_visible_reason), 900),
      v_entry_id,
      false
    );
  END IF;

  RETURN jsonb_build_object(
    'entry_id', v_entry_id,
    'case_code', v_case_code,
    'approval_status', v_approval_status,
    'points', v_points,
    'enforcement', v_recalc
  );
END;
$$;

-- CRITICAL P0-3 & P2-7 FIX: Repair `admin_approve_trust_violation` (dual-control + record_admin_activity)
CREATE OR REPLACE FUNCTION public.admin_approve_trust_violation(
  p_entry_id uuid,
  p_decision text,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_dec text := lower(btrim(COALESCE(p_decision, '')));
  v_entry public.trust_violation_ledger%ROWTYPE;
  v_now timestamptz := timezone('utc', now());
  v_other_approver boolean := false;
  v_recalc jsonb := NULL;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('trust:approve') THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:approve permission required.';
  END IF;

  IF v_dec NOT IN ('approved', 'rejected') OR char_length(btrim(COALESCE(p_reason, ''))) < 10 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Decision (approved/rejected) and reason (10+ chars) required.';
  END IF;

  SELECT * INTO v_entry FROM public.trust_violation_ledger WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Violation entry not found.';
  END IF;

  IF v_entry.approval_status <> 'pending_approval' THEN
    RAISE EXCEPTION 'ALREADY_DECIDED: Violation entry is not awaiting approval.';
  END IF;

  IF v_entry.subject_user_id = v_admin_id THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: Cannot approve or reject a violation on your own account.';
  END IF;

  -- Dual-control: prevent decision maker from self-approving when another approver exists
  IF v_entry.decision_maker_id = v_admin_id THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
      WHERE p.id <> v_admin_id
        AND p.id <> v_entry.subject_user_id
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          ar.role = 'super_admin'
          OR (NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = p.id) AND p.role = 'admin')
          OR (ar.role IN ('admin', 'support_admin') AND 'trust:approve' = ANY(COALESCE(ar.permissions, ARRAY[]::text[])))
        )
    ) INTO v_other_approver;

    IF v_other_approver THEN
      RAISE EXCEPTION 'DUAL_CONTROL_REQUIRED: A different authorized approver must approve this severe violation.';
    END IF;
  END IF;

  PERFORM set_config('app.wp06_rpc_context', 'approve_violation', true);

  UPDATE public.trust_violation_ledger
  SET approval_status = v_dec, approved_by = v_admin_id, approved_at = v_now
  WHERE id = v_entry.id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'trust_violation_ledger',
    v_entry.id::text,
    'approve_trust_violation',
    jsonb_build_object('approval_status', v_entry.approval_status),
    jsonb_build_object('case_code', v_entry.case_code, 'decision', v_dec),
    p_reason
  );

  IF v_dec = 'approved' THEN
    v_recalc := public.recalculate_user_trust_enforcement(v_entry.subject_user_id);
    INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
    VALUES (
      v_entry.subject_user_id,
      'trust_violation_finalized',
      'إشعار حول قرار الثقة والأمان (' || v_entry.case_code || ')',
      left(v_entry.participant_visible_reason, 900),
      v_entry.id,
      false
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'entry_id', v_entry.id, 'approval_status', v_dec, 'enforcement', v_recalc);
END;
$$;

-- CRITICAL P0-3 & P0-7 FIX: Repair `admin_reverse_trust_violation` (matches original `expires_at`, uses `record_admin_activity`)
CREATE OR REPLACE FUNCTION public.admin_reverse_trust_violation(
  p_entry_id uuid,
  p_reversal_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_reason text := NULLIF(btrim(COALESCE(p_reversal_reason, '')), '');
  v_orig public.trust_violation_ledger%ROWTYPE;
  v_rev_id uuid;
  v_rev_code text;
  v_recalc jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('trust:approve') THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:approve permission required.';
  END IF;

  IF v_reason IS NULL OR char_length(v_reason) < 10 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Documented reversal reason (10+ chars) is required.';
  END IF;

  SELECT * INTO v_orig FROM public.trust_violation_ledger WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND OR v_orig.entry_kind <> 'violation' THEN
    RAISE EXCEPTION 'NOT_FOUND: Original violation entry was not found.';
  END IF;

  IF v_orig.subject_user_id = v_admin_id THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: Cannot reverse your own violation record.';
  END IF;

  INSERT INTO public.trust_violation_ledger (
    subject_user_id,
    role_context,
    entry_kind,
    reverses_entry_id,
    violation_category,
    related_dispute_id,
    related_safety_report_id,
    related_request_id,
    severity,
    points,
    policy_version,
    evidence_reference,
    findings_summary,
    participant_visible_reason,
    decision_maker_id,
    approval_status,
    approved_by,
    approved_at,
    expires_at
  ) VALUES (
    v_orig.subject_user_id,
    v_orig.role_context,
    'reversal',
    v_orig.id,
    v_orig.violation_category,
    v_orig.related_dispute_id,
    v_orig.related_safety_report_id,
    v_orig.related_request_id,
    v_orig.severity,
    -1 * v_orig.points,
    v_orig.policy_version,
    'reversal_of:' || v_orig.case_code,
    left(v_reason, 2000),
    left(v_reason, 2000),
    v_admin_id,
    'approved',
    v_admin_id,
    timezone('utc', now()),
    v_orig.expires_at
  ) RETURNING id, case_code INTO v_rev_id, v_rev_code;

  v_recalc := public.recalculate_user_trust_enforcement(v_orig.subject_user_id);

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'trust_violation_ledger',
    v_rev_id::text,
    'reverse_trust_violation',
    jsonb_build_object('original_entry_id', v_orig.id, 'original_case_code', v_orig.case_code),
    jsonb_build_object('reversal_code', v_rev_code, 'points_restored', v_orig.points),
    v_reason
  );

  INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
  VALUES (
    v_orig.subject_user_id,
    'trust_appeal_resolved',
    'تم تصحيح وإلغاء نقاط مخالفة سابقة (' || v_orig.case_code || ')',
    left(v_reason, 900),
    v_rev_id,
    false
  );

  RETURN jsonb_build_object('reversal_id', v_rev_id, 'case_code', v_rev_code, 'enforcement', v_recalc);
END;
$$;

-- CRITICAL P0-3 & P0-7 FIX: Repair `admin_decide_trust_appeal`
CREATE OR REPLACE FUNCTION public.admin_decide_trust_appeal(
  p_entry_id uuid,
  p_appeal_decision text,
  p_decision_note text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_dec text := lower(btrim(COALESCE(p_appeal_decision, '')));
  v_note text := NULLIF(btrim(COALESCE(p_decision_note, '')), '');
  v_entry public.trust_violation_ledger%ROWTYPE;
  v_now timestamptz := timezone('utc', now());
  v_other_approver boolean := false;
  v_recalc jsonb := NULL;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('trust:approve') THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:approve permission required.';
  END IF;

  IF v_dec NOT IN ('upheld', 'overturned') OR v_note IS NULL OR char_length(v_note) < 10 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Valid decision (upheld/overturned) and note (10+ chars) required.';
  END IF;

  SELECT * INTO v_entry FROM public.trust_violation_ledger WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND OR v_entry.appeal_status <> 'pending' THEN
    RAISE EXCEPTION 'NO_PENDING_APPEAL: Violation does not have a pending appeal.';
  END IF;

  IF v_entry.subject_user_id = v_admin_id THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: Cannot decide your own appeal.';
  END IF;

  IF v_entry.decision_maker_id = v_admin_id THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
      WHERE p.id <> v_admin_id
        AND p.id <> v_entry.subject_user_id
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          ar.role = 'super_admin'
          OR (NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = p.id) AND p.role = 'admin')
          OR (ar.role IN ('admin', 'support_admin') AND 'trust:approve' = ANY(COALESCE(ar.permissions, ARRAY[]::text[])))
        )
    ) INTO v_other_approver;

    IF v_other_approver THEN
      RAISE EXCEPTION 'APPEAL_REQUIRES_DIFFERENT_REVIEWER: Another authorized approver must review this appeal.';
    END IF;
  END IF;

  PERFORM set_config('app.wp06_rpc_context', 'decide_appeal', true);

  UPDATE public.trust_violation_ledger
  SET
    appeal_status = v_dec,
    appeal_reviewer_id = v_admin_id,
    appeal_decision_note = left(v_note, 2000),
    appeal_decided_at = v_now
  WHERE id = v_entry.id;

  IF v_dec = 'overturned' THEN
    INSERT INTO public.trust_violation_ledger (
      subject_user_id, role_context, entry_kind, reverses_entry_id,
      violation_category, related_dispute_id, related_safety_report_id, related_request_id,
      severity, points, policy_version, evidence_reference, findings_summary,
      participant_visible_reason, decision_maker_id, approval_status, approved_by, approved_at,
      expires_at
    ) VALUES (
      v_entry.subject_user_id, v_entry.role_context, 'reversal', v_entry.id,
      v_entry.violation_category, v_entry.related_dispute_id, v_entry.related_safety_report_id, v_entry.related_request_id,
      v_entry.severity, -1 * v_entry.points, v_entry.policy_version,
      'appeal_overturned:' || v_entry.case_code, left(v_note, 2000), left(v_note, 2000),
      v_admin_id, 'approved', v_admin_id, v_now,
      v_entry.expires_at
    ) ON CONFLICT DO NOTHING;

    v_recalc := public.recalculate_user_trust_enforcement(v_entry.subject_user_id);
  END IF;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'trust_violation_ledger',
    v_entry.id::text,
    'decide_trust_appeal',
    jsonb_build_object('appeal_status', v_entry.appeal_status),
    jsonb_build_object('case_code', v_entry.case_code, 'appeal_decision', v_dec, 'sole_reviewer_override', (v_entry.decision_maker_id = v_admin_id)),
    v_note
  );

  INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
  VALUES (
    v_entry.subject_user_id,
    'trust_appeal_resolved',
    'نتيجة مراجعة الاستئناف (' || v_entry.case_code || ')',
    left(v_note, 900),
    v_entry.id,
    false
  );

  RETURN jsonb_build_object('ok', true, 'entry_id', v_entry.id, 'appeal_status', v_dec, 'enforcement', v_recalc);
END;
$$;

-- Fix `get_my_trust_center()` to mirror canonical non-double-deducting point sum & internal owner metrics
CREATE OR REPLACE FUNCTION public.get_my_trust_center()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := timezone('utc', now());
  v_policy jsonb := public.get_trust_enforcement_policy();
  v_active_points integer := 0;
  v_violations jsonb := '[]'::jsonb;
  v_restrictions jsonb := '[]'::jsonb;
  v_provider_id uuid := NULL;
  v_provider_metrics jsonb := NULL;
  v_account_status text := 'active';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sign-in required.';
  END IF;

  SELECT COALESCE(account_status, 'active') INTO v_account_status
  FROM public.profiles WHERE id = v_uid;

  SELECT id INTO v_provider_id FROM public.provider_profiles WHERE user_id = v_uid;

  IF v_provider_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'successfulCount', m.successful_count,
      'eligibleFinalizedCount', m.eligible_finalized_count,
      'successRatePercent', m.success_rate_percent,
      'minSampleSize', m.min_sample_size,
      'hasSufficientSample', m.has_sufficient_sample,
      'calculationPeriod', m.calculation_period,
      'identityVerificationStatus', m.identity_verification_status
    ) INTO v_provider_metrics
    FROM app_private.get_provider_trust_metrics_internal(ARRAY[v_provider_id], false) m;
  END IF;

  SELECT COALESCE(SUM(l.points), 0)::integer INTO v_active_points
  FROM public.trust_violation_ledger l
  WHERE l.subject_user_id = v_uid
    AND l.entry_kind = 'violation'
    AND l.approval_status = 'approved'
    AND l.appeal_status <> 'overturned'
    AND (l.expires_at IS NULL OR l.expires_at > v_now)
    AND NOT EXISTS (
      SELECT 1 FROM public.trust_violation_ledger rev
      WHERE rev.entry_kind = 'reversal'
        AND rev.approval_status = 'approved'
        AND rev.reverses_entry_id = l.id
    );

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', l.id,
    'caseCode', l.case_code,
    'entryKind', l.entry_kind,
    'reversesEntryId', l.reverses_entry_id,
    'roleContext', l.role_context,
    'violationCategory', l.violation_category,
    'severity', l.severity,
    'points', l.points,
    'policyVersion', l.policy_version,
    'participantVisibleReason', l.participant_visible_reason,
    'effectiveAt', l.effective_at,
    'expiresAt', l.expires_at,
    'appealStatus', l.appeal_status,
    'appealEligibleUntil', l.appeal_eligible_until,
    'appealDecisionNote', l.appeal_decision_note,
    'appealDecidedAt', l.appeal_decided_at
  ) ORDER BY l.effective_at DESC), '[]'::jsonb)
  INTO v_violations
  FROM public.trust_violation_ledger l
  WHERE l.subject_user_id = v_uid
    AND l.approval_status = 'approved';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'restrictionType', r.restriction_type,
    'roleScope', r.role_scope,
    'source', r.source,
    'reasonVisible', r.reason_visible,
    'isActive', (r.is_active AND (r.expires_at IS NULL OR r.expires_at > v_now)),
    'startsAt', r.starts_at,
    'expiresAt', r.expires_at,
    'liftedAt', r.lifted_at
  ) ORDER BY r.created_at DESC), '[]'::jsonb)
  INTO v_restrictions
  FROM public.user_trust_restrictions r
  WHERE r.user_id = v_uid;

  RETURN jsonb_build_object(
    'accountStatus', v_account_status,
    'activePoints', v_active_points,
    'thresholds', v_policy->'thresholds',
    'policyVersion', COALESCE((v_policy->>'policy_version')::integer, 1),
    'violations', v_violations,
    'restrictions', v_restrictions,
    'providerMetrics', v_provider_metrics
  );
END;
$$;

-- Fix `admin_list_trust_ledger` pagination (`ORDER BY` before `LIMIT/OFFSET`) + escape ILIKE
CREATE OR REPLACE FUNCTION public.admin_list_trust_ledger(
  p_filter text DEFAULT 'all',
  p_search text DEFAULT NULL,
  p_page integer DEFAULT 1,
  p_page_size integer DEFAULT 20
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_filter text := lower(btrim(COALESCE(p_filter, 'all')));
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_search_like text := CASE WHEN v_search IS NOT NULL THEN '%' || app_private.escape_ilike(v_search) || '%' ELSE NULL END;
  v_page integer := GREATEST(1, COALESCE(p_page, 1));
  v_size integer := LEAST(50, GREATEST(1, COALESCE(p_page_size, 20)));
  v_offset integer := (v_page - 1) * v_size;
  v_total bigint := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('trust:read') THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:read permission required.';
  END IF;

  SELECT count(*) INTO v_total
  FROM public.trust_violation_ledger l
  LEFT JOIN public.profiles sp ON sp.id = l.subject_user_id
  WHERE (
      v_filter = 'all'
      OR (v_filter = 'pending_approval' AND l.approval_status = 'pending_approval')
      OR (v_filter = 'pending_appeals' AND l.appeal_status = 'pending')
      OR (v_filter = 'reversals' AND l.entry_kind = 'reversal')
    )
    AND (
      v_search_like IS NULL
      OR l.case_code ILIKE v_search_like ESCAPE '\'
      OR COALESCE(sp.full_name, '') ILIKE v_search_like ESCAPE '\'
      OR l.violation_category ILIKE v_search_like ESCAPE '\'
    );

  SELECT COALESCE(jsonb_agg(row_json ORDER BY row_rank ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      row_number() OVER (ORDER BY l.created_at DESC, l.id DESC) AS row_rank,
      jsonb_build_object(
        'id', l.id,
        'caseCode', l.case_code,
        'subjectUserId', l.subject_user_id,
        'subjectName', sp.full_name,
        'roleContext', l.role_context,
        'entryKind', l.entry_kind,
        'reversesEntryId', l.reverses_entry_id,
        'violationCategory', l.violation_category,
        'severity', l.severity,
        'points', l.points,
        'policyVersion', l.policy_version,
        'evidenceReference', l.evidence_reference,
        'findingsSummary', l.findings_summary,
        'participantVisibleReason', l.participant_visible_reason,
        'decisionMakerId', l.decision_maker_id,
        'decisionMakerName', dp.full_name,
        'approvalStatus', l.approval_status,
        'approvedByName', ap.full_name,
        'effectiveAt', l.effective_at,
        'expiresAt', l.expires_at,
        'appealStatus', l.appeal_status,
        'appealReason', l.appeal_reason,
        'appealDecisionNote', l.appeal_decision_note,
        'relatedDisputeId', l.related_dispute_id,
        'relatedSafetyReportId', l.related_safety_report_id,
        'createdAt', l.created_at
      ) AS row_json
    FROM public.trust_violation_ledger l
    LEFT JOIN public.profiles sp ON sp.id = l.subject_user_id
    LEFT JOIN public.profiles dp ON dp.id = l.decision_maker_id
    LEFT JOIN public.profiles ap ON ap.id = l.approved_by
    WHERE (
        v_filter = 'all'
        OR (v_filter = 'pending_approval' AND l.approval_status = 'pending_approval')
        OR (v_filter = 'pending_appeals' AND l.appeal_status = 'pending')
        OR (v_filter = 'reversals' AND l.entry_kind = 'reversal')
      )
      AND (
        v_search_like IS NULL
        OR l.case_code ILIKE v_search_like ESCAPE '\'
        OR COALESCE(sp.full_name, '') ILIKE v_search_like ESCAPE '\'
        OR l.violation_category ILIKE v_search_like ESCAPE '\'
      )
    ORDER BY l.created_at DESC, l.id DESC
    LIMIT v_size OFFSET v_offset
  ) sub;

  RETURN jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
END;
$$;

-- Audited RPC for setting `provider_attributable_failure` & `exclude_from_trust_metrics` (P1-4)
CREATE OR REPLACE FUNCTION public.admin_set_request_trust_attribution(
  p_request_id uuid,
  p_provider_attributable_failure boolean,
  p_exclude_from_trust_metrics boolean,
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
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL
     OR NOT (public.has_admin_permission('trust:manage') OR public.has_admin_permission('disputes:resolve')) THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:manage or disputes:resolve permission required.';
  END IF;

  IF p_request_id IS NULL OR v_clean_reason IS NULL OR char_length(v_clean_reason) < 10 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id and documented reason (10+ chars) are required.';
  END IF;

  SELECT * INTO v_req FROM public.service_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;
  IF v_admin_id = v_req.customer_id OR (v_provider_user_id IS NOT NULL AND v_admin_id = v_provider_user_id) THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: Cannot alter trust attribution on your own transaction.';
  END IF;

  IF COALESCE(p_provider_attributable_failure, false) = true AND v_req.status <> 'cancelled' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: provider_attributable_failure can only be set on cancelled transactions.';
  END IF;

  PERFORM set_config('app.wp06_rpc_context', 'trust_attribution', true);

  UPDATE public.service_requests
  SET
    provider_attributable_failure = COALESCE(p_provider_attributable_failure, false),
    exclude_from_trust_metrics = COALESCE(p_exclude_from_trust_metrics, false)
  WHERE id = v_req.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service_request',
    v_req.id::text,
    'set_request_trust_attribution',
    jsonb_build_object(
      'provider_attributable_failure', v_req.provider_attributable_failure,
      'exclude_from_trust_metrics', v_req.exclude_from_trust_metrics
    ),
    jsonb_build_object(
      'provider_attributable_failure', COALESCE(p_provider_attributable_failure, false),
      'exclude_from_trust_metrics', COALESCE(p_exclude_from_trust_metrics, false)
    ),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'provider_attributable_failure', COALESCE(p_provider_attributable_failure, false),
    'exclude_from_trust_metrics', COALESCE(p_exclude_from_trust_metrics, false),
    'audit_log_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_request_trust_attribution(uuid, boolean, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_request_trust_attribution(uuid, boolean, boolean, text) TO authenticated;

-- Upgrade `guard_platform_settings_mutation` to enforce strict domain separation on
-- sensitive security/policy keys while allowing `trust:approve` via `admin_update_trust_enforcement_policy`.
CREATE OR REPLACE FUNCTION public.guard_platform_settings_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_wp06_ctx text := COALESCE(current_setting('app.wp06_rpc_context', true), '');
BEGIN
  IF v_uid IS NOT NULL THEN
    IF NEW.key = 'trust_enforcement_policy' THEN
      IF NOT (
        public.has_admin_permission('trust:approve')
        AND (v_wp06_ctx = 'update_trust_policy' OR public.is_super_admin())
      ) THEN
        RAISE EXCEPTION 'FORBIDDEN: trust_enforcement_policy may only be modified via admin_update_trust_enforcement_policy by a trust:approve administrator.';
      END IF;
    ELSIF NEW.key = 'dispute_resolution_policy' THEN
      IF NOT public.has_admin_permission('disputes:resolve') THEN
        RAISE EXCEPTION 'FORBIDDEN: dispute_resolution_policy requires disputes:resolve permission.';
      END IF;
    ELSIF NEW.key = 'identity_screening_policy' THEN
      IF NOT (public.is_super_admin() OR (public.has_identity_review_permission() AND public.can_manage_platform_settings())) THEN
        RAISE EXCEPTION 'FORBIDDEN: identity_screening_policy requires super_admin or identity:review + settings:manage.';
      END IF;
    ELSE
      IF NOT public.can_manage_platform_settings() THEN
        RAISE EXCEPTION 'Unauthorized: only authorized administrators may modify platform settings.';
      END IF;
    END IF;

    NEW.updated_by := v_uid;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_platform_settings_mutation() FROM PUBLIC, anon, authenticated;

-- Dedicated audited RPC for `trust_enforcement_policy` updates (`trust:approve` only)
-- + lock down `platform_settings` write RLS so generic `settings:manage` CANNOT tamper
-- with sensitive trust/dispute/identity security policies (P1-6 / P1-8).
CREATE OR REPLACE FUNCTION public.admin_update_trust_enforcement_policy(
  p_min_sample_size integer,
  p_success_rate_window_days integer,
  p_appeal_window_days integer,
  p_thresholds jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_existing jsonb;
  v_next_version integer;
  v_next_value jsonb;
  v_normal_max integer;
  v_warning_max integer;
  v_targeted_max integer;
  v_tx_max integer;
  v_susp_max integer;
  v_elevated_min integer;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('trust:approve') THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:approve permission required.';
  END IF;

  IF p_min_sample_size IS NULL OR p_min_sample_size < 3 OR p_min_sample_size > 100 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: min_sample_size must be between 3 and 100.';
  END IF;

  IF p_success_rate_window_days IS NOT NULL AND (p_success_rate_window_days < 30 OR p_success_rate_window_days > 1825) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: success_rate_window_days must be null or between 30 and 1825.';
  END IF;

  IF p_appeal_window_days IS NULL OR p_appeal_window_days < 3 OR p_appeal_window_days > 60 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: appeal_window_days must be between 3 and 60.';
  END IF;

  v_normal_max := (p_thresholds->>'normal_max')::integer;
  v_warning_max := (p_thresholds->>'warning_max')::integer;
  v_targeted_max := (p_thresholds->>'targeted_restriction_max')::integer;
  v_tx_max := (p_thresholds->>'transaction_restriction_max')::integer;
  v_susp_max := (p_thresholds->>'temporary_suspension_max')::integer;
  v_elevated_min := (p_thresholds->>'elevated_review_min')::integer;

  IF v_normal_max IS NULL OR v_warning_max IS NULL OR v_targeted_max IS NULL
     OR v_tx_max IS NULL OR v_susp_max IS NULL OR v_elevated_min IS NULL
     OR NOT (
       v_normal_max >= 0
       AND v_normal_max < v_warning_max
       AND v_warning_max < v_targeted_max
       AND v_targeted_max < v_tx_max
       AND v_tx_max < v_susp_max
       AND v_susp_max < v_elevated_min
     ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: thresholds must be strictly increasing positive bounds.';
  END IF;

  SELECT value INTO v_existing
  FROM public.platform_settings
  WHERE key = 'trust_enforcement_policy'
  FOR UPDATE;

  v_existing := COALESCE(v_existing, public.get_trust_enforcement_policy());
  v_next_version := COALESCE((v_existing->>'policy_version')::integer, 1) + 1;

  v_next_value := v_existing || jsonb_build_object(
    'policy_version', v_next_version,
    'min_sample_size', p_min_sample_size,
    'success_rate_window_days', p_success_rate_window_days,
    'appeal_window_days', p_appeal_window_days,
    'thresholds', jsonb_build_object(
      'normal_max', v_normal_max,
      'warning_max', v_warning_max,
      'targeted_restriction_max', v_targeted_max,
      'transaction_restriction_max', v_tx_max,
      'temporary_suspension_max', v_susp_max,
      'elevated_review_min', v_elevated_min
    )
  );

  PERFORM set_config('app.wp06_rpc_context', 'update_trust_policy', true);

  INSERT INTO public.platform_settings (key, value, description, updated_by)
  VALUES (
    'trust_enforcement_policy',
    v_next_value,
    'WP06 versioned trust metrics, misconduct points catalog, progressive enforcement thresholds, and expiration windows.',
    v_admin_id
  )
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      updated_by = EXCLUDED.updated_by,
      updated_at = timezone('utc', now());

  PERFORM set_config('app.wp06_rpc_context', '', true);

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'platform_setting',
    'trust_enforcement_policy',
    'update_trust_policy',
    v_existing,
    v_next_value,
    'Updated trust enforcement policy to version ' || v_next_version::text
  );

  RETURN v_next_value;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_update_trust_enforcement_policy(integer, integer, integer, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_update_trust_enforcement_policy(integer, integer, integer, jsonb) TO authenticated;

-- Super-admin-only permanent restriction boundary (`super_admin` ONLY!)
CREATE OR REPLACE FUNCTION public.admin_issue_permanent_trust_restriction(
  p_target_user_id uuid,
  p_reason_visible text,
  p_internal_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_now timestamptz := timezone('utc', now());
  v_restriction_id uuid;
  v_active_orders_count integer := 0;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: Only a super administrator may issue a permanent account restriction.';
  END IF;

  IF p_target_user_id IS NULL OR p_target_user_id = v_admin_id THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: Invalid target user for permanent restriction.';
  END IF;

  IF char_length(btrim(COALESCE(p_reason_visible, ''))) < 10
     OR char_length(btrim(COALESCE(p_internal_reason, ''))) < 15 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Visible reason (10+ chars) and documented internal reason (15+ chars) required.';
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Target user does not exist.';
  END IF;

  SELECT count(*)::integer INTO v_active_orders_count
  FROM public.service_requests sr
  LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
  WHERE sr.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested')
    AND (sr.customer_id = p_target_user_id OR pp.user_id = p_target_user_id);

  INSERT INTO public.user_trust_restrictions (
    user_id,
    restriction_type,
    role_scope,
    source,
    source_points_snapshot,
    reason_visible,
    internal_reason,
    is_active,
    starts_at,
    expires_at,
    created_by
  ) VALUES (
    p_target_user_id,
    'elevated_review_hold',
    'both',
    'manual_admin',
    0,
    left(btrim(p_reason_visible), 1000),
    left(btrim(p_internal_reason), 2000),
    true,
    v_now,
    NULL,
    v_admin_id
  )
  ON CONFLICT (user_id, restriction_type) WHERE is_active = true
  DO UPDATE SET
    source = 'manual_admin',
    reason_visible = EXCLUDED.reason_visible,
    internal_reason = EXCLUDED.internal_reason,
    expires_at = NULL,
    created_by = EXCLUDED.created_by
  RETURNING id INTO v_restriction_id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'account_restriction',
    v_restriction_id::text,
    'issue_permanent_trust_restriction',
    NULL,
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'restriction_type', 'elevated_review_hold',
      'active_orders_preserved', v_active_orders_count
    ),
    p_internal_reason
  );

  RETURN jsonb_build_object(
    'restriction_id', v_restriction_id,
    'target_user_id', p_target_user_id,
    'active_orders_preserved', v_active_orders_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_issue_permanent_trust_restriction(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_issue_permanent_trust_restriction(uuid, text, text) TO authenticated;

-- Protect active in-flight transactions & enforce permanent-ban approval boundary in `admin_set_user_account_status`:
-- Non-super-admin / non-`trust:approve` staff cannot suspend an account with active in-flight orders.
DO $$
DECLARE
  v_src text;
BEGIN
  SELECT pg_get_functiondef('public.admin_set_user_account_status(uuid, text, text)'::regprocedure) INTO v_src;
  IF v_src IS NOT NULL AND position('ACTIVE_TRANSACTIONS_REQUIRE_TRUST_APPROVE' IN v_src) = 0 THEN
    v_src := replace(
      v_src,
      'v_action_type := CASE',
      'IF p_new_status = ''suspended'' AND NOT (public.is_super_admin() OR public.has_admin_permission(''trust:approve'')) THEN
    IF EXISTS (
      SELECT 1
      FROM public.service_requests sr
      LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
      WHERE sr.status IN (''accepted'', ''in_progress'', ''delivered'', ''revision_requested'')
        AND (sr.customer_id = p_target_user_id OR pp.user_id = p_target_user_id)
    ) THEN
      RAISE EXCEPTION ''ACTIVE_TRANSACTIONS_REQUIRE_TRUST_APPROVE: Accounts with active in-flight transactions require super_admin or trust:approve authorization to suspend so counterparty obligations are protected.'';
    END IF;
  END IF;

  v_action_type := CASE'
    );
    EXECUTE v_src;
  END IF;
END;
$$;

-- Protect sensitive policy keys in `platform_settings` from generic `settings:manage` tampering (P1-8)
DROP POLICY IF EXISTS "platform_settings_insert_admin" ON public.platform_settings;
CREATE POLICY "platform_settings_insert_admin"
  ON public.platform_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.can_manage_platform_settings()
    AND (
      key NOT IN ('trust_enforcement_policy', 'dispute_resolution_policy', 'identity_verification_policy')
      OR public.is_super_admin()
    )
  );

DROP POLICY IF EXISTS "platform_settings_update_admin" ON public.platform_settings;
CREATE POLICY "platform_settings_update_admin"
  ON public.platform_settings
  FOR UPDATE
  TO authenticated
  USING (
    public.can_manage_platform_settings()
    AND (
      key NOT IN ('trust_enforcement_policy', 'dispute_resolution_policy', 'identity_verification_policy')
      OR public.is_super_admin()
    )
  )
  WITH CHECK (
    public.can_manage_platform_settings()
    AND (
      key NOT IN ('trust_enforcement_policy', 'dispute_resolution_policy', 'identity_verification_policy')
      OR public.is_super_admin()
    )
  );

-- ============================================================================
-- 9. AI Telemetry Hardening (`ai_usage_logs`) & Authoritative Daily Spend RPC
-- ============================================================================

DROP POLICY IF EXISTS "ai_usage_logs_insert_own" ON public.ai_usage_logs;
REVOKE INSERT ON TABLE public.ai_usage_logs FROM authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_ai_usage_logs_metadata_size'
  ) THEN
    ALTER TABLE public.ai_usage_logs
      ADD CONSTRAINT chk_ai_usage_logs_metadata_size
      CHECK (pg_column_size(metadata) <= 8192);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_daily_ai_spend_usd()
RETURNS numeric
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT COALESCE(SUM(estimated_cost_usd), 0)::numeric
  FROM public.ai_usage_logs
  WHERE created_at >= date_trunc('day', timezone('utc', now()))
    AND estimated_cost_usd > 0;
$$;

REVOKE ALL ON FUNCTION public.get_daily_ai_spend_usd() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_daily_ai_spend_usd() TO service_role;

-- ============================================================================
-- 10. Missing Foreign Key & Admin-Queue Indexes (P3-2 & P3-3)
-- ============================================================================

CREATE INDEX IF NOT EXISTS idx_request_disputes_assigned_admin_status
  ON public.request_disputes (assigned_admin_id, status)
  WHERE assigned_admin_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_provider_identity_submissions_reviewer_id
  ON public.provider_identity_submissions (reviewer_id)
  WHERE reviewer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_provider_identity_documents_user_id
  ON public.provider_identity_documents (user_id);

CREATE INDEX IF NOT EXISTS idx_provider_identity_screening_jobs_provider_id
  ON public.provider_identity_screening_jobs (provider_id);

CREATE INDEX IF NOT EXISTS idx_provider_identity_audit_logs_actor_id
  ON public.provider_identity_audit_logs (actor_id)
  WHERE actor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_provider_profiles_identity_submission_id
  ON public.provider_profiles (identity_submission_id)
  WHERE identity_submission_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_request_deadline_extensions_requested_by
  ON public.request_deadline_extensions (requested_by);

CREATE INDEX IF NOT EXISTS idx_request_deadline_extensions_reviewed_by
  ON public.request_deadline_extensions (reviewed_by)
  WHERE reviewed_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_request_deadline_reminders_dispute_id
  ON public.request_deadline_reminders (dispute_id)
  WHERE dispute_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_request_deadline_reminders_recipient_id
  ON public.request_deadline_reminders (recipient_id);

CREATE INDEX IF NOT EXISTS idx_request_disputes_appeal_requested_by
  ON public.request_disputes (appeal_requested_by)
  WHERE appeal_requested_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_request_disputes_appeal_reviewer_id
  ON public.request_disputes (appeal_reviewer_id)
  WHERE appeal_reviewer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dispute_case_entries_author_id
  ON public.dispute_case_entries (author_id)
  WHERE author_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_dispute_case_evidence_request_id
  ON public.dispute_case_evidence (request_id);

CREATE INDEX IF NOT EXISTS idx_dispute_case_evidence_uploaded_by
  ON public.dispute_case_evidence (uploaded_by);

CREATE INDEX IF NOT EXISTS idx_safety_reports_target_provider_id
  ON public.safety_reports (target_provider_id)
  WHERE target_provider_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_safety_reports_target_service_id
  ON public.safety_reports (target_service_id)
  WHERE target_service_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_safety_reports_target_user_id
  ON public.safety_reports (target_user_id)
  WHERE target_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_safety_reports_assigned_admin_id
  ON public.safety_reports (assigned_admin_id)
  WHERE assigned_admin_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_safety_reports_resolved_by
  ON public.safety_reports (resolved_by)
  WHERE resolved_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_safety_report_events_actor_id
  ON public.safety_report_events (actor_id)
  WHERE actor_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trust_violation_ledger_related_dispute_id
  ON public.trust_violation_ledger (related_dispute_id)
  WHERE related_dispute_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trust_violation_ledger_related_report_id
  ON public.trust_violation_ledger (related_safety_report_id)
  WHERE related_safety_report_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trust_violation_ledger_related_request_id
  ON public.trust_violation_ledger (related_request_id)
  WHERE related_request_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trust_violation_ledger_decision_maker_id
  ON public.trust_violation_ledger (decision_maker_id);

CREATE INDEX IF NOT EXISTS idx_trust_violation_ledger_approved_by
  ON public.trust_violation_ledger (approved_by)
  WHERE approved_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trust_violation_ledger_appeal_reviewer_id
  ON public.trust_violation_ledger (appeal_reviewer_id)
  WHERE appeal_reviewer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trust_violation_ledger_pending_approval_queue
  ON public.trust_violation_ledger (created_at DESC)
  WHERE approval_status = 'pending_approval';

CREATE INDEX IF NOT EXISTS idx_trust_violation_ledger_pending_appeals_queue
  ON public.trust_violation_ledger (appealed_at DESC)
  WHERE appeal_status = 'pending';

CREATE INDEX IF NOT EXISTS idx_user_trust_restrictions_lifted_by
  ON public.user_trust_restrictions (lifted_by)
  WHERE lifted_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_user_trust_restrictions_created_by
  ON public.user_trust_restrictions (created_by)
  WHERE created_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_daily_cost
  ON public.ai_usage_logs (created_at DESC)
  WHERE estimated_cost_usd > 0;

COMMIT;
