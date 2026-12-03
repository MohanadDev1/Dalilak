-- ============================================================================
-- Migration: 049_wp01_order_lifecycle_payment_gates_delivery
-- Work Package: WP-01 — Secure Order Lifecycle, Payment Gates & Delivery Management
--
-- Purpose:
--   Re-architects Dalilak's service order lifecycle, financial agreements,
--   local-transfer payment gates, immutable work deliveries, private delivery
--   file storage, revision requests, and customer receipt confirmation at the
--   PostgreSQL schema, trigger, RLS, Storage, and atomic RPC layers.
--
-- Security & Compatibility Guarantees:
--   1. Zero mutation or deletion of existing historical records (including all
--      legacy `completed` orders).
--   2. Zero direct client bypass paths to `completed`, payment gates, or
--      financial agreement locks (triple defense: RLS + triggers + atomic RPCs).
--   3. Consistent `FOR UPDATE` row lock ordering (`service_requests` FIRST,
--      then child tables `payment_receipts` / `request_deliveries`) to prevent
--      race conditions and deadlocks.
--   4. Strictly private `request-deliveries` Supabase Storage bucket with
--      server-verified signed URLs and allowlisted MIME types (no HTML/SVG/EXE).
--   5. Auto-cancellation (`cancel_expired_pending_service_requests`) remains
--      strictly scoped to `pending` requests only.
--   6. Admin Force Cancel (`requests:manage`) remains authorized for active
--      non-terminal orders (`pending`, `accepted`, `in_progress`, `delivered`,
--      `revision_requested`), while admins can NEVER complete orders or confirm
--      local payments on behalf of participants.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Extend `public.service_requests` for Financial Agreements & Delivery Refs
-- ============================================================================
ALTER TABLE public.service_requests
  ADD COLUMN IF NOT EXISTS upfront_required_amount numeric(12, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS agreement_status text NOT NULL DEFAULT 'not_set',
  ADD COLUMN IF NOT EXISTS agreement_version integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS agreement_proposed_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS agreement_proposed_by uuid NULL REFERENCES public.profiles (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS agreement_approved_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS agreement_approved_by uuid NULL REFERENCES public.profiles (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS agreement_is_free boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS completed_at timestamptz NULL,
  ADD COLUMN IF NOT EXISTS completed_by uuid NULL REFERENCES public.profiles (id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS current_delivery_id uuid NULL;

COMMENT ON COLUMN public.service_requests.upfront_required_amount IS
  'Required upfront or deposit transfer amount in agreed_currency before execution can start (numeric(12,2), exact money).';
COMMENT ON COLUMN public.service_requests.agreement_status IS
  'Financial agreement approval state: not_set (legacy/unconfigured), proposed (awaiting customer approval), approved (locked).';
COMMENT ON COLUMN public.service_requests.agreement_version IS
  'Monotonic version counter incremented on each financial agreement proposal to prevent stale approvals.';
COMMENT ON COLUMN public.service_requests.agreement_is_free IS
  'Explicit opt-in flag required when payment_timing = free_service and agreed_amount = 0. Missing/NULL price is NEVER treated as free.';
COMMENT ON COLUMN public.service_requests.completed_at IS
  'UTC timestamp when the customer explicitly confirmed delivery receipt and completed the order.';
COMMENT ON COLUMN public.service_requests.completed_by IS
  'Authenticated customer profile ID who confirmed delivery receipt and completed the order.';
COMMENT ON COLUMN public.service_requests.current_delivery_id IS
  'Reference to the latest submitted public.request_deliveries version for this request.';

-- Expand status CHECK constraint to the 8-state order lifecycle
ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS chk_service_requests_status;

ALTER TABLE public.service_requests
  ADD CONSTRAINT chk_service_requests_status
  CHECK (
    status IN (
      'pending',
      'accepted',
      'rejected',
      'in_progress',
      'delivered',
      'revision_requested',
      'completed',
      'cancelled'
    )
  );

-- Expand payment_timing CHECK constraint to include explicit `free_service`
ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS chk_service_requests_payment_timing;

ALTER TABLE public.service_requests
  ADD CONSTRAINT chk_service_requests_payment_timing
  CHECK (
    payment_timing IN (
      'agreed_with_provider',
      'upfront_full',
      'partial_deposit',
      'upon_completion',
      'free_service',
      'not_required_yet'
    )
  );

-- Update agreed_amount constraint: 0 is ONLY allowed with explicit free_service agreement
ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS chk_service_requests_agreed_amount;

ALTER TABLE public.service_requests
  ADD CONSTRAINT chk_service_requests_agreed_amount
  CHECK (
    agreed_amount IS NULL
    OR (agreement_is_free = true AND payment_timing = 'free_service' AND agreed_amount = 0)
    OR (agreement_is_free = false AND agreed_amount > 0 AND agreed_amount <= 999999999)
  );

ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS chk_service_requests_upfront_required_amount;

ALTER TABLE public.service_requests
  ADD CONSTRAINT chk_service_requests_upfront_required_amount
  CHECK (
    upfront_required_amount >= 0
    AND upfront_required_amount <= 999999999
    AND (agreed_amount IS NULL OR upfront_required_amount <= agreed_amount)
  );

ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS chk_service_requests_agreement_status;

ALTER TABLE public.service_requests
  ADD CONSTRAINT chk_service_requests_agreement_status
  CHECK (agreement_status IN ('not_set', 'proposed', 'approved'));

ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS chk_service_requests_agreement_version;

ALTER TABLE public.service_requests
  ADD CONSTRAINT chk_service_requests_agreement_version
  CHECK (agreement_version >= 0);

ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS chk_service_requests_agreement_approval_consistency;

ALTER TABLE public.service_requests
  ADD CONSTRAINT chk_service_requests_agreement_approval_consistency
  CHECK (
    agreement_status <> 'approved'
    OR (
      agreement_approved_at IS NOT NULL
      AND agreement_approved_by IS NOT NULL
      AND agreement_version >= 1
    )
  );

CREATE INDEX IF NOT EXISTS idx_service_requests_agreement_status
  ON public.service_requests (agreement_status, status);

CREATE INDEX IF NOT EXISTS idx_service_requests_agreement_proposed_by
  ON public.service_requests (agreement_proposed_by)
  WHERE agreement_proposed_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_service_requests_agreement_approved_by
  ON public.service_requests (agreement_approved_by)
  WHERE agreement_approved_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_service_requests_completed_by
  ON public.service_requests (completed_by)
  WHERE completed_by IS NOT NULL;

-- ============================================================================
-- 2. Extend `public.request_status_history`, `public.payment_receipts`,
--    and `public.notifications` Constraints & Fraud-Prevention Indexes
-- ============================================================================
ALTER TABLE public.request_status_history
  DROP CONSTRAINT IF EXISTS chk_request_status_history_previous_status;

ALTER TABLE public.request_status_history
  ADD CONSTRAINT chk_request_status_history_previous_status
  CHECK (
    previous_status IS NULL
    OR previous_status IN (
      'pending',
      'accepted',
      'rejected',
      'in_progress',
      'delivered',
      'revision_requested',
      'completed',
      'cancelled'
    )
  );

ALTER TABLE public.request_status_history
  DROP CONSTRAINT IF EXISTS chk_request_status_history_new_status;

ALTER TABLE public.request_status_history
  ADD CONSTRAINT chk_request_status_history_new_status
  CHECK (
    new_status IN (
      'pending',
      'accepted',
      'rejected',
      'in_progress',
      'delivered',
      'revision_requested',
      'completed',
      'cancelled'
    )
  );

ALTER TABLE public.request_status_history
  DROP CONSTRAINT IF EXISTS chk_request_status_history_reason_code;

ALTER TABLE public.request_status_history
  ADD CONSTRAINT chk_request_status_history_reason_code
  CHECK (
    reason_code IS NULL
    OR reason_code IN (
      'auto_cancelled_unaccepted',
      'admin_force_cancelled',
      'delivery_submitted',
      'revision_requested',
      'customer_confirmed_delivery'
    )
  );

ALTER TABLE public.request_status_history
  DROP CONSTRAINT IF EXISTS chk_request_status_history_reason_length;

ALTER TABLE public.request_status_history
  ADD CONSTRAINT chk_request_status_history_reason_length
  CHECK (reason IS NULL OR char_length(btrim(reason)) <= 2000);

-- Bind payment receipts to agreement versions & prevent fraudulent reference reuse
ALTER TABLE public.payment_receipts
  ADD COLUMN IF NOT EXISTS agreement_version integer NULL;

ALTER TABLE public.payment_receipts
  DROP CONSTRAINT IF EXISTS chk_payment_receipts_agreement_version;

ALTER TABLE public.payment_receipts
  ADD CONSTRAINT chk_payment_receipts_agreement_version
  CHECK (agreement_version IS NULL OR agreement_version >= 0);

-- Scoped fraud-prevention unique index:
-- Prevents reusing the exact same non-empty transfer reference on the same
-- provider + transfer channel + currency across two active (`pending_review`)
-- or `confirmed` receipts, while still allowing:
--   * NULL / omitted references for channels without global reference IDs
--   * Re-submission after a prior receipt is `rejected`
--   * Legitimate matching references across different channels or providers
CREATE UNIQUE INDEX IF NOT EXISTS idx_payment_receipts_unique_active_transfer_ref
  ON public.payment_receipts (
    provider_id,
    lower(btrim(transfer_channel_name)),
    lower(btrim(transfer_reference)),
    currency_code
  )
  WHERE transfer_reference IS NOT NULL
    AND char_length(btrim(transfer_reference)) >= 3
    AND status IN ('pending_review', 'confirmed');

CREATE INDEX IF NOT EXISTS idx_payment_receipts_request_confirmed_currency
  ON public.payment_receipts (request_id, currency_code, agreement_version)
  WHERE status = 'confirmed';

-- Expand notification types for financial agreement & delivery milestones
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
      'review_received',
      'verification_updated',
      'system_announcement'
    )
  );

-- ============================================================================
-- 3. Create `public.request_deliveries` & `public.request_delivery_files`
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.request_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  submitted_by uuid NOT NULL,
  version_number integer NOT NULL,
  delivery_mode text NOT NULL,
  summary text NOT NULL,
  completion_proof_note text NULL,
  external_links jsonb NOT NULL DEFAULT '[]'::jsonb,
  review_status text NOT NULL DEFAULT 'pending_review',
  customer_feedback text NULL,
  reviewed_by uuid NULL,
  reviewed_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_request_deliveries_request
    FOREIGN KEY (request_id)
    REFERENCES public.service_requests (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_request_deliveries_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_request_deliveries_submitted_by
    FOREIGN KEY (submitted_by)
    REFERENCES public.profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_request_deliveries_reviewed_by
    FOREIGN KEY (reviewed_by)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL,
  CONSTRAINT uq_request_deliveries_request_version
    UNIQUE (request_id, version_number),
  CONSTRAINT chk_request_deliveries_version_positive
    CHECK (version_number >= 1),
  CONSTRAINT chk_request_deliveries_mode
    CHECK (delivery_mode IN ('digital_files', 'external_links', 'in_person_proof', 'mixed')),
  CONSTRAINT chk_request_deliveries_summary_len
    CHECK (char_length(btrim(summary)) BETWEEN 10 AND 4000),
  CONSTRAINT chk_request_deliveries_proof_note_len
    CHECK (
      completion_proof_note IS NULL
      OR char_length(btrim(completion_proof_note)) BETWEEN 5 AND 2000
    ),
  CONSTRAINT chk_request_deliveries_external_links_array
    CHECK (
      jsonb_typeof(external_links) = 'array'
      AND jsonb_array_length(external_links) <= 5
    ),
  CONSTRAINT chk_request_deliveries_review_status
    CHECK (review_status IN ('pending_review', 'revision_requested', 'accepted')),
  CONSTRAINT chk_request_deliveries_feedback_len
    CHECK (
      customer_feedback IS NULL
      OR char_length(btrim(customer_feedback)) BETWEEN 5 AND 2000
    ),
  CONSTRAINT chk_request_deliveries_review_consistency
    CHECK (
      (review_status = 'pending_review' AND reviewed_by IS NULL AND reviewed_at IS NULL AND customer_feedback IS NULL)
      OR (review_status = 'accepted' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
      OR (review_status = 'revision_requested' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND customer_feedback IS NOT NULL)
    )
);

COMMENT ON TABLE public.request_deliveries IS
  'Immutable versioned work delivery submissions for service requests. Never overwritten across revision cycles.';

-- Link `service_requests.current_delivery_id` to `public.request_deliveries`
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_service_requests_current_delivery'
      AND conrelid = 'public.service_requests'::regclass
  ) THEN
    ALTER TABLE public.service_requests
      ADD CONSTRAINT fk_service_requests_current_delivery
      FOREIGN KEY (current_delivery_id)
      REFERENCES public.request_deliveries (id)
      ON DELETE SET NULL;
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_service_requests_current_delivery_id
  ON public.service_requests (current_delivery_id)
  WHERE current_delivery_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_request_deliveries_request_version
  ON public.request_deliveries (request_id, version_number DESC);

CREATE INDEX IF NOT EXISTS idx_request_deliveries_provider_id
  ON public.request_deliveries (provider_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_request_deliveries_submitted_by
  ON public.request_deliveries (submitted_by);

CREATE INDEX IF NOT EXISTS idx_request_deliveries_reviewed_by
  ON public.request_deliveries (reviewed_by)
  WHERE reviewed_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.request_delivery_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_id uuid NOT NULL,
  request_id uuid NOT NULL,
  uploaded_by uuid NOT NULL,
  storage_path text NOT NULL,
  file_name text NOT NULL,
  mime_type text NOT NULL,
  file_size integer NOT NULL,
  sha256_hex text NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_request_delivery_files_delivery
    FOREIGN KEY (delivery_id)
    REFERENCES public.request_deliveries (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_request_delivery_files_request
    FOREIGN KEY (request_id)
    REFERENCES public.service_requests (id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_request_delivery_files_uploaded_by
    FOREIGN KEY (uploaded_by)
    REFERENCES public.profiles (id)
    ON DELETE RESTRICT,
  CONSTRAINT uq_request_delivery_files_storage_path
    UNIQUE (storage_path),
  CONSTRAINT chk_request_delivery_files_storage_path_len
    CHECK (char_length(btrim(storage_path)) BETWEEN 5 AND 400),
  CONSTRAINT chk_request_delivery_files_file_name_len
    CHECK (char_length(btrim(file_name)) BETWEEN 1 AND 180),
  CONSTRAINT chk_request_delivery_files_mime_type
    CHECK (
      mime_type IN (
        'image/jpeg',
        'image/png',
        'image/webp',
        'application/pdf',
        'application/zip',
        'text/plain',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      )
    ),
  CONSTRAINT chk_request_delivery_files_file_size
    CHECK (file_size > 0 AND file_size <= 10485760),
  CONSTRAINT chk_request_delivery_files_sha256
    CHECK (sha256_hex IS NULL OR sha256_hex ~ '^[0-9a-f]{64}$')
);

COMMENT ON TABLE public.request_delivery_files IS
  'Private delivery file metadata linked to public.request_deliveries and stored exclusively in private Supabase Storage bucket request-deliveries.';

CREATE INDEX IF NOT EXISTS idx_request_delivery_files_delivery_id
  ON public.request_delivery_files (delivery_id);

CREATE INDEX IF NOT EXISTS idx_request_delivery_files_request_id
  ON public.request_delivery_files (request_id);

CREATE INDEX IF NOT EXISTS idx_request_delivery_files_uploaded_by
  ON public.request_delivery_files (uploaded_by);

-- `updated_at` trigger on `request_deliveries`
DROP TRIGGER IF EXISTS trg_request_deliveries_updated_at ON public.request_deliveries;
CREATE TRIGGER trg_request_deliveries_updated_at
  BEFORE UPDATE ON public.request_deliveries
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- Immutability & trusted-RPC enforcement triggers on delivery tables
CREATE OR REPLACE FUNCTION public.guard_request_deliveries_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELIVERY_IMMUTABLE: Delivery versions cannot be deleted.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF auth.uid() IS NOT NULL AND v_ctx <> 'submit_delivery' THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Deliveries must be submitted through submit_request_delivery.';
    END IF;
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF OLD.review_status <> 'pending_review' THEN
    RAISE EXCEPTION 'DELIVERY_REVIEW_IMMUTABLE: Reviewed deliveries cannot be altered.';
  END IF;

  IF NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.delivery_mode IS DISTINCT FROM OLD.delivery_mode
     OR NEW.summary IS DISTINCT FROM OLD.summary
     OR NEW.completion_proof_note IS DISTINCT FROM OLD.completion_proof_note
     OR NEW.external_links IS DISTINCT FROM OLD.external_links
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'DELIVERY_CONTENT_IMMUTABLE: Submitted delivery artifacts cannot be edited.';
  END IF;

  IF auth.uid() IS NOT NULL AND v_ctx NOT IN ('request_revision', 'confirm_delivery') THEN
    RAISE EXCEPTION 'RPC_REQUIRED: Delivery review state must be updated through authorized RPCs.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_request_deliveries_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_request_deliveries_integrity ON public.request_deliveries;
CREATE TRIGGER trg_request_deliveries_integrity
  BEFORE INSERT OR UPDATE OR DELETE ON public.request_deliveries
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_request_deliveries_integrity();

CREATE OR REPLACE FUNCTION public.guard_request_delivery_files_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'DELIVERY_FILE_IMMUTABLE: Committed delivery files are permanently immutable.';
  END IF;

  IF auth.uid() IS NOT NULL AND v_ctx <> 'submit_delivery' THEN
    RAISE EXCEPTION 'RPC_REQUIRED: Delivery files must be attached through submit_request_delivery.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_request_delivery_files_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_request_delivery_files_integrity ON public.request_delivery_files;
CREATE TRIGGER trg_request_delivery_files_integrity
  BEFORE INSERT OR UPDATE OR DELETE ON public.request_delivery_files
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_request_delivery_files_integrity();

-- RLS on delivery tables: Read-only for authorized participants & `requests:read` admins;
-- ALL writes strictly revoked from direct client access (enforced via SECURITY DEFINER RPCs)
ALTER TABLE public.request_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_delivery_files ENABLE ROW LEVEL SECURITY;

REVOKE INSERT, UPDATE, DELETE ON public.request_deliveries FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.request_delivery_files FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.request_deliveries TO authenticated;
GRANT SELECT ON public.request_delivery_files TO authenticated;

DROP POLICY IF EXISTS "request_deliveries_select_authorized" ON public.request_deliveries;
CREATE POLICY "request_deliveries_select_authorized"
  ON public.request_deliveries
  FOR SELECT
  TO authenticated
  USING (
    public.can_read_admin_requests()
    OR EXISTS (
      SELECT 1
      FROM public.service_requests sr
      LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
      WHERE sr.id = request_deliveries.request_id
        AND (
          sr.customer_id = (select auth.uid())
          OR pp.user_id = (select auth.uid())
        )
    )
  );

DROP POLICY IF EXISTS "request_delivery_files_select_authorized" ON public.request_delivery_files;
CREATE POLICY "request_delivery_files_select_authorized"
  ON public.request_delivery_files
  FOR SELECT
  TO authenticated
  USING (
    public.can_read_admin_requests()
    OR EXISTS (
      SELECT 1
      FROM public.service_requests sr
      LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
      WHERE sr.id = request_delivery_files.request_id
        AND (
          sr.customer_id = (select auth.uid())
          OR pp.user_id = (select auth.uid())
        )
    )
  );

-- ============================================================================
-- 4. Private `request-deliveries` Storage Bucket & Updated Payment RLS/Storage
-- ============================================================================
-- Path format: `<request_id>/<provider_uid>/<timestamp>-<uuid>.<ext>`
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'request-deliveries',
      'request-deliveries',
      false, -- STRICTLY PRIVATE: zero public URL access
      10485760, -- 10 MB max per delivery file
      ARRAY[
        'image/jpeg',
        'image/png',
        'image/webp',
        'application/pdf',
        'application/zip',
        'text/plain',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.openxmlformats-officedocument.presentationml.presentation'
      ]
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
    -- Private `request-deliveries` bucket policies
    DROP POLICY IF EXISTS "request_deliveries_storage_select_authorized" ON storage.objects;
    CREATE POLICY "request_deliveries_storage_select_authorized"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'request-deliveries'
        AND (
          public.can_read_admin_requests()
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

    DROP POLICY IF EXISTS "request_deliveries_storage_insert_provider" ON storage.objects;
    CREATE POLICY "request_deliveries_storage_insert_provider"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'request-deliveries'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[2] = (select auth.uid())::text
        AND EXISTS (
          SELECT 1
          FROM public.service_requests sr
          JOIN public.provider_profiles pp ON pp.id = sr.provider_id
          WHERE sr.id::text = (storage.foldername(name))[1]
            AND pp.user_id = (select auth.uid())
            AND sr.status IN ('in_progress', 'revision_requested')
        )
      );

    DROP POLICY IF EXISTS "request_deliveries_storage_delete_cleanup_or_admin" ON storage.objects;
    CREATE POLICY "request_deliveries_storage_delete_cleanup_or_admin"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'request-deliveries'
        AND public.is_account_active((select auth.uid()))
        AND (
          public.is_active_admin()
          OR (
            (storage.foldername(name))[2] = (select auth.uid())::text
            AND NOT EXISTS (
              SELECT 1
              FROM public.request_delivery_files rdf
              WHERE rdf.storage_path = storage.objects.name
            )
          )
        )
      );

    -- Update `payment-receipts` upload policy to support `delivered` & `revision_requested`
    -- while blocking new receipt uploads on terminal `completed`, `rejected`, `cancelled`.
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
            AND sr.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested')
        )
      );
  END IF;
END
$$;

-- Update `provider_payment_methods_select_authorized` to include `delivered` and `revision_requested`
DROP POLICY IF EXISTS "provider_payment_methods_select_authorized" ON public.provider_payment_methods;
CREATE POLICY "provider_payment_methods_select_authorized"
  ON public.provider_payment_methods
  FOR SELECT
  TO authenticated
  USING (
    public.can_read_admin_payments()
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = provider_payment_methods.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR (
      is_active = true
      AND EXISTS (
        SELECT 1
        FROM public.service_requests sr
        WHERE sr.provider_id = provider_payment_methods.provider_id
          AND sr.customer_id = (select auth.uid())
          AND sr.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested', 'completed')
      )
    )
  );

-- Update `payment_receipts_insert_customer_only` to allow active post-acceptance statuses only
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
        AND sr.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested')
        AND sr.agreement_status = 'approved'
        AND sr.agreement_is_free = false
    )
  );

-- Restrict direct `service_requests_update` strictly to `pending` participant responses
-- (customer cancel pending; provider accept/reject pending). All post-acceptance
-- mutations (agreement, start execution, submit delivery, request revision,
-- confirm delivery & complete, admin force cancel) MUST run through atomic
-- SECURITY DEFINER RPCs.
DROP POLICY IF EXISTS "service_requests_update" ON public.service_requests;
CREATE POLICY "service_requests_update"
  ON public.service_requests
  FOR UPDATE
  TO authenticated
  USING (
    public.is_account_active((select auth.uid()))
    AND status = 'pending'
    AND (
      customer_id = (select auth.uid())
      OR EXISTS (
        SELECT 1
        FROM public.provider_profiles pp
        WHERE pp.id = service_requests.provider_id
          AND pp.user_id = (select auth.uid())
      )
    )
  )
  WITH CHECK (
    public.is_account_active((select auth.uid()))
    AND (
      (customer_id = (select auth.uid()) AND status = 'cancelled')
      OR (
        EXISTS (
          SELECT 1
          FROM public.provider_profiles pp
          WHERE pp.id = service_requests.provider_id
            AND pp.user_id = (select auth.uid())
        )
        AND status IN ('accepted', 'rejected')
      )
    )
  );

-- ============================================================================
-- 5. Centralized Authoritative Payment Gate Calculator
-- ============================================================================
CREATE OR REPLACE FUNCTION public.compute_request_payment_gate(
  p_request_id uuid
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
  v_confirmed_amount numeric(12, 2) := 0;
  v_pending_amount numeric(12, 2) := 0;
  v_mismatched_confirmed_count integer := 0;
  v_total_agreed numeric(12, 2) := NULL;
  v_effective_upfront numeric(12, 2) := 0;
  v_remaining_amount numeric(12, 2) := NULL;
  v_remaining_before_start numeric(12, 2) := NULL;
  v_can_start boolean := false;
  v_start_reason text := NULL;
  v_can_complete boolean := false;
  v_complete_reason text := NULL;
  v_has_confirmed_any boolean := false;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service request does not exist.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  IF v_uid IS NOT NULL THEN
    IF v_uid IS DISTINCT FROM v_req.customer_id
       AND v_uid IS DISTINCT FROM v_provider_user_id
       AND NOT public.can_read_admin_requests()
       AND NOT public.can_read_admin_payments() THEN
      RAISE EXCEPTION 'FORBIDDEN: Not authorized to inspect payment gates for this request.';
    END IF;
  END IF;

  -- Strictly aggregate ONLY confirmed receipts matching request_id + agreed_currency
  -- (and matching agreement_version when present). Pending, rejected, mismatched-currency,
  -- and other-request receipts are unconditionally excluded.
  SELECT
    COALESCE(
      ROUND(
        SUM(pr.transferred_amount) FILTER (
          WHERE pr.status = 'confirmed'
            AND pr.currency_code = v_req.agreed_currency
            AND (pr.agreement_version IS NULL OR pr.agreement_version = v_req.agreement_version)
        ),
        2
      ),
      0::numeric(12, 2)
    ),
    COALESCE(
      ROUND(
        SUM(pr.transferred_amount) FILTER (
          WHERE pr.status = 'pending_review'
            AND pr.currency_code = v_req.agreed_currency
        ),
        2
      ),
      0::numeric(12, 2)
    ),
    COALESCE(
      COUNT(*) FILTER (
        WHERE pr.status = 'confirmed'
          AND pr.currency_code <> v_req.agreed_currency
      ),
      0
    )::integer,
    EXISTS (
      SELECT 1
      FROM public.payment_receipts pr2
      WHERE pr2.request_id = p_request_id
        AND pr2.status = 'confirmed'
    )
  INTO
    v_confirmed_amount,
    v_pending_amount,
    v_mismatched_confirmed_count,
    v_has_confirmed_any
  FROM public.payment_receipts pr
  WHERE pr.request_id = p_request_id;

  IF v_req.agreement_status <> 'approved' THEN
    v_total_agreed := v_req.agreed_amount;
    v_effective_upfront := v_req.upfront_required_amount;
    v_remaining_amount := CASE
      WHEN v_total_agreed IS NOT NULL THEN GREATEST(0::numeric(12, 2), ROUND(v_total_agreed - v_confirmed_amount, 2))
      ELSE NULL
    END;
    v_remaining_before_start := GREATEST(0::numeric(12, 2), ROUND(v_effective_upfront - v_confirmed_amount, 2));
    v_can_start := false;
    v_start_reason := CASE
      WHEN v_req.agreement_status = 'proposed' THEN 'agreement_pending_customer_approval'
      ELSE 'agreement_not_configured'
    END;
    v_can_complete := false;
    v_complete_reason := v_start_reason;

  ELSIF v_req.payment_timing = 'free_service'
        AND v_req.agreement_is_free = true
        AND v_req.agreed_amount = 0 THEN
    v_total_agreed := 0::numeric(12, 2);
    v_effective_upfront := 0::numeric(12, 2);
    v_remaining_amount := 0::numeric(12, 2);
    v_remaining_before_start := 0::numeric(12, 2);
    v_can_start := true;
    v_start_reason := NULL;
    v_can_complete := true;
    v_complete_reason := NULL;

  ELSIF v_req.agreed_amount IS NULL OR v_req.agreed_amount <= 0 THEN
    -- Safety rule: NULL or non-positive price is NEVER treated as a free service
    v_total_agreed := NULL;
    v_effective_upfront := 0::numeric(12, 2);
    v_remaining_amount := NULL;
    v_remaining_before_start := NULL;
    v_can_start := false;
    v_start_reason := 'missing_agreed_amount';
    v_can_complete := false;
    v_complete_reason := 'missing_agreed_amount';

  ELSE
    v_total_agreed := ROUND(v_req.agreed_amount, 2);

    IF v_req.payment_timing = 'upfront_full' THEN
      v_effective_upfront := v_total_agreed;
    ELSIF v_req.payment_timing = 'partial_deposit' THEN
      v_effective_upfront := ROUND(v_req.upfront_required_amount, 2);
      IF v_effective_upfront <= 0 OR v_effective_upfront >= v_total_agreed THEN
        -- Invalid deposit bounds fail closed
        v_can_start := false;
        v_start_reason := 'invalid_deposit_configuration';
        v_can_complete := false;
        v_complete_reason := 'invalid_deposit_configuration';
      END IF;
    ELSIF v_req.payment_timing = 'upon_completion' THEN
      v_effective_upfront := 0::numeric(12, 2);
    ELSE
      v_effective_upfront := GREATEST(0::numeric(12, 2), LEAST(ROUND(v_req.upfront_required_amount, 2), v_total_agreed));
    END IF;

    v_remaining_amount := GREATEST(0::numeric(12, 2), ROUND(v_total_agreed - v_confirmed_amount, 2));
    v_remaining_before_start := GREATEST(0::numeric(12, 2), ROUND(v_effective_upfront - v_confirmed_amount, 2));

    IF v_start_reason IS NULL THEN
      IF v_confirmed_amount >= v_effective_upfront THEN
        v_can_start := true;
        v_start_reason := NULL;
      ELSE
        v_can_start := false;
        v_start_reason := CASE
          WHEN v_req.payment_timing = 'partial_deposit' THEN 'deposit_payment_required'
          ELSE 'upfront_payment_required'
        END;
      END IF;
    END IF;

    IF v_complete_reason IS NULL THEN
      IF v_confirmed_amount >= v_total_agreed THEN
        v_can_complete := true;
        v_complete_reason := NULL;
      ELSE
        v_can_complete := false;
        v_complete_reason := 'full_payment_required';
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'request_status', v_req.status,
    'agreement_status', v_req.agreement_status,
    'agreement_version', v_req.agreement_version,
    'agreement_is_free', v_req.agreement_is_free,
    'agreement_locked', (v_req.agreement_status = 'approved' OR v_has_confirmed_any),
    'payment_timing', v_req.payment_timing,
    'agreed_currency', v_req.agreed_currency,
    'total_agreed_amount', v_total_agreed,
    'upfront_required_amount', v_effective_upfront,
    'confirmed_amount', v_confirmed_amount,
    'pending_review_amount', v_pending_amount,
    'remaining_amount', v_remaining_amount,
    'remaining_before_start', v_remaining_before_start,
    'mismatched_currency_confirmed_count', v_mismatched_confirmed_count,
    'can_start_execution', v_can_start,
    'start_block_reason', v_start_reason,
    'can_complete_order', v_can_complete,
    'complete_block_reason', v_complete_reason
  );
END;
$$;

REVOKE ALL ON FUNCTION public.compute_request_payment_gate(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.compute_request_payment_gate(uuid) TO authenticated, service_role;

-- ============================================================================
-- 6. Hardened Triggers on `public.service_requests` & `public.payment_receipts`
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
  v_financial_changed boolean := false;
  v_delivery_completion_changed boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Prevent clients from inserting pre-approved financial agreements or completion flags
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
      NEW.completed_at := NULL;
      NEW.completed_by := NULL;
      NEW.current_delivery_id := NULL;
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
  );

  v_delivery_completion_changed := (
    NEW.current_delivery_id IS DISTINCT FROM OLD.current_delivery_id
    OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
    OR NEW.completed_by IS DISTINCT FROM OLD.completed_by
  );

  -- Enforce that ALL financial agreement changes happen strictly via trusted WP-01 RPCs
  IF v_financial_changed AND v_uid IS NOT NULL THEN
    IF v_ctx NOT IN ('propose_agreement', 'approve_agreement') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Financial agreement fields can only be updated via authorized agreement RPCs.';
    END IF;

    -- Defense-in-depth lock: once approved, financial fields can NEVER change again
    IF OLD.agreement_status = 'approved' THEN
      RAISE EXCEPTION 'AGREEMENT_LOCKED: Approved financial agreements are permanently immutable.';
    END IF;
  END IF;

  -- Enforce that delivery/completion metadata only changes via trusted WP-01 RPCs
  IF v_delivery_completion_changed AND v_uid IS NOT NULL THEN
    IF v_ctx NOT IN ('submit_delivery', 'confirm_delivery') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Delivery and completion metadata can only be updated via authorized delivery RPCs.';
    END IF;
  END IF;

  -- Terminal completed orders can never be mutated
  IF OLD.status = 'completed' AND v_uid IS NOT NULL THEN
    RAISE EXCEPTION 'COMPLETED_ORDER_LOCKED: Completed orders cannot be modified.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.protect_service_request_columns() FROM PUBLIC, anon, authenticated;

-- Strict State Machine Validation Trigger (closes ALL direct completion bypass paths)
CREATE OR REPLACE FUNCTION public.validate_service_request_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_actor_id uuid := auth.uid();
  v_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
  v_is_customer boolean := false;
  v_is_provider boolean := false;
  v_is_admin_force_cancel boolean := false;
  v_is_system_auto_cancel boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'INVALID_INITIAL_STATUS: New service requests must start in pending status.';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = NEW.status THEN
    RETURN NEW;
  END IF;

  -- Strictly forbid transitioning out of any terminal status (even for admins)
  IF OLD.status IN ('completed', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'TERMINAL_STATUS_LOCKED: Cannot transition request out of terminal status %.', OLD.status;
  END IF;

  -- Unconditionally forbid direct jumps to `completed` bypassing delivery
  IF NEW.status = 'completed' AND OLD.status <> 'delivered' THEN
    RAISE EXCEPTION 'DIRECT_COMPLETION_FORBIDDEN: Orders cannot transition directly from % to completed without delivery and customer confirmation.', OLD.status;
  END IF;

  -- Trusted Admin Emergency Force Cancel (active non-terminal -> cancelled ONLY)
  v_is_admin_force_cancel := (
    NEW.status = 'cancelled'
    AND current_setting('app.admin_force_cancel_active', true) = 'true'
    AND v_actor_id IS NOT NULL
    AND public.has_admin_permission('requests:manage')
  );

  IF v_is_admin_force_cancel THEN
    RETURN NEW;
  END IF;

  -- Trusted System Auto-Cancel (`pending` -> `cancelled` ONLY)
  v_is_system_auto_cancel := (
    v_actor_id IS NULL
    AND OLD.status = 'pending'
    AND NEW.status = 'cancelled'
    AND current_setting('app.request_auto_cancel_active', true) = 'true'
  );

  IF v_is_system_auto_cancel THEN
    RETURN NEW;
  END IF;

  -- Resolve participant identity for authenticated actors (NEVER bypass checks for admins!)
  IF v_actor_id IS NOT NULL THEN
    v_is_customer := (OLD.customer_id = v_actor_id);

    SELECT EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = OLD.provider_id
        AND pp.user_id = v_actor_id
    ) INTO v_is_provider;
  END IF;

  -- Explicit state-by-state transition rules
  IF OLD.status = 'pending' THEN
    IF NEW.status IN ('accepted', 'rejected') THEN
      IF v_actor_id IS NOT NULL AND NOT v_is_provider THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can accept or reject a pending request.';
      END IF;
    ELSIF NEW.status = 'cancelled' THEN
      IF v_actor_id IS NOT NULL AND NOT v_is_customer THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the customer who submitted the request can cancel a pending request.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition from pending to %.', NEW.status;
    END IF;

  ELSIF OLD.status = 'accepted' THEN
    IF NEW.status = 'in_progress' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_provider OR v_ctx <> 'start_execution') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Starting execution requires the assigned provider and start_service_request_execution RPC.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition from accepted to %.', NEW.status;
    END IF;

  ELSIF OLD.status = 'in_progress' THEN
    IF NEW.status = 'delivered' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_provider OR v_ctx <> 'submit_delivery') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Submitting work delivery requires the assigned provider and submit_request_delivery RPC.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition from in_progress to %.', NEW.status;
    END IF;

  ELSIF OLD.status = 'delivered' THEN
    IF NEW.status = 'revision_requested' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_customer OR v_ctx <> 'request_revision') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Requesting delivery revisions requires the customer owner and request_delivery_revision RPC.';
      END IF;
    ELSIF NEW.status = 'completed' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_customer OR v_ctx <> 'confirm_delivery') THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the customer owner may confirm delivery receipt and complete the order via confirm_request_delivery_and_complete.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition from delivered to %.', NEW.status;
    END IF;

  ELSIF OLD.status = 'revision_requested' THEN
    IF NEW.status = 'in_progress' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_provider OR v_ctx <> 'start_execution') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Resuming work on revisions requires the assigned provider and start_service_request_execution RPC.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot transition from revision_requested to %.', NEW.status;
    END IF;

  ELSE
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Unsupported transition from % to %.', OLD.status, NEW.status;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_service_request_status_transition() FROM PUBLIC, anon, authenticated;

-- Harden `validate_payment_receipt_lifecycle()` for new statuses, agreement_version binding,
-- and mandatory atomic lock-ordered review RPC
CREATE OR REPLACE FUNCTION public.validate_payment_receipt_lifecycle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
  v_req record;
  v_provider_user_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF v_uid IS NOT NULL AND NOT public.is_active_admin() THEN
      RAISE EXCEPTION 'Payment receipt records cannot be deleted.';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT id, customer_id, provider_id, status, agreement_status, agreement_version, agreement_is_free
    INTO v_req
    FROM public.service_requests
    WHERE id = NEW.request_id;

    IF v_req.id IS NULL THEN
      RAISE EXCEPTION 'Target service request was not found.';
    END IF;

    IF v_req.status NOT IN ('accepted', 'in_progress', 'delivered', 'revision_requested') THEN
      RAISE EXCEPTION 'Transfer receipts can only be submitted on active post-acceptance requests.';
    END IF;

    IF v_uid IS NOT NULL THEN
      IF v_req.agreement_status <> 'approved' THEN
        RAISE EXCEPTION 'AGREEMENT_NOT_APPROVED: Customer must approve the financial agreement before uploading a transfer receipt.';
      END IF;
      IF v_req.agreement_is_free = true THEN
        RAISE EXCEPTION 'FREE_SERVICE_NO_RECEIPT: Transfer receipts are not applicable to free services.';
      END IF;
    END IF;

    IF NEW.customer_id IS DISTINCT FROM v_req.customer_id
       OR NEW.provider_id IS DISTINCT FROM v_req.provider_id THEN
      RAISE EXCEPTION 'Receipt customer_id and provider_id must match the linked service request.';
    END IF;

    IF v_uid IS NOT NULL AND NOT public.is_active_admin() THEN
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

    -- Stamp the approved agreement version automatically on every new receipt
    IF v_req.agreement_version > 0 THEN
      NEW.agreement_version := v_req.agreement_version;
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
  IF OLD.status IN ('confirmed', 'rejected') THEN
    RAISE EXCEPTION 'Reviewed payment receipts are immutable and cannot be modified.';
  END IF;

  IF v_uid IS NOT NULL AND v_ctx <> 'review_receipt' THEN
    RAISE EXCEPTION 'RPC_REQUIRED: Payment receipts must be reviewed via review_payment_receipt_atomic.';
  END IF;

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
     OR NEW.agreement_version IS DISTINCT FROM OLD.agreement_version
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

-- ============================================================================
-- 7. Update Status History & Notification Triggers for WP-01 Milestones
-- ============================================================================
CREATE OR REPLACE FUNCTION public.record_service_request_status_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_type text;
  v_provider_user_id uuid;
  v_is_system_auto_cancel boolean := false;
  v_is_admin_force_cancel boolean := false;
  v_auto_cancel_days_raw text;
  v_auto_cancel_days integer;
  v_admin_reason text;
  v_wp01_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
  v_delivery_ver text := NULLIF(current_setting('app.wp01_delivery_version', true), '');
  v_revision_reason text := NULLIF(btrim(COALESCE(current_setting('app.wp01_revision_reason', true), '')), '');
  v_reason_code text := NULL;
  v_reason text := NULL;
  v_metadata jsonb := NULL;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_actor_id := COALESCE(auth.uid(), NEW.customer_id);
    v_actor_type := CASE
      WHEN v_actor_id = NEW.customer_id THEN 'customer'
      ELSE 'admin'
    END;

    INSERT INTO public.request_status_history (
      request_id, previous_status, new_status, changed_by, actor_type,
      reason_code, reason, metadata, created_at
    ) VALUES (
      NEW.id, NULL, NEW.status, v_actor_id, v_actor_type,
      NULL, NULL, NULL, timezone('utc', now())
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    v_actor_id := auth.uid();

    v_is_system_auto_cancel := (
      v_actor_id IS NULL
      AND OLD.status = 'pending'
      AND NEW.status = 'cancelled'
      AND current_setting('app.request_auto_cancel_active', true) = 'true'
    );

    v_is_admin_force_cancel := (
      v_actor_id IS NOT NULL
      AND NEW.status = 'cancelled'
      AND current_setting('app.admin_force_cancel_active', true) = 'true'
      AND public.has_admin_permission('requests:manage')
    );

    IF v_is_system_auto_cancel THEN
      v_auto_cancel_days_raw := current_setting('app.request_auto_cancel_days', true);
      v_auto_cancel_days := CASE
        WHEN v_auto_cancel_days_raw ~ '^[0-9]+$' THEN v_auto_cancel_days_raw::integer
        ELSE public.get_request_auto_cancel_days()
      END;

      v_actor_id := NULL;
      v_actor_type := 'system';
      v_reason_code := 'auto_cancelled_unaccepted';
      v_reason := format(
        'Automatically cancelled by the system because the provider did not accept the request within %s.',
        CASE
          WHEN v_auto_cancel_days = 1 THEN '1 day'
          ELSE format('%s days', v_auto_cancel_days)
        END
      );
      v_metadata := jsonb_build_object(
        'expiration_days', v_auto_cancel_days,
        'policy_key', 'request_auto_cancel_days'
      );

    ELSIF v_is_admin_force_cancel THEN
      v_admin_reason := NULLIF(btrim(COALESCE(current_setting('app.admin_force_cancel_reason', true), '')), '');
      v_actor_type := 'admin';
      v_reason_code := 'admin_force_cancelled';
      v_reason := CASE WHEN v_admin_reason IS NOT NULL THEN left(v_admin_reason, 500) ELSE NULL END;
      v_metadata := jsonb_build_object(
        'intervention', 'admin_force_cancel',
        'previous_status', OLD.status,
        'admin_id', v_actor_id
      );

    ELSE
      SELECT pp.user_id INTO v_provider_user_id
      FROM public.provider_profiles pp
      WHERE pp.id = NEW.provider_id;

      IF v_actor_id IS NULL THEN
        IF NEW.status IN ('accepted', 'rejected', 'in_progress', 'delivered') THEN
          v_actor_id := COALESCE(v_provider_user_id, NEW.customer_id);
        ELSE
          v_actor_id := NEW.customer_id;
        END IF;
      END IF;

      IF v_actor_id = NEW.customer_id THEN
        v_actor_type := 'customer';
      ELSIF v_provider_user_id IS NOT NULL AND v_actor_id = v_provider_user_id THEN
        v_actor_type := 'provider';
      ELSE
        v_actor_type := 'admin';
      END IF;

      IF v_wp01_ctx = 'submit_delivery' AND NEW.status = 'delivered' THEN
        v_reason_code := 'delivery_submitted';
        v_metadata := jsonb_build_object(
          'delivery_id', NEW.current_delivery_id,
          'version_number', CASE WHEN v_delivery_ver ~ '^[0-9]+$' THEN v_delivery_ver::integer ELSE NULL END
        );
      ELSIF v_wp01_ctx = 'request_revision' AND NEW.status = 'revision_requested' THEN
        v_reason_code := 'revision_requested';
        v_reason := CASE WHEN v_revision_reason IS NOT NULL THEN left(v_revision_reason, 2000) ELSE NULL END;
        v_metadata := jsonb_build_object(
          'delivery_id', NEW.current_delivery_id
        );
      ELSIF v_wp01_ctx = 'confirm_delivery' AND NEW.status = 'completed' THEN
        v_reason_code := 'customer_confirmed_delivery';
        v_metadata := jsonb_build_object(
          'delivery_id', NEW.current_delivery_id,
          'version_number', CASE WHEN v_delivery_ver ~ '^[0-9]+$' THEN v_delivery_ver::integer ELSE NULL END
        );
      END IF;
    END IF;

    INSERT INTO public.request_status_history (
      request_id, previous_status, new_status, changed_by, actor_type,
      reason_code, reason, metadata, created_at
    ) VALUES (
      NEW.id, OLD.status, NEW.status, v_actor_id, v_actor_type,
      v_reason_code, v_reason, v_metadata, timezone('utc', now())
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_service_request_status_history() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.handle_service_request_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_provider_user_id uuid;
  v_service_title_ar text;
  v_service_title_en text;
  v_service_title text;
  v_customer_locale text := 'ar';
  v_provider_locale text := 'ar';
  v_recipient_id uuid;
  v_notif_type text;
  v_title text;
  v_message text;
  v_is_system_auto_cancel boolean := false;
  v_is_admin_force_cancel boolean := false;
  v_auto_cancel_days_raw text;
  v_auto_cancel_days integer;
  v_admin_reason text;
  v_revision_reason text := NULLIF(btrim(COALESCE(current_setting('app.wp01_revision_reason', true), '')), '');
  v_delivery_ver text := NULLIF(current_setting('app.wp01_delivery_version', true), '');
  v_days_label_ar text;
  v_days_label_en text;
  v_customer_service_title text;
  v_provider_service_title text;
BEGIN
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = NEW.service_id;

  v_service_title := COALESCE(v_service_title_ar, 'خدمة');

  SELECT COALESCE(p.preferred_locale, 'ar')
  INTO v_customer_locale
  FROM public.profiles p
  WHERE p.id = NEW.customer_id;

  IF v_provider_user_id IS NOT NULL THEN
    SELECT COALESCE(p.preferred_locale, 'ar')
    INTO v_provider_locale
    FROM public.profiles p
    WHERE p.id = v_provider_user_id;
  END IF;

  v_customer_service_title := CASE
    WHEN v_customer_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
    ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
  END;

  v_provider_service_title := CASE
    WHEN v_provider_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
    ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
  END;

  -- Event A: Provider receives a new service request
  IF TG_OP = 'INSERT' THEN
    IF v_provider_user_id IS NULL THEN
      RETURN NEW;
    END IF;

    v_recipient_id := v_provider_user_id;
    v_notif_type := 'request_received';
    IF v_provider_locale = 'en' THEN
      v_title := 'New service request';
      v_message := format('You received a new request for "%s". Review the details and respond.', v_provider_service_title);
    ELSE
      v_title := 'طلب خدمة جديد';
      v_message := format('وصلك طلب جديد على خدمة "%s". يمكنك مراجعة التفاصيل والرد على الطلب.', v_provider_service_title);
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.notifications n
      WHERE n.recipient_id = v_recipient_id
        AND n.type = v_notif_type
        AND n.related_entity_id = NEW.id
        AND n.created_at >= timezone('utc', now()) - interval '5 minutes'
    ) THEN
      INSERT INTO public.notifications (
        recipient_id, type, title, message, related_entity_id, is_read
      ) VALUES (
        v_recipient_id, v_notif_type, v_title, left(v_message, 1000), NEW.id, false
      );
    END IF;

    RETURN NEW;
  END IF;

  -- Event B: Request status updated
  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    v_is_system_auto_cancel := (
      auth.uid() IS NULL
      AND OLD.status = 'pending'
      AND NEW.status = 'cancelled'
      AND current_setting('app.request_auto_cancel_active', true) = 'true'
    );

    v_is_admin_force_cancel := (
      auth.uid() IS NOT NULL
      AND NEW.status = 'cancelled'
      AND current_setting('app.admin_force_cancel_active', true) = 'true'
      AND public.has_admin_permission('requests:manage')
    );

    -- B1: System automatic expiration
    IF v_is_system_auto_cancel THEN
      v_auto_cancel_days_raw := current_setting('app.request_auto_cancel_days', true);
      v_auto_cancel_days := CASE
        WHEN v_auto_cancel_days_raw ~ '^[0-9]+$' THEN v_auto_cancel_days_raw::integer
        ELSE public.get_request_auto_cancel_days()
      END;

      v_days_label_ar := CASE
        WHEN v_auto_cancel_days = 1 THEN 'يوم واحد'
        WHEN v_auto_cancel_days = 2 THEN 'يومين'
        WHEN v_auto_cancel_days BETWEEN 3 AND 10 THEN format('%s أيام', v_auto_cancel_days)
        ELSE format('%s يوماً', v_auto_cancel_days)
      END;

      v_days_label_en := CASE
        WHEN v_auto_cancel_days = 1 THEN '1 day'
        ELSE format('%s days', v_auto_cancel_days)
      END;

      IF NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.recipient_id = NEW.customer_id
          AND n.related_entity_id = NEW.id
          AND n.type = 'request_auto_cancelled'
      ) THEN
        IF v_customer_locale = 'en' THEN
          v_title := 'Service request expired automatically';
          v_message := format('Your request for "%s" was automatically cancelled because the provider did not accept it within %s.', v_customer_service_title, v_days_label_en);
        ELSE
          v_title := 'تم إلغاء طلب الخدمة تلقائياً';
          v_message := format('تم إلغاء طلبك لخدمة "%s" تلقائياً لانتهاء مدة الانتظار (%s) دون قبول مقدم الخدمة.', v_customer_service_title, v_days_label_ar);
        END IF;

        INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
        VALUES (NEW.customer_id, 'request_auto_cancelled', v_title, left(v_message, 1000), NEW.id, false);
      END IF;

      IF v_provider_user_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.recipient_id = v_provider_user_id
          AND n.related_entity_id = NEW.id
          AND n.type = 'request_cancelled'
      ) THEN
        IF v_provider_locale = 'en' THEN
          v_title := 'Pending service request expired';
          v_message := format('A pending request for "%s" was automatically cancelled because it was not accepted within %s.', v_provider_service_title, v_days_label_en);
        ELSE
          v_title := 'انتهاء صلاحية طلب خدمة معلق';
          v_message := format('تم إلغاء الطلب المعلّق على خدمة "%s" تلقائياً لعدم قبوله خلال مدة الانتظار (%s).', v_provider_service_title, v_days_label_ar);
        END IF;

        INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
        VALUES (v_provider_user_id, 'request_cancelled', v_title, left(v_message, 1000), NEW.id, false);
      END IF;

      RETURN NEW;
    END IF;

    -- B2: Administrative Emergency Force Cancel
    IF v_is_admin_force_cancel THEN
      v_admin_reason := NULLIF(btrim(COALESCE(current_setting('app.admin_force_cancel_reason', true), '')), '');

      IF v_customer_locale = 'en' THEN
        v_title := 'Service request cancelled by administration';
        v_message := left(
          CASE
            WHEN v_admin_reason IS NOT NULL THEN format('Your service request for "%s" was cancelled by platform administration. Reason: %s', v_customer_service_title, v_admin_reason)
            ELSE format('Your service request for "%s" was cancelled by platform administration.', v_customer_service_title)
          END, 1000
        );
      ELSE
        v_title := 'تم إلغاء طلب الخدمة من قبل الإدارة';
        v_message := left(
          CASE
            WHEN v_admin_reason IS NOT NULL THEN format('قامت إدارة المنصة بإلغاء طلبك لخدمة "%s". السبب: %s', v_customer_service_title, v_admin_reason)
            ELSE format('قامت إدارة المنصة بإلغاء طلبك لخدمة "%s".', v_customer_service_title)
          END, 1000
        );
      END IF;

      INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
      VALUES (NEW.customer_id, 'request_status_changed', v_title, v_message, NEW.id, false);

      IF v_provider_user_id IS NOT NULL AND v_provider_user_id <> NEW.customer_id THEN
        IF v_provider_locale = 'en' THEN
          v_title := 'Service request cancelled by administration';
          v_message := left(
            CASE
              WHEN v_admin_reason IS NOT NULL THEN format('A service request for "%s" was cancelled by platform administration. Reason: %s', v_provider_service_title, v_admin_reason)
              ELSE format('A service request for "%s" was cancelled by platform administration.', v_provider_service_title)
            END, 1000
          );
        ELSE
          v_title := 'تم إلغاء طلب خدمة من قبل الإدارة';
          v_message := left(
            CASE
              WHEN v_admin_reason IS NOT NULL THEN format('قامت إدارة المنصة بإلغاء الطلب المرتبط بخدمة "%s". السبب: %s', v_provider_service_title, v_admin_reason)
              ELSE format('قامت إدارة المنصة بإلغاء الطلب المرتبط بخدمة "%s".', v_provider_service_title)
            END, 1000
          );
        END IF;

        INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
        VALUES (v_provider_user_id, 'request_cancelled', v_title, v_message, NEW.id, false);
      END IF;

      RETURN NEW;
    END IF;

    -- B3: Standard participant-driven lifecycle transitions
    IF NEW.status = 'cancelled' THEN
      IF v_provider_user_id IS NULL THEN RETURN NEW; END IF;
      v_recipient_id := v_provider_user_id;
      v_notif_type := 'request_cancelled';
      IF v_provider_locale = 'en' THEN
        v_title := 'Service request cancelled';
        v_message := format('The customer cancelled the request for "%s".', v_provider_service_title);
      ELSE
        v_title := 'تم إلغاء طلب الخدمة';
        v_message := format('قام العميل بإلغاء الطلب المتعلق بخدمة "%s".', v_provider_service_title);
      END IF;

    ELSIF NEW.status = 'accepted' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_accepted';
      IF v_customer_locale = 'en' THEN
        v_title := 'Your request was accepted';
        v_message := format('The provider accepted your request for "%s". Review and approve the financial agreement next.', v_customer_service_title);
      ELSE
        v_title := 'تم قبول طلبك';
        v_message := format('وافق مقدم الخدمة على طلبك لخدمة "%s". يمكنك مراجعة الاتفاق المالي والموافقة عليه للبدء.', v_customer_service_title);
      END IF;

    ELSIF NEW.status = 'rejected' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_rejected';
      IF v_customer_locale = 'en' THEN
        v_title := 'Service request declined';
        v_message := format('The provider was unable to accept your request for "%s".', v_customer_service_title);
      ELSE
        v_title := 'تحديث حول طلب الخدمة';
        v_message := format('اعتذر مقدم الخدمة عن قبول طلبك لخدمة "%s".', v_customer_service_title);
      END IF;

    ELSIF NEW.status = 'in_progress' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_in_progress';
      IF v_customer_locale = 'en' THEN
        v_title := CASE WHEN OLD.status = 'revision_requested' THEN 'Work resumed on your revisions' ELSE 'Your request is now in progress' END;
        v_message := CASE
          WHEN OLD.status = 'revision_requested' THEN format('The provider resumed work on your revision notes for "%s".', v_customer_service_title)
          ELSE format('The provider has started working on your request for "%s".', v_customer_service_title)
        END;
      ELSE
        v_title := CASE WHEN OLD.status = 'revision_requested' THEN 'استئناف العمل على التعديلات' ELSE 'طلبك قيد التنفيذ الآن' END;
        v_message := CASE
          WHEN OLD.status = 'revision_requested' THEN format('استأنف مقدم الخدمة العمل لتنفيذ التعديلات المطلوبة على خدمة "%s".', v_customer_service_title)
          ELSE format('بدأ مقدم الخدمة العمل على طلبك لخدمة "%s".', v_customer_service_title)
        END;
      END IF;

    ELSIF NEW.status = 'delivered' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_delivered';
      IF v_customer_locale = 'en' THEN
        v_title := 'Work delivery submitted for your review';
        v_message := format(
          'The provider submitted delivery%s for "%s". Review the work to confirm receipt or request revisions.',
          CASE WHEN v_delivery_ver IS NOT NULL THEN ' #' || v_delivery_ver ELSE '' END,
          v_customer_service_title
        );
      ELSE
        v_title := 'تم تسليم العمل وبانتظار مراجعتك';
        v_message := format(
          'قدّم مقدم الخدمة التسليم%s لخدمة "%s". يرجى مراجعة العمل لتأكيد الاستلام أو طلب تعديلات.',
          CASE WHEN v_delivery_ver IS NOT NULL THEN ' رقم ' || v_delivery_ver ELSE '' END,
          v_customer_service_title
        );
      END IF;

    ELSIF NEW.status = 'revision_requested' THEN
      IF v_provider_user_id IS NULL THEN RETURN NEW; END IF;
      v_recipient_id := v_provider_user_id;
      v_notif_type := 'delivery_revision_requested';
      IF v_provider_locale = 'en' THEN
        v_title := 'Customer requested delivery revisions';
        v_message := left(
          CASE
            WHEN v_revision_reason IS NOT NULL THEN format('The customer requested revisions on "%s": %s', v_provider_service_title, v_revision_reason)
            ELSE format('The customer requested revisions on your delivery for "%s".', v_provider_service_title)
          END, 1000
        );
      ELSE
        v_title := 'طلب العميل تعديلات على التسليم';
        v_message := left(
          CASE
            WHEN v_revision_reason IS NOT NULL THEN format('طلب العميل تعديلات على تسليم خدمة "%s": %s', v_provider_service_title, v_revision_reason)
            ELSE format('طلب العميل تعديلات على تسليم خدمة "%s".', v_provider_service_title)
          END, 1000
        );
      END IF;

    ELSIF NEW.status = 'completed' THEN
      -- Customer confirmed delivery receipt -> notify the provider (`delivery_confirmed` -> /provider/requests/[id])
      IF v_provider_user_id IS NULL THEN RETURN NEW; END IF;
      v_recipient_id := v_provider_user_id;
      v_notif_type := 'delivery_confirmed';
      IF v_provider_locale = 'en' THEN
        v_title := 'Customer confirmed delivery — Order completed';
        v_message := format('The customer confirmed receipt of your work for "%s" and marked the order completed.', v_provider_service_title);
      ELSE
        v_title := 'أكد العميل الاستلام واكتمل الطلب';
        v_message := format('أكد العميل استلام العمل لخدمة "%s" وتم إكمال الطلب بنجاح.', v_provider_service_title);
      END IF;

    ELSE
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_status_changed';
      v_title := 'تحديث حالة الطلب';
      v_message := format('تم تحديث حالة طلبك لخدمة "%s".', v_customer_service_title);
    END IF;

    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_recipient_id, v_notif_type, left(v_title, 250), left(v_message, 1000), NEW.id, false
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_service_request_notification() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 8. Atomic, Lock-Ordered WP-01 RPCs
--    Strict lock order across ALL RPCs: `service_requests` FOR UPDATE FIRST,
--    then child rows (`payment_receipts` or `request_deliveries`) SECOND.
-- ============================================================================

-- 8.1 Provider proposes financial agreement (locked once customer approves or confirmed receipt exists)
CREATE OR REPLACE FUNCTION public.propose_request_financial_agreement(
  p_request_id uuid,
  p_payment_timing text,
  p_agreed_amount numeric,
  p_agreed_currency text,
  p_upfront_required_amount numeric DEFAULT 0,
  p_payment_terms_note text DEFAULT NULL,
  p_is_free boolean DEFAULT false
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
  v_service_title_ar text;
  v_service_title_en text;
  v_customer_locale text := 'ar';
  v_clean_note text := NULLIF(btrim(COALESCE(p_payment_terms_note, '')), '');
  v_clean_currency text := upper(btrim(COALESCE(p_agreed_currency, 'YER')));
  v_clean_timing text := lower(btrim(COALESCE(p_payment_timing, '')));
  v_final_amount numeric(12, 2);
  v_final_upfront numeric(12, 2);
  v_final_is_free boolean := COALESCE(p_is_free, false);
  v_next_version integer;
  v_has_confirmed boolean := false;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_currency NOT IN ('YER', 'SAR', 'USD') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Unsupported currency code.';
  END IF;

  IF v_clean_timing NOT IN ('upfront_full', 'partial_deposit', 'upon_completion', 'free_service') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid payment_timing model. Use upfront_full, partial_deposit, upon_completion, or free_service.';
  END IF;

  IF v_clean_note IS NOT NULL AND char_length(v_clean_note) > 600 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: payment_terms_note cannot exceed 600 characters.';
  END IF;

  -- Lock parent service_request FIRST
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

  IF v_provider_user_id IS NULL OR v_provider_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can propose financial agreement terms.';
  END IF;

  -- Allow proposing on `accepted`, or legacy unapproved `in_progress` requests
  IF v_req.status NOT IN ('accepted', 'in_progress') THEN
    RAISE EXCEPTION 'REQUEST_NOT_ELIGIBLE: Financial agreement can only be proposed while the order is accepted (or legacy unapproved in_progress).';
  END IF;

  IF v_req.agreement_status = 'approved' THEN
    RAISE EXCEPTION 'AGREEMENT_ALREADY_APPROVED: Financial agreement is locked after customer approval.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.payment_receipts pr
    WHERE pr.request_id = p_request_id
      AND pr.status = 'confirmed'
  ) INTO v_has_confirmed;

  IF v_has_confirmed THEN
    RAISE EXCEPTION 'CONFIRMED_RECEIPT_EXISTS: Financial agreement cannot be modified after a transfer receipt has been confirmed.';
  END IF;

  -- Validate exact money rules per payment model
  IF v_clean_timing = 'free_service' THEN
    IF v_final_is_free IS NOT TRUE THEN
      RAISE EXCEPTION 'FREE_SERVICE_EXPLICIT_FLAG_REQUIRED: Free service agreements require explicit agreement confirmation.';
    END IF;
    v_final_amount := 0::numeric(12, 2);
    v_final_upfront := 0::numeric(12, 2);
  ELSE
    IF v_final_is_free = true THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Paid payment models cannot set is_free = true.';
    END IF;
    IF p_agreed_amount IS NULL OR p_agreed_amount <= 0 OR p_agreed_amount > 999999999 THEN
      RAISE EXCEPTION 'AGREED_AMOUNT_REQUIRED: A valid positive agreed amount is required.';
    END IF;

    v_final_amount := ROUND(p_agreed_amount, 2);

    IF v_clean_timing = 'upfront_full' THEN
      v_final_upfront := v_final_amount;
    ELSIF v_clean_timing = 'partial_deposit' THEN
      IF p_upfront_required_amount IS NULL
         OR ROUND(p_upfront_required_amount, 2) <= 0
         OR ROUND(p_upfront_required_amount, 2) >= v_final_amount THEN
        RAISE EXCEPTION 'INVALID_DEPOSIT_AMOUNT: Partial deposit must be greater than 0 and strictly less than the total agreed amount.';
      END IF;
      v_final_upfront := ROUND(p_upfront_required_amount, 2);
    ELSIF v_clean_timing = 'upon_completion' THEN
      v_final_upfront := 0::numeric(12, 2);
    END IF;
  END IF;

  v_next_version := COALESCE(v_req.agreement_version, 0) + 1;

  PERFORM set_config('app.wp01_rpc_context', 'propose_agreement', true);

  UPDATE public.service_requests
  SET
    agreed_amount = v_final_amount,
    agreed_currency = v_clean_currency,
    payment_timing = v_clean_timing,
    upfront_required_amount = v_final_upfront,
    payment_terms_note = v_clean_note,
    agreement_is_free = v_final_is_free,
    agreement_status = 'proposed',
    agreement_version = v_next_version,
    agreement_proposed_at = timezone('utc', now()),
    agreement_proposed_by = v_uid,
    agreement_approved_at = NULL,
    agreement_approved_by = NULL
  WHERE id = v_req.id;

  -- Notify customer in their preferred locale
  SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = v_req.service_id;

  SELECT COALESCE(p.preferred_locale, 'ar')
  INTO v_customer_locale
  FROM public.profiles p
  WHERE p.id = v_req.customer_id;

  INSERT INTO public.notifications (
    recipient_id, type, title, message, related_entity_id, is_read
  ) VALUES (
    v_req.customer_id,
    'payment_terms_updated',
    CASE
      WHEN v_customer_locale = 'en' THEN 'Financial agreement proposed for your approval'
      ELSE 'تم اقتراح الاتفاق المالي بانتظار موافقتك'
    END,
    left(
      CASE
        WHEN v_customer_locale = 'en' THEN format(
          'The provider proposed financial terms for "%s" (%s %s). Review and approve the agreement before payment or execution.',
          COALESCE(v_service_title_en, v_service_title_ar, 'Service'),
          v_final_amount,
          v_clean_currency
        )
        ELSE format(
          'اقترح مقدم الخدمة شروط الاتفاق المالي لخدمة "%s" (%s %s). يرجى مراجعتها والموافقة عليها قبل التحويل أو بدء التنفيذ.',
          COALESCE(v_service_title_ar, v_service_title_en, 'خدمة'),
          v_final_amount,
          v_clean_currency
        )
      END,
      1000
    ),
    v_req.id,
    false
  );

  RETURN public.compute_request_payment_gate(v_req.id);
END;
$$;

REVOKE ALL ON FUNCTION public.propose_request_financial_agreement(uuid, text, numeric, text, numeric, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.propose_request_financial_agreement(uuid, text, numeric, text, numeric, text, boolean) TO authenticated;

-- 8.2 Customer explicitly approves proposed financial agreement (permanently locking terms)
CREATE OR REPLACE FUNCTION public.approve_request_financial_agreement(
  p_request_id uuid,
  p_expected_version integer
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
  v_provider_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Valid request_id and expected_version are required.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  IF v_req.customer_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the customer who owns this request can approve the financial agreement.';
  END IF;

  IF v_req.status NOT IN ('accepted', 'in_progress') THEN
    RAISE EXCEPTION 'REQUEST_NOT_ELIGIBLE: Financial agreement can only be approved on accepted or active legacy requests.';
  END IF;

  IF v_req.agreement_status = 'approved' THEN
    RAISE EXCEPTION 'AGREEMENT_ALREADY_APPROVED: Financial agreement is already approved.';
  END IF;

  IF v_req.agreement_status <> 'proposed' THEN
    RAISE EXCEPTION 'AGREEMENT_NOT_PROPOSED: Provider must propose financial terms before customer approval.';
  END IF;

  IF v_req.agreement_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'AGREEMENT_VERSION_MISMATCH: Agreement terms were updated. Please review the latest proposal before approving.';
  END IF;

  IF NOT (
    (v_req.payment_timing = 'free_service' AND v_req.agreement_is_free = true AND v_req.agreed_amount = 0)
    OR (v_req.agreement_is_free = false AND v_req.agreed_amount IS NOT NULL AND v_req.agreed_amount > 0)
  ) THEN
    RAISE EXCEPTION 'INVALID_AGREEMENT_STATE: Agreement amount is missing or invalid.';
  END IF;

  PERFORM set_config('app.wp01_rpc_context', 'approve_agreement', true);

  UPDATE public.service_requests
  SET
    agreement_status = 'approved',
    agreement_approved_at = timezone('utc', now()),
    agreement_approved_by = v_uid
  WHERE id = v_req.id;

  -- Notify provider
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  IF v_provider_user_id IS NOT NULL THEN
    SELECT COALESCE(p.preferred_locale, 'ar') INTO v_provider_locale
    FROM public.profiles p
    WHERE p.id = v_provider_user_id;

    SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
    INTO v_service_title_ar, v_service_title_en
    FROM public.services s
    WHERE s.id = v_req.service_id;

    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_provider_user_id,
      'agreement_approved',
      CASE
        WHEN v_provider_locale = 'en' THEN 'Customer approved the financial agreement'
        ELSE 'وافق العميل على الاتفاق المالي'
      END,
      left(
        CASE
          WHEN v_provider_locale = 'en' THEN format(
            'The customer approved the financial agreement for "%s". Terms are now locked.',
            COALESCE(v_service_title_en, v_service_title_ar, 'Service')
          )
          ELSE format(
            'وافق العميل على الاتفاق المالي لخدمة "%s" وأصبحت الشروط مثبتة.',
            COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
          )
        END,
        1000
      ),
      v_req.id,
      false
    );
  END IF;

  RETURN public.compute_request_payment_gate(v_req.id);
END;
$$;

REVOKE ALL ON FUNCTION public.approve_request_financial_agreement(uuid, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.approve_request_financial_agreement(uuid, integer) TO authenticated;

-- 8.3 Provider reviews a pending payment receipt atomically with strict lock order
CREATE OR REPLACE FUNCTION public.review_payment_receipt_atomic(
  p_receipt_id uuid,
  p_decision text,
  p_rejection_reason text DEFAULT NULL,
  p_provider_review_note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_clean_reason text := NULLIF(btrim(COALESCE(p_rejection_reason, '')), '');
  v_clean_note text := NULLIF(btrim(COALESCE(p_provider_review_note, '')), '');
  v_target_request_id uuid;
  v_req public.service_requests%ROWTYPE;
  v_receipt public.payment_receipts%ROWTYPE;
  v_provider_user_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_receipt_id IS NULL OR v_decision NOT IN ('confirmed', 'rejected') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Valid receipt_id and decision (confirmed | rejected) are required.';
  END IF;

  IF v_decision = 'rejected' AND (v_clean_reason IS NULL OR char_length(v_clean_reason) < 3 OR char_length(v_clean_reason) > 500) THEN
    RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: A rejection reason (3..500 chars) is required.';
  END IF;

  IF v_clean_note IS NOT NULL AND char_length(v_clean_note) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: provider_review_note cannot exceed 500 characters.';
  END IF;

  SELECT pr.request_id
  INTO v_target_request_id
  FROM public.payment_receipts pr
  WHERE pr.id = p_receipt_id;

  IF v_target_request_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Payment receipt was not found.';
  END IF;

  -- Lock parent `service_requests` FIRST, then `payment_receipts` SECOND
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = v_target_request_id
  FOR UPDATE;

  SELECT *
  INTO v_receipt
  FROM public.payment_receipts
  WHERE id = p_receipt_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Payment receipt was not found.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_receipt.provider_id;

  IF v_provider_user_id IS NULL OR v_provider_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can confirm or reject a payment receipt.';
  END IF;

  IF v_req.status IN ('rejected', 'cancelled', 'completed') THEN
    RAISE EXCEPTION 'REQUEST_TERMINAL: Cannot review receipts on a closed/terminal request.';
  END IF;

  IF v_receipt.status <> 'pending_review' THEN
    RAISE EXCEPTION 'RECEIPT_ALREADY_REVIEWED: Payment receipt has already been reviewed.';
  END IF;

  PERFORM set_config('app.wp01_rpc_context', 'review_receipt', true);

  UPDATE public.payment_receipts
  SET
    status = v_decision,
    reviewed_by = v_uid,
    reviewed_at = timezone('utc', now()),
    rejection_reason = CASE WHEN v_decision = 'rejected' THEN v_clean_reason ELSE NULL END,
    provider_review_note = v_clean_note
  WHERE id = v_receipt.id
    AND status = 'pending_review';

  RETURN jsonb_build_object(
    'receipt_id', v_receipt.id,
    'request_id', v_req.id,
    'status', v_decision,
    'payment_gate', public.compute_request_payment_gate(v_req.id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.review_payment_receipt_atomic(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.review_payment_receipt_atomic(uuid, text, text, text) TO authenticated;

-- 8.4 Provider starts execution (`accepted -> in_progress` gated by agreement + upfront payment)
--     OR resumes execution after customer revision (`revision_requested -> in_progress`)
CREATE OR REPLACE FUNCTION public.start_service_request_execution(
  p_request_id uuid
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
  v_gate jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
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

  IF v_provider_user_id IS NULL OR v_provider_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can start execution.';
  END IF;

  IF v_req.status NOT IN ('accepted', 'revision_requested') THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot start execution from status %.', v_req.status;
  END IF;

  v_gate := public.compute_request_payment_gate(v_req.id);

  IF v_req.status = 'accepted' AND COALESCE((v_gate->>'can_start_execution')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'PAYMENT_GATE_BLOCKED:%', COALESCE(v_gate->>'start_block_reason', 'upfront_payment_required');
  END IF;

  PERFORM set_config('app.wp01_rpc_context', 'start_execution', true);

  UPDATE public.service_requests
  SET status = 'in_progress'
  WHERE id = v_req.id
    AND status = v_req.status;

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'previous_status', v_req.status,
    'status', 'in_progress',
    'payment_gate', v_gate
  );
END;
$$;

REVOKE ALL ON FUNCTION public.start_service_request_execution(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.start_service_request_execution(uuid) TO authenticated;

-- 8.5 Provider submits immutable work delivery (`in_progress -> delivered`)
CREATE OR REPLACE FUNCTION public.submit_request_delivery(
  p_request_id uuid,
  p_delivery_mode text,
  p_summary text,
  p_completion_proof_note text DEFAULT NULL,
  p_external_links jsonb DEFAULT '[]'::jsonb,
  p_files jsonb DEFAULT '[]'::jsonb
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
  v_clean_mode text := lower(btrim(COALESCE(p_delivery_mode, '')));
  v_clean_summary text := NULLIF(btrim(COALESCE(p_summary, '')), '');
  v_clean_proof text := NULLIF(btrim(COALESCE(p_completion_proof_note, '')), '');
  v_links jsonb := COALESCE(p_external_links, '[]'::jsonb);
  v_files jsonb := COALESCE(p_files, '[]'::jsonb);
  v_sanitized_links jsonb := '[]'::jsonb;
  v_link_item jsonb;
  v_link_url text;
  v_link_label text;
  v_file_item jsonb;
  v_storage_path text;
  v_file_name text;
  v_mime_type text;
  v_file_size integer;
  v_sha256 text;
  v_existing_total_bytes bigint := 0;
  v_new_total_bytes bigint := 0;
  v_files_count integer := 0;
  v_links_count integer := 0;
  v_expected_prefix text;
  v_next_version integer;
  v_delivery_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_mode NOT IN ('digital_files', 'external_links', 'in_person_proof', 'mixed') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid delivery_mode.';
  END IF;

  IF v_clean_summary IS NULL OR char_length(v_clean_summary) < 10 OR char_length(v_clean_summary) > 4000 THEN
    RAISE EXCEPTION 'DELIVERY_SUMMARY_REQUIRED: Delivery summary must be between 10 and 4000 characters.';
  END IF;

  IF v_clean_proof IS NOT NULL AND (char_length(v_clean_proof) < 5 OR char_length(v_clean_proof) > 2000) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: completion_proof_note must be between 5 and 2000 characters.';
  END IF;

  IF jsonb_typeof(v_links) <> 'array' OR jsonb_array_length(v_links) > 5 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: external_links must be a JSON array with at most 5 items.';
  END IF;

  IF jsonb_typeof(v_files) <> 'array' OR jsonb_array_length(v_files) > 5 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: At most 5 files can be attached per delivery submission.';
  END IF;

  -- Lock service request FIRST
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

  IF v_provider_user_id IS NULL OR v_provider_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can submit work deliveries.';
  END IF;

  IF v_req.status <> 'in_progress' THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Deliveries can only be submitted while the order is in_progress.';
  END IF;

  IF v_req.agreement_status <> 'approved' THEN
    RAISE EXCEPTION 'AGREEMENT_NOT_APPROVED: Financial agreement must be approved by the customer before submitting a delivery.';
  END IF;

  -- Strictly validate every external link (HTTPS only, reject localhost/private hosts/control chars)
  FOR v_link_item IN SELECT * FROM jsonb_array_elements(v_links)
  LOOP
    IF jsonb_typeof(v_link_item) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_EXTERNAL_LINK: Each external link must be an object with url and label.';
    END IF;

    v_link_url := btrim(COALESCE(v_link_item->>'url', ''));
    v_link_label := left(btrim(COALESCE(NULLIF(v_link_item->>'label', ''), v_link_url)), 120);

    IF v_link_url !~* '^https://[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(:[0-9]{1,5})?(/[^\s<>"]*)?$'
       OR char_length(v_link_url) > 500
       OR v_link_url ~* '^https://(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.|169\.254\.|0\.0\.0\.0|\[::1\])' THEN
      RAISE EXCEPTION 'INVALID_EXTERNAL_LINK: External delivery links must be valid public HTTPS URLs.';
    END IF;

    v_sanitized_links := v_sanitized_links || jsonb_build_array(
      jsonb_build_object('label', v_link_label, 'url', v_link_url)
    );
    v_links_count := v_links_count + 1;
  END LOOP;

  -- Validate every attached file metadata & verify staged storage ownership
  v_expected_prefix := p_request_id::text || '/' || v_uid::text || '/';

  SELECT COALESCE(SUM(rdf.file_size), 0)
  INTO v_existing_total_bytes
  FROM public.request_delivery_files rdf
  WHERE rdf.request_id = p_request_id;

  FOR v_file_item IN SELECT * FROM jsonb_array_elements(v_files)
  LOOP
    IF jsonb_typeof(v_file_item) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_DELIVERY_FILE: Malformed file entry.';
    END IF;

    v_storage_path := btrim(COALESCE(v_file_item->>'storage_path', ''));
    v_file_name := left(btrim(COALESCE(v_file_item->>'file_name', '')), 180);
    v_mime_type := lower(btrim(COALESCE(v_file_item->>'mime_type', '')));
    v_file_size := COALESCE((v_file_item->>'file_size')::integer, 0);
    v_sha256 := NULLIF(lower(btrim(COALESCE(v_file_item->>'sha256_hex', ''))), '');

    IF left(v_storage_path, char_length(v_expected_prefix)) <> v_expected_prefix
       OR v_storage_path LIKE '%..%'
       OR v_storage_path LIKE '%\%' THEN
      RAISE EXCEPTION 'INVALID_STORAGE_PATH: Delivery file path does not belong to this request and provider.';
    END IF;

    IF v_mime_type NOT IN (
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/pdf',
      'application/zip',
      'text/plain',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    ) THEN
      RAISE EXCEPTION 'INVALID_FILE_TYPE: Unsupported or unsafe delivery MIME type.';
    END IF;

    IF v_file_size <= 0 OR v_file_size > 10485760 THEN
      RAISE EXCEPTION 'FILE_TOO_LARGE: Each delivery file must be between 1 byte and 10 MB.';
    END IF;

    IF v_file_name = '' THEN
      RAISE EXCEPTION 'INVALID_DELIVERY_FILE: File name is required.';
    END IF;

    -- Confirm the staged object actually exists in private `request-deliveries` bucket
    IF NOT EXISTS (
      SELECT 1
      FROM storage.objects o
      WHERE o.bucket_id = 'request-deliveries'
        AND o.name = v_storage_path
    ) THEN
      RAISE EXCEPTION 'STAGED_FILE_MISSING: Uploaded delivery file could not be verified in private storage.';
    END IF;

    v_new_total_bytes := v_new_total_bytes + v_file_size;
    v_files_count := v_files_count + 1;
  END LOOP;

  -- Enforce 25 MB cumulative delivery storage quota per request (Free Plan safe)
  IF (v_existing_total_bytes + v_new_total_bytes) > 26214400 THEN
    RAISE EXCEPTION 'REQUEST_STORAGE_QUOTA_EXCEEDED: Total delivery files for this request cannot exceed 25 MB.';
  END IF;

  -- Prevent empty deliveries per delivery_mode
  IF v_clean_mode = 'digital_files' AND v_files_count < 1 THEN
    RAISE EXCEPTION 'DELIVERY_ARTIFACT_REQUIRED: Digital file delivery requires at least one uploaded file.';
  ELSIF v_clean_mode = 'external_links' AND v_links_count < 1 THEN
    RAISE EXCEPTION 'DELIVERY_ARTIFACT_REQUIRED: External link delivery requires at least one valid HTTPS link.';
  ELSIF v_clean_mode = 'in_person_proof' AND (v_clean_proof IS NULL OR char_length(v_clean_proof) < 10) THEN
    RAISE EXCEPTION 'DELIVERY_ARTIFACT_REQUIRED: In-person or consultation delivery requires a completion proof note (at least 10 characters).';
  ELSIF v_clean_mode = 'mixed'
        AND v_files_count < 1
        AND v_links_count < 1
        AND (v_clean_proof IS NULL OR char_length(v_clean_proof) < 10) THEN
    RAISE EXCEPTION 'DELIVERY_ARTIFACT_REQUIRED: Provide at least one file, external HTTPS link, or completion proof note.';
  END IF;

  SELECT COALESCE(MAX(rd.version_number), 0) + 1
  INTO v_next_version
  FROM public.request_deliveries rd
  WHERE rd.request_id = p_request_id;

  PERFORM set_config('app.wp01_rpc_context', 'submit_delivery', true);
  PERFORM set_config('app.wp01_delivery_version', v_next_version::text, true);

  INSERT INTO public.request_deliveries (
    request_id,
    provider_id,
    submitted_by,
    version_number,
    delivery_mode,
    summary,
    completion_proof_note,
    external_links,
    review_status
  ) VALUES (
    v_req.id,
    v_req.provider_id,
    v_uid,
    v_next_version,
    v_clean_mode,
    v_clean_summary,
    v_clean_proof,
    v_sanitized_links,
    'pending_review'
  )
  RETURNING id INTO v_delivery_id;

  -- Attach verified staged files atomically
  FOR v_file_item IN SELECT * FROM jsonb_array_elements(v_files)
  LOOP
    INSERT INTO public.request_delivery_files (
      delivery_id,
      request_id,
      uploaded_by,
      storage_path,
      file_name,
      mime_type,
      file_size,
      sha256_hex
    ) VALUES (
      v_delivery_id,
      v_req.id,
      v_uid,
      btrim(v_file_item->>'storage_path'),
      left(btrim(v_file_item->>'file_name'), 180),
      lower(btrim(v_file_item->>'mime_type')),
      (v_file_item->>'file_size')::integer,
      NULLIF(lower(btrim(COALESCE(v_file_item->>'sha256_hex', ''))), '')
    );
  END LOOP;

  UPDATE public.service_requests
  SET
    status = 'delivered',
    current_delivery_id = v_delivery_id
  WHERE id = v_req.id
    AND status = 'in_progress';

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'delivery_id', v_delivery_id,
    'version_number', v_next_version,
    'files_count', v_files_count,
    'links_count', v_links_count,
    'status', 'delivered'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.submit_request_delivery(uuid, text, text, text, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_request_delivery(uuid, text, text, text, jsonb, jsonb) TO authenticated;

-- 8.6 Customer requests revisions on a delivered submission (`delivered -> revision_requested`)
CREATE OR REPLACE FUNCTION public.request_delivery_revision(
  p_request_id uuid,
  p_delivery_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_req public.service_requests%ROWTYPE;
  v_delivery public.request_deliveries%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL OR p_delivery_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id and delivery_id are required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 OR char_length(v_clean_reason) > 2000 THEN
    RAISE EXCEPTION 'REVISION_REASON_REQUIRED: A clear revision reason (5..2000 characters) is required.';
  END IF;

  -- Lock parent service_requests FIRST, then request_deliveries SECOND
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  IF v_req.customer_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the customer owner can request revisions.';
  END IF;

  IF v_req.status <> 'delivered' THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Revisions can only be requested while the order is in delivered status.';
  END IF;

  IF v_req.current_delivery_id IS DISTINCT FROM p_delivery_id THEN
    RAISE EXCEPTION 'STALE_DELIVERY_VERSION: Please review the latest delivery submission.';
  END IF;

  SELECT *
  INTO v_delivery
  FROM public.request_deliveries
  WHERE id = p_delivery_id
    AND request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND OR v_delivery.review_status <> 'pending_review' THEN
    RAISE EXCEPTION 'DELIVERY_ALREADY_REVIEWED: This delivery version is no longer pending review.';
  END IF;

  PERFORM set_config('app.wp01_rpc_context', 'request_revision', true);
  PERFORM set_config('app.wp01_revision_reason', left(v_clean_reason, 1800), true);

  UPDATE public.request_deliveries
  SET
    review_status = 'revision_requested',
    customer_feedback = v_clean_reason,
    reviewed_by = v_uid,
    reviewed_at = timezone('utc', now())
  WHERE id = v_delivery.id;

  UPDATE public.service_requests
  SET status = 'revision_requested'
  WHERE id = v_req.id
    AND status = 'delivered';

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'delivery_id', v_delivery.id,
    'version_number', v_delivery.version_number,
    'status', 'revision_requested'
  );
END;
$$;

REVOKE ALL ON FUNCTION public.request_delivery_revision(uuid, uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.request_delivery_revision(uuid, uuid, text) TO authenticated;

-- 8.7 Customer explicitly confirms delivery receipt and completes order (`delivered -> completed`)
--     Atomic, race-safe (`FOR UPDATE` on `service_requests` FIRST), verifies:
--       1. Active customer owner
--       2. Order is in `delivered` state
--       3. Expected latest delivery exists and is `pending_review` (no active revision)
--       4. Full payment gate satisfied (`can_complete_order = true`)
CREATE OR REPLACE FUNCTION public.confirm_request_delivery_and_complete(
  p_request_id uuid,
  p_expected_delivery_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_req public.service_requests%ROWTYPE;
  v_delivery public.request_deliveries%ROWTYPE;
  v_gate jsonb;
  v_completed_at timestamptz := timezone('utc', now());
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL OR p_expected_delivery_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id and expected_delivery_id are required.';
  END IF;

  -- Lock parent service_requests FIRST (serializes double-click & concurrent receipt confirmation)
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  IF v_req.customer_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the customer owner can confirm delivery receipt and complete this order.';
  END IF;

  IF v_req.status = 'completed' THEN
    RAISE EXCEPTION 'ALREADY_COMPLETED: This order has already been completed.';
  END IF;

  IF v_req.status <> 'delivered' THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Order must be in delivered status before customer receipt confirmation.';
  END IF;

  IF v_req.current_delivery_id IS NULL OR v_req.current_delivery_id IS DISTINCT FROM p_expected_delivery_id THEN
    RAISE EXCEPTION 'STALE_DELIVERY_VERSION: A newer delivery version exists. Please refresh and review the latest delivery.';
  END IF;

  -- Lock delivery row SECOND
  SELECT *
  INTO v_delivery
  FROM public.request_deliveries
  WHERE id = p_expected_delivery_id
    AND request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DELIVERY_NOT_FOUND: Valid delivery submission was not found.';
  END IF;

  IF v_delivery.review_status <> 'pending_review' THEN
    RAISE EXCEPTION 'DELIVERY_NOT_PENDING_REVIEW: This delivery has already been reviewed or has a pending revision.';
  END IF;

  -- Enforce mandatory full-payment gate (or explicit approved free_service)
  v_gate := public.compute_request_payment_gate(v_req.id);

  IF COALESCE((v_gate->>'can_complete_order')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'PAYMENT_GATE_BLOCKED:%', COALESCE(v_gate->>'complete_block_reason', 'full_payment_required');
  END IF;

  PERFORM set_config('app.wp01_rpc_context', 'confirm_delivery', true);
  PERFORM set_config('app.wp01_delivery_version', v_delivery.version_number::text, true);

  UPDATE public.request_deliveries
  SET
    review_status = 'accepted',
    reviewed_by = v_uid,
    reviewed_at = v_completed_at
  WHERE id = v_delivery.id;

  UPDATE public.service_requests
  SET
    status = 'completed',
    completed_at = v_completed_at,
    completed_by = v_uid
  WHERE id = v_req.id
    AND status = 'delivered';

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'delivery_id', v_delivery.id,
    'version_number', v_delivery.version_number,
    'status', 'completed',
    'completed_at', v_completed_at,
    'payment_gate', v_gate
  );
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_request_delivery_and_complete(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_request_delivery_and_complete(uuid, uuid) TO authenticated;

-- ============================================================================
-- 9. Update Admin Oversight RPCs for New Statuses & Read-Only Deliveries
--    (Preserves strict Admin Read-Only boundary: Admins can NEVER complete
--     orders or confirm receipts; Emergency Force Cancel covers active
--     non-terminal statuses including `delivered` and `revision_requested`.)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_list_service_requests(
  p_search text DEFAULT NULL,
  p_status text DEFAULT 'all',
  p_expiry_state text DEFAULT 'all',
  p_customer_id uuid DEFAULT NULL,
  p_provider_id uuid DEFAULT NULL,
  p_date_from timestamptz DEFAULT NULL,
  p_date_to timestamptz DEFAULT NULL,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_status text := lower(btrim(COALESCE(p_status, 'all')));
  v_expiry text := lower(btrim(COALESCE(p_expiry_state, 'all')));
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
  v_offset integer := GREATEST(0, COALESCE(p_offset, 0));
  v_auto_cancel_days integer := public.get_request_auto_cancel_days();
  v_warning_hours integer;
  v_now timestamptz := timezone('utc', now());
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
  v_stats jsonb;
  v_customers jsonb := '[]'::jsonb;
  v_providers jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_read_admin_requests() THEN
    RAISE EXCEPTION 'FORBIDDEN: requests:read permission required.';
  END IF;

  IF v_status NOT IN ('all', 'pending', 'accepted', 'in_progress', 'delivered', 'revision_requested', 'completed', 'rejected', 'cancelled') THEN
    v_status := 'all';
  END IF;

  IF v_expiry NOT IN ('all', 'overdue', 'expiring_soon') THEN
    v_expiry := 'all';
  END IF;

  v_warning_hours := LEAST(72, GREATEST(24, (v_auto_cancel_days * 24) / 4));

  SELECT jsonb_build_object(
    'total', count(*)::bigint,
    'pending', count(*) FILTER (WHERE sr.status = 'pending')::bigint,
    'accepted', count(*) FILTER (WHERE sr.status = 'accepted')::bigint,
    'in_progress', count(*) FILTER (WHERE sr.status = 'in_progress')::bigint,
    'delivered', count(*) FILTER (WHERE sr.status = 'delivered')::bigint,
    'revision_requested', count(*) FILTER (WHERE sr.status = 'revision_requested')::bigint,
    'completed', count(*) FILTER (WHERE sr.status = 'completed')::bigint,
    'rejected', count(*) FILTER (WHERE sr.status IN ('rejected', 'declined'))::bigint,
    'cancelled', count(*) FILTER (WHERE sr.status = 'cancelled')::bigint,
    'overdue_pending', count(*) FILTER (
      WHERE sr.status = 'pending'
        AND (sr.created_at + make_interval(days => v_auto_cancel_days)) <= v_now
    )::bigint,
    'expiring_soon_pending', count(*) FILTER (
      WHERE sr.status = 'pending'
        AND (sr.created_at + make_interval(days => v_auto_cancel_days)) > v_now
        AND (sr.created_at + make_interval(days => v_auto_cancel_days)) <= (v_now + make_interval(hours => v_warning_hours))
    )::bigint
  )
  INTO v_stats
  FROM public.service_requests sr;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('id', p.id, 'full_name', p.full_name, 'email', p.email)
      ORDER BY p.full_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_customers
  FROM public.profiles p
  WHERE EXISTS (SELECT 1 FROM public.service_requests sr WHERE sr.customer_id = p.id);

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('id', pp.id, 'display_name', pp.display_name)
      ORDER BY pp.display_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_providers
  FROM public.provider_profiles pp
  WHERE EXISTS (SELECT 1 FROM public.service_requests sr WHERE sr.provider_id = pp.id);

  WITH receipt_agg AS (
    SELECT
      pr.request_id,
      count(*)::integer AS receipts_count,
      count(*) FILTER (WHERE pr.status = 'pending_review')::integer AS pending_receipts_count,
      count(*) FILTER (WHERE pr.status = 'confirmed')::integer AS confirmed_receipts_count,
      (ARRAY_AGG(pr.status ORDER BY pr.created_at DESC))[1] AS latest_receipt_status
    FROM public.payment_receipts pr
    GROUP BY pr.request_id
  ),
  delivery_agg AS (
    SELECT
      rd.request_id,
      count(*)::integer AS deliveries_count
    FROM public.request_deliveries rd
    GROUP BY rd.request_id
  ),
  base AS (
    SELECT
      sr.id,
      sr.status,
      sr.delivery_type,
      sr.location,
      sr.description,
      sr.agreed_amount,
      sr.agreed_currency,
      sr.payment_timing,
      sr.agreement_status,
      sr.created_at,
      sr.updated_at,
      cp.id AS customer_id,
      cp.full_name AS customer_name,
      cp.email AS customer_email,
      cp.avatar_url AS customer_avatar_url,
      COALESCE(cp.account_status, 'active') AS customer_account_status,
      pp.id AS provider_id,
      pp.user_id AS provider_user_id,
      pp.display_name AS provider_name,
      pp.slug AS provider_slug,
      pp.verification_status::text AS provider_verification_status,
      ppr.avatar_url AS provider_avatar_url,
      s.id AS service_id,
      s.slug AS service_slug,
      s.title_ar AS service_title_ar,
      s.title_en AS service_title_en,
      COALESCE(ra.receipts_count, 0) AS receipts_count,
      COALESCE(ra.pending_receipts_count, 0) AS pending_receipts_count,
      COALESCE(ra.confirmed_receipts_count, 0) AS confirmed_receipts_count,
      COALESCE(da.deliveries_count, 0) AS deliveries_count,
      CASE
        WHEN COALESCE(ra.receipts_count, 0) = 0 THEN 'not_uploaded'
        WHEN COALESCE(ra.pending_receipts_count, 0) > 0 THEN 'pending_review'
        WHEN ra.latest_receipt_status = 'rejected' THEN 'rejected'
        WHEN COALESCE(ra.confirmed_receipts_count, 0) > 0 THEN 'confirmed'
        ELSE 'rejected'
      END AS payment_status,
      CASE
        WHEN sr.status = 'pending' THEN (sr.created_at + make_interval(days => v_auto_cancel_days))
        ELSE NULL
      END AS auto_cancel_at,
      CASE
        WHEN sr.status <> 'pending' THEN 'none'
        WHEN (sr.created_at + make_interval(days => v_auto_cancel_days)) <= v_now THEN 'overdue'
        WHEN (sr.created_at + make_interval(days => v_auto_cancel_days)) <= (v_now + make_interval(hours => v_warning_hours)) THEN 'expiring_soon'
        ELSE 'within_window'
      END AS expiry_state,
      (sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')) AS can_force_cancel
    FROM public.service_requests sr
    INNER JOIN public.profiles cp ON cp.id = sr.customer_id
    INNER JOIN public.provider_profiles pp ON pp.id = sr.provider_id
    INNER JOIN public.profiles ppr ON ppr.id = pp.user_id
    INNER JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN receipt_agg ra ON ra.request_id = sr.id
    LEFT JOIN delivery_agg da ON da.request_id = sr.id
  ),
  filtered AS (
    SELECT b.*, count(*) OVER() AS full_count
    FROM base b
    WHERE
      (
        v_status = 'all'
        OR (v_status = 'rejected' AND b.status IN ('rejected', 'declined'))
        OR b.status = v_status
      )
      AND (v_expiry = 'all' OR b.expiry_state = v_expiry)
      AND (p_customer_id IS NULL OR b.customer_id = p_customer_id)
      AND (p_provider_id IS NULL OR b.provider_id = p_provider_id)
      AND (p_date_from IS NULL OR b.created_at >= p_date_from)
      AND (p_date_to IS NULL OR b.created_at <= p_date_to)
      AND (
        v_search IS NULL
        OR b.id::text ILIKE '%' || v_search || '%'
        OR b.customer_name ILIKE '%' || v_search || '%'
        OR COALESCE(b.customer_email, '') ILIKE '%' || v_search || '%'
        OR b.provider_name ILIKE '%' || v_search || '%'
        OR b.service_title_ar ILIKE '%' || v_search || '%'
        OR COALESCE(b.service_title_en, '') ILIKE '%' || v_search || '%'
        OR COALESCE(b.location, '') ILIKE '%' || v_search || '%'
        OR b.description ILIKE '%' || v_search || '%'
      )
    ORDER BY
      CASE b.expiry_state
        WHEN 'overdue' THEN 0
        WHEN 'expiring_soon' THEN 1
        ELSE 2
      END ASC,
      b.created_at DESC,
      b.id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(MAX(f.full_count), 0),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', f.id,
          'status', CASE WHEN f.status = 'declined' THEN 'rejected' ELSE f.status END,
          'delivery_type', f.delivery_type,
          'location', f.location,
          'description', left(f.description, 220),
          'agreed_amount', f.agreed_amount,
          'agreed_currency', f.agreed_currency,
          'payment_timing', f.payment_timing,
          'agreement_status', f.agreement_status,
          'payment_status', f.payment_status,
          'receipts_count', f.receipts_count,
          'pending_receipts_count', f.pending_receipts_count,
          'deliveries_count', f.deliveries_count,
          'created_at', f.created_at,
          'updated_at', f.updated_at,
          'auto_cancel_at', f.auto_cancel_at,
          'expiry_state', f.expiry_state,
          'can_force_cancel', f.can_force_cancel,
          'customer', jsonb_build_object(
            'id', f.customer_id,
            'full_name', f.customer_name,
            'email', f.customer_email,
            'avatar_url', f.customer_avatar_url,
            'account_status', f.customer_account_status
          ),
          'provider', jsonb_build_object(
            'id', f.provider_id,
            'user_id', f.provider_user_id,
            'display_name', f.provider_name,
            'slug', f.provider_slug,
            'verification_status', f.provider_verification_status,
            'avatar_url', f.provider_avatar_url
          ),
          'service', jsonb_build_object(
            'id', f.service_id,
            'slug', f.service_slug,
            'title_ar', f.service_title_ar,
            'title_en', f.service_title_en
          )
        )
        ORDER BY
          CASE f.expiry_state
            WHEN 'overdue' THEN 0
            WHEN 'expiring_soon' THEN 1
            ELSE 2
          END ASC,
          f.created_at DESC,
          f.id DESC
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items
  FROM filtered f;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total_count,
    'limit', v_limit,
    'offset', v_offset,
    'auto_cancel_days', v_auto_cancel_days,
    'warning_hours', v_warning_hours,
    'stats', COALESCE(
      v_stats,
      jsonb_build_object(
        'total', 0, 'pending', 0, 'accepted', 0, 'in_progress', 0,
        'delivered', 0, 'revision_requested', 0, 'completed', 0,
        'rejected', 0, 'cancelled', 0,
        'overdue_pending', 0, 'expiring_soon_pending', 0
      )
    ),
    'filter_options', jsonb_build_object(
      'customers', v_customers,
      'providers', v_providers
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_service_requests(text, text, text, uuid, uuid, timestamptz, timestamptz, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_service_requests(text, text, text, uuid, uuid, timestamptz, timestamptz, integer, integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_get_request_detail(
  p_request_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_row record;
  v_auto_cancel_days integer := public.get_request_auto_cancel_days();
  v_warning_hours integer;
  v_now timestamptz := timezone('utc', now());
  v_auto_cancel_at timestamptz := NULL;
  v_expiry_state text := 'none';
  v_history jsonb := '[]'::jsonb;
  v_receipts jsonb := '[]'::jsonb;
  v_deliveries jsonb := '[]'::jsonb;
  v_payment_status text := 'not_uploaded';
  v_payment_gate jsonb := NULL;
  v_audit_logs jsonb := '[]'::jsonb;
  v_can_read_audit boolean := false;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_read_admin_requests() THEN
    RAISE EXCEPTION 'FORBIDDEN: requests:read permission required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  v_warning_hours := LEAST(72, GREATEST(24, (v_auto_cancel_days * 24) / 4));

  SELECT
    sr.*,
    cp.full_name AS customer_name,
    cp.email AS customer_email,
    cp.avatar_url AS customer_avatar_url,
    COALESCE(cp.account_status, 'active') AS customer_account_status,
    cp.city AS customer_city,
    pp.user_id AS provider_user_id,
    pp.display_name AS provider_name,
    pp.slug AS provider_slug,
    pp.verification_status::text AS provider_verification_status,
    pp.is_published AS provider_is_published,
    pp.city AS provider_city,
    ppr.avatar_url AS provider_avatar_url,
    COALESCE(ppr.account_status, 'active') AS provider_account_status,
    s.slug AS service_slug,
    s.title_ar AS service_title_ar,
    s.title_en AS service_title_en,
    s.pricing_model::text AS service_pricing_model,
    s.price_amount AS service_price_amount,
    s.currency_code AS service_currency_code,
    s.pricing_unit AS service_pricing_unit,
    s.status::text AS service_status,
    c.name_ar AS category_name_ar,
    c.name_en AS category_name_en
  INTO v_row
  FROM public.service_requests sr
  INNER JOIN public.profiles cp ON cp.id = sr.customer_id
  INNER JOIN public.provider_profiles pp ON pp.id = sr.provider_id
  INNER JOIN public.profiles ppr ON ppr.id = pp.user_id
  INNER JOIN public.services s ON s.id = sr.service_id
  LEFT JOIN public.categories c ON c.id = s.category_id
  WHERE sr.id = p_request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service request does not exist.';
  END IF;

  IF v_row.status = 'pending' THEN
    v_auto_cancel_at := v_row.created_at + make_interval(days => v_auto_cancel_days);
    IF v_auto_cancel_at <= v_now THEN
      v_expiry_state := 'overdue';
    ELSIF v_auto_cancel_at <= (v_now + make_interval(hours => v_warning_hours)) THEN
      v_expiry_state := 'expiring_soon';
    ELSE
      v_expiry_state := 'within_window';
    END IF;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', rsh.id,
        'previous_status', CASE WHEN rsh.previous_status = 'declined' THEN 'rejected' ELSE rsh.previous_status END,
        'new_status', CASE WHEN rsh.new_status = 'declined' THEN 'rejected' ELSE rsh.new_status END,
        'actor_type', rsh.actor_type,
        'changed_by', rsh.changed_by,
        'actor_name', COALESCE(ap.full_name, CASE WHEN rsh.actor_type = 'system' THEN NULL ELSE 'User' END),
        'reason_code', rsh.reason_code,
        'reason', rsh.reason,
        'metadata', rsh.metadata,
        'created_at', rsh.created_at
      )
      ORDER BY rsh.created_at ASC, rsh.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_history
  FROM public.request_status_history rsh
  LEFT JOIN public.profiles ap ON ap.id = rsh.changed_by
  WHERE rsh.request_id = p_request_id;

  -- Payment receipts (NEVER exposes raw `receipt_storage_path`)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', pr.id,
        'sender_name', pr.sender_name,
        'transfer_channel_name', pr.transfer_channel_name,
        'transferred_amount', pr.transferred_amount,
        'currency_code', pr.currency_code,
        'transfer_reference', pr.transfer_reference,
        'transfer_date', pr.transfer_date,
        'customer_note', pr.customer_note,
        'receipt_file_name', pr.receipt_file_name,
        'receipt_mime_type', pr.receipt_mime_type,
        'receipt_file_size', pr.receipt_file_size,
        'status', pr.status,
        'reviewed_at', pr.reviewed_at,
        'reviewer_name', rp.full_name,
        'provider_review_note', pr.provider_review_note,
        'rejection_reason', pr.rejection_reason,
        'created_at', pr.created_at
      )
      ORDER BY pr.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_receipts
  FROM public.payment_receipts pr
  LEFT JOIN public.profiles rp ON rp.id = pr.reviewed_by
  WHERE pr.request_id = p_request_id;

  -- Work deliveries (NEVER exposes raw `storage_path`)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', rd.id,
        'version_number', rd.version_number,
        'delivery_mode', rd.delivery_mode,
        'summary', rd.summary,
        'completion_proof_note', rd.completion_proof_note,
        'external_links', rd.external_links,
        'review_status', rd.review_status,
        'customer_feedback', rd.customer_feedback,
        'submitted_by_name', sp.full_name,
        'reviewed_by_name', rvp.full_name,
        'reviewed_at', rd.reviewed_at,
        'created_at', rd.created_at,
        'files', COALESCE(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', rdf.id,
                'file_name', rdf.file_name,
                'mime_type', rdf.mime_type,
                'file_size', rdf.file_size,
                'created_at', rdf.created_at
              )
              ORDER BY rdf.created_at ASC
            )
            FROM public.request_delivery_files rdf
            WHERE rdf.delivery_id = rd.id
          ),
          '[]'::jsonb
        )
      )
      ORDER BY rd.version_number DESC
    ),
    '[]'::jsonb
  )
  INTO v_deliveries
  FROM public.request_deliveries rd
  LEFT JOIN public.profiles sp ON sp.id = rd.submitted_by
  LEFT JOIN public.profiles rvp ON rvp.id = rd.reviewed_by
  WHERE rd.request_id = p_request_id;

  SELECT
    CASE
      WHEN count(*) = 0 THEN 'not_uploaded'
      WHEN count(*) FILTER (WHERE pr.status = 'pending_review') > 0 THEN 'pending_review'
      WHEN (ARRAY_AGG(pr.status ORDER BY pr.created_at DESC))[1] = 'rejected' THEN 'rejected'
      WHEN count(*) FILTER (WHERE pr.status = 'confirmed') > 0 THEN 'confirmed'
      ELSE 'rejected'
    END
  INTO v_payment_status
  FROM public.payment_receipts pr
  WHERE pr.request_id = p_request_id;

  v_payment_gate := public.compute_request_payment_gate(p_request_id);

  v_can_read_audit := public.has_admin_permission('audit:read');
  IF v_can_read_audit THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', l.id,
          'action_type', l.action_type,
          'reason', l.reason,
          'previous_data', l.previous_data,
          'new_data', l.new_data,
          'admin_id', l.admin_id,
          'admin_name', COALESCE(ap.full_name, 'Admin'),
          'created_at', l.created_at
        )
        ORDER BY l.created_at DESC
      ),
      '[]'::jsonb
    )
    INTO v_audit_logs
    FROM (
      SELECT *
      FROM public.admin_activity_logs aal
      WHERE aal.entity_type = 'service_request'
        AND aal.entity_id = p_request_id::text
      ORDER BY aal.created_at DESC
      LIMIT 20
    ) l
    LEFT JOIN public.profiles ap ON ap.id = l.admin_id;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'status', CASE WHEN v_row.status = 'declined' THEN 'rejected' ELSE v_row.status END,
    'description', v_row.description,
    'location', v_row.location,
    'delivery_type', v_row.delivery_type,
    'created_at', v_row.created_at,
    'updated_at', v_row.updated_at,
    'completed_at', v_row.completed_at,
    'auto_cancel_days', v_auto_cancel_days,
    'warning_hours', v_warning_hours,
    'auto_cancel_at', v_auto_cancel_at,
    'expiry_state', v_expiry_state,
    'can_force_cancel', (v_row.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')),
    'customer', jsonb_build_object(
      'id', v_row.customer_id,
      'full_name', v_row.customer_name,
      'email', v_row.customer_email,
      'avatar_url', v_row.customer_avatar_url,
      'account_status', v_row.customer_account_status,
      'city', v_row.customer_city
    ),
    'provider', jsonb_build_object(
      'id', v_row.provider_id,
      'user_id', v_row.provider_user_id,
      'display_name', v_row.provider_name,
      'slug', v_row.provider_slug,
      'verification_status', v_row.provider_verification_status,
      'is_published', v_row.provider_is_published,
      'avatar_url', v_row.provider_avatar_url,
      'account_status', v_row.provider_account_status,
      'city', v_row.provider_city
    ),
    'service', jsonb_build_object(
      'id', v_row.service_id,
      'slug', v_row.service_slug,
      'title_ar', v_row.service_title_ar,
      'title_en', v_row.service_title_en,
      'pricing_model', v_row.service_pricing_model,
      'price_amount', v_row.service_price_amount,
      'currency_code', v_row.service_currency_code,
      'pricing_unit', v_row.service_pricing_unit,
      'status', v_row.service_status,
      'category_name_ar', v_row.category_name_ar,
      'category_name_en', v_row.category_name_en
    ),
    'payment', jsonb_build_object(
      'agreed_amount', v_row.agreed_amount,
      'agreed_currency', v_row.agreed_currency,
      'payment_timing', v_row.payment_timing,
      'upfront_required_amount', v_row.upfront_required_amount,
      'agreement_status', v_row.agreement_status,
      'agreement_version', v_row.agreement_version,
      'agreement_is_free', v_row.agreement_is_free,
      'agreement_approved_at', v_row.agreement_approved_at,
      'payment_terms_note', v_row.payment_terms_note,
      'overall_status', v_payment_status,
      'payment_gate', v_payment_gate,
      'receipts', v_receipts
    ),
    'deliveries', v_deliveries,
    'history', v_history,
    'can_read_audit', v_can_read_audit,
    'audit_logs', v_audit_logs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_request_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_request_detail(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_force_cancel_service_request(
  p_request_id uuid,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_req public.service_requests%ROWTYPE;
  v_previous_status text;
  v_rows_updated integer := 0;
  v_history_id uuid;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('requests:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: requests:manage permission required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a cancellation reason of at least 5 characters is required.';
  END IF;

  IF char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service request does not exist.';
  END IF;

  v_previous_status := v_req.status;

  IF v_previous_status = 'cancelled' THEN
    RAISE EXCEPTION 'ALREADY_CANCELLED: service request is already cancelled.';
  END IF;

  IF v_previous_status NOT IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested') THEN
    RAISE EXCEPTION 'TERMINAL_STATUS_FORBIDDEN:%', v_previous_status;
  END IF;

  PERFORM set_config('app.admin_force_cancel_active', 'true', true);
  PERFORM set_config('app.admin_force_cancel_reason', v_clean_reason, true);
  PERFORM set_config('app.admin_force_cancel_admin_id', v_admin_id::text, true);

  UPDATE public.service_requests
  SET status = 'cancelled'
  WHERE id = v_req.id
    AND status = v_previous_status;

  GET DIAGNOSTICS v_rows_updated = ROW_COUNT;

  IF v_rows_updated <> 1 THEN
    RAISE EXCEPTION 'CONCURRENT_STATE_CHANGE: request status changed concurrently.';
  END IF;

  SELECT rsh.id
  INTO v_history_id
  FROM public.request_status_history rsh
  WHERE rsh.request_id = v_req.id
    AND rsh.actor_type = 'admin'
    AND rsh.new_status = 'cancelled'
    AND rsh.reason_code = 'admin_force_cancelled'
  ORDER BY rsh.created_at DESC
  LIMIT 1;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service_request',
    v_req.id::text,
    'force_cancel_request',
    jsonb_build_object(
      'status', v_previous_status,
      'customer_id', v_req.customer_id,
      'provider_id', v_req.provider_id,
      'service_id', v_req.service_id
    ),
    jsonb_build_object(
      'status', 'cancelled',
      'actor_type', 'admin',
      'reason_code', 'admin_force_cancelled',
      'history_entry_id', v_history_id
    ),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'previous_status', v_previous_status,
    'status', 'cancelled',
    'actor_type', 'admin',
    'history_entry_id', v_history_id,
    'audit_log_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_force_cancel_service_request(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_force_cancel_service_request(uuid, text) TO authenticated, service_role;

COMMIT;
