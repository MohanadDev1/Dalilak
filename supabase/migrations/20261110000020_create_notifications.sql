-- ============================================================================
-- Migration: 020_create_notifications.sql
-- Purpose:   Implement In-App Notification System (TASK T-020):
--            1. Create `public.notifications` table
--            2. Add indexes for recipient inbox, unread counts, and deduplication
--            3. Enable Row Level Security (RLS) scoped strictly to recipients
--            4. Trigger automatic, deduplicated notifications on service request events
-- ============================================================================

BEGIN;

-- 1. Create `public.notifications` table
CREATE TABLE IF NOT EXISTS public.notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  recipient_id uuid NOT NULL,
  type text NOT NULL,
  title text NOT NULL,
  message text NOT NULL,
  related_entity_id uuid NULL,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_notifications_recipient
    FOREIGN KEY (recipient_id)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT chk_notifications_type
    CHECK (
      type IN (
        'request_received',
        'request_accepted',
        'request_rejected',
        'request_in_progress',
        'request_completed',
        'request_cancelled',
        'request_status_changed',
        'review_received',
        'verification_updated',
        'system_announcement'
      )
    ),
  CONSTRAINT chk_notifications_title_length
    CHECK (char_length(btrim(title)) BETWEEN 1 AND 250),
  CONSTRAINT chk_notifications_message_length
    CHECK (char_length(btrim(message)) BETWEEN 1 AND 1000)
);

COMMENT ON TABLE public.notifications IS
  'In-app notifications for marketplace events, scoped to individual recipients.';

-- 2. Indexes for fast inbox queries, unread badge counts, and retry deduplication
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_created
  ON public.notifications (recipient_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_recipient_unread
  ON public.notifications (recipient_id, is_read, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_related_entity
  ON public.notifications (related_entity_id)
  WHERE related_entity_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_dedup
  ON public.notifications (recipient_id, type, related_entity_id, created_at DESC);

-- 3. Trigger function to ensure service request events produce deduplicated notifications
CREATE OR REPLACE FUNCTION public.handle_service_request_notification()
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
  -- Resolve provider's user_id and service title (public metadata only)
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  SELECT s.title_ar INTO v_service_title
  FROM public.services s
  WHERE s.id = NEW.service_id;

  v_service_title := COALESCE(v_service_title, 'خدمة');

  -- Event A: Provider receives a new service request
  IF TG_OP = 'INSERT' THEN
    IF v_provider_user_id IS NULL THEN
      RETURN NEW;
    END IF;

    v_recipient_id := v_provider_user_id;
    v_notif_type := 'request_received';
    v_title := 'طلب خدمة جديد';
    v_message := format('وصلك طلب جديد على خدمة "%s". يمكنك مراجعة التفاصيل والرد على الطلب.', v_service_title);

    IF NOT EXISTS (
      SELECT 1
      FROM public.notifications n
      WHERE n.recipient_id = v_recipient_id
        AND n.type = v_notif_type
        AND n.related_entity_id = NEW.id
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
        v_recipient_id,
        v_notif_type,
        v_title,
        v_message,
        NEW.id,
        false
      );
    END IF;

    RETURN NEW;
  END IF;

  -- Event B: Request status updated
  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    IF NEW.status = 'cancelled' THEN
      -- Customer cancelled -> notify provider
      IF v_provider_user_id IS NULL THEN
        RETURN NEW;
      END IF;
      v_recipient_id := v_provider_user_id;
      v_notif_type := 'request_cancelled';
      v_title := 'تم إلغاء طلب الخدمة';
      v_message := format('قام العميل بإلغاء الطلب المتعلق بخدمة "%s".', v_service_title);
    ELSIF NEW.status = 'accepted' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_accepted';
      v_title := 'تم قبول طلبك';
      v_message := format('وافق مقدم الخدمة على طلبك لخدمة "%s".', v_service_title);
    ELSIF NEW.status IN ('rejected', 'declined') THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_rejected';
      v_title := 'تحديث حول طلب الخدمة';
      v_message := format('اعتذر مقدم الخدمة عن قبول طلبك لخدمة "%s".', v_service_title);
    ELSIF NEW.status = 'in_progress' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_in_progress';
      v_title := 'طلبك قيد التنفيذ الآن';
      v_message := format('بدأ مقدم الخدمة العمل على طلبك لخدمة "%s".', v_service_title);
    ELSIF NEW.status = 'completed' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_completed';
      v_title := 'اكتمل تنفيذ طلبك';
      v_message := format('تم إتمام طلبك لخدمة "%s" بنجاح.', v_service_title);
    ELSE
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_status_changed';
      v_title := 'تحديث حالة الطلب';
      v_message := format('تم تحديث حالة طلبك لخدمة "%s".', v_service_title);
    END IF;

    -- Deduplicate: skip if application layer already inserted a notification for this status transition
    IF NOT EXISTS (
      SELECT 1
      FROM public.notifications n
      WHERE n.recipient_id = v_recipient_id
        AND n.related_entity_id = NEW.id
        AND (
          n.type = v_notif_type
          OR n.type = 'request_status_changed'
        )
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
        v_recipient_id,
        v_notif_type,
        v_title,
        v_message,
        NEW.id,
        false
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_service_requests_notify ON public.service_requests;
CREATE TRIGGER trg_service_requests_notify
  AFTER INSERT OR UPDATE OF status ON public.service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_service_request_notification();

-- 4. Enable Row Level Security (RLS)
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

-- SELECT: Strictly restricted to the notification recipient
DROP POLICY IF EXISTS "notifications_select_recipient" ON public.notifications;
CREATE POLICY "notifications_select_recipient"
  ON public.notifications
  FOR SELECT
  TO authenticated
  USING (recipient_id = auth.uid());

-- UPDATE: Strictly restricted to the notification recipient (e.g., marking as read)
DROP POLICY IF EXISTS "notifications_update_recipient" ON public.notifications;
CREATE POLICY "notifications_update_recipient"
  ON public.notifications
  FOR UPDATE
  TO authenticated
  USING (recipient_id = auth.uid())
  WITH CHECK (recipient_id = auth.uid());

-- DELETE: Strictly restricted to the notification recipient
DROP POLICY IF EXISTS "notifications_delete_recipient" ON public.notifications;
CREATE POLICY "notifications_delete_recipient"
  ON public.notifications
  FOR DELETE
  TO authenticated
  USING (recipient_id = auth.uid());

-- INSERT: Allow authenticated participants of a service request to notify the counterparty
DROP POLICY IF EXISTS "notifications_insert_participant" ON public.notifications;
CREATE POLICY "notifications_insert_participant"
  ON public.notifications
  FOR INSERT
  TO authenticated
  WITH CHECK (
    recipient_id = auth.uid()
    OR (
      related_entity_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.service_requests sr
        JOIN public.provider_profiles pp ON pp.id = sr.provider_id
        WHERE sr.id = notifications.related_entity_id
          AND (
            (sr.customer_id = auth.uid() AND notifications.recipient_id = pp.user_id)
            OR
            (pp.user_id = auth.uid() AND notifications.recipient_id = sr.customer_id)
          )
      )
    )
    OR public.is_moderator_or_admin()
  );

COMMIT;
