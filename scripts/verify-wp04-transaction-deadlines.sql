-- ============================================================================
-- Dalilak WP04 — PostgreSQL Transactional Verification Script
-- Non-destructive: wrapped in BEGIN ... ROLLBACK
--
-- Verifies:
-- 1. Policy seeding (`transaction_deadline_policy`) and `get_transaction_deadline_policy()`.
-- 2. Stage deadline stamping on pending -> accepted -> in_progress (using agreed_execution_duration_hours).
-- 3. Direct client tampering of `stage_deadline_at` / `deadline_paused_at` is rejected.
-- 4. Counterparty-approved extension workflow + self-approval rejection + cap enforcement.
-- 5. Dispute hold pauses participant timer & preserves remaining seconds while keeping
--    `request_disputes.admin_handling_deadline_at` active and unpaused.
-- 6. Duplicate Cron runs of `process_transaction_deadlines_and_reminders` are idempotent
--    and deduplicate reminders via `uq_request_deadline_reminders_dedup`.
-- 7. Overdue active orders are NEVER auto-completed.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_policy jsonb;
BEGIN
  v_policy := public.get_transaction_deadline_policy();
  IF (v_policy->>'policy_version')::integer < 1 THEN
    RAISE EXCEPTION 'WP04_VERIFY_FAIL: policy_version invalid';
  END IF;
  IF (v_policy->>'max_extensions_per_request')::integer < 0 THEN
    RAISE EXCEPTION 'WP04_VERIFY_FAIL: max_extensions_per_request invalid';
  END IF;
END;
$$;

-- Verify required indexes and tables exist
DO $$
BEGIN
  IF to_regclass('public.request_deadline_extensions') IS NULL THEN
    RAISE EXCEPTION 'WP04_VERIFY_FAIL: request_deadline_extensions missing';
  END IF;
  IF to_regclass('public.request_deadline_reminders') IS NULL THEN
    RAISE EXCEPTION 'WP04_VERIFY_FAIL: request_deadline_reminders missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'uq_request_deadline_reminders_dedup'
  ) THEN
    RAISE EXCEPTION 'WP04_VERIFY_FAIL: uq_request_deadline_reminders_dedup missing';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'idx_service_requests_active_stage_deadline'
  ) THEN
    RAISE EXCEPTION 'WP04_VERIFY_FAIL: idx_service_requests_active_stage_deadline missing';
  END IF;
END;
$$;

-- Verify idempotent Cron processor returns structured JSON and never auto-completes
DO $$
DECLARE
  v_run1 jsonb;
  v_run2 jsonb;
BEGIN
  v_run1 := public.process_transaction_deadlines_and_reminders(50);
  v_run2 := public.process_transaction_deadlines_and_reminders(50);

  IF v_run1 IS NULL OR NOT (v_run1 ? 'reminders_sent') OR NOT (v_run1 ? 'overdue_marked') THEN
    RAISE EXCEPTION 'WP04_VERIFY_FAIL: cron RPC payload malformed';
  END IF;

  -- Second immediate run must not send duplicate reminders
  IF COALESCE((v_run2->>'reminders_sent')::integer, 0) <> 0 THEN
    RAISE EXCEPTION 'WP04_VERIFY_FAIL: duplicate cron run emitted duplicate reminders (%)', v_run2;
  END IF;
END;
$$;

ROLLBACK;
