-- ============================================================================
-- Migration 062: Prevent Duplicate Active Service Requests (Atomic DB Guard)
-- ============================================================================
-- Prevents a customer from creating a new service request for the same service
-- and provider while an existing non-terminal or disputed request is active:
--   - Active statuses: pending, accepted, in_progress, delivered,
--     revision_requested, OR any request with has_active_dispute = true.
--   - Permits requests for different services normally.
--   - Permits requesting the same service again once prior requests are finally
--     closed (completed, rejected, cancelled with has_active_dispute = false).
--   - Preserves any historical duplicate rows completely untouched (no deletes
--     or automatic updates), while atomically serializing concurrent INSERTs
--     via a 64-bit transaction-scoped advisory lock (`pg_advisory_xact_lock`).
-- ============================================================================

BEGIN;

-- 1. Non-unique supporting partial index for fast active-request checks
--    (safe to build even if legacy duplicate rows already exist).
CREATE INDEX IF NOT EXISTS idx_service_requests_active_customer_provider_service
  ON public.service_requests (customer_id, provider_id, service_id, created_at DESC)
  WHERE status IN (
    'pending',
    'accepted',
    'in_progress',
    'delivered',
    'revision_requested'
  )
  OR has_active_dispute = true;

-- 2. Atomic BEFORE INSERT trigger guard against sequential & concurrent duplicates
CREATE OR REPLACE FUNCTION public.prevent_duplicate_active_service_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_existing_id uuid;
  v_lock_key bigint;
BEGIN
  IF NEW.customer_id IS NULL
     OR NEW.provider_id IS NULL
     OR NEW.service_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Serialize concurrent INSERTs strictly for the same (customer, provider, service) tuple
  v_lock_key := hashtextextended(
    NEW.customer_id::text || ':' || NEW.provider_id::text || ':' || NEW.service_id::text,
    2026120562
  );
  PERFORM pg_advisory_xact_lock(v_lock_key);

  SELECT sr.id
  INTO v_existing_id
  FROM public.service_requests sr
  WHERE sr.customer_id = NEW.customer_id
    AND sr.provider_id = NEW.provider_id
    AND sr.service_id = NEW.service_id
    AND (
      sr.status IN (
        'pending',
        'accepted',
        'in_progress',
        'delivered',
        'revision_requested'
      )
      OR COALESCE(sr.has_active_dispute, false) = true
    )
  ORDER BY sr.created_at DESC
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RAISE EXCEPTION 'DUPLICATE_ACTIVE_REQUEST:%', v_existing_id
      USING ERRCODE = '23505',
            DETAIL = format(
              'An active service request (%s) already exists for customer %s, provider %s, service %s.',
              v_existing_id,
              NEW.customer_id,
              NEW.provider_id,
              NEW.service_id
            );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_duplicate_active_service_request() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_duplicate_active_service_request ON public.service_requests;
CREATE TRIGGER trg_prevent_duplicate_active_service_request
  BEFORE INSERT ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_duplicate_active_service_request();

COMMIT;
