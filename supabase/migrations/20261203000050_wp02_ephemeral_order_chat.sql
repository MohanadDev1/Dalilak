-- ============================================================================
-- Migration: 050_wp02_ephemeral_order_chat
-- Work Package: WP-02 — Secure Ephemeral Real-Time Order Chat
--
-- Purpose:
--   Implements private, order-scoped, text-only ephemeral real-time chat
--   strictly between the customer owner and assigned provider of a
--   `public.service_requests` row:
--     1. Automatically available from `pending` through all non-terminal states
--        (`pending`, `accepted`, `in_progress`, `delivered`, `revision_requested`)
--        with zero extra conversation rows and full legacy open-order support.
--     2. Hard-deleted (real SQL `DELETE`, NOT soft delete) inside the exact
--        same PostgreSQL transaction whenever the order reaches ANY terminal
--        status (`completed`, `rejected`, `cancelled` — customer cancel,
--        provider reject, system auto-cancel, or admin force-cancel).
--     3. Zero blanket admin read access: admins cannot read private order chat
--        content unless they are personally the customer/provider of that order.
--     4. Consistent `service_requests FOR UPDATE` lock ordering matching WP-01
--        so concurrent send-vs-close races can never leave orphan messages or
--        cause deadlocks.
--     5. Zero message body leakage into `public.notifications`, status history,
--        or WAL `DELETE` payloads (`REPLICA IDENTITY DEFAULT` preserved).
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Extend `public.notifications` Type Check for Coalesced Chat Alerts
--    Preserves all 19 WP-01 notification types + adds directional chat alerts
--    (`order_message_for_customer`, `order_message_for_provider`) that NEVER
--    contain message body text.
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
      'system_announcement',
      'order_message_for_customer',
      'order_message_for_provider'
    )
  );

-- Partial index for O(log N) notification coalescing & mark-read cleanup
CREATE INDEX IF NOT EXISTS idx_notifications_unread_order_chat
  ON public.notifications (recipient_id, related_entity_id, type)
  WHERE is_read = false
    AND type IN ('order_message_for_customer', 'order_message_for_provider');

-- ============================================================================
-- 2. Status & Participant Authorization Helpers (ZERO Admin Read Bypass)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.is_open_order_chat_status(
  p_status text
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT p_status IN (
    'pending',
    'accepted',
    'in_progress',
    'delivered',
    'revision_requested'
  );
$$;

COMMENT ON FUNCTION public.is_open_order_chat_status(text) IS
  'WP-02 helper: returns true only for non-terminal service request statuses where ephemeral order chat is open.';

REVOKE ALL ON FUNCTION public.is_open_order_chat_status(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_open_order_chat_status(text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_active_request_chat_participant(
  p_request_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT
    auth.uid() IS NOT NULL
    AND public.is_account_active(auth.uid())
    AND EXISTS (
      SELECT 1
      FROM public.service_requests sr
      LEFT JOIN public.provider_profiles pp
        ON pp.id = sr.provider_id
      WHERE sr.id = p_request_id
        AND (
          sr.customer_id = auth.uid()
          OR pp.user_id = auth.uid()
        )
    );
$$;

COMMENT ON FUNCTION public.is_active_request_chat_participant(uuid) IS
  'WP-02 strict privacy check: true ONLY for active (non-suspended) customer owner or assigned provider of p_request_id. Intentionally grants NO admin read bypass.';

REVOKE ALL ON FUNCTION public.is_active_request_chat_participant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_active_request_chat_participant(uuid) TO authenticated, service_role;

-- ============================================================================
-- 3. Minimal, Low-Consumption Ephemeral Chat Tables
--    Linked directly to `public.service_requests(id)` (no redundant
--    conversation rows, automatic 1:1 order scoping, instant availability for
--    new and pre-existing open orders).
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.request_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id uuid NOT NULL,
  sender_id uuid NOT NULL,
  body text NOT NULL,
  client_message_id uuid NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_request_messages_request
    FOREIGN KEY (request_id)
    REFERENCES public.service_requests (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_request_messages_sender
    FOREIGN KEY (sender_id)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT chk_request_messages_body_valid
    CHECK (
      char_length(body) BETWEEN 1 AND 2000
      AND char_length(btrim(body)) >= 1
    )
);

-- Preserve REPLICA IDENTITY DEFAULT so Postgres WAL DELETE events emit only
-- primary key `id` and NEVER broadcast message `body` content.
ALTER TABLE public.request_messages REPLICA IDENTITY DEFAULT;

COMMENT ON TABLE public.request_messages IS
  'WP-02 ephemeral text-only order chat messages. Strictly private to the order customer and assigned provider; hard-deleted atomically when the order reaches any terminal status.';

-- Keyset cursor pagination & fast per-order hard-delete index
CREATE INDEX IF NOT EXISTS idx_request_messages_request_cursor
  ON public.request_messages (request_id, created_at DESC, id DESC);

-- FK maintenance index for `sender_id`
CREATE INDEX IF NOT EXISTS idx_request_messages_sender_id
  ON public.request_messages (sender_id);

-- Idempotency guarantee against duplicate retries/double-submits
CREATE UNIQUE INDEX IF NOT EXISTS uq_request_messages_idempotency
  ON public.request_messages (request_id, sender_id, client_message_id)
  WHERE client_message_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.request_chat_read_states (
  request_id uuid NOT NULL,
  user_id uuid NOT NULL,
  last_read_message_id uuid NULL,
  last_read_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  PRIMARY KEY (request_id, user_id),

  CONSTRAINT fk_request_chat_read_states_request
    FOREIGN KEY (request_id)
    REFERENCES public.service_requests (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_request_chat_read_states_user
    FOREIGN KEY (user_id)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_request_chat_read_states_last_message
    FOREIGN KEY (last_read_message_id)
    REFERENCES public.request_messages (id)
    ON DELETE SET NULL
);

ALTER TABLE public.request_chat_read_states REPLICA IDENTITY DEFAULT;

COMMENT ON TABLE public.request_chat_read_states IS
  'WP-02 per-participant read cursor for active order chat. Each participant can only update their own (request_id, user_id) row; hard-deleted atomically on order closure.';

CREATE INDEX IF NOT EXISTS idx_request_chat_read_states_user_id
  ON public.request_chat_read_states (user_id);

CREATE INDEX IF NOT EXISTS idx_request_chat_read_states_last_read_message_id
  ON public.request_chat_read_states (last_read_message_id)
  WHERE last_read_message_id IS NOT NULL;

-- ============================================================================
-- 4. Strict Row-Level Security & Least-Privilege Grants
--    - Guests (`anon`): ZERO privileges, ZERO policies.
--    - Direct `INSERT` / `UPDATE` / `DELETE` from `authenticated`: REVOKED
--      (all writes go strictly through validated atomic RPCs; deletes happen
--      exclusively via the atomic order-closure purge trigger).
--    - `SELECT` policy enforced on BOTH PostgREST queries AND Supabase
--      Realtime Postgres Changes per subscriber JWT.
-- ============================================================================
ALTER TABLE public.request_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.request_chat_read_states ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.request_messages FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.request_messages FROM authenticated;
GRANT SELECT ON TABLE public.request_messages TO authenticated;

REVOKE ALL ON TABLE public.request_chat_read_states FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public.request_chat_read_states FROM authenticated;
GRANT SELECT ON TABLE public.request_chat_read_states TO authenticated;

DROP POLICY IF EXISTS "request_messages_select_participants_open_only" ON public.request_messages;
CREATE POLICY "request_messages_select_participants_open_only"
  ON public.request_messages
  FOR SELECT
  TO authenticated
  USING (
    public.is_active_request_chat_participant(request_id)
    AND EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.id = request_messages.request_id
        AND public.is_open_order_chat_status(sr.status)
    )
  );

DROP POLICY IF EXISTS "request_chat_read_states_select_participants_open_only" ON public.request_chat_read_states;
CREATE POLICY "request_chat_read_states_select_participants_open_only"
  ON public.request_chat_read_states
  FOR SELECT
  TO authenticated
  USING (
    public.is_active_request_chat_participant(request_id)
    AND EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.id = request_chat_read_states.request_id
        AND public.is_open_order_chat_status(sr.status)
    )
  );

-- ============================================================================
-- 5. Defense-in-Depth Integrity & Immutability Triggers
-- ============================================================================
CREATE OR REPLACE FUNCTION public.guard_request_messages_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_ctx text := COALESCE(current_setting('app.wp02_rpc_context', true), '');
  v_purge_active boolean := current_setting('app.wp02_chat_purge_active', true) = 'true';
  v_req_status text;
  v_customer_id uuid;
  v_provider_user_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'IMMUTABLE_CHAT_MESSAGE: Order chat messages cannot be edited after creation.';
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF v_purge_active OR auth.uid() IS NULL THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'FORBIDDEN_DIRECT_DELETE: Order chat messages are purged automatically when the order closes.';
  END IF;

  -- TG_OP = 'INSERT'
  IF v_ctx <> 'send_message' THEN
    RAISE EXCEPTION 'FORBIDDEN_DIRECT_INSERT: Use send_order_chat_message RPC to send order chat messages.';
  END IF;

  SELECT sr.status, sr.customer_id, pp.user_id
  INTO v_req_status, v_customer_id, v_provider_user_id
  FROM public.service_requests sr
  LEFT JOIN public.provider_profiles pp
    ON pp.id = sr.provider_id
  WHERE sr.id = NEW.request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request does not exist.';
  END IF;

  IF NOT public.is_open_order_chat_status(v_req_status) THEN
    RAISE EXCEPTION 'ORDER_CHAT_CLOSED: Order chat is permanently closed for terminal orders.';
  END IF;

  IF NEW.sender_id IS DISTINCT FROM v_customer_id
     AND NEW.sender_id IS DISTINCT FROM v_provider_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Sender is not an authorized participant of this order.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_request_messages_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_request_messages_guard_integrity ON public.request_messages;
CREATE TRIGGER trg_request_messages_guard_integrity
  BEFORE INSERT OR UPDATE OR DELETE ON public.request_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_request_messages_integrity();

CREATE OR REPLACE FUNCTION public.guard_request_chat_read_states_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_ctx text := COALESCE(current_setting('app.wp02_rpc_context', true), '');
  v_purge_active boolean := current_setting('app.wp02_chat_purge_active', true) = 'true';
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF v_purge_active OR auth.uid() IS NULL THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'FORBIDDEN_DIRECT_DELETE: Chat read states are purged automatically when the order closes.';
  END IF;

  IF v_ctx NOT IN ('send_message', 'mark_read') THEN
    RAISE EXCEPTION 'FORBIDDEN_DIRECT_MUTATION: Use mark_order_chat_read RPC to update read state.';
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_request_chat_read_states_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_request_chat_read_states_guard_integrity ON public.request_chat_read_states;
CREATE TRIGGER trg_request_chat_read_states_guard_integrity
  BEFORE INSERT OR UPDATE OR DELETE ON public.request_chat_read_states
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_request_chat_read_states_integrity();

-- ============================================================================
-- 6. Atomic Hard-Delete Trigger on Order Closure (WP-02 Acceptance Gate)
--    Fires inside the EXACT SAME transaction whenever `service_requests.status`
--    transitions to ANY terminal status (`completed`, `rejected`, `cancelled`):
--      * Customer `confirm_request_delivery_and_complete` -> `completed`
--      * Provider reject (`pending` -> `rejected`)
--      * Customer cancel (`pending` -> `cancelled`)
--      * System auto-cancel (`cancel_expired_pending_service_requests` -> `cancelled`)
--      * Admin force-cancel (`admin_force_cancel_service_request` -> `cancelled`)
--    NEVER fires on `accepted`, `in_progress`, `delivered`, `revision_requested`.
--    NEVER touches orders, status history, deliveries, receipts, or reviews.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.purge_ephemeral_order_chat_on_close()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF NEW.status IN ('completed', 'rejected', 'cancelled')
     AND OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM set_config('app.wp02_chat_purge_active', 'true', true);

    -- Actual SQL HARD DELETE of read states and messages in the same transaction
    DELETE FROM public.request_chat_read_states
    WHERE request_id = NEW.id;

    DELETE FROM public.request_messages
    WHERE request_id = NEW.id;

    -- Mark stale unread chat notifications for the closed order as read
    UPDATE public.notifications
    SET is_read = true
    WHERE related_entity_id = NEW.id
      AND is_read = false
      AND type IN ('order_message_for_customer', 'order_message_for_provider');
  END IF;

  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.purge_ephemeral_order_chat_on_close() IS
  'WP-02 atomic hard-delete trigger: permanently deletes all rows in public.request_messages and public.request_chat_read_states within the same transaction when an order reaches completed, rejected, or cancelled.';

REVOKE ALL ON FUNCTION public.purge_ephemeral_order_chat_on_close() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_service_requests_purge_ephemeral_chat ON public.service_requests;
CREATE TRIGGER trg_service_requests_purge_ephemeral_chat
  AFTER UPDATE OF status ON public.service_requests
  FOR EACH ROW
  WHEN (
    NEW.status IN ('completed', 'rejected', 'cancelled')
    AND OLD.status IS DISTINCT FROM NEW.status
  )
  EXECUTE FUNCTION public.purge_ephemeral_order_chat_on_close();

-- ============================================================================
-- 7. Atomic, Lock-Ordered Order Chat RPCs
--    Lock order: `service_requests` FOR UPDATE FIRST (matching WP-01),
--    eliminating concurrent send-vs-close race conditions and deadlocks.
-- ============================================================================

-- 7.1 Send Order Chat Message
CREATE OR REPLACE FUNCTION public.send_order_chat_message(
  p_request_id uuid,
  p_body text,
  p_client_message_id uuid DEFAULT NULL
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
  v_clean_body text;
  v_existing public.request_messages%ROWTYPE;
  v_inserted public.request_messages%ROWTYPE;
  v_total_count integer := 0;
  v_recent_burst_count integer := 0;
  v_max_messages_per_order constant integer := 500;
  v_db_burst_limit constant integer := 10;
  v_recipient_id uuid;
  v_notif_type text;
  v_recipient_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
  v_service_title text;
  v_notif_title text;
  v_notif_message text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication is required to send order chat messages.';
  END IF;

  IF NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'ACCOUNT_SUSPENDED: Your account is not active and cannot send messages.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  -- Lock parent service_request FIRST (consistent with WP-01 lock ordering)
  -- so concurrent order closure and concurrent sends are strictly serialized.
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request does not exist.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  -- Strict 2-party authorization (ZERO admin bypass)
  IF v_uid IS DISTINCT FROM v_req.customer_id
     AND v_uid IS DISTINCT FROM v_provider_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the customer and assigned provider of this order may participate in this chat.';
  END IF;

  -- Block sending on terminal orders (`completed`, `rejected`, `cancelled`)
  IF NOT public.is_open_order_chat_status(v_req.status) THEN
    RAISE EXCEPTION 'ORDER_CHAT_CLOSED: This order is closed and its temporary chat has been permanently deleted.';
  END IF;

  -- Normalize line endings & validate text-only body bounds (1..2000 chars)
  v_clean_body := btrim(replace(replace(COALESCE(p_body, ''), E'\r\n', E'\n'), E'\r', E'\n'));
  IF char_length(v_clean_body) < 1 THEN
    RAISE EXCEPTION 'INVALID_MESSAGE_BODY: Message body cannot be empty.';
  END IF;
  IF char_length(v_clean_body) > 2000 THEN
    RAISE EXCEPTION 'INVALID_MESSAGE_BODY: Message body exceeds the maximum limit of 2000 characters.';
  END IF;

  -- Idempotency check BEFORE rate-limit / cap check so safe retries succeed cleanly
  IF p_client_message_id IS NOT NULL THEN
    SELECT *
    INTO v_existing
    FROM public.request_messages
    WHERE request_id = p_request_id
      AND sender_id = v_uid
      AND client_message_id = p_client_message_id;

    IF FOUND THEN
      SELECT count(*)::integer
      INTO v_total_count
      FROM public.request_messages
      WHERE request_id = p_request_id;

      RETURN jsonb_build_object(
        'id', v_existing.id,
        'request_id', v_existing.request_id,
        'sender_id', v_existing.sender_id,
        'body', v_existing.body,
        'client_message_id', v_existing.client_message_id,
        'created_at', v_existing.created_at,
        'total_messages_count', v_total_count,
        'deduplicated', true
      );
    END IF;
  END IF;

  -- Enforce per-order message cap (NEVER silently delete active order messages)
  SELECT count(*)::integer
  INTO v_total_count
  FROM public.request_messages
  WHERE request_id = p_request_id;

  IF v_total_count >= v_max_messages_per_order THEN
    RAISE EXCEPTION 'CHAT_MESSAGE_LIMIT_REACHED: This order chat has reached the maximum capacity of % messages.', v_max_messages_per_order;
  END IF;

  -- Database-level anti-flood safety net (backstops application Upstash rate limiter)
  SELECT count(*)::integer
  INTO v_recent_burst_count
  FROM public.request_messages
  WHERE request_id = p_request_id
    AND sender_id = v_uid
    AND created_at >= timezone('utc', now()) - interval '10 seconds';

  IF v_recent_burst_count >= v_db_burst_limit THEN
    RAISE EXCEPTION 'CHAT_RATE_LIMITED: You are sending messages too quickly. Please wait a few seconds.';
  END IF;

  -- Insert immutable message under trusted RPC context
  PERFORM set_config('app.wp02_rpc_context', 'send_message', true);

  INSERT INTO public.request_messages (
    request_id,
    sender_id,
    body,
    client_message_id
  )
  VALUES (
    p_request_id,
    v_uid,
    v_clean_body,
    p_client_message_id
  )
  RETURNING * INTO v_inserted;

  -- Advance sender's own read cursor automatically
  INSERT INTO public.request_chat_read_states (
    request_id,
    user_id,
    last_read_message_id,
    last_read_at,
    updated_at
  )
  VALUES (
    p_request_id,
    v_uid,
    v_inserted.id,
    v_inserted.created_at,
    timezone('utc', now())
  )
  ON CONFLICT (request_id, user_id) DO UPDATE
  SET
    last_read_message_id = CASE
      WHEN EXCLUDED.last_read_at >= public.request_chat_read_states.last_read_at
        THEN EXCLUDED.last_read_message_id
      ELSE public.request_chat_read_states.last_read_message_id
    END,
    last_read_at = GREATEST(public.request_chat_read_states.last_read_at, EXCLUDED.last_read_at),
    updated_at = timezone('utc', now());

  -- Coalesced, privacy-preserving notification for the counterparty
  -- STRICT PRIVACY RULE: NEVER copy message text into `public.notifications`!
  IF v_uid = v_req.customer_id THEN
    v_recipient_id := v_provider_user_id;
    v_notif_type := 'order_message_for_provider';
  ELSE
    v_recipient_id := v_req.customer_id;
    v_notif_type := 'order_message_for_customer';
  END IF;

  IF v_recipient_id IS NOT NULL AND v_recipient_id <> v_uid THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.notifications n
      WHERE n.recipient_id = v_recipient_id
        AND n.type = v_notif_type
        AND n.related_entity_id = p_request_id
        AND (
          n.is_read = false
          OR n.created_at >= timezone('utc', now()) - interval '60 seconds'
        )
    ) THEN
      SELECT COALESCE(p.preferred_locale, 'ar')
      INTO v_recipient_locale
      FROM public.profiles p
      WHERE p.id = v_recipient_id;

      SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
      INTO v_service_title_ar, v_service_title_en
      FROM public.services s
      WHERE s.id = v_req.service_id;

      IF v_recipient_locale = 'en' THEN
        v_service_title := COALESCE(v_service_title_en, v_service_title_ar, 'Service');
        v_notif_title := 'New message on your service request';
        v_notif_message := format(
          'You have a new message in the temporary chat for "%s".',
          v_service_title
        );
      ELSE
        v_service_title := COALESCE(v_service_title_ar, v_service_title_en, 'خدمة');
        v_notif_title := 'رسالة جديدة بخصوص طلب الخدمة';
        v_notif_message := format(
          'لديك رسالة جديدة في المحادثة المؤقتة الخاصة بطلب خدمة "%s".',
          v_service_title
        );
      END IF;

      INSERT INTO public.notifications (
        recipient_id,
        type,
        title,
        message,
        related_entity_id,
        is_read
      )
      VALUES (
        v_recipient_id,
        v_notif_type,
        left(v_notif_title, 250),
        left(v_notif_message, 1000),
        p_request_id,
        false
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'id', v_inserted.id,
    'request_id', v_inserted.request_id,
    'sender_id', v_inserted.sender_id,
    'body', v_inserted.body,
    'client_message_id', v_inserted.client_message_id,
    'created_at', v_inserted.created_at,
    'total_messages_count', v_total_count + 1,
    'deduplicated', false
  );
END;
$$;

COMMENT ON FUNCTION public.send_order_chat_message(uuid, text, uuid) IS
  'WP-02 atomic RPC to send an ephemeral order chat message with FOR UPDATE order-closure serialization, idempotency, 500-message cap, burst protection, and zero-body-leak coalesced notification.';

REVOKE ALL ON FUNCTION public.send_order_chat_message(uuid, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.send_order_chat_message(uuid, text, uuid) TO authenticated;

-- 7.2 Mark Order Chat Read (strictly caller's own read cursor)
CREATE OR REPLACE FUNCTION public.mark_order_chat_read(
  p_request_id uuid,
  p_last_read_message_id uuid DEFAULT NULL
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
  v_target_msg_id uuid := NULL;
  v_target_read_at timestamptz := timezone('utc', now());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication is required.';
  END IF;

  IF NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'ACCOUNT_SUSPENDED: Account is not active.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request does not exist.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  IF v_uid IS DISTINCT FROM v_req.customer_id
     AND v_uid IS DISTINCT FROM v_provider_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Only order participants can update their read state.';
  END IF;

  IF NOT public.is_open_order_chat_status(v_req.status) THEN
    RETURN jsonb_build_object(
      'request_id', p_request_id,
      'user_id', v_uid,
      'last_read_message_id', NULL,
      'last_read_at', NULL,
      'closed', true
    );
  END IF;

  IF p_last_read_message_id IS NOT NULL THEN
    SELECT m.id, m.created_at
    INTO v_target_msg_id, v_target_read_at
    FROM public.request_messages m
    WHERE m.id = p_last_read_message_id
      AND m.request_id = p_request_id;
  END IF;

  IF v_target_msg_id IS NULL THEN
    SELECT m.id, m.created_at
    INTO v_target_msg_id, v_target_read_at
    FROM public.request_messages m
    WHERE m.request_id = p_request_id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1;
  END IF;

  IF v_target_read_at IS NULL THEN
    v_target_read_at := timezone('utc', now());
  END IF;

  PERFORM set_config('app.wp02_rpc_context', 'mark_read', true);

  INSERT INTO public.request_chat_read_states (
    request_id,
    user_id,
    last_read_message_id,
    last_read_at,
    updated_at
  )
  VALUES (
    p_request_id,
    v_uid,
    v_target_msg_id,
    v_target_read_at,
    timezone('utc', now())
  )
  ON CONFLICT (request_id, user_id) DO UPDATE
  SET
    last_read_message_id = CASE
      WHEN EXCLUDED.last_read_message_id IS NOT NULL
           AND EXCLUDED.last_read_at >= public.request_chat_read_states.last_read_at
        THEN EXCLUDED.last_read_message_id
      ELSE public.request_chat_read_states.last_read_message_id
    END,
    last_read_at = GREATEST(public.request_chat_read_states.last_read_at, EXCLUDED.last_read_at),
    updated_at = timezone('utc', now());

  -- Clear unread order chat notifications for this caller on this request
  UPDATE public.notifications
  SET is_read = true
  WHERE recipient_id = v_uid
    AND related_entity_id = p_request_id
    AND is_read = false
    AND type IN ('order_message_for_customer', 'order_message_for_provider');

  RETURN jsonb_build_object(
    'request_id', p_request_id,
    'user_id', v_uid,
    'last_read_message_id', v_target_msg_id,
    'last_read_at', v_target_read_at,
    'closed', false
  );
END;
$$;

COMMENT ON FUNCTION public.mark_order_chat_read(uuid, uuid) IS
  'WP-02 RPC allowing an active order participant to advance ONLY their own chat read cursor and mark related chat notifications as read.';

REVOKE ALL ON FUNCTION public.mark_order_chat_read(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_order_chat_read(uuid, uuid) TO authenticated;

-- 7.3 Batch Unread Chat Counts for Customer & Provider Order Lists (Zero N+1)
CREATE OR REPLACE FUNCTION public.get_order_chat_unread_counts(
  p_request_ids uuid[]
)
RETURNS TABLE (
  request_id uuid,
  unread_count integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL
     OR p_request_ids IS NULL
     OR array_length(p_request_ids, 1) IS NULL
     OR NOT public.is_account_active(v_uid) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    sr.id AS request_id,
    COUNT(m.id)::integer AS unread_count
  FROM public.service_requests sr
  LEFT JOIN public.provider_profiles pp
    ON pp.id = sr.provider_id
  LEFT JOIN public.request_chat_read_states rs
    ON rs.request_id = sr.id
   AND rs.user_id = v_uid
  LEFT JOIN public.request_messages lrm
    ON lrm.id = rs.last_read_message_id
  JOIN public.request_messages m
    ON m.request_id = sr.id
   AND m.sender_id <> v_uid
   AND (
     rs.user_id IS NULL
     OR (
       lrm.id IS NOT NULL
       AND (m.created_at, m.id) > (lrm.created_at, lrm.id)
     )
     OR (
       lrm.id IS NULL
       AND m.created_at > rs.last_read_at
     )
   )
  WHERE sr.id = ANY(p_request_ids)
    AND public.is_open_order_chat_status(sr.status)
    AND (
      sr.customer_id = v_uid
      OR pp.user_id = v_uid
    )
  GROUP BY sr.id;
END;
$$;

COMMENT ON FUNCTION public.get_order_chat_unread_counts(uuid[]) IS
  'WP-02 batch unread counter strictly scoped to active open orders where auth.uid() is customer or assigned provider (no admin access).';

REVOKE ALL ON FUNCTION public.get_order_chat_unread_counts(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_order_chat_unread_counts(uuid[]) TO authenticated;

-- ============================================================================
-- 8. Enable Supabase Realtime Postgres Changes Publication (RLS-Enforced)
--    Because `SELECT` RLS is strictly scoped to active order participants on
--    open orders only, Realtime delivers `INSERT` events exclusively to the
--    two authorized participants while the order is open.
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_publication
    WHERE pubname = 'supabase_realtime'
  ) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'request_messages'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.request_messages;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'request_chat_read_states'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.request_chat_read_states;
    END IF;
  END IF;
END
$$;

COMMIT;
