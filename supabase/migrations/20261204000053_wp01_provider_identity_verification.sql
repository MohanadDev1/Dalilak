-- ============================================================================
-- Migration: 20261204000053_wp01_provider_identity_verification.sql
-- Work Package: WP01 — AI-Assisted Identity Verification & Scalable Admin Review
--
-- Purpose (Strictly Additive & Backward-Compatible):
--   1. Introduce explicit `identity:review` administrative permission enforced
--      strictly across TypeScript RBAC, SQL `has_admin_permission()`, Storage
--      RLS, and RPCs (standard `admin` and `support_admin` MUST hold explicit
--      `identity:review`; never implied by `providers:read`/`providers:verify`/
--      `providers:manage` or non-super-admin wildcards).
--   2. Create dedicated private Storage bucket `provider-identity-documents`
--      (public = false, 5 MB limit, image/jpeg|image/png|image/webp only) with
--      fail-closed RLS allowing SELECT only to active document owner OR active
--      reviewer holding `identity:review`.
--   3. Create dedicated identity verification tables completely separate from
--      `public.qualifications` and `public.provider_profiles.verification_status`:
--        - `public.provider_identity_submissions`
--        - `public.provider_identity_documents`
--        - `public.provider_identity_screening_jobs`
--        - `public.provider_identity_audit_logs` (append-only immutable)
--   4. Add summary status columns on `public.provider_profiles`
--      (`identity_verification_status`, `identity_verified_at`,
--      `identity_submission_id`) protected by `protect_provider_privileged_columns()`.
--   5. Extend `public.ai_usage_logs` feature check with `identity_document_screening`
--      and `public.admin_activity_logs` entity_type check with `provider_identity`,
--      plus seed default `identity_verification_policy` in `public.platform_settings`.
--   6. Create atomic, concurrency-safe RPCs for provider submission, provider
--      safe status reading, reviewer queue/detail/assignment/decision/preview,
--      and service_role screening job claiming/completion/retention lookup.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Granular RBAC Update: Explicit `identity:review` Permission
-- ============================================================================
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
  v_has_active_role_row boolean := false;
  v_has_permission boolean := false;
BEGIN
  IF v_uid IS NULL OR v_perm = '' THEN
    RETURN false;
  END IF;

  -- `roles:manage` is strictly reserved for active super administrators.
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
    SELECT 1
    FROM public.admin_roles ar
    WHERE ar.user_id = v_uid
      AND ar.is_active = true
  ) INTO v_has_active_role_row;

  -- `identity:review` is a high-sensitivity capability:
  -- Granted ONLY to active `super_admin` (including legacy profile-only admin
  -- with no explicit `admin_roles` row) OR an explicit `admin`/`support_admin`
  -- who has `'identity:review'` explicitly present in `admin_roles.permissions`.
  -- NEVER granted implicitly by `role = 'admin'`, `'all'`, `'*'` (non-super),
  -- or `providers:verify` / `providers:read` / `providers:manage`.
  IF v_perm = 'identity:review' THEN
    IF public.is_super_admin() THEN
      RETURN true;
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
            WHERE lower(btrim(perm)) = 'identity:review'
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
            WHERE lower(btrim(perm)) IN ('all', '*', v_perm)
          )
        )
    ) INTO v_has_permission;

    RETURN COALESCE(v_has_permission, false);
  END IF;

  -- Legacy fallback when no explicit active `admin_roles` row exists
  RETURN v_profile_role = 'admin';
END;
$$;

REVOKE ALL ON FUNCTION public.has_admin_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_admin_permission(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.has_identity_review_permission()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT public.has_admin_permission('identity:review');
$$;

COMMENT ON FUNCTION public.has_identity_review_permission() IS
  'Returns true ONLY for active super_admin or active admin/support_admin explicitly granted the identity:review permission.';

REVOKE ALL ON FUNCTION public.has_identity_review_permission() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_identity_review_permission() TO authenticated, service_role;

-- Allow `identity:review` in operational permission normalization for support_admin
-- and allow explicit opt-in `identity:review` on standard `admin` role.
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
    'reviews:read',
    'reviews:manage',
    'payments:read',
    'audit:read',
    'locations:manage',
    'settings:read',
    'settings:manage'
  ];
  v_perm text;
  v_result text[] := ARRAY[]::text[];
  v_has_explicit_identity_review boolean := false;
BEGIN
  IF p_role = 'super_admin' THEN
    RETURN ARRAY['*']::text[];
  END IF;

  IF p_role = 'admin' THEN
    IF p_permissions IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM unnest(p_permissions) AS item
        WHERE lower(btrim(COALESCE(item, ''))) = 'identity:review'
      ) INTO v_has_explicit_identity_review;
    END IF;
    IF v_has_explicit_identity_review THEN
      RETURN ARRAY['all', 'identity:review']::text[];
    END IF;
    RETURN ARRAY['all']::text[];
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

-- ============================================================================
-- 2. Dedicated Private Storage Bucket: `provider-identity-documents`
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'provider-identity-documents',
      'provider-identity-documents',
      false,
      5242880,
      ARRAY['image/jpeg', 'image/png', 'image/webp']
    )
    ON CONFLICT (id) DO UPDATE SET
      public = false,
      file_size_limit = 5242880,
      allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];
  END IF;
END
$$;

-- ============================================================================
-- 3. Identity Verification Tables (Separate from Professional Qualifications)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.provider_identity_submissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL,
  user_id uuid NOT NULL,
  document_type text NOT NULL,
  submission_version integer NOT NULL DEFAULT 1,
  status text NOT NULL DEFAULT 'submitted',
  screening_status text NOT NULL DEFAULT 'pending',
  review_queue text NOT NULL DEFAULT 'detailed_review',
  review_priority text NOT NULL DEFAULT 'normal',
  assigned_reviewer_id uuid NULL,
  assigned_at timestamptz NULL,
  reviewer_id uuid NULL,
  decision text NULL,
  decision_at timestamptz NULL,
  rejection_reason text NULL,
  resubmission_instructions text NULL,
  internal_review_notes text NULL,
  screening_report jsonb NULL,
  screening_model text NULL,
  screening_version text NULL,
  screening_completed_at timestamptz NULL,
  content_hash text NOT NULL,
  provider_consent_accepted boolean NOT NULL DEFAULT false,
  provider_consent_at timestamptz NULL,
  retention_delete_after timestamptz NULL,
  legal_hold boolean NOT NULL DEFAULT false,
  legal_hold_reason text NULL,
  documents_purged_at timestamptz NULL,
  submitted_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_identity_submissions_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_identity_submissions_user
    FOREIGN KEY (user_id)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_identity_submissions_assigned_reviewer
    FOREIGN KEY (assigned_reviewer_id)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL,
  CONSTRAINT fk_identity_submissions_reviewer
    FOREIGN KEY (reviewer_id)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL,
  CONSTRAINT uq_identity_submissions_provider_version
    UNIQUE (provider_id, submission_version),
  CONSTRAINT chk_identity_submissions_document_type
    CHECK (document_type IN ('national_id', 'passport')),
  CONSTRAINT chk_identity_submissions_version_positive
    CHECK (submission_version >= 1),
  CONSTRAINT chk_identity_submissions_status
    CHECK (
      status IN (
        'not_submitted',
        'submitted',
        'screening_pending',
        'screening_completed',
        'under_review',
        'resubmission_required',
        'approved',
        'rejected'
      )
    ),
  CONSTRAINT chk_identity_submissions_screening_status
    CHECK (screening_status IN ('pending', 'processing', 'completed', 'failed', 'skipped')),
  CONSTRAINT chk_identity_submissions_review_queue
    CHECK (
      review_queue IN (
        'ready_quick_review',
        'detailed_review',
        'resubmission_suggested',
        'technical_failure'
      )
    ),
  CONSTRAINT chk_identity_submissions_review_priority
    CHECK (review_priority IN ('low', 'normal', 'high', 'urgent')),
  CONSTRAINT chk_identity_submissions_decision
    CHECK (decision IS NULL OR decision IN ('approved', 'rejected', 'resubmission_required')),
  CONSTRAINT chk_identity_submissions_content_hash
    CHECK (char_length(content_hash) BETWEEN 16 AND 128),
  CONSTRAINT chk_identity_submissions_rejection_reason_len
    CHECK (rejection_reason IS NULL OR char_length(btrim(rejection_reason)) <= 1000),
  CONSTRAINT chk_identity_submissions_resubmission_len
    CHECK (resubmission_instructions IS NULL OR char_length(btrim(resubmission_instructions)) <= 1000),
  CONSTRAINT chk_identity_submissions_internal_notes_len
    CHECK (internal_review_notes IS NULL OR char_length(btrim(internal_review_notes)) <= 2000),
  CONSTRAINT chk_identity_submissions_legal_hold_reason_len
    CHECK (legal_hold_reason IS NULL OR char_length(btrim(legal_hold_reason)) <= 500)
);

COMMENT ON TABLE public.provider_identity_submissions IS
  'Versioned service provider identity verification submissions, strictly separated from professional qualifications. Sensitive screening reports and internal notes are restricted to authorized identity reviewers.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_provider_identity_active_submission
  ON public.provider_identity_submissions (provider_id)
  WHERE status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review');

CREATE INDEX IF NOT EXISTS idx_identity_submissions_queue
  ON public.provider_identity_submissions (status, review_queue, submitted_at DESC);

CREATE INDEX IF NOT EXISTS idx_identity_submissions_provider_version
  ON public.provider_identity_submissions (provider_id, submission_version DESC);

CREATE INDEX IF NOT EXISTS idx_identity_submissions_user_id
  ON public.provider_identity_submissions (user_id);

CREATE INDEX IF NOT EXISTS idx_identity_submissions_assigned_reviewer
  ON public.provider_identity_submissions (assigned_reviewer_id)
  WHERE assigned_reviewer_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_identity_submissions_retention
  ON public.provider_identity_submissions (retention_delete_after)
  WHERE documents_purged_at IS NULL AND legal_hold = false AND retention_delete_after IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.provider_identity_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  user_id uuid NOT NULL,
  document_side text NOT NULL,
  storage_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size_bytes integer NOT NULL,
  sha256_hash text NOT NULL,
  image_width integer NULL,
  image_height integer NULL,
  metadata_stripped boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_identity_documents_submission
    FOREIGN KEY (submission_id)
    REFERENCES public.provider_identity_submissions (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_identity_documents_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_identity_documents_user
    FOREIGN KEY (user_id)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT uq_identity_documents_submission_side
    UNIQUE (submission_id, document_side),
  CONSTRAINT uq_identity_documents_storage_path
    UNIQUE (storage_path),
  CONSTRAINT chk_identity_documents_side
    CHECK (document_side IN ('front', 'back', 'passport_photo_page')),
  CONSTRAINT chk_identity_documents_mime
    CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp')),
  CONSTRAINT chk_identity_documents_size
    CHECK (file_size_bytes > 0 AND file_size_bytes <= 5242880),
  CONSTRAINT chk_identity_documents_dims
    CHECK (
      (image_width IS NULL OR image_width > 0)
      AND (image_height IS NULL OR image_height > 0)
    ),
  CONSTRAINT chk_identity_documents_path_safe
    CHECK (
      char_length(storage_path) BETWEEN 10 AND 300
      AND position('..' IN storage_path) = 0
      AND left(storage_path, 1) <> '/'
    ),
  CONSTRAINT chk_identity_documents_hash
    CHECK (char_length(sha256_hash) = 64)
);

COMMENT ON TABLE public.provider_identity_documents IS
  'Private storage object references for provider identity verification documents. Never exposed publicly or to admins without identity:review.';

CREATE INDEX IF NOT EXISTS idx_identity_documents_submission
  ON public.provider_identity_documents (submission_id);

CREATE INDEX IF NOT EXISTS idx_identity_documents_provider
  ON public.provider_identity_documents (provider_id);

CREATE TABLE IF NOT EXISTS public.provider_identity_screening_jobs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  status text NOT NULL DEFAULT 'queued',
  screening_mode text NOT NULL DEFAULT 'local_only',
  attempt_count integer NOT NULL DEFAULT 0,
  max_attempts integer NOT NULL DEFAULT 3,
  locked_at timestamptz NULL,
  locked_by text NULL,
  next_run_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  started_at timestamptz NULL,
  completed_at timestamptz NULL,
  last_error_code text NULL,
  last_error_message text NULL,
  estimated_cost_usd numeric(10, 6) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_identity_jobs_submission
    FOREIGN KEY (submission_id)
    REFERENCES public.provider_identity_submissions (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_identity_jobs_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT uq_identity_jobs_idempotency_key
    UNIQUE (idempotency_key),
  CONSTRAINT chk_identity_jobs_status
    CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'skipped_budget', 'manual_fallback')),
  CONSTRAINT chk_identity_jobs_mode
    CHECK (screening_mode IN ('local_only', 'external_ai_vision')),
  CONSTRAINT chk_identity_jobs_attempts
    CHECK (attempt_count >= 0 AND max_attempts BETWEEN 1 AND 5),
  CONSTRAINT chk_identity_jobs_cost
    CHECK (estimated_cost_usd >= 0),
  CONSTRAINT chk_identity_jobs_error_len
    CHECK (last_error_message IS NULL OR char_length(last_error_message) <= 300)
);

COMMENT ON TABLE public.provider_identity_screening_jobs IS
  'Idempotent persistent queue for bounded background identity document screening with retry limits, lock recovery, and cost tracking.';

CREATE INDEX IF NOT EXISTS idx_identity_jobs_claim
  ON public.provider_identity_screening_jobs (next_run_at ASC)
  WHERE status = 'queued';

CREATE INDEX IF NOT EXISTS idx_identity_jobs_processing_lock
  ON public.provider_identity_screening_jobs (locked_at ASC)
  WHERE status = 'processing';

CREATE INDEX IF NOT EXISTS idx_identity_jobs_submission
  ON public.provider_identity_screening_jobs (submission_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_identity_jobs_created_at
  ON public.provider_identity_screening_jobs (created_at DESC);

CREATE TABLE IF NOT EXISTS public.provider_identity_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  submission_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  actor_id uuid NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  previous_status text NULL,
  new_status text NULL,
  reason text NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_identity_audit_submission
    FOREIGN KEY (submission_id)
    REFERENCES public.provider_identity_submissions (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_identity_audit_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_identity_audit_actor
    FOREIGN KEY (actor_id)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL,
  CONSTRAINT chk_identity_audit_actor_role
    CHECK (actor_role IN ('provider', 'reviewer', 'system')),
  CONSTRAINT chk_identity_audit_action
    CHECK (
      action IN (
        'submitted',
        'resubmitted',
        'screening_started',
        'screening_completed',
        'screening_failed',
        'assigned',
        'unassigned',
        'document_previewed',
        'approved',
        'rejected',
        'resubmission_requested',
        'legal_hold_updated',
        'documents_purged'
      )
    ),
  CONSTRAINT chk_identity_audit_reason_len
    CHECK (reason IS NULL OR char_length(reason) <= 1000)
);

COMMENT ON TABLE public.provider_identity_audit_logs IS
  'Immutable append-only audit trail of all identity verification lifecycle transitions, document previews, and human review decisions.';

CREATE INDEX IF NOT EXISTS idx_identity_audit_submission
  ON public.provider_identity_audit_logs (submission_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_identity_audit_provider
  ON public.provider_identity_audit_logs (provider_id, created_at DESC);

-- Prevent UPDATE / DELETE on append-only audit log
CREATE OR REPLACE FUNCTION public.guard_identity_audit_immutable()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_catalog
AS $$
BEGIN
  RAISE EXCEPTION 'FORBIDDEN: provider_identity_audit_logs is append-only and immutable.';
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_identity_audit_immutable ON public.provider_identity_audit_logs;
CREATE TRIGGER trg_guard_identity_audit_immutable
  BEFORE UPDATE OR DELETE ON public.provider_identity_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_identity_audit_immutable();

-- Standard updated_at triggers
DROP TRIGGER IF EXISTS trg_identity_submissions_updated_at ON public.provider_identity_submissions;
CREATE TRIGGER trg_identity_submissions_updated_at
  BEFORE UPDATE ON public.provider_identity_submissions
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

DROP TRIGGER IF EXISTS trg_identity_jobs_updated_at ON public.provider_identity_screening_jobs;
CREATE TRIGGER trg_identity_jobs_updated_at
  BEFORE UPDATE ON public.provider_identity_screening_jobs
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- ============================================================================
-- 4. Additive Summary Columns on `public.provider_profiles` & Trigger Protection
-- ============================================================================
ALTER TABLE public.provider_profiles
  ADD COLUMN IF NOT EXISTS identity_verification_status text NOT NULL DEFAULT 'not_submitted',
  ADD COLUMN IF NOT EXISTS identity_verified_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS identity_submission_id uuid NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_provider_profiles_identity_status'
      AND conrelid = 'public.provider_profiles'::regclass
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT chk_provider_profiles_identity_status
      CHECK (
        identity_verification_status IN (
          'not_submitted',
          'submitted',
          'screening_pending',
          'screening_completed',
          'under_review',
          'resubmission_required',
          'approved',
          'rejected'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_provider_profiles_identity_submission'
      AND conrelid = 'public.provider_profiles'::regclass
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT fk_provider_profiles_identity_submission
      FOREIGN KEY (identity_submission_id)
      REFERENCES public.provider_identity_submissions (id)
      ON DELETE SET NULL;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_provider_profiles_identity_status
  ON public.provider_profiles (identity_verification_status)
  WHERE identity_verification_status <> 'not_submitted';

-- Protect identity summary columns against direct provider/client tampering
CREATE OR REPLACE FUNCTION public.protect_provider_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_admin_permission('providers:verify') THEN
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
       OR NEW.verification_notes IS DISTINCT FROM OLD.verification_notes
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
      RAISE EXCEPTION 'FORBIDDEN: providers:verify permission required to modify provider verification status or review metadata.';
    END IF;
  END IF;

  -- Identity verification columns may ONLY be mutated via trusted SECURITY DEFINER RPCs
  -- (which set `app.identity_rpc_context = '1'`) or service_role (`auth.uid() IS NULL`).
  IF auth.uid() IS NOT NULL
     AND COALESCE(current_setting('app.identity_rpc_context', true), '') <> '1' THEN
    IF NEW.identity_verification_status IS DISTINCT FROM OLD.identity_verification_status
       OR NEW.identity_verified_at IS DISTINCT FROM OLD.identity_verified_at
       OR NEW.identity_submission_id IS DISTINCT FROM OLD.identity_submission_id THEN
      RAISE EXCEPTION 'FORBIDDEN: identity verification status can only be modified through authorized identity verification workflows.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

-- Also enforce clean defaults on INSERT policy for provider_profiles
DROP POLICY IF EXISTS "provider_profiles_insert_owner" ON public.provider_profiles;
CREATE POLICY "provider_profiles_insert_owner"
  ON public.provider_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND verification_status = 'unverified'
    AND verified_at IS NULL
    AND verified_by IS NULL
    AND verification_notes IS NULL
    AND rejection_reason IS NULL
    AND identity_verification_status = 'not_submitted'
    AND identity_verified_at IS NULL
    AND identity_submission_id IS NULL
  );

-- ============================================================================
-- 5. Enable RLS & Strict Policies on Identity Tables + Storage Bucket
-- ============================================================================
ALTER TABLE public.provider_identity_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_identity_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_identity_screening_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.provider_identity_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.provider_identity_submissions FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.provider_identity_documents FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.provider_identity_screening_jobs FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.provider_identity_audit_logs FROM PUBLIC, anon, authenticated;

-- Authenticated clients read/write strictly via audited SECURITY DEFINER RPCs;
-- SELECT is granted only to reviewers holding `identity:review` (via RLS) so
-- ordinary providers cannot accidentally read `screening_report` or `internal_review_notes`
-- through raw PostgREST queries!
GRANT SELECT ON TABLE public.provider_identity_submissions TO authenticated;
GRANT SELECT ON TABLE public.provider_identity_documents TO authenticated;
GRANT SELECT ON TABLE public.provider_identity_screening_jobs TO authenticated;
GRANT SELECT ON TABLE public.provider_identity_audit_logs TO authenticated;

GRANT ALL ON TABLE public.provider_identity_submissions TO service_role;
GRANT ALL ON TABLE public.provider_identity_documents TO service_role;
GRANT ALL ON TABLE public.provider_identity_screening_jobs TO service_role;
GRANT ALL ON TABLE public.provider_identity_audit_logs TO service_role;

DROP POLICY IF EXISTS "identity_submissions_select_reviewer" ON public.provider_identity_submissions;
CREATE POLICY "identity_submissions_select_reviewer"
  ON public.provider_identity_submissions
  FOR SELECT
  TO authenticated
  USING (public.has_identity_review_permission());

DROP POLICY IF EXISTS "identity_documents_select_reviewer" ON public.provider_identity_documents;
CREATE POLICY "identity_documents_select_reviewer"
  ON public.provider_identity_documents
  FOR SELECT
  TO authenticated
  USING (public.has_identity_review_permission());

DROP POLICY IF EXISTS "identity_jobs_select_reviewer" ON public.provider_identity_screening_jobs;
CREATE POLICY "identity_jobs_select_reviewer"
  ON public.provider_identity_screening_jobs
  FOR SELECT
  TO authenticated
  USING (public.has_identity_review_permission());

DROP POLICY IF EXISTS "identity_audit_select_reviewer" ON public.provider_identity_audit_logs;
CREATE POLICY "identity_audit_select_reviewer"
  ON public.provider_identity_audit_logs
  FOR SELECT
  TO authenticated
  USING (public.has_identity_review_permission());

-- Storage RLS for `provider-identity-documents`
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "identity_docs_storage_insert_owner" ON storage.objects;
    CREATE POLICY "identity_docs_storage_insert_owner"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'provider-identity-documents'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    DROP POLICY IF EXISTS "identity_docs_storage_select_owner_or_reviewer" ON storage.objects;
    CREATE POLICY "identity_docs_storage_select_owner_or_reviewer"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'provider-identity-documents'
        AND public.is_account_active((select auth.uid()))
        AND (
          (storage.foldername(name))[1] = (select auth.uid())::text
          OR public.has_identity_review_permission()
        )
      );

    -- Aborted upload cleanup by owner (only if unreferenced) OR authorized retention cleanup by reviewer
    DROP POLICY IF EXISTS "identity_docs_storage_delete_cleanup_or_reviewer" ON storage.objects;
    CREATE POLICY "identity_docs_storage_delete_cleanup_or_reviewer"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'provider-identity-documents'
        AND public.is_account_active((select auth.uid()))
        AND (
          public.has_identity_review_permission()
          OR (
            (storage.foldername(name))[1] = (select auth.uid())::text
            AND NOT EXISTS (
              SELECT 1
              FROM public.provider_identity_documents d
              WHERE d.storage_path = storage.objects.name
            )
          )
        )
      );
  END IF;
END
$$;

-- ============================================================================
-- 6. Extend `ai_usage_logs`, `admin_activity_logs`, & Seed Default Policy
-- ============================================================================
ALTER TABLE public.ai_usage_logs
  DROP CONSTRAINT IF EXISTS chk_ai_usage_logs_feature;

ALTER TABLE public.ai_usage_logs
  ADD CONSTRAINT chk_ai_usage_logs_feature
  CHECK (
    feature IN (
      'service_draft',
      'category_check',
      'description_refine',
      'profile_improve',
      'reply_suggest',
      'customer_chat',
      'recommendation_rerank',
      'identity_document_screening'
    )
  );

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
      'review',
      'payment_receipt',
      'platform_setting',
      'location',
      'announcement'
    )
  );

INSERT INTO public.platform_settings (key, value, description)
VALUES (
  'identity_verification_policy',
  jsonb_build_object(
    'external_ai_screening_enabled', false,
    'approved_retention_days', 90,
    'rejected_retention_days', 180,
    'daily_screening_limit', 200,
    'daily_screening_budget_usd', 2.00
  ),
  'Configurable identity verification retention windows, daily screening quotas, and external AI screening feature flag (disabled by default until privacy review is approved).'
)
ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- 7. Provider RPCs: Submit Identity Verification & Read Safe Own Status
-- ============================================================================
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
  v_idempotency_key text;
  v_now timestamptz := timezone('utc', now());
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
  v_sides text[] := ARRAY[]::text[];
  v_storage_obj record;
  v_expected_prefix text;
  v_actual_size integer;
  v_actual_mime text;
  v_audit_action text := 'submitted';
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: active authenticated account required.';
  END IF;

  IF NOT COALESCE(p_provider_consent_accepted, false) THEN
    RAISE EXCEPTION 'CONSENT_REQUIRED: explicit privacy verification notice consent is required.';
  END IF;

  IF v_doc_type NOT IN ('national_id', 'passport') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: unsupported document type.';
  END IF;

  IF char_length(v_hash) < 16 OR char_length(v_hash) > 128 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: invalid content hash.';
  END IF;

  IF p_documents IS NULL OR jsonb_typeof(p_documents) <> 'array' OR jsonb_array_length(p_documents) < 1 OR jsonb_array_length(p_documents) > 2 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: invalid document list.';
  END IF;

  SELECT *
  INTO v_provider
  FROM public.provider_profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROVIDER_PROFILE_REQUIRED: provider profile must exist before submitting identity verification.';
  END IF;

  -- Check latest submission for duplicate/active-submission protection
  SELECT *
  INTO v_prev_submission
  FROM public.provider_identity_submissions
  WHERE provider_id = v_provider.id
  ORDER BY submission_version DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_prev_submission.status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review') THEN
      RAISE EXCEPTION 'DUPLICATE_ACTIVE_SUBMISSION: an identity verification submission is already in progress.';
    END IF;

    IF v_prev_submission.status = 'approved' THEN
      RAISE EXCEPTION 'ALREADY_APPROVED: provider identity is already verified.';
    END IF;

    -- Prevent re-submitting identical unchanged documents when resubmission was requested
    IF v_prev_submission.content_hash = v_hash AND v_prev_submission.document_type = v_doc_type THEN
      RAISE EXCEPTION 'UNCHANGED_SUBMISSION: please upload new or clearer identity documents before resubmitting.';
    END IF;

    v_next_version := v_prev_submission.submission_version + 1;
    v_audit_action := 'resubmitted';
  END IF;

  v_expected_prefix := v_uid::text || '/' || v_provider.id::text || '/';

  -- Validate every document side & authoritative storage object metadata
  FOR v_doc IN SELECT * FROM jsonb_array_elements(p_documents) LOOP
    v_side := lower(btrim(COALESCE(v_doc->>'document_side', '')));
    v_path := btrim(COALESCE(v_doc->>'storage_path', ''));
    v_file_name := left(btrim(COALESCE(v_doc->>'file_name', 'document')), 180);
    v_mime := lower(btrim(COALESCE(v_doc->>'mime_type', '')));
    v_size := COALESCE(NULLIF(v_doc->>'file_size_bytes', '')::integer, 0);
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
       OR position(chr(0) IN v_path) > 0 THEN
      RAISE EXCEPTION 'FORBIDDEN: invalid document storage path binding.';
    END IF;

    IF v_mime NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: unsupported document MIME type.';
    END IF;

    IF char_length(v_sha256) <> 64 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: invalid document digest.';
    END IF;

    -- Authoritative Storage object verification (prevents path spoofing and 0-byte uploads)
    SELECT o.name, o.metadata
    INTO v_storage_obj
    FROM storage.objects o
    WHERE o.bucket_id = 'provider-identity-documents'
      AND o.name = v_path;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'STORAGE_OBJECT_MISSING: uploaded identity file was not found in private storage.';
    END IF;

    v_actual_size := COALESCE(NULLIF(v_storage_obj.metadata->>'size', '')::integer, v_size);
    v_actual_mime := lower(btrim(COALESCE(v_storage_obj.metadata->>'mimetype', v_mime)));

    IF v_actual_size <= 0 OR v_actual_size > 5242880 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: uploaded document exceeds allowed size limits.';
    END IF;

    IF v_actual_mime NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: uploaded document MIME type is not permitted.';
    END IF;
  END LOOP;

  -- Enforce document-type-specific required sides
  IF v_doc_type = 'national_id' THEN
    IF NOT ('front' = ANY(v_sides) AND 'back' = ANY(v_sides)) OR cardinality(v_sides) <> 2 THEN
      RAISE EXCEPTION 'MISSING_REQUIRED_SIDES: national identity card requires both front and back images.';
    END IF;
  ELSIF v_doc_type = 'passport' THEN
    IF NOT ('passport_photo_page' = ANY(v_sides)) OR cardinality(v_sides) <> 1 THEN
      RAISE EXCEPTION 'MISSING_REQUIRED_SIDES: passport requires the photo/biodata page image.';
    END IF;
  END IF;

  -- Insert submission record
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

  -- Insert associated document metadata rows
  FOR v_doc IN SELECT * FROM jsonb_array_elements(p_documents) LOOP
    v_side := lower(btrim(COALESCE(v_doc->>'document_side', '')));
    v_path := btrim(COALESCE(v_doc->>'storage_path', ''));
    v_file_name := left(btrim(COALESCE(v_doc->>'file_name', 'document')), 180);
    v_mime := lower(btrim(COALESCE(v_doc->>'mime_type', '')));
    v_size := COALESCE(NULLIF(v_doc->>'file_size_bytes', '')::integer, 1);
    v_sha256 := lower(btrim(COALESCE(v_doc->>'sha256_hash', '')));
    v_width := NULLIF(v_doc->>'image_width', '')::integer;
    v_height := NULLIF(v_doc->>'image_height', '')::integer;
    v_stripped := COALESCE((v_doc->>'metadata_stripped')::boolean, true);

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
      v_mime,
      v_size,
      v_sha256,
      v_width,
      v_height,
      v_stripped
    );
  END LOOP;

  -- Create idempotent screening job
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

  -- Update summary columns on provider_profiles under trusted RPC flag
  PERFORM set_config('app.identity_rpc_context', '1', true);
  UPDATE public.provider_profiles
  SET
    identity_verification_status = 'screening_pending',
    identity_submission_id = v_submission_id
  WHERE id = v_provider.id;

  -- Append immutable audit log (zero document numbers, zero image paths)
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
      'sides_count', cardinality(v_sides)
    )
  );

  RETURN jsonb_build_object(
    'submission_id', v_submission_id,
    'provider_id', v_provider.id,
    'job_id', v_job_id,
    'document_type', v_doc_type,
    'submission_version', v_next_version,
    'status', 'screening_pending',
    'submitted_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_provider_identity_verification(text, jsonb, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_provider_identity_verification(text, jsonb, text, boolean) TO authenticated;

-- Provider-safe status reader: strictly omits internal notes, AI scores, screening report,
-- reviewer identity, and private storage paths.
CREATE OR REPLACE FUNCTION public.get_provider_own_identity_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_provider public.provider_profiles%ROWTYPE;
  v_latest public.provider_identity_submissions%ROWTYPE;
  v_docs jsonb := '[]'::jsonb;
  v_total_versions integer := 0;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: active authenticated account required.';
  END IF;

  SELECT *
  INTO v_provider
  FROM public.provider_profiles
  WHERE user_id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'has_provider_profile', false,
      'status', 'not_submitted',
      'submission', NULL
    );
  END IF;

  SELECT count(*)::integer
  INTO v_total_versions
  FROM public.provider_identity_submissions
  WHERE provider_id = v_provider.id;

  SELECT *
  INTO v_latest
  FROM public.provider_identity_submissions
  WHERE provider_id = v_provider.id
  ORDER BY submission_version DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'has_provider_profile', true,
      'provider_id', v_provider.id,
      'status', 'not_submitted',
      'verified_at', v_provider.identity_verified_at,
      'total_versions', 0,
      'can_submit', true,
      'submission', NULL
    );
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'document_side', d.document_side,
        'file_name', d.file_name,
        'mime_type', d.mime_type,
        'file_size_bytes', d.file_size_bytes,
        'created_at', d.created_at
      )
      ORDER BY d.document_side ASC
    ),
    '[]'::jsonb
  )
  INTO v_docs
  FROM public.provider_identity_documents d
  WHERE d.submission_id = v_latest.id;

  RETURN jsonb_build_object(
    'has_provider_profile', true,
    'provider_id', v_provider.id,
    'status', v_latest.status,
    'verified_at', v_provider.identity_verified_at,
    'total_versions', v_total_versions,
    'can_submit', (v_latest.status IN ('not_submitted', 'resubmission_required', 'rejected')),
    'submission', jsonb_build_object(
      'id', v_latest.id,
      'document_type', v_latest.document_type,
      'submission_version', v_latest.submission_version,
      'status', v_latest.status,
      'submitted_at', v_latest.submitted_at,
      'decision_at', v_latest.decision_at,
      'rejection_reason', CASE WHEN v_latest.status = 'rejected' THEN v_latest.rejection_reason ELSE NULL END,
      'resubmission_instructions', CASE WHEN v_latest.status = 'resubmission_required' THEN v_latest.resubmission_instructions ELSE NULL END,
      'documents_purged', (v_latest.documents_purged_at IS NOT NULL),
      'documents', v_docs
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_provider_own_identity_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_provider_own_identity_status() TO authenticated;

-- ============================================================================
-- 8. Authorized Reviewer RPCs (Strictly Gated by `identity:review`)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_list_identity_submissions(
  p_search text DEFAULT NULL,
  p_status text DEFAULT 'all',
  p_review_queue text DEFAULT 'all',
  p_priority text DEFAULT 'all',
  p_assigned_filter text DEFAULT 'all',
  p_date_from timestamptz DEFAULT NULL,
  p_date_to timestamptz DEFAULT NULL,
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
  v_admin_id uuid := auth.uid();
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_status text := lower(btrim(COALESCE(p_status, 'all')));
  v_queue text := lower(btrim(COALESCE(p_review_queue, 'all')));
  v_priority text := lower(btrim(COALESCE(p_priority, 'all')));
  v_assigned text := lower(btrim(COALESCE(p_assigned_filter, 'all')));
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
  v_offset integer := GREATEST(0, COALESCE(p_offset, 0));
  v_summary jsonb;
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
  v_reviewers jsonb := '[]'::jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_identity_review_permission() THEN
    RAISE EXCEPTION 'FORBIDDEN: identity:review permission required.';
  END IF;

  -- Summary counters across latest submission per provider
  WITH latest_per_provider AS (
    SELECT DISTINCT ON (s.provider_id) s.*
    FROM public.provider_identity_submissions s
    ORDER BY s.provider_id, s.submission_version DESC
  )
  SELECT jsonb_build_object(
    'total', count(*)::bigint,
    'pending_review', count(*) FILTER (WHERE status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review'))::bigint,
    'ready_quick_review', count(*) FILTER (WHERE status IN ('screening_completed', 'under_review') AND review_queue = 'ready_quick_review')::bigint,
    'detailed_review', count(*) FILTER (WHERE status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review') AND review_queue = 'detailed_review')::bigint,
    'resubmission_suggested', count(*) FILTER (WHERE status IN ('screening_completed', 'under_review') AND review_queue = 'resubmission_suggested')::bigint,
    'technical_failure', count(*) FILTER (WHERE status IN ('screening_completed', 'under_review', 'screening_pending') AND review_queue = 'technical_failure')::bigint,
    'resubmission_required', count(*) FILTER (WHERE status = 'resubmission_required')::bigint,
    'approved', count(*) FILTER (WHERE status = 'approved')::bigint,
    'rejected', count(*) FILTER (WHERE status = 'rejected')::bigint,
    'assigned_to_me', count(*) FILTER (WHERE assigned_reviewer_id = v_admin_id AND status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review'))::bigint
  )
  INTO v_summary
  FROM latest_per_provider;

  -- Available reviewers list (active super_admin or explicit identity:review holders)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'full_name', COALESCE(NULLIF(btrim(p.full_name), ''), p.email, 'Reviewer')
      )
      ORDER BY COALESCE(NULLIF(btrim(p.full_name), ''), p.email) ASC
    ),
    '[]'::jsonb
  )
  INTO v_reviewers
  FROM public.profiles p
  WHERE p.is_active = true
    AND p.account_status = 'active'
    AND (
      EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = p.id
          AND ar.is_active = true
          AND (
            ar.role = 'super_admin'
            OR (
              ar.role IN ('admin', 'support_admin')
              AND EXISTS (
                SELECT 1
                FROM unnest(COALESCE(ar.permissions, ARRAY[]::text[])) AS perm
                WHERE lower(btrim(perm)) = 'identity:review'
              )
            )
          )
      )
      OR (
        p.role = 'admin'
        AND NOT EXISTS (
          SELECT 1
          FROM public.admin_roles ar
          WHERE ar.user_id = p.id
            AND ar.is_active = true
        )
      )
    );

  WITH latest_per_provider AS (
    SELECT DISTINCT ON (s.provider_id) s.*
    FROM public.provider_identity_submissions s
    ORDER BY s.provider_id, s.submission_version DESC
  ),
  filtered AS (
    SELECT
      s.id,
      s.provider_id,
      s.user_id,
      s.document_type,
      s.submission_version,
      s.status,
      s.screening_status,
      s.review_queue,
      s.review_priority,
      s.assigned_reviewer_id,
      s.assigned_at,
      s.reviewer_id,
      s.decision,
      s.decision_at,
      s.screening_model,
      s.screening_version,
      s.screening_completed_at,
      s.submitted_at,
      s.legal_hold,
      (s.documents_purged_at IS NOT NULL) AS documents_purged,
      pp.display_name AS provider_display_name,
      pp.slug AS provider_slug,
      pp.city AS provider_city,
      pp.verification_status::text AS provider_profile_verification_status,
      pr.full_name AS owner_name,
      pr.email AS owner_email,
      pr.account_status AS owner_account_status,
      ap.full_name AS assigned_reviewer_name,
      rp.full_name AS reviewer_name,
      (SELECT count(*)::integer FROM public.provider_identity_documents d WHERE d.submission_id = s.id) AS documents_count,
      count(*) OVER() AS full_count
    FROM latest_per_provider s
    INNER JOIN public.provider_profiles pp ON pp.id = s.provider_id
    INNER JOIN public.profiles pr ON pr.id = s.user_id
    LEFT JOIN public.profiles ap ON ap.id = s.assigned_reviewer_id
    LEFT JOIN public.profiles rp ON rp.id = s.reviewer_id
    WHERE
      (
        v_status = 'all'
        OR (v_status = 'pending_review' AND s.status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review'))
        OR s.status = v_status
      )
      AND (v_queue = 'all' OR s.review_queue = v_queue)
      AND (v_priority = 'all' OR s.review_priority = v_priority)
      AND (
        v_assigned = 'all'
        OR (v_assigned = 'mine' AND s.assigned_reviewer_id = v_admin_id)
        OR (v_assigned = 'unassigned' AND s.assigned_reviewer_id IS NULL)
        OR (v_assigned ~* '^[0-9a-f-]{36}$' AND s.assigned_reviewer_id = v_assigned::uuid)
      )
      AND (p_date_from IS NULL OR s.submitted_at >= p_date_from)
      AND (p_date_to IS NULL OR s.submitted_at <= p_date_to)
      AND (
        v_search IS NULL
        OR pp.display_name ILIKE '%' || v_search || '%'
        OR pp.slug ILIKE '%' || v_search || '%'
        OR COALESCE(pr.full_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(pr.email, '') ILIKE '%' || v_search || '%'
        OR COALESCE(pp.city, '') ILIKE '%' || v_search || '%'
      )
    ORDER BY
      CASE s.review_priority
        WHEN 'urgent' THEN 1
        WHEN 'high' THEN 2
        WHEN 'normal' THEN 3
        ELSE 4
      END ASC,
      s.submitted_at ASC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(MAX(f.full_count), 0),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', f.id,
          'provider_id', f.provider_id,
          'user_id', f.user_id,
          'provider_display_name', f.provider_display_name,
          'provider_slug', f.provider_slug,
          'provider_city', f.provider_city,
          'provider_profile_verification_status', f.provider_profile_verification_status,
          'owner_name', f.owner_name,
          'owner_email', f.owner_email,
          'owner_account_status', f.owner_account_status,
          'document_type', f.document_type,
          'submission_version', f.submission_version,
          'status', f.status,
          'screening_status', f.screening_status,
          'review_queue', f.review_queue,
          'review_priority', f.review_priority,
          'assigned_reviewer_id', f.assigned_reviewer_id,
          'assigned_reviewer_name', f.assigned_reviewer_name,
          'assigned_at', f.assigned_at,
          'reviewer_id', f.reviewer_id,
          'reviewer_name', f.reviewer_name,
          'decision', f.decision,
          'decision_at', f.decision_at,
          'screening_model', f.screening_model,
          'screening_version', f.screening_version,
          'screening_completed_at', f.screening_completed_at,
          'submitted_at', f.submitted_at,
          'documents_count', f.documents_count,
          'legal_hold', f.legal_hold,
          'documents_purged', f.documents_purged
        )
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items
  FROM filtered f;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total_count,
    'summary', COALESCE(v_summary, '{}'::jsonb),
    'reviewers', v_reviewers
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_identity_submissions(text, text, text, text, text, timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_identity_submissions(text, text, text, text, text, timestamptz, timestamptz, integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_get_identity_submission_detail(
  p_submission_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_sub public.provider_identity_submissions%ROWTYPE;
  v_provider record;
  v_docs jsonb := '[]'::jsonb;
  v_audit jsonb := '[]'::jsonb;
  v_versions jsonb := '[]'::jsonb;
  v_latest_job jsonb := NULL;
  v_assigned_name text;
  v_reviewer_name text;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_identity_review_permission() THEN
    RAISE EXCEPTION 'FORBIDDEN: identity:review permission required.';
  END IF;

  IF p_submission_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: submission_id is required.';
  END IF;

  SELECT *
  INTO v_sub
  FROM public.provider_identity_submissions
  WHERE id = p_submission_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: identity submission does not exist.';
  END IF;

  SELECT
    pp.id,
    pp.user_id,
    pp.display_name,
    pp.slug,
    pp.city,
    pp.area,
    pp.verification_status::text AS profile_verification_status,
    pp.identity_verification_status,
    pp.identity_verified_at,
    pr.full_name AS owner_name,
    pr.email AS owner_email,
    pr.account_status AS owner_account_status,
    pr.preferred_locale AS owner_locale
  INTO v_provider
  FROM public.provider_profiles pp
  INNER JOIN public.profiles pr ON pr.id = pp.user_id
  WHERE pp.id = v_sub.provider_id;

  SELECT full_name INTO v_assigned_name FROM public.profiles WHERE id = v_sub.assigned_reviewer_id;
  SELECT full_name INTO v_reviewer_name FROM public.profiles WHERE id = v_sub.reviewer_id;

  -- Explicitly omit raw storage_path from detail payload; signed preview must go through audited preview RPC
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', d.id,
        'document_side', d.document_side,
        'file_name', d.file_name,
        'mime_type', d.mime_type,
        'file_size_bytes', d.file_size_bytes,
        'image_width', d.image_width,
        'image_height', d.image_height,
        'metadata_stripped', d.metadata_stripped,
        'created_at', d.created_at
      )
      ORDER BY d.document_side ASC
    ),
    '[]'::jsonb
  )
  INTO v_docs
  FROM public.provider_identity_documents d
  WHERE d.submission_id = v_sub.id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', s2.id,
        'submission_version', s2.submission_version,
        'document_type', s2.document_type,
        'status', s2.status,
        'review_queue', s2.review_queue,
        'submitted_at', s2.submitted_at,
        'decision', s2.decision,
        'decision_at', s2.decision_at
      )
      ORDER BY s2.submission_version DESC
    ),
    '[]'::jsonb
  )
  INTO v_versions
  FROM public.provider_identity_submissions s2
  WHERE s2.provider_id = v_sub.provider_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'actor_id', a.actor_id,
        'actor_name', ap.full_name,
        'actor_role', a.actor_role,
        'action', a.action,
        'previous_status', a.previous_status,
        'new_status', a.new_status,
        'reason', a.reason,
        'created_at', a.created_at
      )
      ORDER BY a.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_audit
  FROM (
    SELECT *
    FROM public.provider_identity_audit_logs
    WHERE provider_id = v_sub.provider_id
    ORDER BY created_at DESC
    LIMIT 30
  ) a
  LEFT JOIN public.profiles ap ON ap.id = a.actor_id;

  SELECT jsonb_build_object(
    'id', j.id,
    'status', j.status,
    'screening_mode', j.screening_mode,
    'attempt_count', j.attempt_count,
    'max_attempts', j.max_attempts,
    'last_error_code', j.last_error_code,
    'completed_at', j.completed_at,
    'created_at', j.created_at
  )
  INTO v_latest_job
  FROM public.provider_identity_screening_jobs j
  WHERE j.submission_id = v_sub.id
  ORDER BY j.created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'id', v_sub.id,
    'provider_id', v_sub.provider_id,
    'user_id', v_sub.user_id,
    'document_type', v_sub.document_type,
    'submission_version', v_sub.submission_version,
    'status', v_sub.status,
    'screening_status', v_sub.screening_status,
    'review_queue', v_sub.review_queue,
    'review_priority', v_sub.review_priority,
    'assigned_reviewer_id', v_sub.assigned_reviewer_id,
    'assigned_reviewer_name', v_assigned_name,
    'assigned_at', v_sub.assigned_at,
    'reviewer_id', v_sub.reviewer_id,
    'reviewer_name', v_reviewer_name,
    'decision', v_sub.decision,
    'decision_at', v_sub.decision_at,
    'rejection_reason', v_sub.rejection_reason,
    'resubmission_instructions', v_sub.resubmission_instructions,
    'internal_review_notes', v_sub.internal_review_notes,
    'screening_report', v_sub.screening_report,
    'screening_model', v_sub.screening_model,
    'screening_version', v_sub.screening_version,
    'screening_completed_at', v_sub.screening_completed_at,
    'submitted_at', v_sub.submitted_at,
    'retention_delete_after', v_sub.retention_delete_after,
    'legal_hold', v_sub.legal_hold,
    'legal_hold_reason', v_sub.legal_hold_reason,
    'documents_purged', (v_sub.documents_purged_at IS NOT NULL),
    'provider', jsonb_build_object(
      'id', v_provider.id,
      'user_id', v_provider.user_id,
      'display_name', v_provider.display_name,
      'slug', v_provider.slug,
      'city', v_provider.city,
      'area', v_provider.area,
      'profile_verification_status', v_provider.profile_verification_status,
      'identity_verification_status', v_provider.identity_verification_status,
      'identity_verified_at', v_provider.identity_verified_at,
      'owner_name', v_provider.owner_name,
      'owner_email', v_provider.owner_email,
      'owner_account_status', v_provider.owner_account_status
    ),
    'documents', v_docs,
    'versions', v_versions,
    'audit_logs', v_audit,
    'latest_job', v_latest_job
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_identity_submission_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_identity_submission_detail(uuid) TO authenticated;

-- Reviewer assignment with FOR UPDATE concurrency lock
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
  v_admin_id uuid := auth.uid();
  v_sub public.provider_identity_submissions%ROWTYPE;
  v_now timestamptz := timezone('utc', now());
  v_prev_status text;
  v_next_status text;
  v_assignee_valid boolean := false;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_identity_review_permission() THEN
    RAISE EXCEPTION 'FORBIDDEN: identity:review permission required.';
  END IF;

  SELECT *
  INTO v_sub
  FROM public.provider_identity_submissions
  WHERE id = p_submission_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: identity submission does not exist.';
  END IF;

  IF v_sub.status IN ('approved', 'rejected', 'resubmission_required') THEN
    RAISE EXCEPTION 'INVALID_STATE_TRANSITION: cannot assign a finalized identity submission.';
  END IF;

  IF p_assignee_id IS NOT NULL THEN
    -- Ensure assignee is an active user with identity:review permission
    SELECT EXISTS (
      SELECT 1
      FROM public.profiles p
      WHERE p.id = p_assignee_id
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          EXISTS (
            SELECT 1
            FROM public.admin_roles ar
            WHERE ar.user_id = p.id
              AND ar.is_active = true
              AND (
                ar.role = 'super_admin'
                OR (
                  ar.role IN ('admin', 'support_admin')
                  AND EXISTS (
                    SELECT 1
                    FROM unnest(COALESCE(ar.permissions, ARRAY[]::text[])) AS perm
                    WHERE lower(btrim(perm)) = 'identity:review'
                  )
                )
              )
          )
          OR (
            p.role = 'admin'
            AND NOT EXISTS (
              SELECT 1
              FROM public.admin_roles ar
              WHERE ar.user_id = p.id
                AND ar.is_active = true
            )
          )
        )
    ) INTO v_assignee_valid;

    IF NOT v_assignee_valid THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: assignee must be an active administrator with identity:review permission.';
    END IF;
  END IF;

  v_prev_status := v_sub.status;
  v_next_status := CASE
    WHEN p_assignee_id IS NOT NULL AND v_sub.status IN ('submitted', 'screening_completed') THEN 'under_review'
    ELSE v_sub.status
  END;

  UPDATE public.provider_identity_submissions
  SET
    assigned_reviewer_id = p_assignee_id,
    assigned_at = CASE WHEN p_assignee_id IS NOT NULL THEN v_now ELSE NULL END,
    status = v_next_status
  WHERE id = v_sub.id;

  IF v_next_status IS DISTINCT FROM v_prev_status THEN
    PERFORM set_config('app.identity_rpc_context', '1', true);
    UPDATE public.provider_profiles
    SET identity_verification_status = v_next_status
    WHERE id = v_sub.provider_id;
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
    v_admin_id,
    'reviewer',
    CASE WHEN p_assignee_id IS NOT NULL THEN 'assigned' ELSE 'unassigned' END,
    v_prev_status,
    v_next_status,
    jsonb_build_object('assigned_reviewer_id', p_assignee_id)
  );

  RETURN jsonb_build_object(
    'submission_id', v_sub.id,
    'assigned_reviewer_id', p_assignee_id,
    'status', v_next_status,
    'assigned_at', CASE WHEN p_assignee_id IS NOT NULL THEN v_now ELSE NULL END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_assign_identity_submission(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_assign_identity_submission(uuid, uuid) TO authenticated;

-- Atomic human reviewer decision with optimistic/pessimistic concurrency protection,
-- mandatory rejection/resubmission reasons, retention scheduling, audit, and translated notification.
CREATE OR REPLACE FUNCTION public.admin_decide_identity_submission(
  p_submission_id uuid,
  p_decision text,
  p_expected_version integer,
  p_rejection_reason text DEFAULT NULL,
  p_resubmission_instructions text DEFAULT NULL,
  p_internal_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_clean_rejection text := NULLIF(btrim(COALESCE(p_rejection_reason, '')), '');
  v_clean_resub text := NULLIF(btrim(COALESCE(p_resubmission_instructions, '')), '');
  v_clean_notes text := NULLIF(btrim(COALESCE(p_internal_notes, '')), '');
  v_now timestamptz := timezone('utc', now());
  v_sub public.provider_identity_submissions%ROWTYPE;
  v_owner_locale text := 'ar';
  v_retention_days integer := 90;
  v_policy jsonb;
  v_retention_at timestamptz;
  v_audit_action text;
  v_admin_action text;
  v_notif_title text;
  v_notif_message text;
  v_notification_id uuid;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_identity_review_permission() THEN
    RAISE EXCEPTION 'FORBIDDEN: identity:review permission required.';
  END IF;

  IF v_decision NOT IN ('approved', 'rejected', 'resubmission_required') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: invalid identity review decision.';
  END IF;

  IF v_decision = 'rejected' AND (v_clean_rejection IS NULL OR char_length(v_clean_rejection) < 10) THEN
    RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: rejection requires a clear reason (at least 10 characters).';
  END IF;

  IF v_decision = 'resubmission_required' AND (v_clean_resub IS NULL OR char_length(v_clean_resub) < 10) THEN
    RAISE EXCEPTION 'RESUBMISSION_INSTRUCTIONS_REQUIRED: requesting resubmission requires clear instructions (at least 10 characters).';
  END IF;

  IF v_clean_rejection IS NOT NULL AND char_length(v_clean_rejection) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: rejection reason exceeds 1000 characters.';
  END IF;

  IF v_clean_resub IS NOT NULL AND char_length(v_clean_resub) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: resubmission instructions exceed 1000 characters.';
  END IF;

  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: internal notes exceed 2000 characters.';
  END IF;

  -- Row lock prevents concurrent conflicting review decisions
  SELECT *
  INTO v_sub
  FROM public.provider_identity_submissions
  WHERE id = p_submission_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: identity submission does not exist.';
  END IF;

  IF p_expected_version IS NOT NULL AND v_sub.submission_version <> p_expected_version THEN
    RAISE EXCEPTION 'CONCURRENT_CONFLICT: submission version has changed; refresh before deciding.';
  END IF;

  IF v_sub.status IN ('approved', 'rejected', 'resubmission_required') THEN
    RAISE EXCEPTION 'CONCURRENT_CONFLICT: this identity submission has already been decided (%).', v_sub.status;
  END IF;

  -- Prevent self-approval if an admin is also a provider
  IF v_sub.user_id = v_admin_id THEN
    RAISE EXCEPTION 'FORBIDDEN: reviewers cannot decide their own identity verification submission.';
  END IF;

  -- Read configurable retention policy
  SELECT value INTO v_policy
  FROM public.platform_settings
  WHERE key = 'identity_verification_policy';

  IF v_decision = 'approved' THEN
    v_retention_days := GREATEST(7, LEAST(730, COALESCE((v_policy->>'approved_retention_days')::integer, 90)));
  ELSE
    v_retention_days := GREATEST(7, LEAST(730, COALESCE((v_policy->>'rejected_retention_days')::integer, 180)));
  END IF;
  v_retention_at := v_now + make_interval(days => v_retention_days);

  UPDATE public.provider_identity_submissions
  SET
    status = v_decision,
    decision = v_decision,
    reviewer_id = v_admin_id,
    decision_at = v_now,
    assigned_reviewer_id = COALESCE(assigned_reviewer_id, v_admin_id),
    assigned_at = COALESCE(assigned_at, v_now),
    rejection_reason = CASE WHEN v_decision = 'rejected' THEN v_clean_rejection ELSE NULL END,
    resubmission_instructions = CASE WHEN v_decision = 'resubmission_required' THEN v_clean_resub ELSE NULL END,
    internal_review_notes = COALESCE(v_clean_notes, internal_review_notes),
    retention_delete_after = v_retention_at
  WHERE id = v_sub.id;

  -- Update summary columns on provider_profiles (keeps professional `verification_status` separate!)
  PERFORM set_config('app.identity_rpc_context', '1', true);
  UPDATE public.provider_profiles
  SET
    identity_verification_status = v_decision,
    identity_verified_at = CASE WHEN v_decision = 'approved' THEN v_now ELSE identity_verified_at END,
    identity_submission_id = v_sub.id
  WHERE id = v_sub.provider_id;

  v_audit_action := CASE v_decision
    WHEN 'approved' THEN 'approved'
    WHEN 'rejected' THEN 'rejected'
    ELSE 'resubmission_requested'
  END;

  v_admin_action := CASE v_decision
    WHEN 'approved' THEN 'approve_provider_identity'
    WHEN 'rejected' THEN 'reject_provider_identity'
    ELSE 'request_identity_resubmission'
  END;

  INSERT INTO public.provider_identity_audit_logs (
    submission_id,
    provider_id,
    actor_id,
    actor_role,
    action,
    previous_status,
    new_status,
    reason,
    metadata
  ) VALUES (
    v_sub.id,
    v_sub.provider_id,
    v_admin_id,
    'reviewer',
    v_audit_action,
    v_sub.status,
    v_decision,
    COALESCE(v_clean_rejection, v_clean_resub),
    jsonb_build_object(
      'submission_version', v_sub.submission_version,
      'retention_delete_after', v_retention_at
    )
  );

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'provider_identity',
    v_sub.id::text,
    v_admin_action,
    jsonb_build_object('status', v_sub.status, 'submission_version', v_sub.submission_version),
    jsonb_build_object('status', v_decision, 'provider_id', v_sub.provider_id),
    left(COALESCE(v_clean_rejection, v_clean_resub, 'Identity review decision recorded'), 500)
  );

  -- Send localized, privacy-safe status notification (NEVER includes internal notes, AI scores, or doc numbers)
  SELECT CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_owner_locale
  FROM public.profiles p
  WHERE p.id = v_sub.user_id;

  v_owner_locale := COALESCE(v_owner_locale, 'ar');

  IF v_owner_locale = 'en' THEN
    IF v_decision = 'approved' THEN
      v_notif_title := 'Identity Verification Approved';
      v_notif_message := 'Your identity verification has been approved. Thank you for helping keep Dalilak safe and trusted.';
    ELSIF v_decision = 'resubmission_required' THEN
      v_notif_title := 'Identity Document Resubmission Needed';
      v_notif_message := left('Please upload updated identity documents to complete verification. Guidance: ' || v_clean_resub, 950);
    ELSE
      v_notif_title := 'Identity Verification Update';
      v_notif_message := left('Your identity verification could not be approved. Reason: ' || v_clean_rejection, 950);
    END IF;
  ELSE
    IF v_decision = 'approved' THEN
      v_notif_title := 'تم اعتماد توثيق الهوية بنجاح';
      v_notif_message := 'تمت مراجعة واعتماد توثيق هويتك كمقدم خدمة في دليلك بنجاح. شكراً لمساهمتك في بناء منصة آمنة وموثوقة.';
    ELSIF v_decision = 'resubmission_required' THEN
      v_notif_title := 'مطلوب إعادة رفع مستندات الهوية';
      v_notif_message := left('يرجى إعادة رفع صور واضحة ومكتملة لوثيقة الهوية لاستكمال التوثيق. التوجيهات: ' || v_clean_resub, 950);
    ELSE
      v_notif_title := 'تحديث حول طلب توثيق الهوية';
      v_notif_message := left('تعذر اعتماد طلب توثيق الهوية الحالي. السبب: ' || v_clean_rejection, 950);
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
    v_sub.user_id,
    'verification_updated',
    v_notif_title,
    v_notif_message,
    v_sub.provider_id,
    false
  )
  RETURNING id INTO v_notification_id;

  RETURN jsonb_build_object(
    'submission_id', v_sub.id,
    'provider_id', v_sub.provider_id,
    'previous_status', v_sub.status,
    'status', v_decision,
    'decision', v_decision,
    'reviewer_id', v_admin_id,
    'decision_at', v_now,
    'retention_delete_after', v_retention_at,
    'notification_id', v_notification_id,
    'audit_log_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_decide_identity_submission(uuid, text, integer, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_decide_identity_submission(uuid, text, integer, text, text, text) TO authenticated;

-- Audited secure document preview resolver (returns path ONLY to authorized reviewer & logs access)
CREATE OR REPLACE FUNCTION public.admin_record_identity_document_preview(
  p_submission_id uuid,
  p_document_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_doc public.provider_identity_documents%ROWTYPE;
  v_sub public.provider_identity_submissions%ROWTYPE;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_identity_review_permission() THEN
    RAISE EXCEPTION 'FORBIDDEN: identity:review permission required.';
  END IF;

  SELECT * INTO v_sub
  FROM public.provider_identity_submissions
  WHERE id = p_submission_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: identity submission not found.';
  END IF;

  IF v_sub.documents_purged_at IS NOT NULL THEN
    RAISE EXCEPTION 'DOCUMENTS_PURGED: identity documents have been purged under retention policy.';
  END IF;

  SELECT * INTO v_doc
  FROM public.provider_identity_documents
  WHERE id = p_document_id
    AND submission_id = p_submission_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: identity document not found for this submission.';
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
    v_admin_id,
    'reviewer',
    'document_previewed',
    v_sub.status,
    v_sub.status,
    jsonb_build_object(
      'document_id', v_doc.id,
      'document_side', v_doc.document_side
    )
  );

  RETURN jsonb_build_object(
    'document_id', v_doc.id,
    'document_side', v_doc.document_side,
    'storage_path', v_doc.storage_path,
    'file_name', v_doc.file_name,
    'mime_type', v_doc.mime_type
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_record_identity_document_preview(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_record_identity_document_preview(uuid, uuid) TO authenticated;

-- ============================================================================
-- 9. Service-Role-Only Scalable Screening Pipeline & Retention RPCs
-- ============================================================================
CREATE OR REPLACE FUNCTION public.claim_identity_screening_jobs(
  p_worker_id text,
  p_batch_size integer DEFAULT 5,
  p_stale_lock_minutes integer DEFAULT 10
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_batch_size, 5), 20));
  v_stale_cutoff timestamptz := v_now - make_interval(mins => GREATEST(2, COALESCE(p_stale_lock_minutes, 10)));
  v_worker text := left(COALESCE(NULLIF(btrim(p_worker_id), ''), 'worker'), 80);
  v_claimed jsonb := '[]'::jsonb;
BEGIN
  -- Reclaim crashed/stale processing locks within max_attempts
  UPDATE public.provider_identity_screening_jobs
  SET
    status = CASE WHEN attempt_count >= max_attempts THEN 'manual_fallback' ELSE 'queued' END,
    locked_at = NULL,
    locked_by = NULL,
    next_run_at = v_now,
    last_error_code = COALESCE(last_error_code, 'STALE_LOCK_RECOVERED')
  WHERE status = 'processing'
    AND locked_at < v_stale_cutoff;

  WITH candidates AS (
    SELECT j.id
    FROM public.provider_identity_screening_jobs j
    WHERE j.status = 'queued'
      AND j.next_run_at <= v_now
      AND j.attempt_count < j.max_attempts
    ORDER BY j.next_run_at ASC, j.created_at ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  ),
  updated AS (
    UPDATE public.provider_identity_screening_jobs j
    SET
      status = 'processing',
      attempt_count = j.attempt_count + 1,
      locked_at = v_now,
      locked_by = v_worker,
      started_at = COALESCE(j.started_at, v_now)
    FROM candidates c
    WHERE j.id = c.id
    RETURNING j.*
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'job_id', u.id,
        'submission_id', u.submission_id,
        'provider_id', u.provider_id,
        'attempt_count', u.attempt_count,
        'max_attempts', u.max_attempts,
        'idempotency_key', u.idempotency_key
      )
    ),
    '[]'::jsonb
  )
  INTO v_claimed
  FROM updated u;

  RETURN v_claimed;
END;
$$;

REVOKE ALL ON FUNCTION public.claim_identity_screening_jobs(text, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_identity_screening_jobs(text, integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_identity_screening_job(
  p_job_id uuid,
  p_outcome text,
  p_screening_mode text,
  p_report jsonb DEFAULT NULL,
  p_review_queue text DEFAULT 'detailed_review',
  p_review_priority text DEFAULT 'normal',
  p_model text DEFAULT NULL,
  p_screening_version text DEFAULT NULL,
  p_estimated_cost_usd numeric DEFAULT 0,
  p_error_code text DEFAULT NULL,
  p_error_message text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_job public.provider_identity_screening_jobs%ROWTYPE;
  v_sub public.provider_identity_submissions%ROWTYPE;
  v_outcome text := lower(btrim(COALESCE(p_outcome, '')));
  v_mode text := CASE WHEN p_screening_mode = 'external_ai_vision' THEN 'external_ai_vision' ELSE 'local_only' END;
  v_queue text := CASE
    WHEN p_review_queue IN ('ready_quick_review', 'detailed_review', 'resubmission_suggested', 'technical_failure')
      THEN p_review_queue
    ELSE 'detailed_review'
  END;
  v_priority text := CASE
    WHEN p_review_priority IN ('low', 'normal', 'high', 'urgent')
      THEN p_review_priority
    ELSE 'normal'
  END;
  v_should_retry boolean := false;
  v_next_job_status text;
  v_next_sub_status text;
  v_next_screening_status text;
  v_audit_action text;
BEGIN
  SELECT * INTO v_job
  FROM public.provider_identity_screening_jobs
  WHERE id = p_job_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: screening job not found.';
  END IF;

  SELECT * INTO v_sub
  FROM public.provider_identity_submissions
  WHERE id = v_job.submission_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: submission not found.';
  END IF;

  -- Never overwrite a human reviewer's final decision!
  IF v_sub.status IN ('approved', 'rejected', 'resubmission_required') THEN
    UPDATE public.provider_identity_screening_jobs
    SET status = 'completed', locked_at = NULL, locked_by = NULL, completed_at = v_now
    WHERE id = v_job.id;

    RETURN jsonb_build_object('skipped_finalized', true, 'submission_id', v_sub.id);
  END IF;

  IF v_outcome = 'completed' THEN
    v_next_job_status := 'completed';
    v_next_sub_status := CASE WHEN v_sub.status = 'under_review' THEN 'under_review' ELSE 'screening_completed' END;
    v_next_screening_status := 'completed';
    v_audit_action := 'screening_completed';
  ELSIF v_outcome = 'retryable_error' AND v_job.attempt_count < v_job.max_attempts THEN
    v_should_retry := true;
    v_next_job_status := 'queued';
    v_next_sub_status := v_sub.status;
    v_next_screening_status := 'pending';
    v_audit_action := 'screening_failed';
  ELSIF v_outcome = 'skipped_budget' THEN
    v_next_job_status := 'skipped_budget';
    v_next_sub_status := CASE WHEN v_sub.status = 'under_review' THEN 'under_review' ELSE 'screening_completed' END;
    v_next_screening_status := 'skipped';
    v_queue := 'detailed_review';
    v_audit_action := 'screening_failed';
  ELSE
    -- Permanent technical failure -> ALWAYS falls back to manual human review, NEVER auto-rejects!
    v_next_job_status := 'manual_fallback';
    v_next_sub_status := CASE WHEN v_sub.status = 'under_review' THEN 'under_review' ELSE 'screening_completed' END;
    v_next_screening_status := 'failed';
    v_queue := 'technical_failure';
    v_audit_action := 'screening_failed';
  END IF;

  UPDATE public.provider_identity_screening_jobs
  SET
    status = v_next_job_status,
    screening_mode = v_mode,
    locked_at = NULL,
    locked_by = NULL,
    next_run_at = CASE
      WHEN v_should_retry THEN v_now + make_interval(mins => GREATEST(2, v_job.attempt_count * 3))
      ELSE next_run_at
    END,
    completed_at = CASE WHEN v_should_retry THEN NULL ELSE v_now END,
    last_error_code = left(NULLIF(btrim(COALESCE(p_error_code, '')), ''), 64),
    last_error_message = left(NULLIF(btrim(COALESCE(p_error_message, '')), ''), 280),
    estimated_cost_usd = GREATEST(0, COALESCE(p_estimated_cost_usd, 0))
  WHERE id = v_job.id;

  IF NOT v_should_retry THEN
    UPDATE public.provider_identity_submissions
    SET
      status = v_next_sub_status,
      screening_status = v_next_screening_status,
      review_queue = v_queue,
      review_priority = v_priority,
      screening_report = COALESCE(p_report, screening_report),
      screening_model = COALESCE(left(NULLIF(btrim(COALESCE(p_model, '')), ''), 120), screening_model),
      screening_version = COALESCE(left(NULLIF(btrim(COALESCE(p_screening_version, '')), ''), 40), screening_version),
      screening_completed_at = v_now
    WHERE id = v_sub.id;

    PERFORM set_config('app.identity_rpc_context', '1', true);
    UPDATE public.provider_profiles
    SET identity_verification_status = v_next_sub_status
    WHERE id = v_sub.provider_id;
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
    NULL,
    'system',
    v_audit_action,
    v_sub.status,
    v_next_sub_status,
    jsonb_build_object(
      'job_status', v_next_job_status,
      'screening_mode', v_mode,
      'review_queue', v_queue,
      'error_code', p_error_code
    )
  );

  RETURN jsonb_build_object(
    'job_id', v_job.id,
    'submission_id', v_sub.id,
    'job_status', v_next_job_status,
    'submission_status', v_next_sub_status,
    'review_queue', v_queue
  );
END;
$$;

REVOKE ALL ON FUNCTION public.complete_identity_screening_job(uuid, text, text, jsonb, text, text, text, text, numeric, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_identity_screening_job(uuid, text, text, jsonb, text, text, text, text, numeric, text, text) TO service_role;

COMMIT;
