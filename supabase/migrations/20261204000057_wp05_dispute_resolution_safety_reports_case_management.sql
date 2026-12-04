-- ============================================================================
-- Dalilak Migration 057 — WP05
-- Secure Dispute Resolution, Abuse Reporting & Administrative Case Management
--
-- Strictly additive migration (001..056 untouched).
-- Preserves all WP01..WP04 payment, delivery, chat-retention, and deadline gates.
-- ============================================================================

-- ============================================================================
-- 1. Granular RBAC Update: Sensitive Dispute & Safety Report Permissions
--    (`disputes:read`, `disputes:manage`, `disputes:resolve`,
--     `reports:read`, `reports:manage`)
--    NEVER granted by default to generic `admin` or `support_admin`!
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
  v_allowed_sensitive_perms text[];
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

  -- High-sensitivity opt-in capabilities:
  -- Granted ONLY to active `super_admin` (including legacy profile-only admin)
  -- OR an explicit `admin`/`support_admin` holding the specific capability
  -- (or higher capability within the SAME sensitive domain).
  -- NEVER implied by `role = 'admin'`, `'all'`, `'*'`, or `requests:*`.
  IF v_perm IN (
    'identity:review',
    'disputes:read',
    'disputes:manage',
    'disputes:resolve',
    'reports:read',
    'reports:manage'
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
            WHERE lower(btrim(perm)) IN ('all', '*', v_perm)
          )
        )
    ) INTO v_has_permission;

    RETURN COALESCE(v_has_permission, false);
  END IF;

  RETURN v_profile_role = 'admin';
END;
$$;

-- ============================================================================
-- 2. Configurable Dispute & Safety Policy (`platform_settings`)
-- ============================================================================
INSERT INTO public.platform_settings (key, value, description)
VALUES (
  'dispute_resolution_policy',
  jsonb_build_object(
    'policy_version', 1,
    'post_completion_eligibility_days', 7,
    'appeal_window_days', 7,
    'max_reports_per_24h', 5,
    'max_evidence_files_per_case', 10,
    'max_evidence_file_bytes', 10485760,
    'post_closure_chat_retention_days', 7
  ),
  'WP05 configurable dispute eligibility window, appeal window, evidence quotas, anti-abuse report rate limits, and post-closure chat retention hold.'
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_dispute_resolution_policy()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_raw jsonb;
BEGIN
  SELECT value INTO v_raw
  FROM public.platform_settings
  WHERE key = 'dispute_resolution_policy';

  RETURN jsonb_build_object(
    'policy_version', GREATEST(1, COALESCE((v_raw->>'policy_version')::integer, 1)),
    'post_completion_eligibility_days', LEAST(30, GREATEST(1, COALESCE((v_raw->>'post_completion_eligibility_days')::integer, 7))),
    'appeal_window_days', LEAST(30, GREATEST(1, COALESCE((v_raw->>'appeal_window_days')::integer, 7))),
    'max_reports_per_24h', LEAST(25, GREATEST(1, COALESCE((v_raw->>'max_reports_per_24h')::integer, 5))),
    'max_evidence_files_per_case', LEAST(20, GREATEST(1, COALESCE((v_raw->>'max_evidence_files_per_case')::integer, 10))),
    'max_evidence_file_bytes', LEAST(15728640, GREATEST(1048576, COALESCE((v_raw->>'max_evidence_file_bytes')::integer, 10485760))),
    'post_closure_chat_retention_days', LEAST(30, GREATEST(1, COALESCE((v_raw->>'post_closure_chat_retention_days')::integer, 7)))
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_dispute_resolution_policy() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_dispute_resolution_policy() TO authenticated, service_role;

-- ============================================================================
-- 3. Extend `public.request_disputes` (Structured Case Management + Appeals)
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.dispute_case_number_seq START 100001;
CREATE SEQUENCE IF NOT EXISTS public.safety_report_number_seq START 100001;

ALTER TABLE public.request_disputes
  ADD COLUMN IF NOT EXISTS case_number text,
  ADD COLUMN IF NOT EXISTS priority text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS findings_summary text NULL,
  ADD COLUMN IF NOT EXISTS participant_visible_reason text NULL,
  ADD COLUMN IF NOT EXISTS appeal_eligible_until timestamptz NULL,
  ADD COLUMN IF NOT EXISTS appealed_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS appeal_reason text NULL,
  ADD COLUMN IF NOT EXISTS appeal_requested_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS appeal_status text NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS appeal_reviewer_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS appeal_decision_note text NULL,
  ADD COLUMN IF NOT EXISTS appeal_decided_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS retention_release_at timestamptz NULL;

UPDATE public.request_disputes
SET case_number = 'DSP-' || to_char(COALESCE(created_at, now()) AT TIME ZONE 'UTC', 'YYYY') || '-' || lpad(nextval('public.dispute_case_number_seq')::text, 6, '0')
WHERE case_number IS NULL;

ALTER TABLE public.request_disputes
  ALTER COLUMN case_number SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_request_disputes_case_number
  ON public.request_disputes (case_number);

CREATE OR REPLACE FUNCTION public.assign_dispute_case_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.case_number IS NULL OR btrim(NEW.case_number) = '' THEN
    NEW.case_number := 'DSP-' || to_char(timezone('utc', now()), 'YYYY') || '-' || lpad(nextval('public.dispute_case_number_seq')::text, 6, '0');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_dispute_case_number ON public.request_disputes;
CREATE TRIGGER trg_assign_dispute_case_number
  BEFORE INSERT ON public.request_disputes
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_dispute_case_number();

-- Expand category, status, priority, outcome, and appeal constraints cleanly
ALTER TABLE public.request_disputes
  DROP CONSTRAINT IF EXISTS chk_request_disputes_reason_category,
  DROP CONSTRAINT IF EXISTS chk_request_disputes_status,
  DROP CONSTRAINT IF EXISTS chk_request_disputes_resolution_outcome,
  DROP CONSTRAINT IF EXISTS chk_request_disputes_resolution_consistency,
  DROP CONSTRAINT IF EXISTS chk_request_disputes_priority,
  DROP CONSTRAINT IF EXISTS chk_request_disputes_appeal_status;

ALTER TABLE public.request_disputes
  ADD CONSTRAINT chk_request_disputes_reason_category
    CHECK (
      reason_category IN (
        'non_delivery',
        'incomplete_delivery',
        'delivery_mismatch',
        'delivery_quality',
        'payment_not_received',
        'payment_evidence_disagreement',
        'payment_disagreement',
        'unjustified_delay',
        'unresponsive_party',
        'unauthorized_cancellation',
        'fraud_or_impersonation',
        'abusive_conduct',
        'other'
      )
    ),
  ADD CONSTRAINT chk_request_disputes_status
    CHECK (
      status IN (
        'submitted',
        'open',
        'awaiting_response',
        'under_review',
        'awaiting_evidence',
        'resolved',
        'resolved_resume',
        'resolved_cancelled',
        'resolved_completed',
        'dismissed',
        'appealed'
      )
    ),
  ADD CONSTRAINT chk_request_disputes_priority
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  ADD CONSTRAINT chk_request_disputes_appeal_status
    CHECK (appeal_status IN ('none', 'pending', 'upheld', 'overturned')),
  ADD CONSTRAINT chk_request_disputes_resolution_outcome
    CHECK (
      resolution_outcome IS NULL
      OR resolution_outcome IN (
        'request_additional_evidence',
        'return_for_revision',
        'dismiss_dispute',
        'restore_transaction',
        'resume_normal_workflow',
        'admin_cancel_order',
        'record_confirmed_settlement',
        'refer_trust_safety',
        'exceptional_complete_order'
      )
    ),
  ADD CONSTRAINT chk_request_disputes_resolution_consistency
    CHECK (
      (
        status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence')
        AND resolved_by IS NULL
        AND resolved_at IS NULL
        AND preserve_evidence_hold = true
      )
      OR (
        status IN ('resolved', 'resolved_resume', 'resolved_cancelled', 'resolved_completed', 'dismissed', 'appealed')
        AND resolution_outcome IS NOT NULL
        AND resolution_note IS NOT NULL
        AND resolved_by IS NOT NULL
        AND resolved_at IS NOT NULL
      )
    );

-- Enforce at most ONE active/appealed dispute per service request concurrently
DROP INDEX IF EXISTS public.uq_request_disputes_one_active_per_request;
CREATE UNIQUE INDEX uq_request_disputes_one_active_per_request
  ON public.request_disputes (request_id)
  WHERE status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed');

CREATE INDEX IF NOT EXISTS idx_request_disputes_queue
  ON public.request_disputes (status, priority, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_request_disputes_assigned_admin
  ON public.request_disputes (assigned_admin_id, status)
  WHERE assigned_admin_id IS NOT NULL;

-- Tighten RLS on `request_disputes`: require explicit `disputes:read` for admin access
DROP POLICY IF EXISTS "request_disputes_select_authorized" ON public.request_disputes;
CREATE POLICY "request_disputes_select_authorized"
  ON public.request_disputes
  FOR SELECT
  TO authenticated
  USING (
    public.has_admin_permission('disputes:read')
    OR EXISTS (
      SELECT 1
      FROM public.service_requests sr
      LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
      WHERE sr.id = request_disputes.request_id
        AND (sr.customer_id = auth.uid() OR pp.user_id = auth.uid())
    )
  );

-- ============================================================================
-- 4. Immutable Dispute Case Entries (Responses vs Internal Admin Notes vs Decisions)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.dispute_case_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id uuid NOT NULL REFERENCES public.request_disputes(id) ON DELETE RESTRICT,
  author_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  author_role text NOT NULL,
  entry_type text NOT NULL,
  visibility text NOT NULL DEFAULT 'participants_and_admins',
  body text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT chk_dispute_case_entries_author_role
    CHECK (author_role IN ('customer', 'provider', 'admin', 'system')),
  CONSTRAINT chk_dispute_case_entries_entry_type
    CHECK (
      entry_type IN (
        'case_opened',
        'participant_response',
        'internal_note',
        'evidence_request',
        'status_change',
        'decision',
        'appeal_request',
        'appeal_decision'
      )
    ),
  CONSTRAINT chk_dispute_case_entries_visibility
    CHECK (visibility IN ('participants_and_admins', 'admins_only')),
  CONSTRAINT chk_dispute_case_entries_internal_strict
    CHECK (entry_type <> 'internal_note' OR visibility = 'admins_only'),
  CONSTRAINT chk_dispute_case_entries_body_len
    CHECK (char_length(btrim(body)) BETWEEN 3 AND 4000)
);

CREATE INDEX IF NOT EXISTS idx_dispute_case_entries_dispute_created
  ON public.dispute_case_entries (dispute_id, created_at ASC);

ALTER TABLE public.dispute_case_entries ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.dispute_case_entries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.dispute_case_entries TO authenticated;
GRANT ALL ON TABLE public.dispute_case_entries TO service_role;

DROP POLICY IF EXISTS "dispute_case_entries_select_authorized" ON public.dispute_case_entries;
CREATE POLICY "dispute_case_entries_select_authorized"
  ON public.dispute_case_entries
  FOR SELECT
  TO authenticated
  USING (
    public.has_admin_permission('disputes:read')
    OR (
      visibility = 'participants_and_admins'
      AND EXISTS (
        SELECT 1
        FROM public.request_disputes d
        JOIN public.service_requests sr ON sr.id = d.request_id
        LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
        WHERE d.id = dispute_case_entries.dispute_id
          AND (sr.customer_id = auth.uid() OR pp.user_id = auth.uid())
      )
    )
  );

-- ============================================================================
-- 5. Private Dispute Case Evidence Storage & Table
-- ============================================================================
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'dispute-evidence',
  'dispute-evidence',
  false,
  10485760,
  ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain']
)
ON CONFLICT (id) DO UPDATE
SET
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain'];

CREATE TABLE IF NOT EXISTS public.dispute_case_evidence (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  dispute_id uuid NOT NULL REFERENCES public.request_disputes(id) ON DELETE RESTRICT,
  request_id uuid NOT NULL REFERENCES public.service_requests(id) ON DELETE RESTRICT,
  uploaded_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  uploader_role text NOT NULL,
  storage_path text NOT NULL UNIQUE,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size integer NOT NULL,
  description text NULL,
  visibility text NOT NULL DEFAULT 'participants_and_admins',
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT chk_dispute_case_evidence_role
    CHECK (uploader_role IN ('customer', 'provider', 'admin')),
  CONSTRAINT chk_dispute_case_evidence_mime
    CHECK (mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain')),
  CONSTRAINT chk_dispute_case_evidence_size
    CHECK (file_size > 0 AND file_size <= 10485760),
  CONSTRAINT chk_dispute_case_evidence_visibility
    CHECK (visibility IN ('participants_and_admins', 'admins_only')),
  CONSTRAINT chk_dispute_case_evidence_name_len
    CHECK (char_length(btrim(file_name)) BETWEEN 1 AND 255)
);

CREATE INDEX IF NOT EXISTS idx_dispute_case_evidence_dispute
  ON public.dispute_case_evidence (dispute_id, created_at DESC);

ALTER TABLE public.dispute_case_evidence ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.dispute_case_evidence FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.dispute_case_evidence TO authenticated;
GRANT ALL ON TABLE public.dispute_case_evidence TO service_role;

DROP POLICY IF EXISTS "dispute_case_evidence_select_authorized" ON public.dispute_case_evidence;
CREATE POLICY "dispute_case_evidence_select_authorized"
  ON public.dispute_case_evidence
  FOR SELECT
  TO authenticated
  USING (
    public.has_admin_permission('disputes:read')
    OR (
      visibility = 'participants_and_admins'
      AND EXISTS (
        SELECT 1
        FROM public.service_requests sr
        LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
        WHERE sr.id = dispute_case_evidence.request_id
          AND (sr.customer_id = auth.uid() OR pp.user_id = auth.uid())
      )
    )
  );

-- Private storage policies for `dispute-evidence` bucket:
-- Object key format: `<dispute_id>/<uploader_user_id>/<uuid>.<ext>`
DROP POLICY IF EXISTS "dispute_evidence_storage_insert_authorized" ON storage.objects;
CREATE POLICY "dispute_evidence_storage_insert_authorized"
  ON storage.objects
  FOR INSERT
  TO authenticated
  WITH CHECK (
    bucket_id = 'dispute-evidence'
    AND (storage.foldername(name))[2] = auth.uid()::text
    AND name NOT LIKE '%..%'
    AND (
      public.has_admin_permission('disputes:manage')
      OR EXISTS (
        SELECT 1
        FROM public.request_disputes d
        JOIN public.service_requests sr ON sr.id = d.request_id
        LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
        WHERE d.id::text = (storage.foldername(name))[1]
          AND d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
          AND (sr.customer_id = auth.uid() OR pp.user_id = auth.uid())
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
      OR EXISTS (
        SELECT 1
        FROM public.dispute_case_evidence e
        JOIN public.service_requests sr ON sr.id = e.request_id
        LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
        WHERE e.storage_path = storage.objects.name
          AND e.visibility = 'participants_and_admins'
          AND (sr.customer_id = auth.uid() OR pp.user_id = auth.uid())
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
    AND (storage.foldername(name))[2] = auth.uid()::text
    AND NOT EXISTS (
      SELECT 1
      FROM public.dispute_case_evidence e
      WHERE e.storage_path = storage.objects.name
    )
  );

-- ============================================================================
-- 6. Separate General Safety Reports System (NEVER imposes auto-penalties)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.safety_reports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_number text NOT NULL UNIQUE,
  reporter_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  target_type text NOT NULL,
  target_provider_id uuid NULL REFERENCES public.provider_profiles(id) ON DELETE SET NULL,
  target_service_id uuid NULL REFERENCES public.services(id) ON DELETE SET NULL,
  target_user_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  category text NOT NULL,
  description text NOT NULL,
  status text NOT NULL DEFAULT 'submitted',
  priority text NOT NULL DEFAULT 'normal',
  assigned_admin_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  findings_summary text NULL,
  resolution_action text NULL,
  participant_visible_reason text NULL,
  resolved_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  resolved_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT chk_safety_reports_target_type
    CHECK (target_type IN ('provider_profile', 'service', 'user', 'platform_safety')),
  CONSTRAINT chk_safety_reports_category
    CHECK (
      category IN (
        'fraud_or_impersonation',
        'harassment',
        'misleading_service',
        'prohibited_conduct',
        'spam_or_abuse',
        'other'
      )
    ),
  CONSTRAINT chk_safety_reports_status
    CHECK (status IN ('submitted', 'under_review', 'awaiting_evidence', 'resolved', 'dismissed')),
  CONSTRAINT chk_safety_reports_priority
    CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  CONSTRAINT chk_safety_reports_resolution_action
    CHECK (
      resolution_action IS NULL
      OR resolution_action IN (
        'no_violation_found',
        'warning_recorded',
        'content_flagged_for_review',
        'referred_to_trust_safety',
        'dismissed'
      )
    ),
  CONSTRAINT chk_safety_reports_description_len
    CHECK (char_length(btrim(description)) BETWEEN 15 AND 2000)
);

CREATE OR REPLACE FUNCTION public.assign_safety_report_case_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.case_number IS NULL OR btrim(NEW.case_number) = '' THEN
    NEW.case_number := 'RPT-' || to_char(timezone('utc', now()), 'YYYY') || '-' || lpad(nextval('public.safety_report_number_seq')::text, 6, '0');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_safety_report_case_number ON public.safety_reports;
CREATE TRIGGER trg_assign_safety_report_case_number
  BEFORE INSERT ON public.safety_reports
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_safety_report_case_number();

CREATE INDEX IF NOT EXISTS idx_safety_reports_queue
  ON public.safety_reports (status, priority, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_safety_reports_reporter_recent
  ON public.safety_reports (reporter_id, created_at DESC);

ALTER TABLE public.safety_reports ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.safety_reports FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.safety_reports TO authenticated;
GRANT ALL ON TABLE public.safety_reports TO service_role;

DROP POLICY IF EXISTS "safety_reports_select_authorized" ON public.safety_reports;
CREATE POLICY "safety_reports_select_authorized"
  ON public.safety_reports
  FOR SELECT
  TO authenticated
  USING (
    reporter_id = auth.uid()
    OR public.has_admin_permission('reports:read')
  );

CREATE TABLE IF NOT EXISTS public.safety_report_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id uuid NOT NULL REFERENCES public.safety_reports(id) ON DELETE RESTRICT,
  actor_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  actor_role text NOT NULL,
  event_type text NOT NULL,
  visibility text NOT NULL DEFAULT 'admins_only',
  body text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT chk_safety_report_events_role
    CHECK (actor_role IN ('reporter', 'admin', 'system')),
  CONSTRAINT chk_safety_report_events_type
    CHECK (event_type IN ('submitted', 'internal_note', 'status_change', 'decision')),
  CONSTRAINT chk_safety_report_events_visibility
    CHECK (visibility IN ('reporter_and_admins', 'admins_only')),
  CONSTRAINT chk_safety_report_events_internal_strict
    CHECK (event_type <> 'internal_note' OR visibility = 'admins_only')
);

CREATE INDEX IF NOT EXISTS idx_safety_report_events_report
  ON public.safety_report_events (report_id, created_at ASC);

ALTER TABLE public.safety_report_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.safety_report_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.safety_report_events TO authenticated;
GRANT ALL ON TABLE public.safety_report_events TO service_role;

DROP POLICY IF EXISTS "safety_report_events_select_authorized" ON public.safety_report_events;
CREATE POLICY "safety_report_events_select_authorized"
  ON public.safety_report_events
  FOR SELECT
  TO authenticated
  USING (
    public.has_admin_permission('reports:read')
    OR (
      visibility = 'reporter_and_admins'
      AND EXISTS (
        SELECT 1
        FROM public.safety_reports sr
        WHERE sr.id = safety_report_events.report_id
          AND sr.reporter_id = auth.uid()
      )
    )
  );

-- ============================================================================
-- 7. Extend Notifications Constraint for WP05 Dispute & Safety Report Events
-- ============================================================================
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
      'agreement_approved',
      'request_completed',
      'request_cancelled',
      'request_auto_cancelled',
      'request_status_changed',
      'payment_terms_updated',
      'payment_receipt_uploaded',
      'payment_confirmed',
      'payment_rejected',
      'order_message_for_customer',
      'order_message_for_provider',
      'dispute_opened_for_customer',
      'dispute_opened_for_provider',
      'dispute_resolved_for_customer',
      'dispute_resolved_for_provider',
      'dispute_response_for_customer',
      'dispute_response_for_provider',
      'dispute_appeal_for_customer',
      'dispute_appeal_for_provider',
      'dispute_queue_alert_for_admin',
      'safety_report_updated',
      'deadline_reminder_for_customer',
      'deadline_reminder_for_provider',
      'deadline_overdue_for_customer',
      'deadline_overdue_for_provider',
      'deadline_extension_for_customer',
      'deadline_extension_for_provider',
      'review_received',
      'verification_updated',
      'system_announcement'
    )
  );

-- ============================================================================
-- 8. Harden Ephemeral Chat Purge Trigger for All WP05 Dispute & Retention Holds
-- ============================================================================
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

  IF COALESCE(NEW.has_active_dispute, false) = true
     OR COALESCE(NEW.evidence_preservation_hold, false) = true THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.request_disputes d
    WHERE d.request_id = NEW.id
      AND (
        d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
        OR d.preserve_evidence_hold = true
        OR (d.retention_release_at IS NOT NULL AND d.retention_release_at > timezone('utc', now()))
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

-- ============================================================================
-- 9. Upgrade `open_request_dispute` (All WP05 Categories + Eligibility + Queue Alert)
-- ============================================================================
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
  v_policy jsonb := public.get_dispute_resolution_policy();
  v_post_completion_days integer := COALESCE((v_policy->>'post_completion_eligibility_days')::integer, 7);
  v_provider_user_id uuid;
  v_actor_role text;
  v_counterparty_id uuid;
  v_counterparty_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
  v_dispute_id uuid;
  v_case_number text;
  v_priority text := 'normal';
  v_now timestamptz := timezone('utc', now());
  v_is_blocking boolean := true;
  v_admin_row record;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_category NOT IN (
    'non_delivery',
    'incomplete_delivery',
    'delivery_mismatch',
    'delivery_quality',
    'payment_not_received',
    'payment_evidence_disagreement',
    'payment_disagreement',
    'unjustified_delay',
    'unresponsive_party',
    'unauthorized_cancellation',
    'fraud_or_impersonation',
    'abusive_conduct',
    'other'
  ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid dispute reason category.';
  END IF;

  IF v_clean_summary IS NULL OR char_length(v_clean_summary) < 10 OR char_length(v_clean_summary) > 2000 THEN
    RAISE EXCEPTION 'DISPUTE_SUMMARY_REQUIRED: Please explain the issue clearly (10..2000 characters).';
  END IF;

  -- Lock parent `service_requests` FIRST to prevent race conditions with completion/cancellation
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
    RAISE EXCEPTION 'FORBIDDEN: Only the customer or assigned provider of this request can open a transaction dispute.';
  END IF;

  -- Eligibility: active post-acceptance stages OR recently completed/cancelled within configurable window
  IF v_req.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested') THEN
    v_is_blocking := true;
  ELSIF v_req.status IN ('completed', 'cancelled')
        AND v_req.updated_at >= (v_now - make_interval(days => v_post_completion_days)) THEN
    v_is_blocking := true;
  ELSE
    RAISE EXCEPTION 'REQUEST_NOT_ELIGIBLE: This request is not currently eligible for opening a transaction dispute.';
  END IF;

  IF COALESCE(v_req.has_active_dispute, false) = true
     OR EXISTS (
       SELECT 1
       FROM public.request_disputes d
       WHERE d.request_id = v_req.id
         AND d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
     ) THEN
    RAISE EXCEPTION 'DISPUTE_ALREADY_OPEN: An active dispute already exists for this request. Please attach additional evidence or a response to the existing case.';
  END IF;

  IF v_clean_category IN ('fraud_or_impersonation', 'abusive_conduct', 'payment_not_received') THEN
    v_priority := 'high';
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'open_dispute', true);

  INSERT INTO public.request_disputes (
    request_id,
    opened_by,
    opened_by_role,
    reason_category,
    summary,
    status,
    priority,
    preserve_evidence_hold
  ) VALUES (
    v_req.id,
    v_uid,
    v_actor_role,
    v_clean_category,
    v_clean_summary,
    'submitted',
    v_priority,
    true
  )
  RETURNING id, case_number INTO v_dispute_id, v_case_number;

  INSERT INTO public.dispute_case_entries (
    dispute_id,
    author_id,
    author_role,
    entry_type,
    visibility,
    body,
    metadata
  ) VALUES (
    v_dispute_id,
    v_uid,
    v_actor_role,
    'case_opened',
    'participants_and_admins',
    v_clean_summary,
    jsonb_build_object(
      'reason_category', v_clean_category,
      'request_status_at_open', v_req.status
    )
  );

  UPDATE public.service_requests
  SET
    has_active_dispute = v_is_blocking,
    evidence_preservation_hold = true,
    active_dispute_id = v_dispute_id
  WHERE id = v_req.id;

  SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = v_req.service_id;

  -- Notify counterparty
  IF v_counterparty_id IS NOT NULL AND v_counterparty_id <> v_uid THEN
    SELECT COALESCE(p.preferred_locale, 'ar')
    INTO v_counterparty_locale
    FROM public.profiles p
    WHERE p.id = v_counterparty_id;

    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_counterparty_id,
      CASE
        WHEN v_actor_role = 'customer' THEN 'dispute_opened_for_provider'
        ELSE 'dispute_opened_for_customer'
      END,
      CASE
        WHEN v_counterparty_locale = 'en' THEN 'Dispute case opened (' || v_case_number || ')'
        ELSE 'تم فتح ملف نزاع على الطلب (' || v_case_number || ')'
      END,
      left(
        CASE
          WHEN v_counterparty_locale = 'en' THEN format(
            'Case %s was opened for "%s". Applicable stage timers are paused and transaction evidence is preserved pending impartial review.',
            v_case_number,
            COALESCE(v_service_title_en, v_service_title_ar, 'Service')
          )
          ELSE format(
            'تم فتح ملف النزاع رقم %s على طلب خدمة "%s". تم إيقاف المهل المرتبطة مؤقتاً وحفظ كافة الأدلة لحين مراجعة الإدارة.',
            v_case_number,
            COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
          )
        END,
        1000
      ),
      v_req.id,
      false
    );
  END IF;

  -- Notify authorized dispute-queue administrators (excluding participants for COI safety)
  FOR v_admin_row IN
    SELECT DISTINCT p.id AS admin_id, COALESCE(p.preferred_locale, 'ar') AS locale
    FROM public.profiles p
    LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
    WHERE p.is_active = true
      AND p.account_status = 'active'
      AND p.id <> v_req.customer_id
      AND (v_provider_user_id IS NULL OR p.id <> v_provider_user_id)
      AND (
        ar.role = 'super_admin'
        OR (ar.id IS NULL AND p.role = 'admin')
        OR (
          ar.role IN ('admin', 'support_admin')
          AND EXISTS (
            SELECT 1
            FROM unnest(COALESCE(ar.permissions, ARRAY[]::text[])) AS perm
            WHERE lower(btrim(perm)) IN ('disputes:read', 'disputes:manage', 'disputes:resolve')
          )
        )
      )
    LIMIT 10
  LOOP
    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_admin_row.admin_id,
      'dispute_queue_alert_for_admin',
      CASE
        WHEN v_admin_row.locale = 'en' THEN 'New dispute case in queue: ' || v_case_number
        ELSE 'قضية نزاع جديدة في طابور المراجعة: ' || v_case_number
      END,
      CASE
        WHEN v_admin_row.locale = 'en' THEN format('Case %s (%s) requires administrative review.', v_case_number, v_clean_category)
        ELSE format('القضية %s بانتظار المراجعة الإدارية وتوثيق الأدلة.', v_case_number)
      END,
      v_dispute_id,
      false
    );
  END LOOP;

  RETURN jsonb_build_object(
    'dispute_id', v_dispute_id,
    'case_number', v_case_number,
    'request_id', v_req.id,
    'status', 'submitted',
    'priority', v_priority,
    'has_active_dispute', v_is_blocking,
    'evidence_preservation_hold', true
  );
END;
$$;

REVOKE ALL ON FUNCTION public.open_request_dispute(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.open_request_dispute(uuid, text, text) TO authenticated;

-- ============================================================================
-- 10. Participant Response, Evidence Attachment & Appeal RPCs
-- ============================================================================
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

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  IF v_dispute.status NOT IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed') THEN
    RAISE EXCEPTION 'DISPUTE_NOT_OPEN: Responses can only be added to active or appealed dispute cases.';
  END IF;

  SELECT * INTO v_req FROM public.service_requests WHERE id = v_dispute.request_id;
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

REVOKE ALL ON FUNCTION public.submit_dispute_participant_response(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_dispute_participant_response(uuid, text) TO authenticated;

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
  v_clean_name text := btrim(COALESCE(p_file_name, ''));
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

  IF v_clean_path = '' OR v_clean_path LIKE '%..%' OR v_clean_path LIKE '/%' THEN
    RAISE EXCEPTION 'INVALID_EVIDENCE_PATH: Storage path is invalid.';
  END IF;

  IF v_clean_mime NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain') THEN
    RAISE EXCEPTION 'UNSUPPORTED_EVIDENCE_MIME: Unsupported evidence file type.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  IF v_dispute.status NOT IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed') THEN
    RAISE EXCEPTION 'DISPUTE_NOT_OPEN: Evidence can only be attached to active or appealed dispute cases.';
  END IF;

  SELECT * INTO v_req FROM public.service_requests WHERE id = v_dispute.request_id;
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

  -- Strictly bind storage path to `<dispute_id>/<uploader_uid>/...` (blocks cross-case reuse)
  IF v_clean_path NOT LIKE (v_dispute.id::text || '/' || v_uid::text || '/%') THEN
    RAISE EXCEPTION 'INVALID_EVIDENCE_PATH: Storage object must belong to this dispute case and uploader.';
  END IF;

  SELECT count(*) INTO v_existing_count
  FROM public.dispute_case_evidence
  WHERE dispute_id = v_dispute.id;

  IF v_existing_count >= v_max_files THEN
    RAISE EXCEPTION 'EVIDENCE_LIMIT_REACHED: Maximum evidence files reached for this case.';
  END IF;

  -- Verify authoritative existence & metadata inside `storage.objects`
  SELECT
    NULLIF(o.metadata->>'size', '')::integer,
    lower(NULLIF(o.metadata->>'mimetype', ''))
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

  IF v_obj_mime IS NOT NULL AND v_obj_mime NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain', 'application/octet-stream') THEN
    RAISE EXCEPTION 'UNSUPPORTED_EVIDENCE_MIME: Verified storage MIME type is not allowed.';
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
    left(v_clean_name, 255),
    v_clean_mime,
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

REVOKE ALL ON FUNCTION public.attach_dispute_evidence(uuid, text, text, text, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.attach_dispute_evidence(uuid, text, text, text, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.request_dispute_appeal(
  p_dispute_id uuid,
  p_appeal_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_appeal_reason, '')), '');
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_actor_role text;
  v_counterparty_id uuid;
  v_now timestamptz := timezone('utc', now());
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_dispute_id IS NULL OR v_clean_reason IS NULL OR char_length(v_clean_reason) < 15 OR char_length(v_clean_reason) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Appeal reason must be between 15 and 2000 characters.';
  END IF;

  -- Lock parent request FIRST, dispute SECOND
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

  IF v_uid = v_req.customer_id THEN
    v_actor_role := 'customer';
    v_counterparty_id := v_provider_user_id;
  ELSIF v_provider_user_id IS NOT NULL AND v_uid = v_provider_user_id THEN
    v_actor_role := 'provider';
    v_counterparty_id := v_req.customer_id;
  ELSE
    RAISE EXCEPTION 'FORBIDDEN: Only participants in this transaction may appeal this decision.';
  END IF;

  IF v_dispute.status NOT IN ('resolved', 'resolved_resume', 'resolved_cancelled', 'resolved_completed', 'dismissed') THEN
    RAISE EXCEPTION 'APPEAL_NOT_ELIGIBLE: Only closed administrative decisions can be appealed.';
  END IF;

  IF v_dispute.appeal_status <> 'none' THEN
    RAISE EXCEPTION 'APPEAL_ALREADY_SUBMITTED: An appeal has already been recorded for this case.';
  END IF;

  IF v_dispute.appeal_eligible_until IS NULL OR v_now > v_dispute.appeal_eligible_until THEN
    RAISE EXCEPTION 'APPEAL_WINDOW_EXPIRED: The appeal window for this decision has expired.';
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'open_dispute', true);

  -- Preserve original decision columns immutably; open appeal tracking cleanly
  UPDATE public.request_disputes
  SET
    status = 'appealed',
    preserve_evidence_hold = true,
    appealed_at = v_now,
    appeal_reason = v_clean_reason,
    appeal_requested_by = v_uid,
    appeal_status = 'pending',
    updated_at = v_now
  WHERE id = v_dispute.id;

  UPDATE public.service_requests
  SET
    evidence_preservation_hold = true,
    has_active_dispute = CASE
      WHEN status IN ('accepted', 'in_progress', 'delivered', 'revision_requested') THEN true
      ELSE has_active_dispute
    END,
    active_dispute_id = v_dispute.id
  WHERE id = v_req.id;

  INSERT INTO public.dispute_case_entries (
    dispute_id, author_id, author_role, entry_type, visibility, body, metadata
  ) VALUES (
    v_dispute.id,
    v_uid,
    v_actor_role,
    'appeal_request',
    'participants_and_admins',
    v_clean_reason,
    jsonb_build_object(
      'original_resolved_by', v_dispute.resolved_by,
      'original_outcome', v_dispute.resolution_outcome
    )
  );

  IF v_counterparty_id IS NOT NULL AND v_counterparty_id <> v_uid THEN
    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_counterparty_id,
      CASE WHEN v_actor_role = 'customer' THEN 'dispute_appeal_for_provider' ELSE 'dispute_appeal_for_customer' END,
      'تم تقديم طلب استئناف على قرار النزاع ' || v_dispute.case_number,
      'تقدم الطرف الآخر بطلب مراجعة لقرار النزاع، وسيتم فحصه من قِبل مراجع إداري مستقل مع الحفاظ على الأدلة.',
      v_req.id,
      false
    );
  END IF;

  RETURN jsonb_build_object(
    'dispute_id', v_dispute.id,
    'status', 'appealed',
    'appeal_status', 'pending'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_dispute_appeal(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_dispute_appeal(uuid, text) TO authenticated;

-- ============================================================================
-- 11. General Safety Report Submission RPC (Rate-Limited, Duplicate-Guarded, ZERO Auto-Penalty)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.submit_safety_report(
  p_target_type text,
  p_target_id uuid,
  p_category text,
  p_description text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_type text := lower(btrim(COALESCE(p_target_type, '')));
  v_category text := lower(btrim(COALESCE(p_category, '')));
  v_desc text := NULLIF(btrim(COALESCE(p_description, '')), '');
  v_policy jsonb := public.get_dispute_resolution_policy();
  v_max_24h integer := COALESCE((v_policy->>'max_reports_per_24h')::integer, 5);
  v_recent_count integer := 0;
  v_provider_id uuid := NULL;
  v_service_id uuid := NULL;
  v_user_id uuid := NULL;
  v_owner_uid uuid := NULL;
  v_report_id uuid;
  v_case_number text;
  v_priority text := 'normal';
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF v_type NOT IN ('provider_profile', 'service', 'user', 'platform_safety') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid report target type.';
  END IF;

  IF v_category NOT IN ('fraud_or_impersonation', 'harassment', 'misleading_service', 'prohibited_conduct', 'spam_or_abuse', 'other') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid safety report category.';
  END IF;

  IF v_desc IS NULL OR char_length(v_desc) < 15 OR char_length(v_desc) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Report description must be between 15 and 2000 characters.';
  END IF;

  -- Rate limit per 24 hours without suppressing genuine first-time reports
  SELECT count(*) INTO v_recent_count
  FROM public.safety_reports
  WHERE reporter_id = v_uid
    AND created_at >= (timezone('utc', now()) - interval '24 hours');

  IF v_recent_count >= v_max_24h THEN
    RAISE EXCEPTION 'RATE_LIMIT_EXCEEDED: You have reached the 24-hour safety report submission limit.';
  END IF;

  IF v_type = 'provider_profile' THEN
    SELECT pp.id, pp.user_id INTO v_provider_id, v_owner_uid
    FROM public.provider_profiles pp
    WHERE pp.id = p_target_id;
    IF v_provider_id IS NULL THEN
      RAISE EXCEPTION 'NOT_FOUND: Target provider profile was not found.';
    END IF;
    IF v_owner_uid = v_uid THEN
      RAISE EXCEPTION 'SELF_REPORT_FORBIDDEN: You cannot submit a safety report against your own profile.';
    END IF;
    v_user_id := v_owner_uid;
  ELSIF v_type = 'service' THEN
    SELECT s.id, s.provider_id, pp.user_id
    INTO v_service_id, v_provider_id, v_owner_uid
    FROM public.services s
    JOIN public.provider_profiles pp ON pp.id = s.provider_id
    WHERE s.id = p_target_id;
    IF v_service_id IS NULL THEN
      RAISE EXCEPTION 'NOT_FOUND: Target service was not found.';
    END IF;
    IF v_owner_uid = v_uid THEN
      RAISE EXCEPTION 'SELF_REPORT_FORBIDDEN: You cannot submit a safety report against your own service.';
    END IF;
    v_user_id := v_owner_uid;
  ELSIF v_type = 'user' THEN
    SELECT p.id INTO v_user_id FROM public.profiles p WHERE p.id = p_target_id;
    IF v_user_id IS NULL THEN
      RAISE EXCEPTION 'NOT_FOUND: Target user was not found.';
    END IF;
    IF v_user_id = v_uid THEN
      RAISE EXCEPTION 'SELF_REPORT_FORBIDDEN: You cannot report your own account.';
    END IF;
  END IF;

  -- Duplicate open report check by same reporter on same target
  IF EXISTS (
    SELECT 1
    FROM public.safety_reports sr
    WHERE sr.reporter_id = v_uid
      AND sr.status IN ('submitted', 'under_review', 'awaiting_evidence')
      AND sr.target_type = v_type
      AND sr.target_provider_id IS NOT DISTINCT FROM v_provider_id
      AND sr.target_service_id IS NOT DISTINCT FROM v_service_id
      AND sr.target_user_id IS NOT DISTINCT FROM v_user_id
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_OPEN_REPORT: You already have an open safety report for this target.';
  END IF;

  IF v_category IN ('fraud_or_impersonation', 'harassment', 'prohibited_conduct') THEN
    v_priority := 'high';
  END IF;

  -- STRICT INVARIANT: Inserting a safety report NEVER modifies account_status,
  -- service visibility, or provider published status. No automatic penalties!
  INSERT INTO public.safety_reports (
    reporter_id,
    target_type,
    target_provider_id,
    target_service_id,
    target_user_id,
    category,
    description,
    status,
    priority
  ) VALUES (
    v_uid,
    v_type,
    v_provider_id,
    v_service_id,
    v_user_id,
    v_category,
    v_desc,
    'submitted',
    v_priority
  ) RETURNING id, case_number INTO v_report_id, v_case_number;

  INSERT INTO public.safety_report_events (
    report_id, actor_id, actor_role, event_type, visibility, body, metadata
  ) VALUES (
    v_report_id,
    v_uid,
    'reporter',
    'submitted',
    'reporter_and_admins',
    v_desc,
    jsonb_build_object('target_type', v_type, 'category', v_category)
  );

  RETURN jsonb_build_object(
    'report_id', v_report_id,
    'case_number', v_case_number,
    'status', 'submitted'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_safety_report(text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_safety_report(text, uuid, text, text) TO authenticated;

-- ============================================================================
-- 12. Administrative Dispute Console RPCs (Granular RBAC + Scoped Evidence)
-- ============================================================================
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
      v_search IS NULL
      OR d.case_number ILIKE '%' || v_search || '%'
      OR d.summary ILIKE '%' || v_search || '%'
      OR COALESCE(s.title_ar, '') ILIKE '%' || v_search || '%'
      OR COALESCE(s.title_en, '') ILIKE '%' || v_search || '%'
    );

  SELECT COALESCE(jsonb_agg(row_json ORDER BY row_rank ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      row_number() OVER (
        ORDER BY
          CASE d.status WHEN 'appealed' THEN 0 WHEN 'submitted' THEN 1 WHEN 'open' THEN 1 WHEN 'awaiting_evidence' THEN 2 WHEN 'awaiting_response' THEN 3 WHEN 'under_review' THEN 4 ELSE 5 END,
          CASE d.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
          d.created_at DESC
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
        v_search IS NULL
        OR d.case_number ILIKE '%' || v_search || '%'
        OR d.summary ILIKE '%' || v_search || '%'
        OR COALESCE(s.title_ar, '') ILIKE '%' || v_search || '%'
        OR COALESCE(s.title_en, '') ILIKE '%' || v_search || '%'
      )
    LIMIT v_size OFFSET v_offset
  ) sub;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'page', v_page,
    'pageSize', v_size
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_dispute_cases(text, text, text, boolean, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_dispute_cases(text, text, text, boolean, integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_get_dispute_case_detail(
  p_dispute_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_service record;
  v_customer_name text;
  v_provider record;
  v_assigned_name text;
  v_resolved_name text;
  v_appeal_reviewer_name text;
  v_timeline jsonb := '[]'::jsonb;
  v_receipts jsonb := '[]'::jsonb;
  v_deliveries jsonb := '[]'::jsonb;
  v_entries jsonb := '[]'::jsonb;
  v_evidence jsonb := '[]'::jsonb;
  v_comm_evidence jsonb := '[]'::jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('disputes:read') THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:read permission required.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  SELECT * INTO v_req FROM public.service_requests WHERE id = v_dispute.request_id;
  SELECT title_ar, title_en INTO v_service FROM public.services WHERE id = v_req.service_id;
  SELECT full_name INTO v_customer_name FROM public.profiles WHERE id = v_req.customer_id;
  SELECT id, user_id, display_name INTO v_provider FROM public.provider_profiles WHERE id = v_req.provider_id;
  SELECT full_name INTO v_assigned_name FROM public.profiles WHERE id = v_dispute.assigned_admin_id;
  SELECT full_name INTO v_resolved_name FROM public.profiles WHERE id = v_dispute.resolved_by;
  SELECT full_name INTO v_appeal_reviewer_name FROM public.profiles WHERE id = v_dispute.appeal_reviewer_id;

  -- Order status timeline
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', h.id,
    'previousStatus', h.previous_status,
    'newStatus', h.new_status,
    'reasonCode', h.reason_code,
    'note', h.note,
    'createdAt', h.created_at
  ) ORDER BY h.created_at ASC), '[]'::jsonb)
  INTO v_timeline
  FROM public.request_status_history h
  WHERE h.request_id = v_req.id;

  -- Payment receipts metadata (never raw storage paths exposed unnecessarily)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'transferredAmount', r.transferred_amount,
    'currencyCode', r.currency_code,
    'transferChannelName', r.transfer_channel_name,
    'transferReference', r.transfer_reference,
    'status', r.status,
    'rejectionReason', r.rejection_reason,
    'createdAt', r.created_at,
    'reviewedAt', r.reviewed_at
  ) ORDER BY r.created_at DESC), '[]'::jsonb)
  INTO v_receipts
  FROM public.payment_receipts r
  WHERE r.request_id = v_req.id;

  -- Delivery versions
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', dl.id,
    'versionNumber', dl.version_number,
    'summary', dl.delivery_note,
    'reviewStatus', dl.review_status,
    'revisionReason', dl.revision_reason,
    'createdAt', dl.created_at,
    'reviewedAt', dl.reviewed_at
  ) ORDER BY dl.version_number DESC), '[]'::jsonb)
  INTO v_deliveries
  FROM public.request_deliveries dl
  WHERE dl.request_id = v_req.id;

  -- Case entries (responses + internal notes + immutable decision history)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', e.id,
    'authorId', e.author_id,
    'authorName', p.full_name,
    'authorRole', e.author_role,
    'entryType', e.entry_type,
    'visibility', e.visibility,
    'body', e.body,
    'metadata', e.metadata,
    'createdAt', e.created_at
  ) ORDER BY e.created_at ASC), '[]'::jsonb)
  INTO v_entries
  FROM public.dispute_case_entries e
  LEFT JOIN public.profiles p ON p.id = e.author_id
  WHERE e.dispute_id = v_dispute.id;

  -- Private evidence metadata
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', ev.id,
    'uploadedBy', ev.uploaded_by,
    'uploaderName', p.full_name,
    'uploaderRole', ev.uploader_role,
    'fileName', ev.file_name,
    'mimeType', ev.mime_type,
    'fileSize', ev.file_size,
    'description', ev.description,
    'visibility', ev.visibility,
    'createdAt', ev.created_at
  ) ORDER BY ev.created_at DESC), '[]'::jsonb)
  INTO v_evidence
  FROM public.dispute_case_evidence ev
  LEFT JOIN public.profiles p ON p.id = ev.uploaded_by
  WHERE ev.dispute_id = v_dispute.id;

  -- Narrowly scoped communication evidence ONLY when under active dispute or evidence hold
  IF COALESCE(v_req.has_active_dispute, false) = true
     OR COALESCE(v_req.evidence_preservation_hold, false) = true
     OR v_dispute.preserve_evidence_hold = true THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', m.id,
      'senderRole', CASE WHEN m.sender_id = v_req.customer_id THEN 'customer' ELSE 'provider' END,
      'senderName', p.full_name,
      'body', m.body,
      'createdAt', m.created_at
    ) ORDER BY m.created_at ASC), '[]'::jsonb)
    INTO v_comm_evidence
    FROM (
      SELECT id, sender_id, body, created_at
      FROM public.request_messages
      WHERE request_id = v_req.id
      ORDER BY created_at ASC
      LIMIT 100
    ) m
    LEFT JOIN public.profiles p ON p.id = m.sender_id;
  END IF;

  RETURN jsonb_build_object(
    'dispute', jsonb_build_object(
      'id', v_dispute.id,
      'caseNumber', v_dispute.case_number,
      'requestId', v_dispute.request_id,
      'openedBy', v_dispute.opened_by,
      'openedByRole', v_dispute.opened_by_role,
      'reasonCategory', v_dispute.reason_category,
      'summary', v_dispute.summary,
      'status', v_dispute.status,
      'priority', v_dispute.priority,
      'preserveEvidenceHold', v_dispute.preserve_evidence_hold,
      'assignedAdminId', v_dispute.assigned_admin_id,
      'assignedAdminName', v_assigned_name,
      'findingsSummary', v_dispute.findings_summary,
      'resolutionOutcome', v_dispute.resolution_outcome,
      'resolutionNote', v_dispute.resolution_note,
      'participantVisibleReason', v_dispute.participant_visible_reason,
      'resolvedBy', v_dispute.resolved_by,
      'resolvedByName', v_resolved_name,
      'resolvedAt', v_dispute.resolved_at,
      'appealEligibleUntil', v_dispute.appeal_eligible_until,
      'appealedAt', v_dispute.appealed_at,
      'appealReason', v_dispute.appeal_reason,
      'appealStatus', v_dispute.appeal_status,
      'appealReviewerId', v_dispute.appeal_reviewer_id,
      'appealReviewerName', v_appeal_reviewer_name,
      'appealDecisionNote', v_dispute.appeal_decision_note,
      'appealDecidedAt', v_dispute.appeal_decided_at,
      'adminHandlingDeadlineAt', v_dispute.admin_handling_deadline_at,
      'adminHandlingOverdueAt', v_dispute.admin_handling_overdue_at,
      'retentionReleaseAt', v_dispute.retention_release_at,
      'createdAt', v_dispute.created_at,
      'updatedAt', v_dispute.updated_at
    ),
    'order', jsonb_build_object(
      'id', v_req.id,
      'status', v_req.status,
      'serviceTitleAr', v_service.title_ar,
      'serviceTitleEn', v_service.title_en,
      'customerId', v_req.customer_id,
      'customerName', v_customer_name,
      'providerId', v_req.provider_id,
      'providerUserId', v_provider.user_id,
      'providerName', v_provider.display_name,
      'hasActiveDispute', v_req.has_active_dispute,
      'evidencePreservationHold', v_req.evidence_preservation_hold,
      'agreedAmount', v_req.agreed_amount,
      'agreedCurrency', v_req.agreed_currency,
      'paymentTiming', v_req.payment_timing,
      'upfrontRequiredAmount', v_req.upfront_required_amount,
      'agreementStatus', v_req.agreement_status,
      'agreementIsFree', v_req.agreement_is_free,
      'currentStageType', v_req.current_stage_type,
      'stageDeadlineAt', v_req.stage_deadline_at,
      'deadlinePausedAt', v_req.deadline_paused_at,
      'deadlineRemainingSeconds', v_req.deadline_remaining_seconds,
      'createdAt', v_req.created_at
    ),
    'timeline', v_timeline,
    'paymentReceipts', v_receipts,
    'deliveries', v_deliveries,
    'entries', v_entries,
    'evidence', v_evidence,
    'communicationEvidence', v_comm_evidence
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_dispute_case_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_dispute_case_detail(uuid) TO authenticated;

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
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_now timestamptz := timezone('utc', now());
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('disputes:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:manage permission required.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  SELECT * INTO v_req FROM public.service_requests WHERE id = v_dispute.request_id;
  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;

  IF v_admin_id = v_req.customer_id OR (v_provider_user_id IS NOT NULL AND v_admin_id = v_provider_user_id) THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: An administrator cannot manage a dispute on their own transaction.';
  END IF;

  IF v_action = 'assign' THEN
    UPDATE public.request_disputes
    SET assigned_admin_id = COALESCE(p_assigned_admin_id, v_admin_id),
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

  INSERT INTO public.admin_activity_logs (
    admin_id, action, entity_type, entity_id, details
  ) VALUES (
    v_admin_id,
    'dispute_' || v_action,
    'request_dispute',
    v_dispute.id,
    jsonb_build_object('case_number', v_dispute.case_number, 'action', v_action, 'priority', p_priority)
  );

  RETURN jsonb_build_object('ok', true, 'dispute_id', v_dispute.id, 'action', v_action);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_manage_dispute_case(uuid, text, text, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_manage_dispute_case(uuid, text, text, uuid, text) TO authenticated;

-- Upgrade `admin_resolve_request_dispute` with granular `disputes:resolve`,
-- all WP05 resolutions, findings + participant reason, appeal window & retention hold.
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

  -- Lock parent `service_requests` FIRST, then `request_disputes` SECOND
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
    -- External settlement / trust-safety referral: NEVER fabricates bank payment confirmation
    -- or claims Dalilak reversed a bank transfer. Preserves evidence hold when referring to trust & safety.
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

  -- Keep evidence_preservation_hold = true through appeal/retention window (never prematurely purge chat!)
  UPDATE public.service_requests
  SET
    status = v_next_order_status,
    has_active_dispute = false,
    evidence_preservation_hold = true,
    active_dispute_id = NULL,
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

  INSERT INTO public.admin_activity_logs (
    admin_id, action, entity_type, entity_id, details
  ) VALUES (
    v_admin_id,
    'resolve_request_dispute',
    'request_dispute',
    v_dispute.id,
    jsonb_build_object(
      'case_number', v_dispute.case_number,
      'request_id', v_req.id,
      'resolution_outcome', v_outcome,
      'next_order_status', v_next_order_status
    )
  );

  -- Notify customer & provider with participant-visible reason (never internal notes)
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
    'case_number', v_dispute.case_number,
    'status', v_next_dispute_status,
    'next_order_status', v_next_order_status,
    'appeal_eligible_until', v_appeal_until
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_resolve_request_dispute(uuid, text, text, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_resolve_request_dispute(uuid, text, text, boolean, text, text) TO authenticated;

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

  -- Fairness safeguard: prevent original decision-maker from reviewing their own decision when another authorized reviewer exists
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
          OR (ar.id IS NULL AND p.role = 'admin')
          OR (ar.role IN ('admin', 'support_admin') AND 'disputes:resolve' = ANY(COALESCE(ar.permissions, ARRAY[]::text[])))
        )
    ) INTO v_other_resolver_exists;

    IF v_other_resolver_exists OR NOT COALESCE(p_confirm_sole_reviewer, false) THEN
      RAISE EXCEPTION 'APPEAL_REQUIRES_DIFFERENT_REVIEWER: Appeals should be reviewed by a different authorized administrator than the original decision-maker.';
    END IF;
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'resolve_dispute', true);

  UPDATE public.request_disputes
  SET
    status = CASE WHEN v_decision = 'overturned' THEN 'under_review' ELSE 'resolved' END,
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
      'same_reviewer_override', (v_dispute.resolved_by = v_admin_id)
    )
  );

  INSERT INTO public.admin_activity_logs (
    admin_id, action, entity_type, entity_id, details
  ) VALUES (
    v_admin_id,
    'decide_dispute_appeal',
    'request_dispute',
    v_dispute.id,
    jsonb_build_object('case_number', v_dispute.case_number, 'appeal_decision', v_decision)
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

REVOKE ALL ON FUNCTION public.admin_decide_dispute_appeal(uuid, text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_decide_dispute_appeal(uuid, text, text, boolean) TO authenticated;

-- ============================================================================
-- 13. Administrative General Safety Reports RPCs (`reports:read` / `reports:manage`)
-- ============================================================================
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
      v_search IS NULL
      OR r.case_number ILIKE '%' || v_search || '%'
      OR r.description ILIKE '%' || v_search || '%'
    );

  SELECT COALESCE(jsonb_agg(row_json ORDER BY row_rank ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      row_number() OVER (
        ORDER BY
          CASE r.status WHEN 'submitted' THEN 0 WHEN 'under_review' THEN 1 WHEN 'awaiting_evidence' THEN 2 ELSE 3 END,
          CASE r.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
          r.created_at DESC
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
        v_search IS NULL
        OR r.case_number ILIKE '%' || v_search || '%'
        OR r.description ILIKE '%' || v_search || '%'
      )
    LIMIT v_size OFFSET v_offset
  ) sub;

  RETURN jsonb_build_object(
    'items', v_items,
    'total', v_total,
    'page', v_page,
    'pageSize', v_size
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_safety_reports(text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_safety_reports(text, text, text, integer, integer) TO authenticated;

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

  INSERT INTO public.admin_activity_logs (
    admin_id, action, entity_type, entity_id, details
  ) VALUES (
    v_admin_id,
    'manage_safety_report',
    'safety_report',
    v_report.id,
    jsonb_build_object('case_number', v_report.case_number, 'status', v_status, 'resolution_action', v_action)
  );

  RETURN jsonb_build_object('ok', true, 'report_id', v_report.id, 'status', v_status);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_manage_safety_report(uuid, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_manage_safety_report(uuid, text, text, text, text, text) TO authenticated;
