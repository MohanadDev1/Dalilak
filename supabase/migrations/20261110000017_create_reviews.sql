-- ============================================================================
-- Migration: 017_create_reviews.sql
-- Purpose:   Implement Verified Customer Reviews and Ratings System (TASK T-017):
--            1. Create `public.reviews` table with 1-5 rating & comment constraints
--            2. Prevent duplicate reviews per service request
--            3. Prevent providers from reviewing themselves via trigger & RLS
--            4. Enable Row Level Security (RLS) with customer ownership policies
--            5. Add indexes for provider ratings aggregation and timeline queries
--            6. Support conditional FK to service_requests if available
-- ============================================================================

BEGIN;

-- 1. Create `public.reviews` table
CREATE TABLE IF NOT EXISTS public.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  customer_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  service_request_id uuid NULL,
  rating smallint NOT NULL,
  comment text NOT NULL,
  is_visible boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_reviews_customer
    FOREIGN KEY (customer_id)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_reviews_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT chk_reviews_rating
    CHECK (rating >= 1 AND rating <= 5),
  CONSTRAINT chk_reviews_comment_length
    CHECK (char_length(btrim(comment)) BETWEEN 5 AND 2000),
  CONSTRAINT uq_reviews_service_request_id
    UNIQUE (service_request_id)
);

COMMENT ON TABLE public.reviews IS
  'Verified customer ratings and reviews tied to completed service requests.';

-- 2. Foreign Key to service_requests (if the table exists in this environment)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'service_requests'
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

-- 3. Indexes for fast provider profile lookups, rating calculations, and owner filtering
CREATE INDEX IF NOT EXISTS idx_reviews_provider_id
  ON public.reviews (provider_id);

CREATE INDEX IF NOT EXISTS idx_reviews_customer_id
  ON public.reviews (customer_id);

CREATE INDEX IF NOT EXISTS idx_reviews_service_request_id
  ON public.reviews (service_request_id);

CREATE INDEX IF NOT EXISTS idx_reviews_provider_created
  ON public.reviews (provider_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_reviews_provider_rating
  ON public.reviews (provider_id, rating);

-- Unique index ensuring a customer cannot submit multiple reviews for the same request
CREATE UNIQUE INDEX IF NOT EXISTS uq_reviews_customer_request
  ON public.reviews (customer_id, service_request_id)
  WHERE service_request_id IS NOT NULL;

-- 4. Shared updated_at timestamp trigger
DROP TRIGGER IF EXISTS trg_reviews_updated_at ON public.reviews;
CREATE TRIGGER trg_reviews_updated_at
  BEFORE UPDATE ON public.reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- 5. Business Guard: Prevent providers from reviewing themselves
CREATE OR REPLACE FUNCTION public.check_review_eligibility()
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
    RAISE EXCEPTION 'Providers are not permitted to review their own profile';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_reviews_prevent_self_review ON public.reviews;
CREATE TRIGGER trg_reviews_prevent_self_review
  BEFORE INSERT OR UPDATE ON public.reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.check_review_eligibility();

-- 6. Enable Row Level Security (RLS)
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

-- 7. RLS Policies
-- Public read access: Anyone can read visible reviews.
DROP POLICY IF EXISTS "reviews_select_public" ON public.reviews;
CREATE POLICY "reviews_select_public"
  ON public.reviews
  FOR SELECT
  USING (
    is_visible = true
    OR customer_id = auth.uid()
    OR public.is_moderator_or_admin()
  );

-- Insert access: Authenticated customers only; strictly prevents self-reviews.
DROP POLICY IF EXISTS "reviews_insert_customer" ON public.reviews;
CREATE POLICY "reviews_insert_customer"
  ON public.reviews
  FOR INSERT
  TO authenticated
  WITH CHECK (
    customer_id = auth.uid()
    AND NOT EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = reviews.provider_id
        AND pp.user_id = auth.uid()
    )
  );

-- Update access: Only the review author can edit their own review.
DROP POLICY IF EXISTS "reviews_update_customer" ON public.reviews;
CREATE POLICY "reviews_update_customer"
  ON public.reviews
  FOR UPDATE
  TO authenticated
  USING (customer_id = auth.uid())
  WITH CHECK (customer_id = auth.uid());

-- Delete access: Review author or platform administrator only.
DROP POLICY IF EXISTS "reviews_delete_customer_or_admin" ON public.reviews;
CREATE POLICY "reviews_delete_customer_or_admin"
  ON public.reviews
  FOR DELETE
  TO authenticated
  USING (customer_id = auth.uid() OR public.is_admin());

COMMIT;
