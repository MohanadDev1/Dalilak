-- ============================================================================
-- Migration: 20261126000027_request_history_and_review_guards.sql
-- Purpose:   Implement Authoritative Request Status History & Completed-Service
--            Review Gating (TASK T-051):
--            1. Harden `public.service_requests` RLS policies & lifecycle
--               transition trigger so requests start strictly in `pending`,
--               ownership columns are immutable, and invalid transitions are
--               blocked in PostgreSQL regardless of client callers.
--            2. Make `public.request_status_history` strictly append-only and
--               trigger-authored (revoke client INSERT/UPDATE/DELETE, block
--               mutations via trigger, backfill any missing initial rows, and
--               record exact actor + timestamp on every transition).
--            3. Enforce completed-request-only reviews (`service_request_id`
--               NOT NULL + UNIQUE, self-review block, immutable linkage on
--               update, and RLS + trigger enforcement).
--            4. Wire `review_received` into existing `public.notifications`
--               when a customer reviews a completed request (zero duplicate
--               notification infrastructure).
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Harden `public.service_requests` RLS Policies & Transition Trigger
-- ============================================================================
DROP POLICY IF EXISTS "service_requests_select" ON public.service_requests;
CREATE POLICY "service_requests_select"
  ON public.service_requests
  FOR SELECT
  TO authenticated
  USING (
    customer_id = (select auth.uid())
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = service_requests.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "service_requests_insert_customer" ON public.service_requests;
CREATE POLICY "service_requests_insert_customer"
  ON public.service_requests
  FOR INSERT
  TO authenticated
  WITH CHECK (
    customer_id = (select auth.uid())
    AND status = 'pending'
    AND NOT EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = service_requests.provider_id
        AND pp.user_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "service_requests_update" ON public.service_requests;
CREATE POLICY "service_requests_update"
  ON public.service_requests
  FOR UPDATE
  TO authenticated
  USING (
    (customer_id = (select auth.uid()) AND status = 'pending')
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = service_requests.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_moderator_or_admin()
  )
  WITH CHECK (
    (customer_id = (select auth.uid()) AND status = 'cancelled')
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = service_requests.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_moderator_or_admin()
  );

CREATE OR REPLACE FUNCTION public.validate_service_request_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid;
  v_is_customer boolean := false;
  v_is_provider boolean := false;
BEGIN
  v_actor_id := auth.uid();

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'New service requests must start in pending status';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.service_id IS DISTINCT FROM OLD.service_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Service request ownership and service reference cannot be modified';
  END IF;

  IF OLD.status = NEW.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status = 'pending' THEN
    IF NEW.status NOT IN ('accepted', 'rejected', 'cancelled') THEN
      RAISE EXCEPTION 'Invalid status transition from % to %', OLD.status, NEW.status;
    END IF;
  ELSIF OLD.status = 'accepted' THEN
    IF NEW.status NOT IN ('in_progress', 'completed') THEN
      RAISE EXCEPTION 'Invalid status transition from % to %', OLD.status, NEW.status;
    END IF;
  ELSIF OLD.status = 'in_progress' THEN
    IF NEW.status NOT IN ('completed') THEN
      RAISE EXCEPTION 'Invalid status transition from % to %', OLD.status, NEW.status;
    END IF;
  ELSE
    RAISE EXCEPTION 'Cannot transition request out of terminal status %', OLD.status;
  END IF;

  IF v_actor_id IS NOT NULL AND NOT public.is_moderator_or_admin() THEN
    v_is_customer := (OLD.customer_id = v_actor_id);

    SELECT EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = OLD.provider_id
        AND pp.user_id = v_actor_id
    ) INTO v_is_provider;

    IF NEW.status = 'cancelled' AND NOT v_is_customer THEN
      RAISE EXCEPTION 'Only the customer who submitted the request can cancel it';
    END IF;

    IF NEW.status IN ('accepted', 'rejected', 'in_progress', 'completed') AND NOT v_is_provider THEN
      RAISE EXCEPTION 'Only the assigned provider can update this request to %', NEW.status;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.validate_service_request_status_transition() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_service_requests_validate_status_transition ON public.service_requests;
CREATE TRIGGER trg_service_requests_validate_status_transition
  BEFORE INSERT OR UPDATE ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_service_request_status_transition();

-- ============================================================================
-- 2. Authoritative, Append-Only `public.request_status_history`
-- ============================================================================
INSERT INTO public.request_status_history (
  request_id,
  previous_status,
  new_status,
  changed_by,
  created_at
)
SELECT
  sr.id,
  NULL,
  CASE WHEN sr.status = 'declined' THEN 'rejected' ELSE sr.status END,
  sr.customer_id,
  sr.created_at
FROM public.service_requests sr
WHERE NOT EXISTS (
  SELECT 1
  FROM public.request_status_history rsh
  WHERE rsh.request_id = sr.id
);

CREATE OR REPLACE FUNCTION public.record_service_request_status_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid;
  v_provider_user_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_actor_id := COALESCE(auth.uid(), NEW.customer_id);
    INSERT INTO public.request_status_history (
      request_id,
      previous_status,
      new_status,
      changed_by,
      created_at
    ) VALUES (
      NEW.id,
      NULL,
      NEW.status,
      v_actor_id,
      timezone('utc', now())
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    v_actor_id := auth.uid();
    IF v_actor_id IS NULL THEN
      IF NEW.status IN ('accepted', 'rejected', 'in_progress', 'completed') THEN
        SELECT pp.user_id INTO v_provider_user_id
        FROM public.provider_profiles pp
        WHERE pp.id = NEW.provider_id;
        v_actor_id := COALESCE(v_provider_user_id, NEW.customer_id);
      ELSE
        v_actor_id := NEW.customer_id;
      END IF;
    END IF;

    INSERT INTO public.request_status_history (
      request_id,
      previous_status,
      new_status,
      changed_by,
      created_at
    ) VALUES (
      NEW.id,
      OLD.status,
      NEW.status,
      v_actor_id,
      timezone('utc', now())
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_service_request_status_history() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_service_requests_record_history ON public.service_requests;
CREATE TRIGGER trg_service_requests_record_history
  AFTER INSERT OR UPDATE OF status ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.record_service_request_status_history();

CREATE OR REPLACE FUNCTION public.prevent_request_status_history_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'request_status_history is immutable and cannot be modified or deleted.';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_request_status_history_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_request_status_history_mutation ON public.request_status_history;
CREATE TRIGGER trg_prevent_request_status_history_mutation
  BEFORE UPDATE OR DELETE ON public.request_status_history
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_request_status_history_mutation();

REVOKE INSERT, UPDATE, DELETE ON public.request_status_history FROM anon, authenticated;
GRANT SELECT ON public.request_status_history TO authenticated;

DROP POLICY IF EXISTS "request_status_history_insert" ON public.request_status_history;
DROP POLICY IF EXISTS "request_status_history_select" ON public.request_status_history;
CREATE POLICY "request_status_history_select"
  ON public.request_status_history
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.id = request_status_history.request_id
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
    OR public.is_moderator_or_admin()
  );

-- ============================================================================
-- 3. Completed-Request Review Gating, Self-Review Block & Duplicate Prevention
-- ============================================================================
ALTER TABLE public.reviews
  ALTER COLUMN service_request_id SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'uq_reviews_service_request_id'
      AND conrelid = 'public.reviews'::regclass
  ) THEN
    ALTER TABLE public.reviews
      ADD CONSTRAINT uq_reviews_service_request_id UNIQUE (service_request_id);
  END IF;
END
$$;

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
  IF TG_OP = 'UPDATE' THEN
    IF NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
       OR NEW.service_request_id IS DISTINCT FROM OLD.service_request_id THEN
      RAISE EXCEPTION 'Review ownership and linked service_request_id cannot be modified.';
    END IF;
  END IF;

  SELECT user_id INTO v_provider_user_id
  FROM public.provider_profiles
  WHERE id = NEW.provider_id;

  IF v_provider_user_id IS NOT NULL AND v_provider_user_id = NEW.customer_id THEN
    RAISE EXCEPTION 'Providers are not permitted to review their own profile';
  END IF;

  IF NEW.service_request_id IS NULL THEN
    RAISE EXCEPTION 'A completed service_request_id is required to submit a review.';
  END IF;

  SELECT id, customer_id, provider_id, status
  INTO v_req
  FROM public.service_requests
  WHERE id = NEW.service_request_id;

  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Linked service request does not exist.';
  END IF;

  IF v_req.customer_id IS DISTINCT FROM NEW.customer_id
     OR v_req.provider_id IS DISTINCT FROM NEW.provider_id THEN
    RAISE EXCEPTION 'Review customer and provider must match the linked service request.';
  END IF;

  IF v_req.status <> 'completed' THEN
    RAISE EXCEPTION 'Reviews are permitted only after the service request is completed.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.check_review_eligibility() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reviews_prevent_self_review ON public.reviews;
CREATE TRIGGER trg_reviews_prevent_self_review
  BEFORE INSERT OR UPDATE ON public.reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.check_review_eligibility();

DROP POLICY IF EXISTS "reviews_insert_customer" ON public.reviews;
CREATE POLICY "reviews_insert_customer"
  ON public.reviews
  FOR INSERT
  TO authenticated
  WITH CHECK (
    customer_id = (select auth.uid())
    AND service_request_id IS NOT NULL
    AND NOT EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = reviews.provider_id
        AND pp.user_id = (select auth.uid())
    )
    AND EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.id = reviews.service_request_id
        AND sr.customer_id = (select auth.uid())
        AND sr.provider_id = reviews.provider_id
        AND sr.status = 'completed'
    )
  );

DROP POLICY IF EXISTS "reviews_update_customer" ON public.reviews;
CREATE POLICY "reviews_update_customer"
  ON public.reviews
  FOR UPDATE
  TO authenticated
  USING (customer_id = (select auth.uid()))
  WITH CHECK (customer_id = (select auth.uid()));

DROP POLICY IF EXISTS "reviews_delete_customer_or_admin" ON public.reviews;
CREATE POLICY "reviews_delete_customer_or_admin"
  ON public.reviews
  FOR DELETE
  TO authenticated
  USING (customer_id = (select auth.uid()) OR public.is_admin());

-- ============================================================================
-- 4. Reuse Existing `public.notifications` When Provider Receives a Review
-- ============================================================================
CREATE OR REPLACE FUNCTION public.handle_review_created_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_provider_user_id uuid;
  v_service_title text;
BEGIN
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  IF v_provider_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT s.title_ar INTO v_service_title
  FROM public.service_requests sr
  JOIN public.services s ON s.id = sr.service_id
  WHERE sr.id = NEW.service_request_id;

  v_service_title := COALESCE(v_service_title, 'الخدمة');

  IF NOT EXISTS (
    SELECT 1
    FROM public.notifications n
    WHERE n.recipient_id = v_provider_user_id
      AND n.type = 'review_received'
      AND n.related_entity_id = NEW.service_request_id
      AND n.created_at >= timezone('utc', now()) - interval '5 minutes'
  ) THEN
    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    ) VALUES (
      v_provider_user_id,
      'review_received',
      'تقييم جديد على خدمة مكتملة',
      format('أضاف العميل تقييماً (%s/5) على طلب خدمة "%s".', NEW.rating, v_service_title),
      NEW.service_request_id,
      false
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_review_created_notification() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reviews_notify_provider ON public.reviews;
CREATE TRIGGER trg_reviews_notify_provider
  AFTER INSERT ON public.reviews
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_review_created_notification();

COMMIT;
