-- ============================================================================
-- Migration: 018_create_service_requests.sql
-- Purpose:   Implement Service Request Creation (TASK T-018):
--            1. Create `public.service_requests` table
--            2. Foreign keys linking customer, provider profile, and service
--            3. Status validation ('pending', 'accepted', 'declined', 'in_progress', 'completed', 'cancelled')
--            4. Delivery type validation ('in_person', 'remote', 'both')
--            5. Business guard preventing customers from requesting their own services
--            6. Row Level Security (RLS) with customer and provider scoped policies
--            7. Link reviews(service_request_id) foreign key to service_requests
-- ============================================================================

BEGIN;

-- 1. Create `public.service_requests` table
CREATE TABLE IF NOT EXISTS public.service_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  service_id uuid NOT NULL,
  description text NOT NULL,
  location text NULL,
  delivery_type text NOT NULL DEFAULT 'in_person',
  status text NOT NULL DEFAULT 'pending',
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_service_requests_customer
    FOREIGN KEY (customer_id)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_service_requests_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_service_requests_service
    FOREIGN KEY (service_id)
    REFERENCES public.services (id)
    ON DELETE RESTRICT,
  CONSTRAINT chk_service_requests_description_length
    CHECK (char_length(btrim(description)) BETWEEN 10 AND 3000),
  CONSTRAINT chk_service_requests_location_length
    CHECK (location IS NULL OR char_length(btrim(location)) BETWEEN 2 AND 250),
  CONSTRAINT chk_service_requests_delivery_type
    CHECK (delivery_type IN ('in_person', 'remote', 'both')),
  CONSTRAINT chk_service_requests_status
    CHECK (status IN ('pending', 'accepted', 'declined', 'in_progress', 'completed', 'cancelled'))
);

COMMENT ON TABLE public.service_requests IS
  'Customer requests for published provider services on the MASARIK marketplace.';

-- 2. Indexes for efficient dashboard queries, timeline ordering, and status filters
CREATE INDEX IF NOT EXISTS idx_service_requests_customer_id
  ON public.service_requests (customer_id);

CREATE INDEX IF NOT EXISTS idx_service_requests_provider_id
  ON public.service_requests (provider_id);

CREATE INDEX IF NOT EXISTS idx_service_requests_service_id
  ON public.service_requests (service_id);

CREATE INDEX IF NOT EXISTS idx_service_requests_status
  ON public.service_requests (status);

CREATE INDEX IF NOT EXISTS idx_service_requests_customer_created
  ON public.service_requests (customer_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_service_requests_provider_status_created
  ON public.service_requests (provider_id, status, created_at DESC);

-- 3. Automatic updated_at trigger
DROP TRIGGER IF EXISTS trg_service_requests_updated_at ON public.service_requests;
CREATE TRIGGER trg_service_requests_updated_at
  BEFORE UPDATE ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- 4. Guard Trigger: Prevent customers from requesting their own service
CREATE OR REPLACE FUNCTION public.check_service_request_eligibility()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_provider_user_id uuid;
BEGIN
  SELECT user_id INTO v_provider_user_id
  FROM public.provider_profiles
  WHERE id = NEW.provider_id;

  IF v_provider_user_id IS NOT NULL AND v_provider_user_id = NEW.customer_id THEN
    RAISE EXCEPTION 'Providers are not permitted to submit service requests to themselves';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_service_requests_prevent_self_request ON public.service_requests;
CREATE TRIGGER trg_service_requests_prevent_self_request
  BEFORE INSERT OR UPDATE ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.check_service_request_eligibility();

-- 5. Foreign Key from `reviews(service_request_id)` to `service_requests(id)`
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'reviews'
  ) THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'fk_reviews_service_request'
    ) THEN
      ALTER TABLE public.reviews
        ADD CONSTRAINT fk_reviews_service_request
        FOREIGN KEY (service_request_id)
        REFERENCES public.service_requests (id)
        ON DELETE RESTRICT;
    END IF;
  END IF;
END
$$;

-- 6. Enable Row Level Security (RLS)
ALTER TABLE public.service_requests ENABLE ROW LEVEL SECURITY;

-- 7. RLS Policies
-- SELECT: Customers see their own requests; Providers see requests sent to them; Staff can audit.
DROP POLICY IF EXISTS "service_requests_select" ON public.service_requests;
CREATE POLICY "service_requests_select"
  ON public.service_requests
  FOR SELECT
  USING (
    customer_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = service_requests.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  );

-- INSERT: Authenticated customers can create requests (cannot request own profile).
DROP POLICY IF EXISTS "service_requests_insert_customer" ON public.service_requests;
CREATE POLICY "service_requests_insert_customer"
  ON public.service_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (
    customer_id = auth.uid()
    AND NOT EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = service_requests.provider_id
        AND pp.user_id = auth.uid()
    )
  );

-- UPDATE:
-- - Customer can cancel their request while pending.
-- - Provider can update status (accept, decline, complete).
-- - Staff has administrative update authority.
DROP POLICY IF EXISTS "service_requests_update" ON public.service_requests;
CREATE POLICY "service_requests_update"
  ON public.service_requests
  FOR UPDATE
  TO authenticated
  USING (
    customer_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = service_requests.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  )
  WITH CHECK (
    customer_id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = service_requests.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  );

-- DELETE:
-- - Customer can delete their pending request.
-- - Admins can delete.
DROP POLICY IF EXISTS "service_requests_delete" ON public.service_requests;
CREATE POLICY "service_requests_delete"
  ON public.service_requests
  FOR DELETE
  TO authenticated
  USING (
    (customer_id = auth.uid() AND status = 'pending')
    OR public.is_admin()
  );

COMMIT;
