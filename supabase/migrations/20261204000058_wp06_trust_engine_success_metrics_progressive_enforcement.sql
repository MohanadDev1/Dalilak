-- ============================================================================
-- Dalilak Migration 058 — WP06
-- Marketplace Trust Engine, Transaction Success Metrics & Progressive Enforcement
--
-- Strictly additive migration (001..057 untouched).
-- Preserves all WP01..WP05 identity, readiness, payment, delivery, deadline,
-- ephemeral chat retention, dispute, and safety report protections.
-- ============================================================================

-- ============================================================================
-- 1. Granular RBAC Update: Sensitive Trust & Enforcement Permissions
--    (`trust:read`, `trust:manage`, `trust:approve`)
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
-- 2. Versioned Configurable Violation & Progressive Enforcement Policy
-- ============================================================================
INSERT INTO public.platform_settings (key, value, description)
VALUES (
  'trust_enforcement_policy',
  jsonb_build_object(
    'policy_version', 1,
    'min_sample_size', 10,
    'success_rate_window_days', NULL,
    'appeal_window_days', 14,
    'thresholds', jsonb_build_object(
      'normal_max', 9,
      'warning_max', 19,
      'targeted_restriction_max', 39,
      'transaction_restriction_max', 59,
      'temporary_suspension_max', 79,
      'elevated_review_min', 80
    ),
    'restriction_durations_days', jsonb_build_object(
      'targeted_restriction', 7,
      'transaction_restriction', 14,
      'temporary_suspension', 30
    ),
    'violation_catalog', jsonb_build_object(
      'proven_payment_evidence_fraud', jsonb_build_object(
        'severity', 'critical',
        'points', 40,
        'expiration_days', 365,
        'requires_approval', true,
        'appeal_available', true,
        'applicable_restrictions', jsonb_build_array('restrict_new_transactions', 'restrict_new_requests', 'restrict_accept_orders')
      ),
      'proven_delivery_fraud', jsonb_build_object(
        'severity', 'critical',
        'points', 40,
        'expiration_days', 365,
        'requires_approval', true,
        'appeal_available', true,
        'applicable_restrictions', jsonb_build_array('restrict_accept_orders', 'restrict_publish_services')
      ),
      'confirmed_harassment_or_abuse', jsonb_build_object(
        'severity', 'high',
        'points', 25,
        'expiration_days', 180,
        'requires_approval', false,
        'appeal_available', true,
        'applicable_restrictions', jsonb_build_array('restrict_messaging', 'restrict_new_requests')
      ),
      'confirmed_impersonation', jsonb_build_object(
        'severity', 'critical',
        'points', 50,
        'expiration_days', 365,
        'requires_approval', true,
        'appeal_available', true,
        'applicable_restrictions', jsonb_build_array('restrict_new_transactions', 'restrict_publish_services', 'restrict_create_services')
      ),
      'confirmed_transaction_manipulation', jsonb_build_object(
        'severity', 'critical',
        'points', 45,
        'expiration_days', 365,
        'requires_approval', true,
        'appeal_available', true,
        'applicable_restrictions', jsonb_build_array('restrict_new_transactions', 'restrict_accept_orders', 'restrict_new_requests')
      ),
      'repeated_intentional_non_delivery', jsonb_build_object(
        'severity', 'high',
        'points', 25,
        'expiration_days', 180,
        'requires_approval', false,
        'appeal_available', true,
        'applicable_restrictions', jsonb_build_array('restrict_accept_orders', 'restrict_publish_services')
      ),
      'proven_reporting_or_dispute_abuse', jsonb_build_object(
        'severity', 'medium',
        'points', 15,
        'expiration_days', 120,
        'requires_approval', false,
        'appeal_available', true,
        'applicable_restrictions', jsonb_build_array('formal_warning')
      )
    )
  ),
  'WP06 versioned trust metrics, misconduct points catalog, progressive enforcement thresholds, and expiration windows.'
)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.get_trust_enforcement_policy()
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
  WHERE key = 'trust_enforcement_policy';

  RETURN COALESCE(
    v_raw,
    jsonb_build_object(
      'policy_version', 1,
      'min_sample_size', 10,
      'success_rate_window_days', NULL,
      'appeal_window_days', 14,
      'thresholds', jsonb_build_object(
        'normal_max', 9,
        'warning_max', 19,
        'targeted_restriction_max', 39,
        'transaction_restriction_max', 59,
        'temporary_suspension_max', 79,
        'elevated_review_min', 80
      ),
      'restriction_durations_days', jsonb_build_object(
        'targeted_restriction', 7,
        'transaction_restriction', 14,
        'temporary_suspension', 30
      )
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_trust_enforcement_policy() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_trust_enforcement_policy() TO anon, authenticated, service_role;

-- ============================================================================
-- 3. Authoritative Transaction Attribution Flags & Safe Public Metrics Batch RPC
-- ============================================================================
ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS provider_attributable_failure boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS exclude_from_trust_metrics boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_service_requests_provider_trust_metrics
  ON public.service_requests (provider_id, status, completed_at, updated_at)
  WHERE exclude_from_trust_metrics = false;

-- Single indexed batch RPC avoiding N+1 queries on public provider cards & profiles.
-- Returns ONLY safe public aggregates; NEVER exposes allegations, points, or admin notes.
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
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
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
  IF p_provider_ids IS NULL OR array_length(p_provider_ids, 1) IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH target_providers AS (
    SELECT pp.id AS pid, pp.user_id AS puid, COALESCE(pp.identity_verification_status, 'not_submitted') AS id_status
    FROM public.provider_profiles pp
    WHERE pp.id = ANY(p_provider_ids)
  ),
  -- Anti-manipulation: exclude self-orders, unresolved disputes, active/pending orders,
  -- neutral/customer cancellations, pre-acceptance rejections, and flagged duplicate/fraud orders.
  -- Also de-duplicate rapid same-day repeat completions from the exact same customer+service pair.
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

REVOKE ALL ON FUNCTION public.get_public_provider_trust_metrics(uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_provider_trust_metrics(uuid[]) TO anon, authenticated, service_role;

-- ============================================================================
-- 4. Append-Only Proven Violation Ledger (`public.trust_violation_ledger`)
-- ============================================================================
CREATE SEQUENCE IF NOT EXISTS public.trust_violation_code_seq START 100001;

CREATE TABLE IF NOT EXISTS public.trust_violation_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  case_code text NOT NULL UNIQUE,
  subject_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  role_context text NOT NULL,
  entry_kind text NOT NULL DEFAULT 'violation',
  reverses_entry_id uuid NULL REFERENCES public.trust_violation_ledger(id) ON DELETE RESTRICT,
  violation_category text NOT NULL,
  related_dispute_id uuid NULL REFERENCES public.request_disputes(id) ON DELETE SET NULL,
  related_safety_report_id uuid NULL REFERENCES public.safety_reports(id) ON DELETE SET NULL,
  related_request_id uuid NULL REFERENCES public.service_requests(id) ON DELETE SET NULL,
  incident_key text NULL,
  severity text NOT NULL,
  points integer NOT NULL,
  policy_version integer NOT NULL DEFAULT 1,
  evidence_reference text NOT NULL,
  findings_summary text NOT NULL,
  participant_visible_reason text NOT NULL,
  decision_maker_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  approval_status text NOT NULL DEFAULT 'approved',
  approved_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  approved_at timestamptz NULL,
  effective_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  expires_at timestamptz NULL,
  appeal_status text NOT NULL DEFAULT 'none',
  appeal_eligible_until timestamptz NULL,
  appeal_reason text NULL,
  appealed_at timestamptz NULL,
  appeal_reviewer_id uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  appeal_decision_note text NULL,
  appeal_decided_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT chk_trust_ledger_role_context
    CHECK (role_context IN ('customer', 'provider', 'both')),
  CONSTRAINT chk_trust_ledger_entry_kind
    CHECK (entry_kind IN ('violation', 'reversal')),
  CONSTRAINT chk_trust_ledger_reversal_consistency
    CHECK (
      (entry_kind = 'violation' AND reverses_entry_id IS NULL AND points > 0 AND points <= 100)
      OR (entry_kind = 'reversal' AND reverses_entry_id IS NOT NULL AND points < 0 AND points >= -100)
    ),
  CONSTRAINT chk_trust_ledger_category
    CHECK (
      violation_category IN (
        'proven_payment_evidence_fraud',
        'proven_delivery_fraud',
        'confirmed_harassment_or_abuse',
        'confirmed_impersonation',
        'confirmed_transaction_manipulation',
        'repeated_intentional_non_delivery',
        'proven_reporting_or_dispute_abuse'
      )
    ),
  CONSTRAINT chk_trust_ledger_severity
    CHECK (severity IN ('low', 'medium', 'high', 'critical')),
  CONSTRAINT chk_trust_ledger_approval_status
    CHECK (approval_status IN ('approved', 'pending_approval', 'rejected')),
  CONSTRAINT chk_trust_ledger_appeal_status
    CHECK (appeal_status IN ('none', 'pending', 'upheld', 'overturned')),
  CONSTRAINT chk_trust_ledger_no_self_decision
    CHECK (decision_maker_id <> subject_user_id),
  CONSTRAINT chk_trust_ledger_reason_len
    CHECK (char_length(btrim(participant_visible_reason)) BETWEEN 10 AND 2000)
);

-- Prevent duplicate active violation penalties for the exact same incident + user + category
CREATE UNIQUE INDEX IF NOT EXISTS uq_trust_ledger_incident_dedup
  ON public.trust_violation_ledger (subject_user_id, violation_category, incident_key)
  WHERE entry_kind = 'violation' AND incident_key IS NOT NULL AND approval_status <> 'rejected';

-- Prevent double-reversal of the exact same violation entry
CREATE UNIQUE INDEX IF NOT EXISTS uq_trust_ledger_one_reversal_per_entry
  ON public.trust_violation_ledger (reverses_entry_id)
  WHERE entry_kind = 'reversal' AND reverses_entry_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_trust_ledger_subject_active
  ON public.trust_violation_ledger (subject_user_id, approval_status, effective_at DESC);

CREATE OR REPLACE FUNCTION public.assign_trust_violation_code()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.case_code IS NULL OR btrim(NEW.case_code) = '' THEN
    NEW.case_code := CASE WHEN NEW.entry_kind = 'reversal' THEN 'REV-' ELSE 'VIO-' END
      || to_char(timezone('utc', now()), 'YYYY')
      || '-'
      || lpad(nextval('public.trust_violation_code_seq')::text, 6, '0');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_assign_trust_violation_code ON public.trust_violation_ledger;
CREATE TRIGGER trg_assign_trust_violation_code
  BEFORE INSERT ON public.trust_violation_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.assign_trust_violation_code();

-- Enforce STRICT APPEND-ONLY immutability on `trust_violation_ledger`
CREATE OR REPLACE FUNCTION public.guard_trust_violation_ledger_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'LEDGER_IMMUTABLE: Violation ledger entries cannot be deleted. Use an auditable reversal entry.';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF current_setting('app.wp06_rpc_context', true) NOT IN ('approve_violation', 'appeal_violation', 'decide_appeal') THEN
      RAISE EXCEPTION 'LEDGER_IMMUTABLE: Historical violation ledger entries cannot be modified directly.';
    END IF;

    IF NEW.subject_user_id IS DISTINCT FROM OLD.subject_user_id
       OR NEW.entry_kind IS DISTINCT FROM OLD.entry_kind
       OR NEW.reverses_entry_id IS DISTINCT FROM OLD.reverses_entry_id
       OR NEW.violation_category IS DISTINCT FROM OLD.violation_category
       OR NEW.severity IS DISTINCT FROM OLD.severity
       OR NEW.points IS DISTINCT FROM OLD.points
       OR NEW.policy_version IS DISTINCT FROM OLD.policy_version
       OR NEW.evidence_reference IS DISTINCT FROM OLD.evidence_reference
       OR NEW.findings_summary IS DISTINCT FROM OLD.findings_summary
       OR NEW.participant_visible_reason IS DISTINCT FROM OLD.participant_visible_reason
       OR NEW.decision_maker_id IS DISTINCT FROM OLD.decision_maker_id
       OR NEW.effective_at IS DISTINCT FROM OLD.effective_at THEN
      RAISE EXCEPTION 'LEDGER_IMMUTABLE: Core historical violation fields are strictly immutable.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_trust_violation_ledger_immutable ON public.trust_violation_ledger;
CREATE TRIGGER trg_guard_trust_violation_ledger_immutable
  BEFORE UPDATE OR DELETE ON public.trust_violation_ledger
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_trust_violation_ledger_immutable();

ALTER TABLE public.trust_violation_ledger ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.trust_violation_ledger FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.trust_violation_ledger TO authenticated;
GRANT ALL ON TABLE public.trust_violation_ledger TO service_role;

DROP POLICY IF EXISTS "trust_violation_ledger_select_authorized" ON public.trust_violation_ledger;
CREATE POLICY "trust_violation_ledger_select_authorized"
  ON public.trust_violation_ledger
  FOR SELECT
  TO authenticated
  USING (
    public.has_admin_permission('trust:read')
    OR (subject_user_id = auth.uid() AND approval_status = 'approved')
  );

-- ============================================================================
-- 5. User Trust Restrictions Table (`public.user_trust_restrictions`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_trust_restrictions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  restriction_type text NOT NULL,
  role_scope text NOT NULL DEFAULT 'both',
  source text NOT NULL DEFAULT 'progressive_engine',
  source_points_snapshot integer NOT NULL DEFAULT 0,
  reason_visible text NOT NULL,
  internal_reason text NULL,
  is_active boolean NOT NULL DEFAULT true,
  starts_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  expires_at timestamptz NULL,
  lifted_at timestamptz NULL,
  lifted_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  lift_reason text NULL,
  created_by uuid NULL REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT chk_user_trust_restrictions_type
    CHECK (
      restriction_type IN (
        'formal_warning',
        'restrict_new_requests',
        'restrict_accept_orders',
        'restrict_create_services',
        'restrict_publish_services',
        'restrict_new_transactions',
        'restrict_messaging',
        'temporary_suspension',
        'elevated_review_hold'
      )
    ),
  CONSTRAINT chk_user_trust_restrictions_role_scope
    CHECK (role_scope IN ('customer', 'provider', 'both')),
  CONSTRAINT chk_user_trust_restrictions_source
    CHECK (source IN ('progressive_engine', 'manual_admin'))
);

CREATE INDEX IF NOT EXISTS idx_user_trust_restrictions_user_active
  ON public.user_trust_restrictions (user_id, is_active, expires_at);

CREATE INDEX IF NOT EXISTS idx_user_trust_restrictions_expiring
  ON public.user_trust_restrictions (expires_at)
  WHERE is_active = true AND expires_at IS NOT NULL;

ALTER TABLE public.user_trust_restrictions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.user_trust_restrictions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.user_trust_restrictions TO authenticated;
GRANT ALL ON TABLE public.user_trust_restrictions TO service_role;

DROP POLICY IF EXISTS "user_trust_restrictions_select_authorized" ON public.user_trust_restrictions;
CREATE POLICY "user_trust_restrictions_select_authorized"
  ON public.user_trust_restrictions
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.has_admin_permission('trust:read')
  );

-- ============================================================================
-- 6. Extend Notifications Constraint for WP06 Trust Events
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
      'trust_violation_finalized',
      'trust_restriction_started',
      'trust_restriction_expired',
      'trust_appeal_resolved',
      'review_received',
      'verification_updated',
      'system_announcement'
    )
  );

-- ============================================================================
-- 7. Centralized Capability Authorization Evaluator & Database-Level Enforcement
-- ============================================================================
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
  ELSIF v_cap = 'publish_service' THEN
    v_blocking_types := ARRAY['restrict_publish_services', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap = 'initiate_transaction' THEN
    v_blocking_types := ARRAY['restrict_new_transactions', 'restrict_new_requests', 'restrict_accept_orders', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap = 'send_message' THEN
    v_blocking_types := ARRAY['restrict_messaging', 'temporary_suspension'];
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

REVOKE ALL ON FUNCTION public.evaluate_user_trust_capability(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.evaluate_user_trust_capability(uuid, text) TO authenticated, service_role;

-- Database-level guard on `service_requests` INSERT (blocks restricted customers + self-orders)
-- and `pending -> accepted` UPDATE (blocks restricted providers — preserves existing active orders!)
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
    -- Anti-manipulation: block self-orders at DB layer
    IF v_provider_user_id IS NOT NULL AND NEW.customer_id = v_provider_user_id THEN
      RAISE EXCEPTION 'SELF_ORDER_FORBIDDEN: Users cannot submit service requests to their own provider profile.';
    END IF;

    v_eval := public.evaluate_user_trust_capability(NEW.customer_id, 'create_service_request');
    IF COALESCE((v_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
      RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_eval->>'restriction_type', 'restrict_new_requests');
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'pending' AND NEW.status = 'accepted' THEN
    IF v_provider_user_id IS NOT NULL THEN
      v_eval := public.evaluate_user_trust_capability(v_provider_user_id, 'accept_order');
      IF COALESCE((v_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
        RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_eval->>'restriction_type', 'restrict_accept_orders');
      END IF;
    END IF;
  END IF;

  -- Ongoing active obligations (`accepted`, `in_progress`, `delivered`, `revision_requested`)
  -- are intentionally NOT blocked by new-transaction restrictions!
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_trust_restrictions_on_requests ON public.service_requests;
CREATE TRIGGER trg_enforce_trust_restrictions_on_requests
  BEFORE INSERT OR UPDATE OF status ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_trust_restrictions_on_requests();

-- Database-level guard on `services` INSERT (`create_service`) and publishing (`publish_service`)
CREATE OR REPLACE FUNCTION public.enforce_trust_restrictions_on_services()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_provider_user_id uuid;
  v_eval jsonb;
BEGIN
  -- Skip for trusted admin moderation RPCs
  IF public.has_admin_permission('services:manage') THEN
    RETURN NEW;
  END IF;

  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  IF v_provider_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_eval := public.evaluate_user_trust_capability(v_provider_user_id, 'create_service');
    IF COALESCE((v_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
      RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_eval->>'restriction_type', 'restrict_create_services');
    END IF;
  END IF;

  IF (NEW.status = 'published' OR NEW.is_active = true)
     AND (TG_OP = 'INSERT' OR (OLD.status IS DISTINCT FROM 'published' AND COALESCE(OLD.is_active, false) = false)) THEN
    v_eval := public.evaluate_user_trust_capability(v_provider_user_id, 'publish_service');
    IF COALESCE((v_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
      RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_eval->>'restriction_type', 'restrict_publish_services');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_trust_restrictions_on_services ON public.services;
CREATE TRIGGER trg_enforce_trust_restrictions_on_services
  BEFORE INSERT OR UPDATE OF status, is_active ON public.services
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_trust_restrictions_on_services();

-- ============================================================================
-- 8. Progressive Enforcement Engine & Idempotent Reconciliation
-- ============================================================================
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
  v_dominant_role text := 'both';
  v_tier text := 'normal';
  v_desired_type text := NULL;
  v_duration_days integer := NULL;
  v_visible_reason text := NULL;
  v_expired_count integer := 0;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  -- 1. First expire any elapsed point-based temporary restrictions (NEVER touches `manual_admin`!)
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

  -- 2. Sum net active points from approved, non-expired, non-overturned ledger entries
  --    (reversals carry negative points and deduct cleanly!)
  SELECT GREATEST(0, COALESCE(SUM(l.points), 0))::integer
  INTO v_active_points
  FROM public.trust_violation_ledger l
  WHERE l.subject_user_id = p_user_id
    AND l.approval_status = 'approved'
    AND l.appeal_status <> 'overturned'
    AND (l.expires_at IS NULL OR l.expires_at > v_now);

  -- Determine dominant affected role scope from latest active violation
  SELECT COALESCE(l.role_context, 'both')
  INTO v_dominant_role
  FROM public.trust_violation_ledger l
  WHERE l.subject_user_id = p_user_id
    AND l.entry_kind = 'violation'
    AND l.approval_status = 'approved'
    AND l.appeal_status <> 'overturned'
    AND (l.expires_at IS NULL OR l.expires_at > v_now)
  ORDER BY l.effective_at DESC
  LIMIT 1;

  v_dominant_role := COALESCE(v_dominant_role, 'both');

  -- 3. Map active points to configurable progressive enforcement tier
  IF v_active_points <= v_normal_max THEN
    v_tier := 'normal';
    v_desired_type := NULL;
  ELSIF v_active_points <= v_warning_max THEN
    v_tier := 'formal_warning';
    v_desired_type := 'formal_warning';
    v_duration_days := 30;
    v_visible_reason := 'تم تسجيل تنبيه رسمي على حسابك استناداً إلى مخالفة مثبتة وموثّقة وفق سياسة الثقة والأمان.';
  ELSIF v_active_points <= v_targeted_max THEN
    v_tier := 'targeted_restriction';
    v_desired_type := CASE
      WHEN v_dominant_role = 'provider' THEN 'restrict_publish_services'
      ELSE 'restrict_new_requests'
    END;
    v_duration_days := COALESCE((v_durations->>'targeted_restriction')::integer, 7);
    v_visible_reason := 'تم تطبيق تقييد مؤقت موجّه على بعض إجراءات الحساب الجديدة مع الحفاظ الكامل على التزامات الطلبات القائمة.';
  ELSIF v_active_points <= v_tx_max THEN
    v_tier := 'transaction_restriction';
    v_desired_type := 'restrict_new_transactions';
    v_duration_days := COALESCE((v_durations->>'transaction_restriction')::integer, 14);
    v_visible_reason := 'تم تقييد إنشاء أو قبول معاملات جديدة مؤقتاً وفق عتبة النقاط المعتمدة؛ يمكنك متابعة معاملاتك القائمة والرد على النزاعات والطعن.';
  ELSIF v_active_points <= v_susp_max THEN
    v_tier := 'temporary_suspension';
    v_desired_type := 'temporary_suspension';
    v_duration_days := COALESCE((v_durations->>'temporary_suspension')::integer, 30);
    v_visible_reason := 'تم تفعيل تعليق مؤقت على الأنشطة الجديدة استناداً إلى مخالفات مثبتة ومعتمدة. تبقى قنوات الدعم والاستئناف متاحة لحماية حقوق الطلبات القائمة.';
  ELSE
    v_tier := 'elevated_review';
    v_desired_type := 'elevated_review_hold';
    v_duration_days := NULL;
    v_visible_reason := 'تم تجميد الأنشطة الجديدة وإحالة الحساب لمراجعة إدارية عليا إلزامية وفق سياسة المنصة.';
  END IF;

  -- Deactivate obsolete progressive_engine restrictions that no longer match the recalculated tier
  -- (NEVER touches `source = 'manual_admin'` restrictions!)
  UPDATE public.user_trust_restrictions
  SET
    is_active = false,
    lifted_at = v_now,
    lift_reason = 'recalculated_points_changed'
  WHERE user_id = p_user_id
    AND source = 'progressive_engine'
    AND is_active = true
    AND (v_desired_type IS NULL OR restriction_type <> v_desired_type);

  IF v_desired_type IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.user_trust_restrictions r
    WHERE r.user_id = p_user_id
      AND r.source = 'progressive_engine'
      AND r.is_active = true
      AND r.restriction_type = v_desired_type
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
      v_desired_type,
      v_dominant_role,
      'progressive_engine',
      v_active_points,
      v_visible_reason,
      true,
      v_now,
      CASE WHEN v_duration_days IS NOT NULL THEN v_now + make_interval(days => v_duration_days) ELSE NULL END
    );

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
    'active_restriction_type', v_desired_type
  );
END;
$$;

REVOKE ALL ON FUNCTION public.recalculate_user_trust_enforcement(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.recalculate_user_trust_enforcement(uuid) TO service_role;

-- Scheduled idempotent Cron RPC to expire elapsed temporary restrictions & expired points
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
      SELECT l.subject_user_id AS uid
      FROM public.trust_violation_ledger l
      WHERE l.approval_status = 'approved'
        AND l.expires_at IS NOT NULL
        AND l.expires_at <= v_now
        AND EXISTS (
          SELECT 1
          FROM public.user_trust_restrictions r2
          WHERE r2.user_id = l.subject_user_id
            AND r2.source = 'progressive_engine'
            AND r2.is_active = true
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

REVOKE ALL ON FUNCTION public.reconcile_expired_trust_enforcements(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_expired_trust_enforcements(integer) TO service_role;

-- ============================================================================
-- 9. Administrative Violation, Approval, Reversal & Appeal RPCs
-- ============================================================================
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

  -- Prevent non-super-admin from penalizing an active admin/super_admin (escalation guard)
  IF NOT public.is_super_admin() AND EXISTS (
    SELECT 1 FROM public.admin_roles ar WHERE ar.user_id = p_subject_user_id AND ar.is_active = true
  ) THEN
    RAISE EXCEPTION 'ESCALATION_FORBIDDEN: Only a super administrator may enforce trust actions against another administrator.';
  END IF;

  -- Require resolved dispute/report OR explicit documented evidence reference (never raw unproven report!)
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

  IF v_requires_approval AND NOT public.has_admin_permission('trust:approve') THEN
    v_approval_status := 'pending_approval';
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

  INSERT INTO public.admin_activity_logs (admin_id, action, entity_type, entity_id, details)
  VALUES (
    v_admin_id,
    'record_trust_violation',
    'trust_violation_ledger',
    v_entry_id,
    jsonb_build_object(
      'case_code', v_case_code,
      'subject_user_id', p_subject_user_id,
      'violation_category', v_cat,
      'points', v_points,
      'approval_status', v_approval_status
    )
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

REVOKE ALL ON FUNCTION public.admin_record_trust_violation(uuid, text, text, text, text, text, uuid, uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_record_trust_violation(uuid, text, text, text, text, text, uuid, uuid, uuid, text) TO authenticated;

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

  PERFORM set_config('app.wp06_rpc_context', 'approve_violation', true);

  UPDATE public.trust_violation_ledger
  SET approval_status = v_dec, approved_by = v_admin_id, approved_at = v_now
  WHERE id = v_entry.id;

  INSERT INTO public.admin_activity_logs (admin_id, action, entity_type, entity_id, details)
  VALUES (
    v_admin_id,
    'approve_trust_violation',
    'trust_violation_ledger',
    v_entry.id,
    jsonb_build_object('case_code', v_entry.case_code, 'decision', v_dec, 'reason', left(btrim(p_reason), 500))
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

REVOKE ALL ON FUNCTION public.admin_approve_trust_violation(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_approve_trust_violation(uuid, text, text) TO authenticated;

-- Append-only reversal (never deletes or edits historical points!)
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
    approved_at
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
    timezone('utc', now())
  ) RETURNING id, case_code INTO v_rev_id, v_rev_code;

  v_recalc := public.recalculate_user_trust_enforcement(v_orig.subject_user_id);

  INSERT INTO public.admin_activity_logs (admin_id, action, entity_type, entity_id, details)
  VALUES (
    v_admin_id,
    'reverse_trust_violation',
    'trust_violation_ledger',
    v_rev_id,
    jsonb_build_object('reversal_code', v_rev_code, 'original_entry_id', v_orig.id, 'points_restored', v_orig.points)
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

REVOKE ALL ON FUNCTION public.admin_reverse_trust_violation(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reverse_trust_violation(uuid, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.request_trust_violation_appeal(
  p_entry_id uuid,
  p_appeal_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_reason text := NULLIF(btrim(COALESCE(p_appeal_reason, '')), '');
  v_entry public.trust_violation_ledger%ROWTYPE;
  v_now timestamptz := timezone('utc', now());
BEGIN
  -- Note: even a restricted or temporarily suspended user may submit an eligible appeal!
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sign-in required.';
  END IF;

  IF v_reason IS NULL OR char_length(v_reason) < 15 OR char_length(v_reason) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Appeal reason (15..2000 chars) is required.';
  END IF;

  SELECT * INTO v_entry FROM public.trust_violation_ledger WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND OR v_entry.subject_user_id <> v_uid OR v_entry.entry_kind <> 'violation' OR v_entry.approval_status <> 'approved' THEN
    RAISE EXCEPTION 'FORBIDDEN: Violation record is not eligible for appeal by this user.';
  END IF;

  IF v_entry.appeal_status <> 'none' THEN
    RAISE EXCEPTION 'APPEAL_ALREADY_SUBMITTED: An appeal has already been recorded for this violation.';
  END IF;

  IF v_entry.appeal_eligible_until IS NULL OR v_now > v_entry.appeal_eligible_until THEN
    RAISE EXCEPTION 'APPEAL_WINDOW_EXPIRED: The appeal window for this violation has closed.';
  END IF;

  PERFORM set_config('app.wp06_rpc_context', 'appeal_violation', true);

  UPDATE public.trust_violation_ledger
  SET appeal_status = 'pending', appeal_reason = v_reason, appealed_at = v_now
  WHERE id = v_entry.id;

  RETURN jsonb_build_object('ok', true, 'entry_id', v_entry.id, 'appeal_status', 'pending');
END;
$$;

REVOKE ALL ON FUNCTION public.request_trust_violation_appeal(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_trust_violation_appeal(uuid, text) TO authenticated;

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
      WHERE p.id <> v_admin_id AND p.id <> v_entry.subject_user_id
        AND p.is_active = true AND p.account_status = 'active'
        AND (ar.role = 'super_admin' OR (ar.id IS NULL AND p.role = 'admin') OR 'trust:approve' = ANY(COALESCE(ar.permissions, ARRAY[]::text[])))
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
      participant_visible_reason, decision_maker_id, approval_status, approved_by, approved_at
    ) VALUES (
      v_entry.subject_user_id, v_entry.role_context, 'reversal', v_entry.id,
      v_entry.violation_category, v_entry.related_dispute_id, v_entry.related_safety_report_id, v_entry.related_request_id,
      v_entry.severity, -1 * v_entry.points, v_entry.policy_version,
      'appeal_overturned:' || v_entry.case_code, left(v_note, 2000), left(v_note, 2000),
      v_admin_id, 'approved', v_admin_id, v_now
    ) ON CONFLICT DO NOTHING;

    v_recalc := public.recalculate_user_trust_enforcement(v_entry.subject_user_id);
  END IF;

  INSERT INTO public.admin_activity_logs (admin_id, action, entity_type, entity_id, details)
  VALUES (
    v_admin_id,
    'decide_trust_appeal',
    'trust_violation_ledger',
    v_entry.id,
    jsonb_build_object('case_code', v_entry.case_code, 'appeal_decision', v_dec)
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

REVOKE ALL ON FUNCTION public.admin_decide_trust_appeal(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_decide_trust_appeal(uuid, text, text) TO authenticated;

-- ============================================================================
-- 10. User-Facing Trust Center & Admin Trust Console Read RPCs
-- ============================================================================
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
    FROM public.get_public_provider_trust_metrics(ARRAY[v_provider_id]) m;
  END IF;

  SELECT GREATEST(0, COALESCE(SUM(points), 0))::integer INTO v_active_points
  FROM public.trust_violation_ledger
  WHERE subject_user_id = v_uid
    AND approval_status = 'approved'
    AND appeal_status <> 'overturned'
    AND (expires_at IS NULL OR expires_at > v_now);

  -- Strictly exposes ONLY approved violations & reversals with participant-visible reasons (never internal findings!)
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

REVOKE ALL ON FUNCTION public.get_my_trust_center() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_trust_center() TO authenticated;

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
      v_search IS NULL
      OR l.case_code ILIKE '%' || v_search || '%'
      OR COALESCE(sp.full_name, '') ILIKE '%' || v_search || '%'
      OR l.violation_category ILIKE '%' || v_search || '%'
    );

  SELECT COALESCE(jsonb_agg(row_json ORDER BY row_rank ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      row_number() OVER (ORDER BY l.created_at DESC) AS row_rank,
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
        v_search IS NULL
        OR l.case_code ILIKE '%' || v_search || '%'
        OR COALESCE(sp.full_name, '') ILIKE '%' || v_search || '%'
        OR l.violation_category ILIKE '%' || v_search || '%'
      )
    LIMIT v_size OFFSET v_offset
  ) sub;

  RETURN jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_trust_ledger(text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_trust_ledger(text, text, integer, integer) TO authenticated;

-- Protect `provider_attributable_failure` & `exclude_from_trust_metrics` from direct client tampering
CREATE OR REPLACE FUNCTION public.guard_service_request_trust_metric_flags()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF (NEW.provider_attributable_failure IS DISTINCT FROM OLD.provider_attributable_failure
      OR NEW.exclude_from_trust_metrics IS DISTINCT FROM OLD.exclude_from_trust_metrics)
     AND auth.role() <> 'service_role'
     AND NOT public.has_admin_permission('trust:manage')
     AND NOT public.has_admin_permission('disputes:resolve') THEN
    RAISE EXCEPTION 'FORBIDDEN: Transaction trust metric attribution flags cannot be modified directly.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_guard_service_request_trust_metric_flags ON public.service_requests;
CREATE TRIGGER trg_guard_service_request_trust_metric_flags
  BEFORE UPDATE OF provider_attributable_failure, exclude_from_trust_metrics
  ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_service_request_trust_metric_flags();

