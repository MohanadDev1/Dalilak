-- ============================================================================
-- Migration: 019_request_status_history.sql
-- Purpose:   Implement Service Request Management & Status History (TASK T-019):
--            1. Align `service_requests.status` lifecycle ('pending', 'accepted',
--               'rejected', 'in_progress', 'completed', 'cancelled')
--            2. Create `public.request_status_history` table
--            3. Enforce valid status transitions and role ownership via trigger
--            4. Automatically record status transitions in `request_status_history`
--            5. Enable Row Level Security (RLS) on `request_status_history`
-- ============================================================================

BEGIN;

-- 1. Align `public.service_requests` status constraint with T-019 lifecycle
UPDATE public.service_requests
SET status = 'rejected'
WHERE status = 'declined';

ALTER TABLE public.service_requests
  DROP CONSTRAINT IF EXISTS chk_service_requests_status;

ALTER TABLE public.service_requests
  ADD CONSTRAINT chk_service_requests_status
  CHECK (status IN ('pending', 'accepted', 'rejected', 'in_progress', 'completed', 'cancelled'));

-- 2. Create `public.request_status_history` table
CREATE TABLE IF NOT EXISTS public.request_status_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  previous_status text NULL,
  new_status text NOT NULL,
  changed_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_request_status_history_request
    FOREIGN KEY (request_id)
    REFERENCES public.service_requests (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_request_status_history_changed_by
    FOREIGN KEY (changed_by)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT chk_request_status_history_previous_status
    CHECK (
      previous_status IS NULL
      OR previous_status IN ('pending', 'accepted', 'rejected', 'in_progress', 'completed', 'cancelled')
    ),
  CONSTRAINT chk_request_status_history_new_status
    CHECK (
      new_status IN ('pending', 'accepted', 'rejected', 'in_progress', 'completed', 'cancelled')
    )
);

COMMENT ON TABLE public.request_status_history IS
  'Immutable audit log of status transitions for customer service requests.';

-- 3. Indexes for fast timeline retrieval
CREATE INDEX IF NOT EXISTS idx_request_status_history_request_created
  ON public.request_status_history (request_id, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_request_status_history_changed_by
  ON public.request_status_history (changed_by);

-- 4. Trigger: Validate status lifecycle transitions & actor authorization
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
  IF OLD.status = NEW.status THEN
    RETURN NEW;
  END IF;

  -- Validate allowed state machine transitions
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
    -- Terminal states: 'rejected', 'completed', 'cancelled'
    RAISE EXCEPTION 'Cannot transition request out of terminal status %', OLD.status;
  END IF;

  -- Validate actor role authorization when executed by an authenticated session
  v_actor_id := auth.uid();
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

DROP TRIGGER IF EXISTS trg_service_requests_validate_status_transition ON public.service_requests;
CREATE TRIGGER trg_service_requests_validate_status_transition
  BEFORE UPDATE OF status ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.validate_service_request_status_transition();

-- 5. Trigger: Record status history automatically on insert and status change
CREATE OR REPLACE FUNCTION public.record_service_request_status_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_actor_id := COALESCE(auth.uid(), NEW.customer_id);
    INSERT INTO public.request_status_history (
      request_id,
      previous_status,
      new_status,
      changed_by
    ) VALUES (
      NEW.id,
      NULL,
      NEW.status,
      v_actor_id
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    v_actor_id := COALESCE(auth.uid(), NEW.customer_id);

    -- Prevent duplicate entry if application layer already inserted the history row
    IF NOT EXISTS (
      SELECT 1
      FROM public.request_status_history rsh
      WHERE rsh.request_id = NEW.id
        AND rsh.previous_status IS NOT DISTINCT FROM OLD.status
        AND rsh.new_status = NEW.status
        AND rsh.created_at >= timezone('utc', now()) - interval '2 seconds'
    ) THEN
      INSERT INTO public.request_status_history (
        request_id,
        previous_status,
        new_status,
        changed_by
      ) VALUES (
        NEW.id,
        OLD.status,
        NEW.status,
        v_actor_id
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_service_requests_record_history ON public.service_requests;
CREATE TRIGGER trg_service_requests_record_history
  AFTER INSERT OR UPDATE OF status ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.record_service_request_status_history();

-- 6. Enable Row Level Security (RLS) on `request_status_history`
ALTER TABLE public.request_status_history ENABLE ROW LEVEL SECURITY;

-- SELECT: Only the request customer, assigned provider, or staff can read history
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
          sr.customer_id = auth.uid()
          OR EXISTS (
            SELECT 1
            FROM public.provider_profiles pp
            WHERE pp.id = sr.provider_id
              AND pp.user_id = auth.uid()
          )
        )
    )
    OR public.is_moderator_or_admin()
  );

-- INSERT: Authenticated customer or assigned provider can record their own status change
DROP POLICY IF EXISTS "request_status_history_insert" ON public.request_status_history;
CREATE POLICY "request_status_history_insert"
  ON public.request_status_history
  FOR INSERT
  TO authenticated
  WITH CHECK (
    changed_by = auth.uid()
    AND EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.id = request_status_history.request_id
        AND (
          sr.customer_id = auth.uid()
          OR EXISTS (
            SELECT 1
            FROM public.provider_profiles pp
            WHERE pp.id = sr.provider_id
              AND pp.user_id = auth.uid()
          )
        )
    )
  );

COMMIT;
