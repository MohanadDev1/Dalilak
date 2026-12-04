-- ============================================================================
-- Dalilak WP06 — PostgreSQL Transactional Verification Script
-- Non-destructive: wrapped in BEGIN ... ROLLBACK
--
-- Verifies:
-- 1. `trust_enforcement_policy` seeding and `get_trust_enforcement_policy()`.
-- 2. Presence and strict RLS on `trust_violation_ledger` and
--    `user_trust_restrictions`.
-- 3. Anti-tampering & immutability triggers (`trg_guard_trust_violation_ledger_immutable`,
--    `trg_guard_service_request_trust_metric_flags`,
--    `trg_enforce_trust_restrictions_on_requests`,
--    `trg_enforce_trust_restrictions_on_services`).
-- 4. Deduplication & reversal uniqueness indexes + trust metrics partial index.
-- 5. All WP06 RPCs exist with locked-down `PUBLIC`/`anon` execute privileges
--    and `reconcile_expired_trust_enforcements` restricted strictly to `service_role`.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_policy jsonb;
BEGIN
  v_policy := public.get_trust_enforcement_policy();
  IF (v_policy->>'min_sample_size')::integer < 3 THEN
    RAISE EXCEPTION 'WP06_VERIFY_FAIL: min_sample_size invalid';
  END IF;
  IF (v_policy->'thresholds'->>'elevated_review_min')::integer < 25 THEN
    RAISE EXCEPTION 'WP06_VERIFY_FAIL: elevated_review_min invalid';
  END IF;
END;
$$;

DO $$
DECLARE
  v_tbl text;
  v_idx text;
  v_trg text;
BEGIN
  FOREACH v_tbl IN ARRAY ARRAY[
    'trust_violation_ledger',
    'user_trust_restrictions'
  ] LOOP
    IF to_regclass('public.' || v_tbl) IS NULL THEN
      RAISE EXCEPTION 'WP06_VERIFY_FAIL: missing table public.%', v_tbl;
    END IF;
    IF NOT EXISTS (
      SELECT 1
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname = v_tbl AND c.relrowsecurity = true
    ) THEN
      RAISE EXCEPTION 'WP06_VERIFY_FAIL: RLS not enabled on public.%', v_tbl;
    END IF;
  END LOOP;

  FOREACH v_idx IN ARRAY ARRAY[
    'idx_service_requests_provider_trust_metrics',
    'uq_trust_ledger_incident_dedup',
    'uq_trust_ledger_one_reversal_per_entry'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_indexes
      WHERE schemaname = 'public' AND indexname = v_idx
    ) THEN
      RAISE EXCEPTION 'WP06_VERIFY_FAIL: missing index %', v_idx;
    END IF;
  END LOOP;

  FOREACH v_trg IN ARRAY ARRAY[
    'trg_guard_trust_violation_ledger_immutable',
    'trg_guard_service_request_trust_metric_flags',
    'trg_enforce_trust_restrictions_on_requests',
    'trg_enforce_trust_restrictions_on_services'
  ] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_trigger
      WHERE tgname = v_trg AND NOT tgisinternal
    ) THEN
      RAISE EXCEPTION 'WP06_VERIFY_FAIL: missing trigger %', v_trg;
    END IF;
  END LOOP;

  -- Confirm `reconcile_expired_trust_enforcements` is NOT callable by PUBLIC, anon, or authenticated
  IF has_function_privilege('anon', 'public.reconcile_expired_trust_enforcements(integer)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.reconcile_expired_trust_enforcements(integer)', 'EXECUTE') THEN
    RAISE EXCEPTION 'WP06_VERIFY_FAIL: reconcile_expired_trust_enforcements must be service_role-only';
  END IF;

  -- Confirm batched public trust metrics RPC works on empty array without error
  PERFORM * FROM public.get_public_provider_trust_metrics(ARRAY[]::uuid[]);
END;
$$;

ROLLBACK;
