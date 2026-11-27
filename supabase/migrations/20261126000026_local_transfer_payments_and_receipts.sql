-- ============================================================================
-- Migration: 20261126000026_local_transfer_payments_and_receipts.sql
-- Purpose:   Implement Local Bank/Remittance Payment Coordination & Receipt
--            Verification for the Yemeni Market (TASK T-050):
--            1. `public.provider_payment_methods`: Provider-configured local
--               receiving accounts (Al-Kuraimi, Yemeni banks, exchange firms,
--               local transfer networks) — visible ONLY to the owning provider,
--               staff, or customers holding an accepted/active/completed request
--               with that provider.
--            2. Extend `public.service_requests` with decoupled payment coordination
--               fields (`agreed_amount`, `agreed_currency`, `payment_timing`,
--               `payment_terms_note`) guarded so customers cannot alter them and
--               payment status never mutates service execution status.
--            3. `public.payment_receipts`: Customer-uploaded transfer proofs
--               (supports multiple installments per request; immutable once
--               confirmed or rejected; provider-only confirmation/rejection).
--            4. `public.payment_receipt_audit_logs`: Append-only immutable audit
--               trail recording who uploaded, who reviewed, when, and decision.
--            5. Extend `public.notifications` types and triggers for receipt
--               upload, confirmation, and rejection events.
--            6. Enforce completed-service-only review eligibility (T-050 / T-051).
--            7. Private `payment-receipts` Supabase Storage bucket (public = false,
--               5 MB limit, JPEG/PNG/WebP/PDF) with strict participant/admin RLS.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 0. Ensure `public.is_account_active(uuid)` Helper Exists
-- ============================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
      AND p.proname = 'is_account_active'
  ) THEN
    EXECUTE $fn$
      CREATE FUNCTION public.is_account_active(check_user_id uuid)
      RETURNS boolean
      LANGUAGE sql
      STABLE
      SECURITY DEFINER
      SET search_path = public
      AS $body$
        SELECT EXISTS (
          SELECT 1
          FROM public.profiles p
          WHERE p.id = check_user_id
            AND p.is_active = true
        );
      $body$;
    $fn$;
    REVOKE ALL ON FUNCTION public.is_account_active(uuid) FROM PUBLIC, anon;
    GRANT EXECUTE ON FUNCTION public.is_account_active(uuid) TO authenticated;
  END IF;
END
$$;

-- ============================================================================
-- 1. Provider Local Receiving Payment Methods (`public.provider_payment_methods`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.provider_payment_methods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL,
  method_type text NOT NULL,
  provider_name text NOT NULL,
  beneficiary_name text NOT NULL,
  account_identifier text NOT NULL,
  account_label text NULL,
  currency_code text NOT NULL DEFAULT 'YER',
  instructions text NULL,
  is_active boolean NOT NULL DEFAULT true,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_provider_payment_methods_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT chk_provider_payment_methods_type
    CHECK (method_type IN ('kuraimi', 'yemeni_bank', 'exchange_company', 'local_network')),
  CONSTRAINT chk_provider_payment_methods_provider_name_len
    CHECK (char_length(btrim(provider_name)) BETWEEN 2 AND 160),
  CONSTRAINT chk_provider_payment_methods_beneficiary_len
    CHECK (char_length(btrim(beneficiary_name)) BETWEEN 2 AND 160),
  CONSTRAINT chk_provider_payment_methods_identifier_len
    CHECK (char_length(btrim(account_identifier)) BETWEEN 2 AND 120),
  CONSTRAINT chk_provider_payment_methods_label_len
    CHECK (account_label IS NULL OR char_length(btrim(account_label)) <= 80),
  CONSTRAINT chk_provider_payment_methods_currency
    CHECK (currency_code IN ('YER', 'SAR', 'USD')),
  CONSTRAINT chk_provider_payment_methods_instructions_len
    CHECK (instructions IS NULL OR char_length(btrim(instructions)) <= 500)
);

COMMENT ON TABLE public.provider_payment_methods IS
  'Local Yemeni bank, exchange company, and transfer network receiving details configured by providers. Never publicly visible.';

CREATE INDEX IF NOT EXISTS idx_provider_payment_methods_provider_id
  ON public.provider_payment_methods (provider_id);

CREATE INDEX IF NOT EXISTS idx_provider_payment_methods_provider_active
  ON public.provider_payment_methods (provider_id, is_active, sort_order ASC, created_at ASC);

DROP TRIGGER IF EXISTS trg_provider_payment_methods_updated_at ON public.provider_payment_methods;
CREATE TRIGGER trg_provider_payment_methods_updated_at
  BEFORE UPDATE ON public.provider_payment_methods
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

ALTER TABLE public.provider_payment_methods ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.provider_payment_methods TO authenticated;

-- SELECT: Strictly restricted to:
--   (a) The owning provider,
--   (b) Platform staff/admins, OR
--   (c) Authenticated customers who have an accepted, in_progress, or completed
--       service request with this provider (only active methods).
DROP POLICY IF EXISTS "provider_payment_methods_select_authorized" ON public.provider_payment_methods;
CREATE POLICY "provider_payment_methods_select_authorized"
  ON public.provider_payment_methods
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = provider_payment_methods.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_admin()
    OR public.is_moderator_or_admin()
    OR (
      provider_payment_methods.is_active = true
      AND EXISTS (
        SELECT 1
        FROM public.service_requests sr
        WHERE sr.provider_id = provider_payment_methods.provider_id
          AND sr.customer_id = (select auth.uid())
          AND sr.status IN ('accepted', 'in_progress', 'completed')
      )
    )
  );

DROP POLICY IF EXISTS "provider_payment_methods_insert_owner" ON public.provider_payment_methods;
CREATE POLICY "provider_payment_methods_insert_owner"
  ON public.provider_payment_methods
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_account_active((select auth.uid()))
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = provider_payment_methods.provider_id
        AND pp.user_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "provider_payment_methods_update_owner" ON public.provider_payment_methods;
CREATE POLICY "provider_payment_methods_update_owner"
  ON public.provider_payment_methods
  FOR UPDATE
  TO authenticated
  USING (
    public.is_account_active((select auth.uid()))
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = provider_payment_methods.provider_id
        AND pp.user_id = (select auth.uid())
    )
  )
  WITH CHECK (
    public.is_account_active((select auth.uid()))
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = provider_payment_methods.provider_id
        AND pp.user_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "provider_payment_methods_delete_owner_or_admin" ON public.provider_payment_methods;
CREATE POLICY "provider_payment_methods_delete_owner_or_admin"
  ON public.provider_payment_methods
  FOR DELETE
  TO authenticated
  USING (
    (
      public.is_account_active((select auth.uid()))
      AND EXISTS (
        SELECT 1
        FROM public.provider_profiles pp
        WHERE pp.id = provider_payment_methods.provider_id
          AND pp.user_id = (select auth.uid())
      )
    )
    OR public.is_admin()
  );

-- ============================================================================
-- 2. Extend `public.service_requests` with Decoupled Payment Agreement Fields
-- ============================================================================
ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS agreed_amount numeric(12, 2) NULL,
  ADD COLUMN IF NOT EXISTS agreed_currency text NOT NULL DEFAULT 'YER',
  ADD COLUMN IF NOT EXISTS payment_timing text NOT NULL DEFAULT 'agreed_with_provider',
  ADD COLUMN IF NOT EXISTS payment_terms_note text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_service_requests_agreed_amount'
      AND conrelid = 'public.service_requests'::regclass
  ) THEN
    ALTER TABLE public.service_requests
      ADD CONSTRAINT chk_service_requests_agreed_amount
      CHECK (agreed_amount IS NULL OR (agreed_amount > 0 AND agreed_amount <= 999999999));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_service_requests_agreed_currency'
      AND conrelid = 'public.service_requests'::regclass
  ) THEN
    ALTER TABLE public.service_requests
      ADD CONSTRAINT chk_service_requests_agreed_currency
      CHECK (agreed_currency IN ('YER', 'SAR', 'USD'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_service_requests_payment_timing'
      AND conrelid = 'public.service_requests'::regclass
  ) THEN
    ALTER TABLE public.service_requests
      ADD CONSTRAINT chk_service_requests_payment_timing
      CHECK (
        payment_timing IN (
          'agreed_with_provider',
          'upfront_full',
          'partial_deposit',
          'upon_completion',
          'not_required_yet'
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_service_requests_payment_terms_note_len'
      AND conrelid = 'public.service_requests'::regclass
  ) THEN
    ALTER TABLE public.service_requests
      ADD CONSTRAINT chk_service_requests_payment_terms_note_len
      CHECK (payment_terms_note IS NULL OR char_length(btrim(payment_terms_note)) <= 600);
  END IF;
END
$$;

-- Guard immutable columns & ensure only assigned provider (or admin) can update payment agreement terms
CREATE OR REPLACE FUNCTION public.protect_service_request_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_is_provider boolean := false;
BEGIN
  -- Core linkage columns are strictly immutable after creation
  IF NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.service_id IS DISTINCT FROM OLD.service_id THEN
    RAISE EXCEPTION 'Immutable service request ownership columns cannot be modified.';
  END IF;

  IF v_uid IS NOT NULL AND NOT public.is_admin() AND NOT public.is_moderator_or_admin() THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = OLD.provider_id
        AND pp.user_id = v_uid
    ) INTO v_is_provider;

    -- Request description, delivery_type, and location cannot be altered after submission
    IF NEW.description IS DISTINCT FROM OLD.description
       OR NEW.delivery_type IS DISTINCT FROM OLD.delivery_type
       OR NEW.location IS DISTINCT FROM OLD.location THEN
      RAISE EXCEPTION 'Request requirements cannot be modified after submission.';
    END IF;

    -- Payment agreement terms may ONLY be set/updated by the assigned provider
    IF NEW.agreed_amount IS DISTINCT FROM OLD.agreed_amount
       OR NEW.agreed_currency IS DISTINCT FROM OLD.agreed_currency
       OR NEW.payment_timing IS DISTINCT FROM OLD.payment_timing
       OR NEW.payment_terms_note IS DISTINCT FROM OLD.payment_terms_note THEN
      IF NOT v_is_provider THEN
        RAISE EXCEPTION 'Only the assigned service provider may set or update payment terms.';
      END IF;
      IF NEW.status NOT IN ('accepted', 'in_progress', 'completed') THEN
        RAISE EXCEPTION 'Payment terms can only be configured on accepted or active requests.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_service_request_columns() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_protect_service_request_columns ON public.service_requests;
CREATE TRIGGER trg_protect_service_request_columns
  BEFORE UPDATE ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_service_request_columns();

-- ============================================================================
-- 3. Customer Transfer Receipts (`public.payment_receipts`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.payment_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  payment_method_id uuid NULL,
  uploaded_by uuid NOT NULL,
  transferred_amount numeric(12, 2) NOT NULL,
  currency_code text NOT NULL DEFAULT 'YER',
  transfer_channel_name text NOT NULL,
  transfer_reference text NULL,
  transfer_date date NOT NULL,
  sender_name text NOT NULL,
  customer_note text NULL,
  receipt_storage_path text NOT NULL,
  receipt_file_name text NOT NULL,
  receipt_mime_type text NOT NULL,
  receipt_file_size integer NOT NULL,
  status text NOT NULL DEFAULT 'pending_review',
  reviewed_by uuid NULL,
  reviewed_at timestamptz NULL,
  rejection_reason text NULL,
  provider_review_note text NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_payment_receipts_request
    FOREIGN KEY (request_id)
    REFERENCES public.service_requests (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_payment_receipts_customer
    FOREIGN KEY (customer_id)
    REFERENCES public.profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_payment_receipts_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_payment_receipts_payment_method
    FOREIGN KEY (payment_method_id)
    REFERENCES public.provider_payment_methods (id)
    ON DELETE SET NULL,
  CONSTRAINT fk_payment_receipts_uploaded_by
    FOREIGN KEY (uploaded_by)
    REFERENCES public.profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_payment_receipts_reviewed_by
    FOREIGN KEY (reviewed_by)
    REFERENCES public.profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT chk_payment_receipts_amount
    CHECK (transferred_amount > 0 AND transferred_amount <= 999999999),
  CONSTRAINT chk_payment_receipts_currency
    CHECK (currency_code IN ('YER', 'SAR', 'USD')),
  CONSTRAINT chk_payment_receipts_channel_len
    CHECK (char_length(btrim(transfer_channel_name)) BETWEEN 2 AND 160),
  CONSTRAINT chk_payment_receipts_reference_len
    CHECK (transfer_reference IS NULL OR char_length(btrim(transfer_reference)) BETWEEN 1 AND 120),
  CONSTRAINT chk_payment_receipts_sender_len
    CHECK (char_length(btrim(sender_name)) BETWEEN 2 AND 160),
  CONSTRAINT chk_payment_receipts_customer_note_len
    CHECK (customer_note IS NULL OR char_length(btrim(customer_note)) <= 500),
  CONSTRAINT chk_payment_receipts_storage_path_len
    CHECK (char_length(btrim(receipt_storage_path)) BETWEEN 5 AND 400),
  CONSTRAINT chk_payment_receipts_file_name_len
    CHECK (char_length(btrim(receipt_file_name)) BETWEEN 1 AND 160),
  CONSTRAINT chk_payment_receipts_mime_type
    CHECK (receipt_mime_type IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  CONSTRAINT chk_payment_receipts_file_size
    CHECK (receipt_file_size > 0 AND receipt_file_size <= 5242880),
  CONSTRAINT chk_payment_receipts_status
    CHECK (status IN ('pending_review', 'confirmed', 'rejected')),
  CONSTRAINT chk_payment_receipts_rejection_reason_len
    CHECK (rejection_reason IS NULL OR char_length(btrim(rejection_reason)) BETWEEN 3 AND 500),
  CONSTRAINT chk_payment_receipts_provider_note_len
    CHECK (provider_review_note IS NULL OR char_length(btrim(provider_review_note)) <= 500),
  CONSTRAINT chk_payment_receipts_review_consistency
    CHECK (
      (status = 'pending_review' AND reviewed_by IS NULL AND reviewed_at IS NULL AND rejection_reason IS NULL)
      OR (status = 'confirmed' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND rejection_reason IS NULL)
      OR (status = 'rejected' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND rejection_reason IS NOT NULL)
    )
);

COMMENT ON TABLE public.payment_receipts IS
  'Customer local transfer receipt submissions linked to service requests. Supports multiple installments and provider-only verification.';

CREATE INDEX IF NOT EXISTS idx_payment_receipts_request_created
  ON public.payment_receipts (request_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payment_receipts_customer_id
  ON public.payment_receipts (customer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payment_receipts_provider_status
  ON public.payment_receipts (provider_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_payment_receipts_payment_method_id
  ON public.payment_receipts (payment_method_id)
  WHERE payment_method_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_payment_receipts_uploaded_by
  ON public.payment_receipts (uploaded_by);

CREATE INDEX IF NOT EXISTS idx_payment_receipts_reviewed_by
  ON public.payment_receipts (reviewed_by)
  WHERE reviewed_by IS NOT NULL;

DROP TRIGGER IF EXISTS trg_payment_receipts_updated_at ON public.payment_receipts;
CREATE TRIGGER trg_payment_receipts_updated_at
  BEFORE UPDATE ON public.payment_receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- Strict integrity, ownership, and immutability trigger on `public.payment_receipts`
CREATE OR REPLACE FUNCTION public.validate_payment_receipt_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_req record;
  v_provider_user_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF v_uid IS NOT NULL AND NOT public.is_admin() THEN
      RAISE EXCEPTION 'Payment receipt records cannot be deleted.';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT id, customer_id, provider_id, status
    INTO v_req
    FROM public.service_requests
    WHERE id = NEW.request_id;

    IF v_req.id IS NULL THEN
      RAISE EXCEPTION 'Target service request was not found.';
    END IF;

    IF v_req.status NOT IN ('accepted', 'in_progress', 'completed') THEN
      RAISE EXCEPTION 'Transfer receipts can only be submitted after the request has been accepted.';
    END IF;

    IF NEW.customer_id IS DISTINCT FROM v_req.customer_id
       OR NEW.provider_id IS DISTINCT FROM v_req.provider_id THEN
      RAISE EXCEPTION 'Receipt customer_id and provider_id must match the linked service request.';
    END IF;

    IF v_uid IS NOT NULL AND NOT public.is_admin() THEN
      IF v_uid IS DISTINCT FROM v_req.customer_id OR NEW.uploaded_by IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'Only the customer who owns the service request may upload a transfer receipt.';
      END IF;
    END IF;

    IF NEW.status <> 'pending_review'
       OR NEW.reviewed_by IS NOT NULL
       OR NEW.reviewed_at IS NOT NULL
       OR NEW.rejection_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Newly uploaded receipts must start in pending_review status.';
    END IF;

    -- Verify payment_method_id belongs to the same provider when supplied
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
  -- Once reviewed ('confirmed' or 'rejected'), the record is permanently immutable!
  IF OLD.status IN ('confirmed', 'rejected') THEN
    RAISE EXCEPTION 'Reviewed payment receipts are immutable and cannot be modified.';
  END IF;

  -- All submission fields submitted by the customer are strictly immutable!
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
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Submitted transfer receipt details cannot be altered.';
  END IF;

  IF NEW.status NOT IN ('confirmed', 'rejected') THEN
    RAISE EXCEPTION 'Receipt review must transition status to confirmed or rejected.';
  END IF;

  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = OLD.provider_id;

  IF v_uid IS NOT NULL THEN
    -- Strictly forbid customer self-confirmation or review by anyone other than the assigned provider!
    IF v_provider_user_id IS NULL OR v_uid IS DISTINCT FROM v_provider_user_id THEN
      RAISE EXCEPTION 'Only the assigned service provider may confirm or reject a payment receipt.';
    END IF;
    NEW.reviewed_by := v_uid;
  ELSE
    NEW.reviewed_by := COALESCE(NEW.reviewed_by, v_provider_user_id);
  END IF;

  NEW.reviewed_at := timezone('utc', now());

  IF NEW.status = 'confirmed' THEN
    NEW.rejection_reason := NULL;
  ELSIF NEW.status = 'rejected' THEN
    IF NEW.rejection_reason IS NULL OR char_length(btrim(NEW.rejection_reason)) < 3 THEN
      RAISE EXCEPTION 'A clear rejection reason is required when rejecting a transfer receipt.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_payment_receipt_lifecycle() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_validate_payment_receipt_lifecycle ON public.payment_receipts;
CREATE TRIGGER trg_validate_payment_receipt_lifecycle
  BEFORE INSERT OR UPDATE OR DELETE ON public.payment_receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_payment_receipt_lifecycle();

ALTER TABLE public.payment_receipts ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON public.payment_receipts TO authenticated;

-- SELECT: Strictly request customer, assigned provider, or authorized staff/admin
DROP POLICY IF EXISTS "payment_receipts_select_participants_or_staff" ON public.payment_receipts;
CREATE POLICY "payment_receipts_select_participants_or_staff"
  ON public.payment_receipts
  FOR SELECT
  TO authenticated
  USING (
    customer_id = (select auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = payment_receipts.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_admin()
    OR public.is_moderator_or_admin()
  );

-- INSERT: Request customer only, on an accepted/in_progress/completed request, active account
DROP POLICY IF EXISTS "payment_receipts_insert_customer_only" ON public.payment_receipts;
CREATE POLICY "payment_receipts_insert_customer_only"
  ON public.payment_receipts
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.is_account_active((select auth.uid()))
    AND customer_id = (select auth.uid())
    AND uploaded_by = (select auth.uid())
    AND status = 'pending_review'
    AND EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.id = payment_receipts.request_id
        AND sr.customer_id = (select auth.uid())
        AND sr.provider_id = payment_receipts.provider_id
        AND sr.status IN ('accepted', 'in_progress', 'completed')
    )
  );

-- UPDATE: Assigned provider ONLY (customer can NEVER update or confirm receipts!)
DROP POLICY IF EXISTS "payment_receipts_update_assigned_provider_only" ON public.payment_receipts;
CREATE POLICY "payment_receipts_update_assigned_provider_only"
  ON public.payment_receipts
  FOR UPDATE
  TO authenticated
  USING (
    public.is_account_active((select auth.uid()))
    AND status = 'pending_review'
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = payment_receipts.provider_id
        AND pp.user_id = (select auth.uid())
    )
  )
  WITH CHECK (
    public.is_account_active((select auth.uid()))
    AND status IN ('confirmed', 'rejected')
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = payment_receipts.provider_id
        AND pp.user_id = (select auth.uid())
    )
  );

-- ============================================================================
-- 4. Immutable Payment Receipt Audit Log (`public.payment_receipt_audit_logs`)
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.payment_receipt_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  receipt_id uuid NOT NULL,
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL,
  actor_role text NOT NULL,
  action text NOT NULL,
  previous_status text NULL,
  new_status text NOT NULL,
  reason text NULL,
  amount_snapshot numeric(12, 2) NOT NULL,
  currency_snapshot text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_payment_receipt_audit_receipt
    FOREIGN KEY (receipt_id)
    REFERENCES public.payment_receipts (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_payment_receipt_audit_request
    FOREIGN KEY (request_id)
    REFERENCES public.service_requests (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_payment_receipt_audit_actor
    FOREIGN KEY (actor_id)
    REFERENCES public.profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT chk_payment_receipt_audit_role
    CHECK (actor_role IN ('customer', 'provider', 'admin')),
  CONSTRAINT chk_payment_receipt_audit_action
    CHECK (action IN ('receipt_uploaded', 'payment_confirmed', 'receipt_rejected')),
  CONSTRAINT chk_payment_receipt_audit_prev_status
    CHECK (previous_status IS NULL OR previous_status IN ('pending_review', 'confirmed', 'rejected')),
  CONSTRAINT chk_payment_receipt_audit_new_status
    CHECK (new_status IN ('pending_review', 'confirmed', 'rejected')),
  CONSTRAINT chk_payment_receipt_audit_reason_len
    CHECK (reason IS NULL OR char_length(btrim(reason)) <= 500)
);

COMMENT ON TABLE public.payment_receipt_audit_logs IS
  'Immutable append-only audit log recording every payment receipt submission and provider review decision.';

CREATE INDEX IF NOT EXISTS idx_payment_receipt_audit_request_created
  ON public.payment_receipt_audit_logs (request_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_payment_receipt_audit_receipt_id
  ON public.payment_receipt_audit_logs (receipt_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_payment_receipt_audit_actor_id
  ON public.payment_receipt_audit_logs (actor_id);

-- Enforce strict append-only immutability on `payment_receipt_audit_logs`
CREATE OR REPLACE FUNCTION public.prevent_payment_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'payment_receipt_audit_logs is strictly append-only and cannot be modified or deleted.';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_payment_audit_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_payment_audit_mutation ON public.payment_receipt_audit_logs;
CREATE TRIGGER trg_prevent_payment_audit_mutation
  BEFORE UPDATE OR DELETE ON public.payment_receipt_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_payment_audit_mutation();

ALTER TABLE public.payment_receipt_audit_logs ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.payment_receipt_audit_logs TO authenticated;

DROP POLICY IF EXISTS "payment_receipt_audit_logs_select_participants_or_staff" ON public.payment_receipt_audit_logs;
CREATE POLICY "payment_receipt_audit_logs_select_participants_or_staff"
  ON public.payment_receipt_audit_logs
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.id = payment_receipt_audit_logs.request_id
        AND (
          sr.customer_id = (select auth.uid())
          OR EXISTS (
            SELECT 1
            FROM public.provider_profiles pp
            WHERE pp.id = sr.provider_id
              AND pp.user_id = (select auth.uid())
          )
        )
    )
    OR public.is_admin()
    OR public.is_moderator_or_admin()
  );

-- ============================================================================
-- 5. Extend `public.notifications` & Automatic Audit + Notification Trigger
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
      'request_completed',
      'request_cancelled',
      'request_status_changed',
      'payment_receipt_uploaded',
      'payment_confirmed',
      'payment_rejected',
      'payment_terms_updated',
      'review_received',
      'verification_updated',
      'system_announcement'
    )
  );

CREATE OR REPLACE FUNCTION public.record_payment_receipt_audit_and_notify()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_provider_user_id uuid;
  v_service_title text;
  v_recipient_id uuid;
  v_notif_type text;
  v_title text;
  v_message text;
BEGIN
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  SELECT s.title_ar INTO v_service_title
  FROM public.service_requests sr
  JOIN public.services s ON s.id = sr.service_id
  WHERE sr.id = NEW.request_id;

  v_service_title := COALESCE(v_service_title, 'الخدمة');

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.payment_receipt_audit_logs (
      receipt_id,
      request_id,
      actor_id,
      actor_role,
      action,
      previous_status,
      new_status,
      reason,
      amount_snapshot,
      currency_snapshot
    ) VALUES (
      NEW.id,
      NEW.request_id,
      NEW.uploaded_by,
      'customer',
      'receipt_uploaded',
      NULL,
      'pending_review',
      NEW.customer_note,
      NEW.transferred_amount,
      NEW.currency_code
    );

    IF v_provider_user_id IS NOT NULL THEN
      v_recipient_id := v_provider_user_id;
      v_notif_type := 'payment_receipt_uploaded';
      v_title := 'إشعار تحويل جديد بانتظار المراجعة';
      v_message := format(
        'رفع العميل إشعار تحويل بمبلغ %s %s لطلب خدمة "%s". يرجى التحقق من وصول المبلغ فعلياً قبل التأكيد.',
        NEW.transferred_amount,
        NEW.currency_code,
        v_service_title
      );

      INSERT INTO public.notifications (
        recipient_id,
        type,
        title,
        message,
        related_entity_id,
        is_read
      ) VALUES (
        v_recipient_id,
        v_notif_type,
        v_title,
        left(v_message, 1000),
        NEW.request_id,
        false
      );
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.payment_receipt_audit_logs (
      receipt_id,
      request_id,
      actor_id,
      actor_role,
      action,
      previous_status,
      new_status,
      reason,
      amount_snapshot,
      currency_snapshot
    ) VALUES (
      NEW.id,
      NEW.request_id,
      COALESCE(NEW.reviewed_by, v_provider_user_id, NEW.uploaded_by),
      'provider',
      CASE WHEN NEW.status = 'confirmed' THEN 'payment_confirmed' ELSE 'receipt_rejected' END,
      OLD.status,
      NEW.status,
      COALESCE(NEW.rejection_reason, NEW.provider_review_note),
      NEW.transferred_amount,
      NEW.currency_code
    );

    v_recipient_id := NEW.customer_id;
    IF NEW.status = 'confirmed' THEN
      v_notif_type := 'payment_confirmed';
      v_title := 'تم تأكيد استلام مبلغ التحويل';
      v_message := format(
        'أكد مقدم الخدمة استلام مبلغ %s %s المتعلق بطلب خدمة "%s".',
        NEW.transferred_amount,
        NEW.currency_code,
        v_service_title
      );
    ELSE
      v_notif_type := 'payment_rejected';
      v_title := 'تم رفض إشعار التحويل';
      v_message := format(
        'رفض مقدم الخدمة إشعار التحويل لطلب "%s". السبب: %s. يمكنك مراجعة التفاصيل ورفع إشعار جديد.',
        v_service_title,
        COALESCE(NEW.rejection_reason, '')
      );
    END IF;

    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    ) VALUES (
      v_recipient_id,
      v_notif_type,
      v_title,
      left(v_message, 1000),
      NEW.request_id,
      false
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_payment_receipt_audit_and_notify() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_payment_receipts_audit_and_notify ON public.payment_receipts;
CREATE TRIGGER trg_payment_receipts_audit_and_notify
  AFTER INSERT OR UPDATE OF status ON public.payment_receipts
  FOR EACH ROW
  EXECUTE FUNCTION public.record_payment_receipt_audit_and_notify();

-- ============================================================================
-- 6. Strengthen Review Eligibility Trigger (Completed Service Only — T-050/T-051)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.check_review_eligibility()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_provider_user_id uuid;
  v_req record;
BEGIN
  SELECT user_id INTO v_provider_user_id
  FROM public.provider_profiles
  WHERE id = NEW.provider_id;

  IF v_provider_user_id IS NOT NULL AND v_provider_user_id = NEW.customer_id THEN
    RAISE EXCEPTION 'Providers are not permitted to review their own profile';
  END IF;

  -- Payment confirmation alone NEVER unlocks reviews; service execution must be 'completed'
  IF NEW.service_request_id IS NOT NULL THEN
    SELECT id, customer_id, provider_id, status
    INTO v_req
    FROM public.service_requests
    WHERE id = NEW.service_request_id;

    IF v_req.id IS NULL
       OR v_req.customer_id IS DISTINCT FROM NEW.customer_id
       OR v_req.provider_id IS DISTINCT FROM NEW.provider_id
       OR v_req.status <> 'completed' THEN
      RAISE EXCEPTION 'Reviews are permitted only after the linked service request is completed.';
    END IF;
  ELSE
    IF NOT EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.customer_id = NEW.customer_id
        AND sr.provider_id = NEW.provider_id
        AND sr.status = 'completed'
    ) THEN
      RAISE EXCEPTION 'Reviews are permitted only after completing a service with this provider.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.check_review_eligibility() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 7. Configure Private `payment-receipts` Supabase Storage Bucket & Policies
-- ============================================================================
-- Path format: `<request_id>/<customer_uid>/<timestamp>-<uuid>.<ext>`
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'payment-receipts',
      'payment-receipts',
      false, -- STRICTLY PRIVATE: never accessible via public URLs
      5242880, -- 5 MB max per transfer receipt file
      ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
    )
    ON CONFLICT (id) DO UPDATE
    SET
      public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "payment_receipts_storage_select_authorized" ON storage.objects;
    CREATE POLICY "payment_receipts_storage_select_authorized"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'payment-receipts'
        AND (
          public.is_admin()
          OR public.is_moderator_or_admin()
          OR EXISTS (
            SELECT 1
            FROM public.service_requests sr
            LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
            WHERE sr.id::text = (storage.foldername(name))[1]
              AND (
                sr.customer_id = (select auth.uid())
                OR pp.user_id = (select auth.uid())
              )
          )
        )
      );

    DROP POLICY IF EXISTS "payment_receipts_storage_insert_customer" ON storage.objects;
    CREATE POLICY "payment_receipts_storage_insert_customer"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'payment-receipts'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[2] = (select auth.uid())::text
        AND EXISTS (
          SELECT 1
          FROM public.service_requests sr
          WHERE sr.id::text = (storage.foldername(name))[1]
            AND sr.customer_id = (select auth.uid())
            AND sr.status IN ('accepted', 'in_progress', 'completed')
        )
      );

    DROP POLICY IF EXISTS "payment_receipts_storage_delete_cleanup_or_admin" ON storage.objects;
    CREATE POLICY "payment_receipts_storage_delete_cleanup_or_admin"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'payment-receipts'
        AND (
          public.is_admin()
          OR (
            (storage.foldername(name))[2] = (select auth.uid())::text
            AND NOT EXISTS (
              SELECT 1
              FROM public.payment_receipts pr
              WHERE pr.receipt_storage_path = storage.objects.name
            )
          )
        )
      );
  END IF;
END
$$;

COMMIT;
