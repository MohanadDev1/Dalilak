-- ============================================================================
-- Dalilak WP04 — Transaction Deadlines, Stage Timers & Automated Reminders
-- Strictly Additive Migration `056` (NEVER modifies historical migrations 001-055)
--
-- Delivers:
-- 1. Configurable, versioned `transaction_deadline_policy` in `platform_settings`
--    (preserves `request_auto_cancel_days` & `request_policy` for pending orders;
--     policy updates NEVER silently alter already-agreed transaction deadlines).
-- 2. Authoritative UTC stage deadline columns on `service_requests` and
--    unpaused admin SLA target columns on `request_disputes`.
-- 3. Immutable `request_deadline_extensions` table & atomic counterparty-approval
--    RPCs (`request_stage_deadline_extension`, `respond_stage_deadline_extension`).
-- 4. Deduplicated `request_deadline_reminders` ledger & bounded, concurrency-safe
--    Cron processor (`process_transaction_deadlines_and_reminders`) using
--    `FOR UPDATE SKIP LOCKED` (NEVER auto-completes orders or confiscates funds).
-- 5. Hardened `protect_service_request_columns()` + automatic stage timer sync
--    triggers across lifecycle transitions, payment receipt review, and dispute holds.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Configurable, Versioned Transaction Deadline Policy in `platform_settings`
-- ============================================================================
INSERT INTO public.platform_settings (key, value, description)
VALUES (
  'transaction_deadline_policy',
  jsonb_build_object(
    'policy_version', 1,
    'response_reminder_hours', 24,
    'payment_window_hours', 72,
    'payment_review_target_hours', 48,
    'delivery_review_window_hours', 72,
    'revision_delivery_window_hours', 72,
    'dispute_handling_target_hours', 72,
    'reminder_before_hours', 24,
    'max_extensions_per_request', 2,
    'max_extension_hours', 168
  ),
  'WP04 configurable transaction stage deadlines, reminder thresholds, and extension limits. Policy updates apply only to new stages/agreements and never alter already agreed deadlines.'
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_transaction_deadline_policy()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_val jsonb;
  v_auto_cancel_days integer := public.get_request_auto_cancel_days();
  v_policy_version integer := 1;
  v_response_reminder_hours integer := 24;
  v_payment_window_hours integer := 72;
  v_payment_review_target_hours integer := 48;
  v_delivery_review_window_hours integer := 72;
  v_revision_delivery_window_hours integer := 72;
  v_dispute_handling_target_hours integer := 72;
  v_reminder_before_hours integer := 24;
  v_max_extensions_per_request integer := 2;
  v_max_extension_hours integer := 168;
BEGIN
  SELECT ps.value
  INTO v_val
  FROM public.platform_settings ps
  WHERE ps.key = 'transaction_deadline_policy'
  LIMIT 1;

  IF v_val IS NOT NULL AND jsonb_typeof(v_val) = 'object' THEN
    IF (v_val->>'policy_version') ~ '^\d+$' THEN
      v_policy_version := GREATEST(1, (v_val->>'policy_version')::integer);
    END IF;
    IF (v_val->>'response_reminder_hours') ~ '^\d+$' THEN
      v_response_reminder_hours := LEAST(336, GREATEST(2, (v_val->>'response_reminder_hours')::integer));
    END IF;
    IF (v_val->>'payment_window_hours') ~ '^\d+$' THEN
      v_payment_window_hours := LEAST(720, GREATEST(6, (v_val->>'payment_window_hours')::integer));
    END IF;
    IF (v_val->>'payment_review_target_hours') ~ '^\d+$' THEN
      v_payment_review_target_hours := LEAST(336, GREATEST(4, (v_val->>'payment_review_target_hours')::integer));
    END IF;
    IF (v_val->>'delivery_review_window_hours') ~ '^\d+$' THEN
      v_delivery_review_window_hours := LEAST(720, GREATEST(12, (v_val->>'delivery_review_window_hours')::integer));
    END IF;
    IF (v_val->>'revision_delivery_window_hours') ~ '^\d+$' THEN
      v_revision_delivery_window_hours := LEAST(720, GREATEST(6, (v_val->>'revision_delivery_window_hours')::integer));
    END IF;
    IF (v_val->>'dispute_handling_target_hours') ~ '^\d+$' THEN
      v_dispute_handling_target_hours := LEAST(720, GREATEST(6, (v_val->>'dispute_handling_target_hours')::integer));
    END IF;
    IF (v_val->>'reminder_before_hours') ~ '^\d+$' THEN
      v_reminder_before_hours := LEAST(168, GREATEST(1, (v_val->>'reminder_before_hours')::integer));
    END IF;
    IF (v_val->>'max_extensions_per_request') ~ '^\d+$' THEN
      v_max_extensions_per_request := LEAST(5, GREATEST(0, (v_val->>'max_extensions_per_request')::integer));
    END IF;
    IF (v_val->>'max_extension_hours') ~ '^\d+$' THEN
      v_max_extension_hours := LEAST(720, GREATEST(6, (v_val->>'max_extension_hours')::integer));
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'policy_version', v_policy_version,
    'auto_cancel_pending_days', v_auto_cancel_days,
    'response_reminder_hours', v_response_reminder_hours,
    'payment_window_hours', v_payment_window_hours,
    'payment_review_target_hours', v_payment_review_target_hours,
    'delivery_review_window_hours', v_delivery_review_window_hours,
    'revision_delivery_window_hours', v_revision_delivery_window_hours,
    'dispute_handling_target_hours', v_dispute_handling_target_hours,
    'reminder_before_hours', v_reminder_before_hours,
    'max_extensions_per_request', v_max_extensions_per_request,
    'max_extension_hours', v_max_extension_hours
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_transaction_deadline_policy() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_transaction_deadline_policy() TO authenticated, service_role;

-- ============================================================================
-- 2. Authoritative UTC Stage Deadline Columns on `service_requests` & `request_disputes`
-- ============================================================================
ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS agreed_execution_duration_hours integer NULL,
  ADD COLUMN IF NOT EXISTS current_stage_type text NULL,
  ADD COLUMN IF NOT EXISTS stage_started_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS stage_deadline_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS original_stage_deadline_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS deadline_paused_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS deadline_remaining_seconds integer NULL,
  ADD COLUMN IF NOT EXISTS deadline_overdue_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS deadline_policy_version integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS deadline_extensions_used integer NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_service_requests_execution_duration_hours'
      AND conrelid = 'public.service_requests'::regclass
  ) THEN
    ALTER TABLE public.service_requests
      ADD CONSTRAINT chk_service_requests_execution_duration_hours
      CHECK (
        agreed_execution_duration_hours IS NULL
        OR (agreed_execution_duration_hours BETWEEN 1 AND 4320)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_service_requests_current_stage_type'
      AND conrelid = 'public.service_requests'::regclass
  ) THEN
    ALTER TABLE public.service_requests
      ADD CONSTRAINT chk_service_requests_current_stage_type
      CHECK (
        current_stage_type IS NULL
        OR current_stage_type IN (
          'provider_response',
          'customer_payment',
          'provider_payment_review',
          'service_execution',
          'delivery_review',
          'revision_delivery'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_service_requests_deadline_remaining_nonneg'
      AND conrelid = 'public.service_requests'::regclass
  ) THEN
    ALTER TABLE public.service_requests
      ADD CONSTRAINT chk_service_requests_deadline_remaining_nonneg
      CHECK (
        deadline_remaining_seconds IS NULL
        OR deadline_remaining_seconds >= 0
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_service_requests_deadline_extensions_nonneg'
      AND conrelid = 'public.service_requests'::regclass
  ) THEN
    ALTER TABLE public.service_requests
      ADD CONSTRAINT chk_service_requests_deadline_extensions_nonneg
      CHECK (deadline_extensions_used >= 0);
  END IF;
END
$$;

-- Administrative dispute handling targets (NEVER paused during a dispute hold!)
ALTER TABLE public.request_disputes
  ADD COLUMN IF NOT EXISTS admin_handling_deadline_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS admin_handling_overdue_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS deadline_policy_version integer NOT NULL DEFAULT 1;

-- Bounded, indexed Cron lookup indexes
CREATE INDEX IF NOT EXISTS idx_service_requests_active_stage_deadline
  ON public.service_requests (stage_deadline_at ASC)
  WHERE status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')
    AND stage_deadline_at IS NOT NULL
    AND deadline_paused_at IS NULL
    AND has_active_dispute = false;

CREATE INDEX IF NOT EXISTS idx_request_disputes_admin_deadline
  ON public.request_disputes (admin_handling_deadline_at ASC)
  WHERE status IN ('open', 'under_review')
    AND admin_handling_deadline_at IS NOT NULL;

-- Safe additive backfill ONLY for currently active pending requests missing stage_deadline_at
UPDATE public.service_requests
SET
  current_stage_type = 'provider_response',
  stage_started_at = COALESCE(stage_started_at, created_at),
  stage_deadline_at = created_at + make_interval(days => public.get_request_auto_cancel_days()),
  original_stage_deadline_at = created_at + make_interval(days => public.get_request_auto_cancel_days())
WHERE status = 'pending'
  AND stage_deadline_at IS NULL;

-- ============================================================================
-- 3. Deadline Extensions Table (`public.request_deadline_extensions`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.request_deadline_extensions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  stage_type text NOT NULL,
  requested_by uuid NOT NULL,
  requested_by_role text NOT NULL,
  previous_deadline_at timestamptz NOT NULL,
  proposed_deadline_at timestamptz NOT NULL,
  extension_hours integer NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending_approval',
  reviewed_by uuid NULL,
  reviewed_at timestamptz NULL,
  review_note text NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_request_deadline_extensions_request
    FOREIGN KEY (request_id)
    REFERENCES public.service_requests (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_request_deadline_extensions_requested_by
    FOREIGN KEY (requested_by)
    REFERENCES public.profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_request_deadline_extensions_reviewed_by
    FOREIGN KEY (reviewed_by)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL,
  CONSTRAINT chk_request_deadline_extensions_stage_type
    CHECK (
      stage_type IN (
        'customer_payment',
        'service_execution',
        'delivery_review',
        'revision_delivery'
      )
    ),
  CONSTRAINT chk_request_deadline_extensions_role
    CHECK (requested_by_role IN ('customer', 'provider')),
  CONSTRAINT chk_request_deadline_extensions_hours
    CHECK (extension_hours BETWEEN 1 AND 720),
  CONSTRAINT chk_request_deadline_extensions_future
    CHECK (proposed_deadline_at > previous_deadline_at),
  CONSTRAINT chk_request_deadline_extensions_reason_len
    CHECK (char_length(btrim(reason)) BETWEEN 5 AND 1000),
  CONSTRAINT chk_request_deadline_extensions_status
    CHECK (status IN ('pending_approval', 'approved', 'rejected', 'cancelled', 'expired')),
  CONSTRAINT chk_request_deadline_extensions_review_note_len
    CHECK (review_note IS NULL OR char_length(btrim(review_note)) <= 1000)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_request_deadline_extensions_one_pending
  ON public.request_deadline_extensions (request_id)
  WHERE status = 'pending_approval';

CREATE INDEX IF NOT EXISTS idx_request_deadline_extensions_request_created
  ON public.request_deadline_extensions (request_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_request_deadline_extensions_updated_at ON public.request_deadline_extensions;
CREATE TRIGGER trg_request_deadline_extensions_updated_at
  BEFORE UPDATE ON public.request_deadline_extensions
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.request_deadline_extensions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.request_deadline_extensions FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.request_deadline_extensions FROM authenticated;
GRANT SELECT ON TABLE public.request_deadline_extensions TO authenticated;

DROP POLICY IF EXISTS "request_deadline_extensions_select_authorized" ON public.request_deadline_extensions;
CREATE POLICY "request_deadline_extensions_select_authorized"
  ON public.request_deadline_extensions
  FOR SELECT
  TO authenticated
  USING (
    public.can_read_admin_requests()
    OR public.can_read_admin_payments()
    OR EXISTS (
      SELECT 1
      FROM public.service_requests sr
      LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
      WHERE sr.id = request_deadline_extensions.request_id
        AND (
          sr.customer_id = (select auth.uid())
          OR pp.user_id = (select auth.uid())
        )
    )
  );

-- ============================================================================
-- 4. Reminder Deduplication Ledger (`public.request_deadline_reminders`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.request_deadline_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  dispute_id uuid NULL,
  stage_type text NOT NULL,
  reminder_kind text NOT NULL,
  deadline_snapshot_at timestamptz NOT NULL,
  recipient_id uuid NOT NULL,
  notification_id uuid NULL,
  sent_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_request_deadline_reminders_request
    FOREIGN KEY (request_id)
    REFERENCES public.service_requests (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_request_deadline_reminders_dispute
    FOREIGN KEY (dispute_id)
    REFERENCES public.request_disputes (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_request_deadline_reminders_recipient
    FOREIGN KEY (recipient_id)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT chk_request_deadline_reminders_kind
    CHECK (
      reminder_kind IN (
        'before_deadline',
        'overdue_notice',
        'dispute_sla_reminder',
        'dispute_sla_overdue'
      )
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_request_deadline_reminders_dedup
  ON public.request_deadline_reminders (
    request_id,
    stage_type,
    reminder_kind,
    deadline_snapshot_at,
    recipient_id
  );

CREATE INDEX IF NOT EXISTS idx_request_deadline_reminders_request_sent
  ON public.request_deadline_reminders (request_id, sent_at DESC);

ALTER TABLE public.request_deadline_reminders ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.request_deadline_reminders FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.request_deadline_reminders TO authenticated;

DROP POLICY IF EXISTS "request_deadline_reminders_select_admin" ON public.request_deadline_reminders;
CREATE POLICY "request_deadline_reminders_select_admin"
  ON public.request_deadline_reminders
  FOR SELECT
  TO authenticated
  USING (public.can_read_admin_requests());

-- ============================================================================
-- 5. Extend `notifications` Type Constraint with Directional Deadline Types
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
-- 6. Harden `protect_service_request_columns()` Against Direct Deadline Tampering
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
  v_financial_changed boolean := false;
  v_delivery_completion_changed boolean := false;
  v_hold_changed boolean := false;
  v_deadline_changed boolean := false;
  v_clean_location text;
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

  IF v_deadline_changed AND v_uid IS NOT NULL THEN
    IF v_wp04_ctx NOT IN ('respond_extension', 'sync_payment_review_timer', 'process_deadlines') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Stage deadline and timer fields are server-authoritative and cannot be modified directly.';
    END IF;
  END IF;

  IF OLD.status = 'completed' AND v_uid IS NOT NULL THEN
    IF NOT (
      v_wp03_ctx = 'set_evidence_hold'
      AND NEW.status = OLD.status
      AND NOT v_financial_changed
      AND NOT v_delivery_completion_changed
      AND NOT v_deadline_changed
    ) THEN
      RAISE EXCEPTION 'COMPLETED_ORDER_LOCKED: Completed orders cannot be modified.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_service_request_columns() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 7. Automatic Authoritative Stage Timer Sync Triggers
--    Named `trg_z_sync_service_request_stage_deadline` so it ALWAYS runs AFTER
--    `trg_protect_service_request_columns` and `trg_validate_service_request_status_transition`.
-- ============================================================================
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

  -- Terminal states clear active participant timers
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

  -- Dispute hold RELEASED on an active order -> resume participant deadline deterministically
  IF COALESCE(OLD.has_active_dispute, false) = true AND COALESCE(NEW.has_active_dispute, false) = false THEN
    IF OLD.deadline_paused_at IS NOT NULL AND OLD.stage_deadline_at IS NOT NULL THEN
      -- Guarantee at least 1 hour grace upon resuming from dispute review
      v_resume_secs := GREATEST(3600, COALESCE(OLD.deadline_remaining_seconds, 3600));
      NEW.stage_deadline_at := v_now + make_interval(secs => v_resume_secs);
      NEW.deadline_overdue_at := NULL;
    END IF;
    NEW.deadline_paused_at := NULL;
    NEW.deadline_remaining_seconds := NULL;
    RETURN NEW;
  END IF;

  -- Pending -> Accepted: clear pending response timer until financial agreement is approved
  IF OLD.status = 'pending' AND NEW.status = 'accepted' THEN
    NEW.current_stage_type := NULL;
    NEW.stage_started_at := v_now;
    NEW.stage_deadline_at := NULL;
    NEW.original_stage_deadline_at := NULL;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_policy_version := v_policy_version;
    RETURN NEW;
  END IF;

  -- Financial Agreement Approved on accepted paid order requiring upfront/deposit payment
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

  -- Entering `in_progress` from `accepted`: execution timer begins ONLY NOW using agreed duration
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

  -- Entering `delivered` from `in_progress`: delivery review window begins (NEVER auto-completes!)
  IF OLD.status = 'in_progress' AND NEW.status = 'delivered' THEN
    NEW.current_stage_type := 'delivery_review';
    NEW.stage_started_at := v_now;
    NEW.stage_deadline_at := v_now + make_interval(hours => v_delivery_review_hours);
    NEW.original_stage_deadline_at := NEW.stage_deadline_at;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_policy_version := v_policy_version;
    RETURN NEW;
  END IF;

  -- Entering `revision_requested` from `delivered`: revision delivery window begins
  IF OLD.status = 'delivered' AND NEW.status = 'revision_requested' THEN
    NEW.current_stage_type := 'revision_delivery';
    NEW.stage_started_at := v_now;
    NEW.stage_deadline_at := v_now + make_interval(hours => v_revision_hours);
    NEW.original_stage_deadline_at := NEW.stage_deadline_at;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_policy_version := v_policy_version;
    RETURN NEW;
  END IF;

  -- Resuming `in_progress` from `revision_requested`: preserve revision delivery deadline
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

REVOKE ALL ON FUNCTION public.sync_service_request_stage_deadline() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_z_sync_service_request_stage_deadline ON public.service_requests;
CREATE TRIGGER trg_z_sync_service_request_stage_deadline
  BEFORE INSERT OR UPDATE ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_service_request_stage_deadline();

-- Sync `provider_payment_review` timer when customer uploads or provider reviews a receipt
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
  v_payment_window_hours integer := COALESCE((v_policy->>'payment_window_hours')::integer, 72);
  v_delivery_review_hours integer := COALESCE((v_policy->>'delivery_review_window_hours')::integer, 72);
  v_req public.service_requests%ROWTYPE;
  v_pending_count integer := 0;
BEGIN
  SELECT *
  INTO v_req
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
      PERFORM set_config('app.wp04_rpc_context', 'sync_payment_review_timer', true);
      UPDATE public.service_requests
      SET
        current_stage_type = 'provider_payment_review',
        stage_started_at = v_now,
        stage_deadline_at = v_now + make_interval(hours => v_review_hours),
        original_stage_deadline_at = v_now + make_interval(hours => v_review_hours),
        deadline_overdue_at = NULL,
        deadline_policy_version = v_policy_version
      WHERE id = v_req.id;
      PERFORM set_config('app.wp04_rpc_context', '', true);
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'pending_review' AND NEW.status IN ('confirmed', 'rejected') THEN
    IF v_req.current_stage_type = 'provider_payment_review' THEN
      SELECT count(*)::integer
      INTO v_pending_count
      FROM public.payment_receipts pr
      WHERE pr.request_id = v_req.id
        AND pr.status = 'pending_review';

      IF v_pending_count = 0 THEN
        PERFORM set_config('app.wp04_rpc_context', 'sync_payment_review_timer', true);
        IF v_req.status = 'accepted' AND NEW.status = 'rejected' THEN
          UPDATE public.service_requests
          SET
            current_stage_type = 'customer_payment',
            stage_started_at = v_now,
            stage_deadline_at = v_now + make_interval(hours => v_payment_window_hours),
            original_stage_deadline_at = v_now + make_interval(hours => v_payment_window_hours),
            deadline_overdue_at = NULL,
            deadline_policy_version = v_policy_version
          WHERE id = v_req.id;
        ELSIF v_req.status = 'delivered' THEN
          UPDATE public.service_requests
          SET
            current_stage_type = 'delivery_review',
            stage_started_at = v_now,
            stage_deadline_at = v_now + make_interval(hours => v_delivery_review_hours),
            original_stage_deadline_at = v_now + make_interval(hours => v_delivery_review_hours),
            deadline_overdue_at = NULL,
            deadline_policy_version = v_policy_version
          WHERE id = v_req.id;
        ELSE
          UPDATE public.service_requests
          SET
            current_stage_type = NULL,
            stage_deadline_at = NULL,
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

REVOKE ALL ON FUNCTION public.sync_payment_receipt_review_timer() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_z_sync_payment_receipt_review_timer ON public.payment_receipts;
CREATE TRIGGER trg_z_sync_payment_receipt_review_timer
  AFTER INSERT OR UPDATE OF status ON public.payment_receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_payment_receipt_review_timer();

-- Automatically stamp administrative SLA target when a dispute is opened (never paused!)
CREATE OR REPLACE FUNCTION public.stamp_dispute_admin_handling_deadline()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_policy jsonb := public.get_transaction_deadline_policy();
  v_policy_version integer := COALESCE((v_policy->>'policy_version')::integer, 1);
  v_target_hours integer := COALESCE((v_policy->>'dispute_handling_target_hours')::integer, 72);
BEGIN
  IF NEW.admin_handling_deadline_at IS NULL THEN
    NEW.admin_handling_deadline_at := v_now + make_interval(hours => v_target_hours);
  END IF;
  NEW.deadline_policy_version := v_policy_version;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.stamp_dispute_admin_handling_deadline() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_stamp_dispute_admin_handling_deadline ON public.request_disputes;
CREATE TRIGGER trg_stamp_dispute_admin_handling_deadline
  BEFORE INSERT ON public.request_disputes
  FOR EACH ROW
  EXECUTE FUNCTION public.stamp_dispute_admin_handling_deadline();

-- ============================================================================
-- 8. Extend `propose_request_financial_agreement` with Optional Agreed Execution Duration
--    (Backward-compatible DEFAULT NULL parameter preserves all 7-argument callers!)
-- ============================================================================
DROP FUNCTION IF EXISTS public.propose_request_financial_agreement(uuid, text, numeric, text, numeric, text, boolean);

CREATE OR REPLACE FUNCTION public.propose_request_financial_agreement(
  p_request_id uuid,
  p_payment_timing text,
  p_agreed_amount numeric,
  p_agreed_currency text,
  p_upfront_required_amount numeric DEFAULT 0,
  p_payment_terms_note text DEFAULT NULL,
  p_is_free boolean DEFAULT false,
  p_execution_duration_hours integer DEFAULT NULL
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
  v_clean_timing text := lower(btrim(COALESCE(p_payment_timing, '')));
  v_clean_currency text := upper(btrim(COALESCE(p_agreed_currency, 'YER')));
  v_clean_note text := NULLIF(btrim(COALESCE(p_payment_terms_note, '')), '');
  v_clean_amount numeric(12, 2);
  v_clean_upfront numeric(12, 2) := 0;
  v_clean_duration_hours integer := p_execution_duration_hours;
  v_next_version integer;
  v_has_confirmed_receipt boolean := false;
  v_customer_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
  v_gate jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_duration_hours IS NOT NULL AND (v_clean_duration_hours < 1 OR v_clean_duration_hours > 4320) THEN
    RAISE EXCEPTION 'INVALID_EXECUTION_DURATION: Agreed execution duration must be between 1 and 4320 hours.';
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

  IF v_provider_user_id IS NULL OR v_provider_user_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can propose financial agreement terms.';
  END IF;

  IF v_req.status <> 'accepted' THEN
    RAISE EXCEPTION 'INVALID_REQUEST_STATUS: Financial agreements can only be proposed while the request is accepted.';
  END IF;

  IF v_req.agreement_status = 'approved' THEN
    RAISE EXCEPTION 'AGREEMENT_ALREADY_APPROVED: Approved financial agreements cannot be modified unilaterally.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.payment_receipts pr
    WHERE pr.request_id = v_req.id
      AND pr.status = 'confirmed'
  ) INTO v_has_confirmed_receipt;

  IF v_has_confirmed_receipt THEN
    RAISE EXCEPTION 'AGREEMENT_LOCKED_BY_CONFIRMED_RECEIPT: Financial terms cannot be modified after a payment receipt has been confirmed.';
  END IF;

  IF v_clean_currency NOT IN ('YER', 'SAR', 'USD') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Unsupported currency code.';
  END IF;

  IF v_clean_timing NOT IN ('upfront_full', 'partial_deposit', 'upon_completion', 'free_service') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Unsupported payment timing model.';
  END IF;

  IF v_clean_timing = 'free_service' THEN
    IF COALESCE(p_is_free, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'FREE_SERVICE_CONFIRMATION_REQUIRED: Free services must be explicitly confirmed.';
    END IF;
    v_clean_amount := 0::numeric(12, 2);
    v_clean_upfront := 0::numeric(12, 2);
  ELSE
    IF COALESCE(p_is_free, false) IS TRUE THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Non-free timing models cannot be flagged as free.';
    END IF;

    IF v_req.delivery_type = 'remote'
       AND NOT public.provider_has_valid_active_payment_method(v_req.provider_id) THEN
      RAISE EXCEPTION 'REMOTE_PAYMENT_METHOD_REQUIRED: Paid remote transactions require at least one valid active payment-receiving method.';
    END IF;

    IF p_agreed_amount IS NULL OR p_agreed_amount <= 0 OR p_agreed_amount > 999999999 THEN
      RAISE EXCEPTION 'INVALID_AMOUNT: Agreed amount must be greater than zero.';
    END IF;

    v_clean_amount := ROUND(p_agreed_amount::numeric, 2);

    IF v_clean_timing = 'upfront_full' THEN
      v_clean_upfront := v_clean_amount;
    ELSIF v_clean_timing = 'upon_completion' THEN
      v_clean_upfront := 0::numeric(12, 2);
    ELSIF v_clean_timing = 'partial_deposit' THEN
      IF p_upfront_required_amount IS NULL OR p_upfront_required_amount <= 0 THEN
        RAISE EXCEPTION 'INVALID_DEPOSIT: Partial deposit must be strictly greater than zero.';
      END IF;
      v_clean_upfront := ROUND(p_upfront_required_amount::numeric, 2);
      IF v_clean_upfront <= 0 OR v_clean_upfront >= v_clean_amount THEN
        RAISE EXCEPTION 'INVALID_DEPOSIT: Partial deposit must be greater than zero and strictly less than total agreed amount.';
      END IF;
    END IF;
  END IF;

  IF v_clean_note IS NOT NULL AND char_length(v_clean_note) > 600 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Payment terms note cannot exceed 600 characters.';
  END IF;

  v_next_version := GREATEST(COALESCE(v_req.agreement_version, 0), 0) + 1;

  PERFORM set_config('app.wp01_rpc_context', 'propose_agreement', true);

  UPDATE public.service_requests
  SET
    agreed_amount = v_clean_amount,
    agreed_currency = v_clean_currency,
    payment_timing = v_clean_timing,
    upfront_required_amount = v_clean_upfront,
    payment_terms_note = v_clean_note,
    agreement_status = 'proposed',
    agreement_version = v_next_version,
    agreement_proposed_at = timezone('utc', now()),
    agreement_proposed_by = v_uid,
    agreement_approved_at = NULL,
    agreement_approved_by = NULL,
    agreement_is_free = (v_clean_timing = 'free_service'),
    agreed_execution_duration_hours = v_clean_duration_hours
  WHERE id = v_req.id;

  SELECT COALESCE(p.preferred_locale, 'ar')
  INTO v_customer_locale
  FROM public.profiles p
  WHERE p.id = v_req.customer_id;

  SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = v_req.service_id;

  INSERT INTO public.notifications (
    recipient_id, type, title, message, related_entity_id, is_read
  ) VALUES (
    v_req.customer_id,
    'payment_terms_updated',
    CASE
      WHEN v_customer_locale = 'en' THEN 'Financial Agreement Proposed'
      ELSE 'تم اقتراح الاتفاق المالي للطلب'
    END,
    left(
      CASE
        WHEN v_customer_locale = 'en' THEN format(
          'The specialist proposed financial terms (v%s) for "%s". Review and approve the agreement before proceeding.',
          v_next_version,
          COALESCE(v_service_title_en, v_service_title_ar, 'Service')
        )
        ELSE format(
          'اقترح مقدم الخدمة شروط الاتفاق المالي (الإصدار %s) لطلب خدمة "%s". راجع الشروط ووافق عليها للمتابعة.',
          v_next_version,
          COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
        )
      END,
      1000
    ),
    v_req.id,
    false
  );

  v_gate := public.compute_request_payment_gate(v_req.id);

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'agreement_status', 'proposed',
    'agreement_version', v_next_version,
    'agreed_execution_duration_hours', v_clean_duration_hours,
    'payment_gate', v_gate
  );
END;
$$;

REVOKE ALL ON FUNCTION public.propose_request_financial_agreement(uuid, text, numeric, text, numeric, text, boolean, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.propose_request_financial_agreement(uuid, text, numeric, text, numeric, text, boolean, integer) TO authenticated;

-- ============================================================================
-- 9. Atomic Deadline Extension RPCs (Counterparty Approval Mandatory!)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.request_stage_deadline_extension(
  p_request_id uuid,
  p_extension_hours integer,
  p_reason text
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
  v_actor_role text;
  v_counterparty_id uuid;
  v_counterparty_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
  v_policy jsonb := public.get_transaction_deadline_policy();
  v_max_extensions integer := COALESCE((v_policy->>'max_extensions_per_request')::integer, 2);
  v_max_hours integer := COALESCE((v_policy->>'max_extension_hours')::integer, 168);
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_now timestamptz := timezone('utc', now());
  v_base_deadline timestamptz;
  v_proposed_deadline timestamptz;
  v_extension_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 OR char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'EXTENSION_REASON_REQUIRED: Please provide a clear reason (5..1000 characters).';
  END IF;

  IF p_extension_hours IS NULL OR p_extension_hours < 1 OR p_extension_hours > v_max_hours THEN
    RAISE EXCEPTION 'EXTENSION_HOURS_OUT_OF_RANGE: Extension hours must be between 1 and % hours.', v_max_hours;
  END IF;

  -- Lock parent request FIRST to prevent races with state transitions or disputes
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
    RAISE EXCEPTION 'FORBIDDEN: Only request participants may request a deadline extension.';
  END IF;

  IF COALESCE(v_req.has_active_dispute, false) = true OR v_req.deadline_paused_at IS NOT NULL THEN
    RAISE EXCEPTION 'DISPUTE_HOLD_ACTIVE: Cannot request a deadline extension while a dispute hold is active.';
  END IF;

  IF v_req.current_stage_type IS NULL
     OR v_req.current_stage_type NOT IN ('customer_payment', 'service_execution', 'delivery_review', 'revision_delivery')
     OR v_req.stage_deadline_at IS NULL THEN
    RAISE EXCEPTION 'STAGE_NOT_EXTENDABLE: Current stage does not have an extendable deadline.';
  END IF;

  -- Role eligibility per stage:
  -- Provider may request extension on `service_execution` and `revision_delivery`.
  -- Customer may request extension on `customer_payment` and `delivery_review`.
  IF v_req.current_stage_type IN ('service_execution', 'revision_delivery') AND v_actor_role <> 'provider' THEN
    RAISE EXCEPTION 'FORBIDDEN_STAGE_ROLE: Only the provider can request an execution or revision deadline extension.';
  END IF;
  IF v_req.current_stage_type IN ('customer_payment', 'delivery_review') AND v_actor_role <> 'customer' THEN
    RAISE EXCEPTION 'FORBIDDEN_STAGE_ROLE: Only the customer can request a payment or delivery-review deadline extension.';
  END IF;

  IF COALESCE(v_req.deadline_extensions_used, 0) >= v_max_extensions THEN
    RAISE EXCEPTION 'EXTENSION_LIMIT_REACHED: Maximum allowed deadline extensions (%) reached for this request.', v_max_extensions;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.request_deadline_extensions e
    WHERE e.request_id = v_req.id
      AND e.status = 'pending_approval'
  ) THEN
    RAISE EXCEPTION 'EXTENSION_ALREADY_PENDING: Another deadline extension request is already awaiting counterparty approval.';
  END IF;

  v_base_deadline := GREATEST(v_req.stage_deadline_at, v_now);
  v_proposed_deadline := v_base_deadline + make_interval(hours => p_extension_hours);

  INSERT INTO public.request_deadline_extensions (
    request_id,
    stage_type,
    requested_by,
    requested_by_role,
    previous_deadline_at,
    proposed_deadline_at,
    extension_hours,
    reason,
    status
  ) VALUES (
    v_req.id,
    v_req.current_stage_type,
    v_uid,
    v_actor_role,
    v_req.stage_deadline_at,
    v_proposed_deadline,
    p_extension_hours,
    v_clean_reason,
    'pending_approval'
  )
  RETURNING id INTO v_extension_id;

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
        WHEN v_actor_role = 'provider' THEN 'deadline_extension_for_customer'
        ELSE 'deadline_extension_for_provider'
      END,
      CASE
        WHEN v_counterparty_locale = 'en' THEN 'Deadline Extension Requested'
        ELSE 'طلب تمديد مهلة المرحلة الحالية'
      END,
      left(
        CASE
          WHEN v_counterparty_locale = 'en' THEN format(
            'A +%s hour deadline extension was requested on "%s". Please review and approve or decline.',
            p_extension_hours,
            COALESCE(v_service_title_en, v_service_title_ar, 'Service')
          )
          ELSE format(
            'تم طلب تمديد المهلة بمقدار %s ساعة على طلب خدمة "%s". يرجى مراجعة الطلب والموافقة عليه أو رفضه.',
            p_extension_hours,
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
    'extension_id', v_extension_id,
    'request_id', v_req.id,
    'stage_type', v_req.current_stage_type,
    'previous_deadline_at', v_req.stage_deadline_at,
    'proposed_deadline_at', v_proposed_deadline,
    'extension_hours', p_extension_hours,
    'status', 'pending_approval'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_stage_deadline_extension(uuid, integer, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_stage_deadline_extension(uuid, integer, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.respond_stage_deadline_extension(
  p_extension_id uuid,
  p_decision text,
  p_review_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_clean_note text := NULLIF(btrim(COALESCE(p_review_note, '')), '');
  v_target_request_id uuid;
  v_req public.service_requests%ROWTYPE;
  v_ext public.request_deadline_extensions%ROWTYPE;
  v_provider_user_id uuid;
  v_policy jsonb := public.get_transaction_deadline_policy();
  v_max_extensions integer := COALESCE((v_policy->>'max_extensions_per_request')::integer, 2);
  v_now timestamptz := timezone('utc', now());
  v_requester_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_extension_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: extension_id is required.';
  END IF;

  IF v_clean_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Decision must be approved or rejected.';
  END IF;

  IF v_clean_note IS NOT NULL AND char_length(v_clean_note) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Review note cannot exceed 1000 characters.';
  END IF;

  SELECT e.request_id
  INTO v_target_request_id
  FROM public.request_deadline_extensions e
  WHERE e.id = p_extension_id;

  IF v_target_request_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Deadline extension request was not found.';
  END IF;

  -- Lock parent request FIRST, then extension row SECOND
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = v_target_request_id
  FOR UPDATE;

  SELECT *
  INTO v_ext
  FROM public.request_deadline_extensions
  WHERE id = p_extension_id
  FOR UPDATE;

  IF v_ext.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'EXTENSION_ALREADY_REVIEWED: This deadline extension request has already been processed.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  -- Strictly prevent unilateral self-approval! Only the OTHER party can respond.
  IF v_uid = v_ext.requested_by THEN
    RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: You cannot approve or reject your own deadline extension request.';
  END IF;

  IF v_ext.requested_by_role = 'provider' AND v_uid IS DISTINCT FROM v_req.customer_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the customer can approve or reject a provider extension request.';
  END IF;

  IF v_ext.requested_by_role = 'customer' AND (v_provider_user_id IS NULL OR v_uid IS DISTINCT FROM v_provider_user_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can approve or reject a customer extension request.';
  END IF;

  IF v_req.status IN ('completed', 'rejected', 'cancelled') OR COALESCE(v_req.has_active_dispute, false) = true THEN
    RAISE EXCEPTION 'REQUEST_NOT_ELIGIBLE: Cannot approve or reject extensions while closed or under dispute hold.';
  END IF;

  IF v_clean_decision = 'approved' THEN
    IF v_req.current_stage_type IS DISTINCT FROM v_ext.stage_type THEN
      RAISE EXCEPTION 'STAGE_CHANGED: The transaction has moved to a different stage since this extension was requested.';
    END IF;
    IF COALESCE(v_req.deadline_extensions_used, 0) >= v_max_extensions THEN
      RAISE EXCEPTION 'EXTENSION_LIMIT_REACHED: Maximum allowed deadline extensions reached.';
    END IF;

    PERFORM set_config('app.wp04_rpc_context', 'respond_extension', true);

    UPDATE public.service_requests
    SET
      stage_deadline_at = v_ext.proposed_deadline_at,
      deadline_overdue_at = CASE WHEN v_ext.proposed_deadline_at > v_now THEN NULL ELSE deadline_overdue_at END,
      deadline_extensions_used = COALESCE(deadline_extensions_used, 0) + 1
    WHERE id = v_req.id;

    PERFORM set_config('app.wp04_rpc_context', '', true);
  END IF;

  UPDATE public.request_deadline_extensions
  SET
    status = v_clean_decision,
    reviewed_by = v_uid,
    reviewed_at = v_now,
    review_note = v_clean_note
  WHERE id = v_ext.id;

  SELECT COALESCE(p.preferred_locale, 'ar')
  INTO v_requester_locale
  FROM public.profiles p
  WHERE p.id = v_ext.requested_by;

  SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = v_req.service_id;

  INSERT INTO public.notifications (
    recipient_id, type, title, message, related_entity_id, is_read
  ) VALUES (
    v_ext.requested_by,
    CASE
      WHEN v_ext.requested_by_role = 'customer' THEN 'deadline_extension_for_customer'
      ELSE 'deadline_extension_for_provider'
    END,
    CASE
      WHEN v_clean_decision = 'approved' AND v_requester_locale = 'en' THEN 'Deadline Extension Approved'
      WHEN v_clean_decision = 'approved' THEN 'تمت الموافقة على تمديد المهلة'
      WHEN v_requester_locale = 'en' THEN 'Deadline Extension Declined'
      ELSE 'تم رفض طلب تمديد المهلة'
    END,
    left(
      CASE
        WHEN v_clean_decision = 'approved' AND v_requester_locale = 'en' THEN format(
          'Your +%s hour deadline extension on "%s" was approved.',
          v_ext.extension_hours,
          COALESCE(v_service_title_en, v_service_title_ar, 'Service')
        )
        WHEN v_clean_decision = 'approved' THEN format(
          'تمت الموافقة على تمديد المهلة بمقدار %s ساعة على طلب خدمة "%s".',
          v_ext.extension_hours,
          COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
        )
        WHEN v_requester_locale = 'en' THEN format(
          'Your deadline extension request on "%s" was declined.',
          COALESCE(v_service_title_en, v_service_title_ar, 'Service')
        )
        ELSE format(
          'تم رفض طلب تمديد المهلة على طلب خدمة "%s".',
          COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
        )
      END,
      1000
    ),
    v_req.id,
    false
  );

  RETURN jsonb_build_object(
    'extension_id', v_ext.id,
    'request_id', v_req.id,
    'status', v_clean_decision,
    'new_deadline_at', CASE WHEN v_clean_decision = 'approved' THEN v_ext.proposed_deadline_at ELSE v_req.stage_deadline_at END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.respond_stage_deadline_extension(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.respond_stage_deadline_extension(uuid, text, text) TO authenticated;

-- ============================================================================
-- 10. Bounded, Idempotent Scheduled Deadline & Reminder Processor (Cron / service_role)
--     CRITICAL INVARIANTS:
--     - NEVER auto-completes any order on deadline expiration.
--     - NEVER confiscates funds or applies misconduct penalties automatically.
--     - Skips paused/disputed participant timers, while STILL tracking unpaused
--       administrative dispute handling SLA targets.
--     - Deduplicates all reminders via `request_deadline_reminders` unique index.
-- ============================================================================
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
  v_rec record;
  v_dispute_rec record;
  v_inserted_id uuid;
  v_notif_id uuid;
  v_recipient_id uuid;
  v_recipient_role text;
  v_recipient_locale text;
BEGIN
  -- 1. Process active non-paused stage deadlines approaching reminder window or overdue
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
      NULLIF(btrim(s.title_en), '') AS service_title_en
    FROM public.service_requests sr
    INNER JOIN public.provider_profiles pp ON pp.id = sr.provider_id
    INNER JOIN public.services s ON s.id = sr.service_id
    WHERE sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')
      AND sr.current_stage_type IS NOT NULL
      AND sr.stage_deadline_at IS NOT NULL
      AND sr.deadline_paused_at IS NULL
      AND COALESCE(sr.has_active_dispute, false) = false
      AND sr.stage_deadline_at <= (v_now + make_interval(hours => v_reminder_hours))
    ORDER BY sr.stage_deadline_at ASC
    LIMIT v_limit
    FOR UPDATE OF sr SKIP LOCKED
  LOOP
    -- Determine primary responsible participant for this stage
    IF v_rec.current_stage_type IN ('provider_response', 'provider_payment_review', 'service_execution', 'revision_delivery') THEN
      v_recipient_id := v_rec.provider_user_id;
      v_recipient_role := 'provider';
    ELSE
      v_recipient_id := v_rec.customer_id;
      v_recipient_role := 'customer';
    END IF;

    IF v_recipient_id IS NULL THEN
      CONTINUE;
    END IF;

    SELECT COALESCE(p.preferred_locale, 'ar')
    INTO v_recipient_locale
    FROM public.profiles p
    WHERE p.id = v_recipient_id;

    -- Case A: Overdue (`stage_deadline_at <= now()`)
    IF v_rec.stage_deadline_at <= v_now THEN
      IF v_rec.deadline_overdue_at IS NULL THEN
        PERFORM set_config('app.wp04_rpc_context', 'process_deadlines', true);
        UPDATE public.service_requests
        SET deadline_overdue_at = v_now
        WHERE id = v_rec.id;
        PERFORM set_config('app.wp04_rpc_context', '', true);
        v_overdue_marked := v_overdue_marked + 1;
      END IF;

      -- Notify primary actor (deduplicated)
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

        UPDATE public.request_deadline_reminders
        SET notification_id = v_notif_id
        WHERE id = v_inserted_id;

        v_overdue_notified := v_overdue_notified + 1;
      END IF;

      -- For active post-acceptance orders, also notify the counterparty (deduplicated)
      IF v_rec.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested') THEN
        DECLARE
          v_other_id uuid := CASE WHEN v_recipient_role = 'provider' THEN v_rec.customer_id ELSE v_rec.provider_user_id END;
          v_other_role text := CASE WHEN v_recipient_role = 'provider' THEN 'customer' ELSE 'provider' END;
          v_other_locale text := 'ar';
          v_other_inserted_id uuid := NULL;
          v_other_notif_id uuid := NULL;
        BEGIN
          IF v_other_id IS NOT NULL AND v_other_id <> v_recipient_id THEN
            INSERT INTO public.request_deadline_reminders (
              request_id, stage_type, reminder_kind, deadline_snapshot_at, recipient_id
            ) VALUES (
              v_rec.id, v_rec.current_stage_type, 'overdue_notice', v_rec.stage_deadline_at, v_other_id
            )
            ON CONFLICT DO NOTHING
            RETURNING id INTO v_other_inserted_id;

            IF v_other_inserted_id IS NOT NULL THEN
              SELECT COALESCE(p.preferred_locale, 'ar')
              INTO v_other_locale
              FROM public.profiles p
              WHERE p.id = v_other_id;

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
              RETURNING id INTO v_other_notif_id;

              UPDATE public.request_deadline_reminders
              SET notification_id = v_other_notif_id
              WHERE id = v_other_inserted_id;

              v_overdue_notified := v_overdue_notified + 1;
            END IF;
          END IF;
        END;
      END IF;
    ELSE
      -- Case B: Approaching deadline reminder (`now() < stage_deadline_at <= now() + reminder_before_hours`)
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

        UPDATE public.request_deadline_reminders
        SET notification_id = v_notif_id
        WHERE id = v_inserted_id;

        v_reminders_sent := v_reminders_sent + 1;
      END IF;
    END IF;
  END LOOP;

  -- 2. Track unpaused administrative dispute handling SLA targets
  FOR v_dispute_rec IN
    SELECT d.id, d.request_id, d.admin_handling_deadline_at, d.admin_handling_overdue_at
    FROM public.request_disputes d
    WHERE d.status IN ('open', 'under_review')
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

  RETURN jsonb_build_object(
    'executed_at', v_now,
    'batch_limit', v_limit,
    'reminders_sent', v_reminders_sent,
    'overdue_marked', v_overdue_marked,
    'overdue_notified', v_overdue_notified,
    'dispute_sla_overdue', v_dispute_sla_overdue
  );
END;
$$;

REVOKE ALL ON FUNCTION public.process_transaction_deadlines_and_reminders(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.process_transaction_deadlines_and_reminders(integer) TO service_role;

COMMIT;
