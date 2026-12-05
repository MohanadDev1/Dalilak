-- =============================================================================
-- Migration 063: Atomic Prevention of Duplicate Pending Payment Receipts
-- =============================================================================
-- Purpose:
--   Prevent duplicate `pending_review` payment receipt submissions for the same
--   service request — including concurrent UI clicks, parallel Server Actions,
--   and direct API/PostgREST inserts — while preserving:
--     1. Historical/legacy receipt rows (zero deletes or automatic modifications).
--     2. Replacement receipt uploads after a previous receipt is `rejected`.
--     3. Legitimate subsequent installment uploads once a prior receipt is
--        `confirmed` and an outstanding agreed balance (`remaining_amount > 0`)
--        still exists.
--     4. Full-settlement protection: blocks redundant receipts once the agreed
--        financial obligation is already 100% confirmed.
--
-- Mechanism:
--   - Supporting non-unique partial index on `(request_id, created_at DESC)`
--     WHERE `status = 'pending_review'` (safe to deploy even if legacy data
--     contains historical duplicates).
--   - Dedicated `BEFORE INSERT` trigger `trg_z_prevent_duplicate_pending_payment_receipt`
--     acquiring a transaction-scoped 64-bit advisory lock per `request_id`
--     before checking for an existing `pending_review` receipt or fully settled
--     agreed balance.
-- =============================================================================

-- 1. Supporting partial index for fast O(log N) lookup of active pending receipts
CREATE INDEX IF NOT EXISTS idx_payment_receipts_pending_review_by_request
  ON public.payment_receipts (request_id, created_at DESC)
  WHERE status = 'pending_review';

-- 2. Atomic BEFORE INSERT guard function (race-safe via transaction advisory lock)
CREATE OR REPLACE FUNCTION public.prevent_duplicate_pending_payment_receipt()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_existing_pending_id uuid;
  v_req record;
  v_gate jsonb;
  v_remaining_text text;
BEGIN
  -- Only serialize and guard newly submitted pending receipts
  IF NEW.status IS DISTINCT FROM 'pending_review' THEN
    RETURN NEW;
  END IF;

  -- Serialize concurrent receipt inserts for the exact same order atomically
  PERFORM pg_advisory_xact_lock(
    hashtextextended('dalilak_pending_receipt:' || NEW.request_id::text, 2026120563)
  );

  -- Block duplicate pending receipt while a previous receipt is still awaiting provider confirmation
  SELECT pr.id
  INTO v_existing_pending_id
  FROM public.payment_receipts pr
  WHERE pr.request_id = NEW.request_id
    AND pr.status = 'pending_review'
  ORDER BY pr.created_at DESC, pr.id DESC
  LIMIT 1;

  IF v_existing_pending_id IS NOT NULL THEN
    RAISE EXCEPTION 'DUPLICATE_PENDING_RECEIPT:%', v_existing_pending_id
      USING ERRCODE = '23505',
            HINT = 'Wait for the provider to confirm or reject the current pending payment receipt before submitting another one.';
  END IF;

  -- Also enforce full-settlement protection unconditionally (covers direct API and server paths)
  SELECT sr.id, sr.agreement_status, sr.agreement_is_free
  INTO v_req
  FROM public.service_requests sr
  WHERE sr.id = NEW.request_id;

  IF FOUND AND v_req.agreement_status = 'approved' THEN
    IF v_req.agreement_is_free = true THEN
      RAISE EXCEPTION 'FREE_SERVICE_NO_RECEIPT: Transfer receipts are not applicable to free services.'
        USING ERRCODE = '23514';
    END IF;

    v_gate := public.compute_request_payment_gate(NEW.request_id);
    v_remaining_text := v_gate->>'remaining_amount';
    IF v_remaining_text IS NOT NULL AND v_remaining_text::numeric <= 0 THEN
      RAISE EXCEPTION 'PAYMENT_ALREADY_SATISFIED: The agreed transaction amount has already been fully confirmed.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_duplicate_pending_payment_receipt()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_z_prevent_duplicate_pending_payment_receipt
  ON public.payment_receipts;

CREATE TRIGGER trg_z_prevent_duplicate_pending_payment_receipt
  BEFORE INSERT ON public.payment_receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_duplicate_pending_payment_receipt();
