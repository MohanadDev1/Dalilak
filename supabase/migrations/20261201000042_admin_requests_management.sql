-- ============================================================================
-- Migration: 20261201000042_admin_requests_management.sql
-- Purpose:   WP-06 — Service Requests Management & Admin Intervention
--            (`/admin/requests` and `/admin/requests/[id]`):
--            1. Granular RBAC helper `public.can_read_admin_requests()`
--               (`requests:read` / `requests:manage`) and tightened existing
--               RLS policies on `service_requests`, `request_status_history`,
--               and `payment_receipts` (zero duplicate policies).
--            2. Extend `chk_request_status_history_reason_code` to recognize
--               `'admin_force_cancelled'` alongside `'auto_cancelled_unaccepted'`.
--            3. Update `validate_service_request_status_transition()`,
--               `record_service_request_status_history()`, and
--               `handle_service_request_notification()` to support trusted
--               transaction-scoped Admin Force Cancel (`actor_type = 'admin'`,
--               non-terminal statuses only, dual localized notifications to
--               customer & provider, zero changes to normal user lifecycle).
--            4. Optimized read RPCs:
--               - `public.admin_list_service_requests` (filters by status,
--                 expiry urgency, date range, customer, provider, search;
--                 window-count pagination; real-time status breakdown stats;
--                 auto-cancel window computation from `get_request_auto_cancel_days()`)
--               - `public.admin_get_request_detail` (full request + customer +
--                 provider + service + payment terms + receipts without raw
--                 storage paths + full chronological `request_status_history` +
--                 permission-scoped audit log)
--            5. Concurrency-safe, atomic intervention RPC:
--               - `public.admin_force_cancel_service_request(p_request_id, p_reason)`
--                 using `FOR UPDATE` row lock, strict terminal-status guard,
--                 single atomic status update + `request_status_history`
--                 (`actor_type = 'admin'`) + `admin_activity_logs` audit entry
--                 + dual localized notifications to customer & provider.
--
-- Prerequisites:
--   Migrations 20261129000036, 20261201000038 (WP-01), and 20261201000039
--   (WP-02) MUST be applied.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Granular RBAC Helper & Tightened Existing RLS Policies
-- ============================================================================
CREATE OR REPLACE FUNCTION public.can_read_admin_requests()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT
    public.has_admin_permission('requests:read')
    OR public.has_admin_permission('requests:manage');
$$;

REVOKE ALL ON FUNCTION public.can_read_admin_requests() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_admin_requests() TO authenticated, service_role;

-- Helpful index for admin timeline filtering by status + created_at
CREATE INDEX IF NOT EXISTS idx_service_requests_status_created_desc
  ON public.service_requests (status, created_at DESC);

-- Replace existing `service_requests` SELECT & UPDATE policies with granular RBAC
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
    OR public.can_read_admin_requests()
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
    OR public.has_admin_permission('requests:manage')
  )
  WITH CHECK (
    (customer_id = (select auth.uid()) AND status = 'cancelled')
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = service_requests.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.has_admin_permission('requests:manage')
  );

-- Align `request_status_history` SELECT policy with `can_read_admin_requests()`
DROP POLICY IF EXISTS "request_status_history_select_participants_or_staff" ON public.request_status_history;
CREATE POLICY "request_status_history_select_participants_or_staff"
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
    OR public.can_read_admin_requests()
  );

-- Align `payment_receipts` SELECT policy so admins with `requests:read` or `payments:read` can inspect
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
    OR public.can_read_admin_requests()
    OR public.has_admin_permission('payments:read')
  );

-- ============================================================================
-- 2. Extend `request_status_history.reason_code` Check Constraint
-- ============================================================================
ALTER TABLE public.request_status_history
  DROP CONSTRAINT IF EXISTS chk_request_status_history_reason_code;

ALTER TABLE public.request_status_history
  ADD CONSTRAINT chk_request_status_history_reason_code
  CHECK (
    reason_code IS NULL
    OR reason_code IN ('auto_cancelled_unaccepted', 'admin_force_cancelled')
  );

-- ============================================================================
-- 3. Update Lifecycle Validation, Status History & Notification Triggers
--    Preserves 100% of existing participant & system auto-cancel behavior
--    while adding trusted transaction-local Admin Force Cancel support.
-- ============================================================================
CREATE OR REPLACE FUNCTION public.validate_service_request_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_actor_id uuid;
  v_is_customer boolean := false;
  v_is_provider boolean := false;
  v_is_admin_force_cancel boolean := false;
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

  -- Strictly forbid transitioning out of any terminal status (even for admins)
  IF OLD.status NOT IN ('pending', 'accepted', 'in_progress') THEN
    RAISE EXCEPTION 'Cannot transition request out of terminal status %', OLD.status;
  END IF;

  -- Trusted Admin Emergency Force Cancel (active non-terminal -> cancelled)
  v_is_admin_force_cancel := (
    NEW.status = 'cancelled'
    AND current_setting('app.admin_force_cancel_active', true) = 'true'
    AND v_actor_id IS NOT NULL
    AND public.has_admin_permission('requests:manage')
  );

  IF v_is_admin_force_cancel THEN
    RETURN NEW;
  END IF;

  -- Standard lifecycle transitions for participants & system auto-cancel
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
  END IF;

  IF v_actor_id IS NOT NULL AND NOT public.has_admin_permission('requests:manage') THEN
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

-- Status history trigger supporting customer, provider, system, and admin force-cancel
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
      request_id,
      previous_status,
      new_status,
      changed_by,
      actor_type,
      reason_code,
      reason,
      metadata,
      created_at
    ) VALUES (
      NEW.id,
      NULL,
      NEW.status,
      v_actor_id,
      v_actor_type,
      NULL,
      NULL,
      NULL,
      timezone('utc', now())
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
        IF NEW.status IN ('accepted', 'rejected', 'in_progress', 'completed') THEN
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
    END IF;

    INSERT INTO public.request_status_history (
      request_id,
      previous_status,
      new_status,
      changed_by,
      actor_type,
      reason_code,
      reason,
      metadata,
      created_at
    ) VALUES (
      NEW.id,
      OLD.status,
      NEW.status,
      v_actor_id,
      v_actor_type,
      v_reason_code,
      v_reason,
      v_metadata,
      timezone('utc', now())
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_service_request_status_history() FROM PUBLIC, anon, authenticated;

-- Notification trigger supporting dual localized notifications on Admin Force Cancel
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
        recipient_id, type, title, message, related_entity_id, is_read
      ) VALUES (
        v_recipient_id, v_notif_type, v_title, v_message, NEW.id, false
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

      SELECT COALESCE(p.preferred_locale, 'ar')
      INTO v_customer_locale
      FROM public.profiles p
      WHERE p.id = NEW.customer_id;

      v_customer_service_title := CASE
        WHEN v_customer_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
        ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
      END;

      IF NOT EXISTS (
        SELECT 1
        FROM public.notifications n
        WHERE n.recipient_id = NEW.customer_id
          AND n.related_entity_id = NEW.id
          AND n.type = 'request_auto_cancelled'
      ) THEN
        IF v_customer_locale = 'en' THEN
          v_title := 'Service request expired automatically';
          v_message := format(
            'Your request for "%s" was automatically cancelled because the provider did not accept it within %s.',
            v_customer_service_title,
            v_days_label_en
          );
        ELSE
          v_title := 'تم إلغاء طلب الخدمة تلقائياً';
          v_message := format(
            'تم إلغاء طلبك لخدمة "%s" تلقائياً لانتهاء مدة الانتظار (%s) دون قبول مقدم الخدمة.',
            v_customer_service_title,
            v_days_label_ar
          );
        END IF;

        INSERT INTO public.notifications (
          recipient_id, type, title, message, related_entity_id, is_read
        ) VALUES (
          NEW.customer_id, 'request_auto_cancelled', v_title, v_message, NEW.id, false
        );
      END IF;

      IF v_provider_user_id IS NOT NULL AND NOT EXISTS (
        SELECT 1
        FROM public.notifications n
        WHERE n.recipient_id = v_provider_user_id
          AND n.related_entity_id = NEW.id
          AND n.type = 'request_cancelled'
      ) THEN
        SELECT COALESCE(p.preferred_locale, 'ar')
        INTO v_provider_locale
        FROM public.profiles p
        WHERE p.id = v_provider_user_id;

        v_provider_service_title := CASE
          WHEN v_provider_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
          ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
        END;

        IF v_provider_locale = 'en' THEN
          v_title := 'Pending service request expired';
          v_message := format(
            'A pending request for "%s" was automatically cancelled because it was not accepted within %s.',
            v_provider_service_title,
            v_days_label_en
          );
        ELSE
          v_title := 'انتهاء صلاحية طلب خدمة معلق';
          v_message := format(
            'تم إلغاء الطلب المعلّق على خدمة "%s" تلقائياً لعدم قبوله خلال مدة الانتظار (%s).',
            v_provider_service_title,
            v_days_label_ar
          );
        END IF;

        INSERT INTO public.notifications (
          recipient_id, type, title, message, related_entity_id, is_read
        ) VALUES (
          v_provider_user_id, 'request_cancelled', v_title, v_message, NEW.id, false
        );
      END IF;

      RETURN NEW;
    END IF;

    -- B2: Administrative Emergency Force Cancel -> notify BOTH customer & provider
    IF v_is_admin_force_cancel THEN
      v_admin_reason := NULLIF(btrim(COALESCE(current_setting('app.admin_force_cancel_reason', true), '')), '');

      -- 1) Notify customer (`request_status_changed` -> /customer/requests/[id])
      SELECT COALESCE(p.preferred_locale, 'ar')
      INTO v_customer_locale
      FROM public.profiles p
      WHERE p.id = NEW.customer_id;

      v_customer_service_title := CASE
        WHEN v_customer_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
        ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
      END;

      IF v_customer_locale = 'en' THEN
        v_title := 'Service request cancelled by administration';
        v_message := left(
          CASE
            WHEN v_admin_reason IS NOT NULL THEN format(
              'Your service request for "%s" was cancelled by platform administration. Reason: %s',
              v_customer_service_title,
              v_admin_reason
            )
            ELSE format(
              'Your service request for "%s" was cancelled by platform administration.',
              v_customer_service_title
            )
          END,
          1000
        );
      ELSE
        v_title := 'تم إلغاء طلب الخدمة من قبل الإدارة';
        v_message := left(
          CASE
            WHEN v_admin_reason IS NOT NULL THEN format(
              'قامت إدارة المنصة بإلغاء طلبك لخدمة "%s". السبب: %s',
              v_customer_service_title,
              v_admin_reason
            )
            ELSE format(
              'قامت إدارة المنصة بإلغاء طلبك لخدمة "%s".',
              v_customer_service_title
            )
          END,
          1000
        );
      END IF;

      INSERT INTO public.notifications (
        recipient_id, type, title, message, related_entity_id, is_read
      ) VALUES (
        NEW.customer_id, 'request_status_changed', v_title, v_message, NEW.id, false
      );

      -- 2) Notify provider (`request_cancelled` -> /provider/requests/[id])
      IF v_provider_user_id IS NOT NULL AND v_provider_user_id <> NEW.customer_id THEN
        SELECT COALESCE(p.preferred_locale, 'ar')
        INTO v_provider_locale
        FROM public.profiles p
        WHERE p.id = v_provider_user_id;

        v_provider_service_title := CASE
          WHEN v_provider_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
          ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
        END;

        IF v_provider_locale = 'en' THEN
          v_title := 'Service request cancelled by administration';
          v_message := left(
            CASE
              WHEN v_admin_reason IS NOT NULL THEN format(
                'A service request for "%s" was cancelled by platform administration. Reason: %s',
                v_provider_service_title,
                v_admin_reason
              )
              ELSE format(
                'A service request for "%s" was cancelled by platform administration.',
                v_provider_service_title
              )
            END,
            1000
          );
        ELSE
          v_title := 'تم إلغاء طلب خدمة من قبل الإدارة';
          v_message := left(
            CASE
              WHEN v_admin_reason IS NOT NULL THEN format(
                'قامت إدارة المنصة بإلغاء الطلب المرتبط بخدمة "%s". السبب: %s',
                v_provider_service_title,
                v_admin_reason
              )
              ELSE format(
                'قامت إدارة المنصة بإلغاء الطلب المرتبط بخدمة "%s".',
                v_provider_service_title
              )
            END,
            1000
          );
        END IF;

        INSERT INTO public.notifications (
          recipient_id, type, title, message, related_entity_id, is_read
        ) VALUES (
          v_provider_user_id, 'request_cancelled', v_title, v_message, NEW.id, false
        );
      END IF;

      RETURN NEW;
    END IF;

    -- B3: Standard participant-driven status transitions
    IF NEW.status = 'cancelled' THEN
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
        recipient_id, type, title, message, related_entity_id, is_read
      ) VALUES (
        v_recipient_id, v_notif_type, v_title, v_message, NEW.id, false
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_service_request_notification() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 4. Read RPC: `public.admin_list_service_requests`
--    Requires `requests:read` (or `requests:manage`).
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

  IF v_status NOT IN ('all', 'pending', 'accepted', 'in_progress', 'completed', 'rejected', 'cancelled') THEN
    v_status := 'all';
  END IF;

  IF v_expiry NOT IN ('all', 'overdue', 'expiring_soon') THEN
    v_expiry := 'all';
  END IF;

  -- Warning threshold: 25% of policy window clamped between 24h and 72h
  v_warning_hours := LEAST(72, GREATEST(24, (v_auto_cancel_days * 24) / 4));

  -- Unfiltered real-time platform stats across all request statuses & auto-cancel urgency
  SELECT jsonb_build_object(
    'total', count(*)::bigint,
    'pending', count(*) FILTER (WHERE sr.status = 'pending')::bigint,
    'accepted', count(*) FILTER (WHERE sr.status = 'accepted')::bigint,
    'in_progress', count(*) FILTER (WHERE sr.status = 'in_progress')::bigint,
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

  -- Filter options (customers & providers with at least 1 request)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'full_name', p.full_name,
        'email', p.email
      )
      ORDER BY p.full_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_customers
  FROM public.profiles p
  WHERE EXISTS (
    SELECT 1 FROM public.service_requests sr WHERE sr.customer_id = p.id
  );

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', pp.id,
        'display_name', pp.display_name
      )
      ORDER BY pp.display_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_providers
  FROM public.provider_profiles pp
  WHERE EXISTS (
    SELECT 1 FROM public.service_requests sr WHERE sr.provider_id = pp.id
  );

  -- Paginated filtered requests with payment receipt summary & auto-cancel deadline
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
      sr.created_at,
      sr.updated_at,
      -- Customer summary
      cp.id AS customer_id,
      cp.full_name AS customer_name,
      cp.email AS customer_email,
      cp.avatar_url AS customer_avatar_url,
      COALESCE(cp.account_status, 'active') AS customer_account_status,
      -- Provider summary
      pp.id AS provider_id,
      pp.user_id AS provider_user_id,
      pp.display_name AS provider_name,
      pp.slug AS provider_slug,
      pp.verification_status::text AS provider_verification_status,
      ppr.avatar_url AS provider_avatar_url,
      -- Service summary
      s.id AS service_id,
      s.slug AS service_slug,
      s.title_ar AS service_title_ar,
      s.title_en AS service_title_en,
      -- Payment summary
      COALESCE(ra.receipts_count, 0) AS receipts_count,
      COALESCE(ra.pending_receipts_count, 0) AS pending_receipts_count,
      COALESCE(ra.confirmed_receipts_count, 0) AS confirmed_receipts_count,
      CASE
        WHEN COALESCE(ra.receipts_count, 0) = 0 THEN 'not_uploaded'
        WHEN COALESCE(ra.pending_receipts_count, 0) > 0 THEN 'pending_review'
        WHEN ra.latest_receipt_status = 'rejected' THEN 'rejected'
        WHEN COALESCE(ra.confirmed_receipts_count, 0) > 0 THEN 'confirmed'
        ELSE 'rejected'
      END AS payment_status,
      -- Auto-cancel expiration metadata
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
      (sr.status IN ('pending', 'accepted', 'in_progress')) AS can_force_cancel
    FROM public.service_requests sr
    INNER JOIN public.profiles cp ON cp.id = sr.customer_id
    INNER JOIN public.provider_profiles pp ON pp.id = sr.provider_id
    INNER JOIN public.profiles ppr ON ppr.id = pp.user_id
    INNER JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN receipt_agg ra ON ra.request_id = sr.id
  ),
  filtered AS (
    SELECT
      b.*,
      count(*) OVER() AS full_count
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
          'payment_status', f.payment_status,
          'receipts_count', f.receipts_count,
          'pending_receipts_count', f.pending_receipts_count,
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
        'total', 0,
        'pending', 0,
        'accepted', 0,
        'in_progress', 0,
        'completed', 0,
        'rejected', 0,
        'cancelled', 0,
        'overdue_pending', 0,
        'expiring_soon_pending', 0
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

-- ============================================================================
-- 5. Read RPC: `public.admin_get_request_detail`
--    Requires `requests:read` (or `requests:manage`).
--    Omits raw `receipt_storage_path`; includes chronological history &
--    permission-scoped `admin_activity_logs`.
-- ============================================================================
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
  v_payment_status text := 'not_uploaded';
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

  -- Chronological status history (`ORDER BY created_at ASC`)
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

  -- Derive independent payment status matching `deriveOverallPaymentStatus`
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
    'auto_cancel_days', v_auto_cancel_days,
    'warning_hours', v_warning_hours,
    'auto_cancel_at', v_auto_cancel_at,
    'expiry_state', v_expiry_state,
    'can_force_cancel', (v_row.status IN ('pending', 'accepted', 'in_progress')),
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
      'payment_terms_note', v_row.payment_terms_note,
      'overall_status', v_payment_status,
      'receipts', v_receipts
    ),
    'history', v_history,
    'can_read_audit', v_can_read_audit,
    'audit_logs', v_audit_logs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_request_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_request_detail(uuid) TO authenticated, service_role;

-- ============================================================================
-- 6. Atomic Intervention RPC: `public.admin_force_cancel_service_request`
--    Requires `requests:manage` + mandatory reason (5..500 chars).
--    Uses `FOR UPDATE` row locking to prevent race conditions & duplicates.
-- ============================================================================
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

  -- Acquire exclusive row lock to serialize concurrent interventions or status transitions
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

  IF v_previous_status NOT IN ('pending', 'accepted', 'in_progress') THEN
    RAISE EXCEPTION 'TERMINAL_STATUS_FORBIDDEN:%', v_previous_status;
  END IF;

  -- Activate trusted transaction-local admin force-cancel context for triggers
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

  -- Retrieve the authoritative `request_status_history` row inserted by trigger
  SELECT rsh.id
  INTO v_history_id
  FROM public.request_status_history rsh
  WHERE rsh.request_id = v_req.id
    AND rsh.actor_type = 'admin'
    AND rsh.new_status = 'cancelled'
    AND rsh.reason_code = 'admin_force_cancelled'
  ORDER BY rsh.created_at DESC
  LIMIT 1;

  -- Record unified immutable administrative audit entry in the same transaction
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
