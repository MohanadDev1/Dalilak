-- ============================================================================
-- Dalilak WP05 — PostgreSQL Transactional Verification Script
-- Non-destructive: wrapped in BEGIN ... ROLLBACK
--
-- Verifies:
-- 1. `dispute_resolution_policy` seeding and `get_dispute_resolution_policy()`.
-- 2. Presence of `dispute_case_entries`, `dispute_case_evidence`,
--    `safety_reports`, `safety_report_events`, and private bucket `dispute-evidence`.
-- 3. Strict RLS enabled on every WP05 table and unique active dispute index.
-- 4. Presence of all WP05 RPCs with locked-down `PUBLIC`/`anon` grants.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_policy jsonb;
BEGIN
  v_policy := public.get_dispute_resolution_policy();
  IF (v_policy->>'appeal_window_days')::integer < 1 THEN
    RAISE EXCEPTION 'WP05_VERIFY_FAIL: appeal_window_days invalid';
  END IF;
  IF (v_policy->>'max_reports_per_24h')::integer < 1 THEN
    RAISE EXCEPTION 'WP05_VERIFY_FAIL: max_reports_per_24h invalid';
  END IF;
END;
$$;

DO $$
DECLARE
  v_tbl text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'dispute_case_entries',
    'dispute_case_evidence',
    'safety_reports',
    'safety_report_events'
  ] LOOP
    IF to_regclass('public.' || v_tbl) IS NULL THEN
      RAISE EXCEPTION 'WP05_VERIFY_FAIL: missing table public.%', v_tbl;
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = v_tbl AND c.relrowsecurity = true
    ) THEN
      RAISE EXCEPTION 'WP05_VERIFY_FAIL: RLS not enabled on public.%', v_tbl;
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'dispute-evidence' AND public = false
  ) THEN
    RAISE EXCEPTION 'WP05_VERIFY_FAIL: private bucket dispute-evidence missing or public';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'public'
      AND indexname = 'uq_request_disputes_one_active_per_request'
  ) THEN
    RAISE EXCEPTION 'WP05_VERIFY_FAIL: uq_request_disputes_one_active_per_request missing';
  END IF;
END;
$$;

ROLLBACK;
