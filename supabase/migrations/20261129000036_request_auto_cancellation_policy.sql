-- ============================================================================
-- Migration: 20261129000036_request_auto_cancellation_policy.sql
-- Purpose:   Implement Configurable Automatic Cancellation of Unaccepted
--            Service Requests (TASK T-066):
--            1. Create `public.platform_settings` & immutable
--               `public.platform_setting_audit_logs` tables with strict
--               admin-only RLS, permission checks, and indexed foreign keys
--            2. Seed default setting `request_auto_cancel_days` = {"days": 30}
--               (single database source of truth; validated 1..365 days)
--            3. Extend `public.request_status_history` to clearly identify
--               system-initiated transitions (`actor_type`, nullable
--               `changed_by`, `reason_code`, `reason`, `metadata`) and
--               backfill `actor_type` accurately for existing history rows
--            4. Extend `public.notifications` (`request_auto_cancelled`) and
--               update `handle_service_request_notification()` so automatic
--               expirations notify the customer and provider clearly in their
--               preferred locale with permanent per-request deduplication
--            5. Add a partial index on pending requests (`created_at ASC`)
--               and implement concurrency-safe, idempotent RPC
--               `public.cancel_expired_pending_service_requests(integer)`
--               using `FOR UPDATE SKIP LOCKED`
--
-- IMPORTANT:
-- - Does NOT invent any new request status (reuses existing `cancelled`).
-- - Does NOT automatically schedule or activate `pg_cron` jobs; production
--   scheduling must only be enabled after explicit owner approval.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Granular Admin Settings Permission Helper (`public.can_manage_platform_settings`)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.can_manage_platform_settings()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_profile_role public.platform_role;
  v_is_active boolean := false;
  v_has_admin_role_row boolean := false;
  v_has_settings_permission boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT
    p.role,
    (p.is_active = true AND p.account_status = 'active')
  INTO v_profile_role, v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF NOT COALESCE(v_is_active, false) THEN
    RETURN false;
  END IF;

  -- Check explicit `public.admin_roles` assignment first when present
  SELECT EXISTS (
    SELECT 1
    FROM public.admin_roles ar
    WHERE ar.user_id = v_uid
      AND ar.is_active = true
  ) INTO v_has_admin_role_row;

  IF v_has_admin_role_row THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.admin_roles ar
      WHERE ar.user_id = v_uid
        AND ar.is_active = true
        AND (
          ar.role IN ('admin', 'super_admin')
          OR 'all' = ANY(ar.permissions)
          OR '*' = ANY(ar.permissions)
          OR 'settings:manage' = ANY(ar.permissions)
        )
    ) INTO v_has_settings_permission;

    RETURN COALESCE(v_has_settings_permission, false);
  END IF;

  -- Fallback to primary profile role when no explicit `admin_roles` row exists
  RETURN v_profile_role = 'admin';
END;
$$;

COMMENT ON FUNCTION public.can_manage_platform_settings() IS
  'Returns true only when auth.uid() is an active administrator authorized to modify platform settings.';

REVOKE ALL ON FUNCTION public.can_manage_platform_settings() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_manage_platform_settings() TO authenticated, service_role;

-- ============================================================================
-- 2. Platform Settings Table & Immutable Audit Log
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.platform_settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL,
  description text NULL,
  updated_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_platform_settings_updated_by
    FOREIGN KEY (updated_by)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL,
  CONSTRAINT chk_platform_settings_key_format
    CHECK (key ~ '^[a-z][a-z0-9_]{1,99}$'),
  CONSTRAINT chk_platform_settings_request_auto_cancel_days
    CHECK (
      key <> 'request_auto_cancel_days'
      OR (
        jsonb_typeof(value) = 'object'
        AND jsonb_typeof(value -> 'days') = 'number'
        AND (value ->> 'days') ~ '^[0-9]+$'
        AND ((value ->> 'days')::integer BETWEEN 1 AND 365)
      )
    )
);

COMMENT ON TABLE public.platform_settings IS
  'Configurable operational policies for the Dalilak marketplace. Strictly governed by admin-only RLS.';

CREATE INDEX IF NOT EXISTS idx_platform_settings_updated_by
  ON public.platform_settings (updated_by);

DROP TRIGGER IF EXISTS trg_platform_settings_updated_at ON public.platform_settings;
CREATE TRIGGER trg_platform_settings_updated_at
  BEFORE UPDATE ON public.platform_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- Defense-in-depth trigger preventing non-authorized modifications
CREATE OR REPLACE FUNCTION public.guard_platform_settings_mutation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.can_manage_platform_settings() THEN
    RAISE EXCEPTION 'Unauthorized: only authorized administrators may modify platform settings.';
  END IF;

  IF auth.uid() IS NOT NULL THEN
    NEW.updated_by := auth.uid();
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_platform_settings_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_guard_platform_settings_mutation ON public.platform_settings;
CREATE TRIGGER trg_guard_platform_settings_mutation
  BEFORE INSERT OR UPDATE ON public.platform_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_platform_settings_mutation();

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_settings FROM PUBLIC, anon;
GRANT SELECT, INSERT, UPDATE ON TABLE public.platform_settings TO authenticated;

DROP POLICY IF EXISTS "platform_settings_select_admin" ON public.platform_settings;
CREATE POLICY "platform_settings_select_admin"
  ON public.platform_settings
  FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

DROP POLICY IF EXISTS "platform_settings_insert_admin" ON public.platform_settings;
CREATE POLICY "platform_settings_insert_admin"
  ON public.platform_settings
  FOR INSERT
  TO authenticated
  WITH CHECK (public.can_manage_platform_settings());

DROP POLICY IF EXISTS "platform_settings_update_admin" ON public.platform_settings;
CREATE POLICY "platform_settings_update_admin"
  ON public.platform_settings
  FOR UPDATE
  TO authenticated
  USING (public.can_manage_platform_settings())
  WITH CHECK (public.can_manage_platform_settings());

-- Immutable audit trail for platform setting changes
CREATE TABLE IF NOT EXISTS public.platform_setting_audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  setting_key text NOT NULL,
  previous_value jsonb NULL,
  new_value jsonb NOT NULL,
  changed_by uuid NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_platform_setting_audit_logs_setting
    FOREIGN KEY (setting_key)
    REFERENCES public.platform_settings (key)
    ON DELETE CASCADE,
  CONSTRAINT fk_platform_setting_audit_logs_changed_by
    FOREIGN KEY (changed_by)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL
);

COMMENT ON TABLE public.platform_setting_audit_logs IS
  'Immutable, trigger-authored audit log of administrative changes to public.platform_settings.';

CREATE INDEX IF NOT EXISTS idx_platform_setting_audit_logs_key_created
  ON public.platform_setting_audit_logs (setting_key, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_platform_setting_audit_logs_changed_by
  ON public.platform_setting_audit_logs (changed_by);

CREATE OR REPLACE FUNCTION public.record_platform_setting_audit_log()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' AND auth.uid() IS NOT NULL THEN
    INSERT INTO public.platform_setting_audit_logs (
      setting_key,
      previous_value,
      new_value,
      changed_by,
      created_at
    ) VALUES (
      NEW.key,
      NULL,
      NEW.value,
      auth.uid(),
      timezone('utc', now())
    );
  ELSIF TG_OP = 'UPDATE' AND OLD.value IS DISTINCT FROM NEW.value THEN
    INSERT INTO public.platform_setting_audit_logs (
      setting_key,
      previous_value,
      new_value,
      changed_by,
      created_at
    ) VALUES (
      NEW.key,
      OLD.value,
      NEW.value,
      COALESCE(auth.uid(), NEW.updated_by),
      timezone('utc', now())
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.record_platform_setting_audit_log() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_platform_settings_record_audit ON public.platform_settings;
CREATE TRIGGER trg_platform_settings_record_audit
  AFTER INSERT OR UPDATE ON public.platform_settings
  FOR EACH ROW
  EXECUTE FUNCTION public.record_platform_setting_audit_log();

CREATE OR REPLACE FUNCTION public.prevent_platform_setting_audit_mutation()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'platform_setting_audit_logs is immutable and cannot be modified or deleted.';
  END IF;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.prevent_platform_setting_audit_mutation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prevent_platform_setting_audit_mutation ON public.platform_setting_audit_logs;
CREATE TRIGGER trg_prevent_platform_setting_audit_mutation
  BEFORE UPDATE OR DELETE ON public.platform_setting_audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_platform_setting_audit_mutation();

ALTER TABLE public.platform_setting_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.platform_setting_audit_logs FROM PUBLIC, anon;
REVOKE INSERT, UPDATE, DELETE ON TABLE public.platform_setting_audit_logs FROM authenticated;
GRANT SELECT ON TABLE public.platform_setting_audit_logs TO authenticated;

DROP POLICY IF EXISTS "platform_setting_audit_logs_select_admin" ON public.platform_setting_audit_logs;
CREATE POLICY "platform_setting_audit_logs_select_admin"
  ON public.platform_setting_audit_logs
  FOR SELECT
  TO authenticated
  USING (public.is_active_admin());

-- Seed sensible default policy (30 days) only if not already configured
INSERT INTO public.platform_settings (key, value, description)
VALUES (
  'request_auto_cancel_days',
  jsonb_build_object('days', 30),
  'Maximum number of days a pending service request may wait for provider acceptance before automatic system cancellation.'
)
ON CONFLICT (key) DO NOTHING;

-- Single database source of truth for reading the configured expiration period
CREATE OR REPLACE FUNCTION public.get_request_auto_cancel_days()
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (
      SELECT (ps.value ->> 'days')::integer
      FROM public.platform_settings ps
      WHERE ps.key = 'request_auto_cancel_days'
        AND jsonb_typeof(ps.value) = 'object'
        AND (ps.value ->> 'days') ~ '^[0-9]+$'
        AND ((ps.value ->> 'days')::integer BETWEEN 1 AND 365)
    ),
    30
  );
$$;

COMMENT ON FUNCTION public.get_request_auto_cancel_days() IS
  'Returns the configured maximum waiting period (in days, 1..365, default 30) before unaccepted pending service requests are automatically cancelled.';

REVOKE ALL ON FUNCTION public.get_request_auto_cancel_days() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_request_auto_cancel_days() TO authenticated, service_role;

-- ============================================================================
-- 3. Extend `public.request_status_history` for System Actor & Cancellation Reason
-- ============================================================================
ALTER TABLE public.request_status_history
  ALTER COLUMN changed_by DROP NOT NULL;

ALTER TABLE public.request_status_history
  ADD COLUMN IF NOT EXISTS actor_type text NOT NULL DEFAULT 'customer',
  ADD COLUMN IF NOT EXISTS reason_code text NULL,
  ADD COLUMN IF NOT EXISTS reason text NULL,
  ADD COLUMN IF NOT EXISTS metadata jsonb NULL;

-- Temporarily bypass append-only update guard strictly during one-time backfill
-- of `actor_type` on existing historical rows inside this migration transaction.
DO $$
DECLARE
  v_has_guard_trigger boolean := false;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'trg_prevent_request_status_history_mutation'
      AND tgrelid = 'public.request_status_history'::regclass
  ) INTO v_has_guard_trigger;

  IF v_has_guard_trigger THEN
    ALTER TABLE public.request_status_history
      DISABLE TRIGGER trg_prevent_request_status_history_mutation;
  END IF;

  UPDATE public.request_status_history rsh
  SET actor_type = CASE
    WHEN rsh.changed_by IS NULL THEN 'system'
    WHEN EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.id = rsh.request_id
        AND sr.customer_id = rsh.changed_by
    ) THEN 'customer'
    WHEN EXISTS (
      SELECT 1
      FROM public.service_requests sr
      JOIN public.provider_profiles pp ON pp.id = sr.provider_id
      WHERE sr.id = rsh.request_id
        AND pp.user_id = rsh.changed_by
    ) THEN 'provider'
    ELSE 'admin'
  END
  WHERE rsh.actor_type = 'customer'
    AND (
      rsh.changed_by IS NULL
      OR NOT EXISTS (
        SELECT 1
        FROM public.service_requests sr
        WHERE sr.id = rsh.request_id
          AND sr.customer_id = rsh.changed_by
      )
    );

  IF v_has_guard_trigger THEN
    ALTER TABLE public.request_status_history
      ENABLE TRIGGER trg_prevent_request_status_history_mutation;
  END IF;
END
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_request_status_history_actor_type'
      AND conrelid = 'public.request_status_history'::regclass
  ) THEN
    ALTER TABLE public.request_status_history
      ADD CONSTRAINT chk_request_status_history_actor_type
      CHECK (actor_type IN ('customer', 'provider', 'admin', 'system'));
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_request_status_history_actor_consistency'
      AND conrelid = 'public.request_status_history'::regclass
  ) THEN
    ALTER TABLE public.request_status_history
      ADD CONSTRAINT chk_request_status_history_actor_consistency
      CHECK (
        (actor_type = 'system' AND changed_by IS NULL)
        OR (actor_type <> 'system' AND changed_by IS NOT NULL)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_request_status_history_reason_code'
      AND conrelid = 'public.request_status_history'::regclass
  ) THEN
    ALTER TABLE public.request_status_history
      ADD CONSTRAINT chk_request_status_history_reason_code
      CHECK (
        reason_code IS NULL
        OR reason_code IN ('auto_cancelled_unaccepted')
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_request_status_history_reason_length'
      AND conrelid = 'public.request_status_history'::regclass
  ) THEN
    ALTER TABLE public.request_status_history
      ADD CONSTRAINT chk_request_status_history_reason_length
      CHECK (
        reason IS NULL
        OR char_length(btrim(reason)) <= 500
      );
  END IF;
END
$$;

-- Update status-history trigger to record system actor + cancellation reason accurately
CREATE OR REPLACE FUNCTION public.record_service_request_status_history()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id uuid;
  v_actor_type text;
  v_provider_user_id uuid;
  v_is_system_auto_cancel boolean := false;
  v_auto_cancel_days_raw text;
  v_auto_cancel_days integer;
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

    -- Only honor system auto-cancellation transaction context when invoked from a
    -- server-side/system context (`auth.uid() IS NULL`) transitioning `pending -> cancelled`.
    v_is_system_auto_cancel := (
      v_actor_id IS NULL
      AND OLD.status = 'pending'
      AND NEW.status = 'cancelled'
      AND current_setting('app.request_auto_cancel_active', true) = 'true'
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

-- ============================================================================
-- 4. Extend Notifications (`request_auto_cancelled`) & Deduplicated Trigger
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
      'request_auto_cancelled',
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

CREATE OR REPLACE FUNCTION public.handle_service_request_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
  v_auto_cancel_days_raw text;
  v_auto_cancel_days integer;
  v_days_label_ar text;
  v_days_label_en text;
  v_customer_service_title text;
  v_provider_service_title text;
BEGIN
  -- Resolve provider's user_id and localized service titles (public metadata only)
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
    -- Special handling: System automatic cancellation after provider non-acceptance timeout
    v_is_system_auto_cancel := (
      auth.uid() IS NULL
      AND OLD.status = 'pending'
      AND NEW.status = 'cancelled'
      AND current_setting('app.request_auto_cancel_active', true) = 'true'
    );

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

      -- 1. Notify customer (`request_auto_cancelled` routes to /customer/requests/[id])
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
          recipient_id,
          type,
          title,
          message,
          related_entity_id,
          is_read
        ) VALUES (
          NEW.customer_id,
          'request_auto_cancelled',
          v_title,
          v_message,
          NEW.id,
          false
        );
      END IF;

      -- 2. Notify provider (`request_cancelled` routes to /provider/requests/[id])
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
          recipient_id,
          type,
          title,
          message,
          related_entity_id,
          is_read
        ) VALUES (
          v_provider_user_id,
          'request_cancelled',
          v_title,
          v_message,
          NEW.id,
          false
        );
      END IF;

      RETURN NEW;
    END IF;

    -- Standard participant-driven status transitions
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

REVOKE ALL ON FUNCTION public.handle_service_request_notification() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 5. Partial Index & Concurrency-Safe Automatic Cancellation RPC
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_service_requests_pending_created_at
  ON public.service_requests (created_at ASC)
  WHERE status = 'pending';

CREATE OR REPLACE FUNCTION public.cancel_expired_pending_service_requests(
  p_batch_limit integer DEFAULT 200
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_effective_limit integer;
  v_expiration_days integer;
  v_now timestamptz := timezone('utc', now());
  v_cutoff timestamptz;
  v_cancelled_count integer := 0;
  v_cancelled_ids uuid[] := ARRAY[]::uuid[];
  v_has_more boolean := false;
BEGIN
  -- Strictly restrict execution to server-side scheduled jobs (`service_role` / `postgres`)
  IF auth.uid() IS NOT NULL THEN
    RAISE EXCEPTION 'Unauthorized: automatic request cancellation may only be invoked by scheduled server jobs.';
  END IF;

  v_effective_limit := LEAST(GREATEST(COALESCE(p_batch_limit, 200), 1), 1000);
  v_expiration_days := public.get_request_auto_cancel_days();
  v_cutoff := v_now - make_interval(days => v_expiration_days);

  -- Scoped strictly to this transaction so downstream triggers record
  -- system actor attribution, cancellation reason, and dual notifications.
  PERFORM set_config('app.request_auto_cancel_active', 'true', true);
  PERFORM set_config('app.request_auto_cancel_days', v_expiration_days::text, true);

  WITH eligible AS (
    SELECT sr.id
    FROM public.service_requests sr
    WHERE sr.status = 'pending'
      AND sr.created_at <= v_cutoff
    ORDER BY sr.created_at ASC
    LIMIT v_effective_limit
    FOR UPDATE SKIP LOCKED
  ),
  cancelled AS (
    UPDATE public.service_requests sr
    SET
      status = 'cancelled',
      updated_at = v_now
    FROM eligible e
    WHERE sr.id = e.id
      AND sr.status = 'pending'
    RETURNING sr.id
  )
  SELECT
    count(*)::integer,
    COALESCE(array_agg(id), ARRAY[]::uuid[])
  INTO v_cancelled_count, v_cancelled_ids
  FROM cancelled;

  SELECT EXISTS (
    SELECT 1
    FROM public.service_requests sr
    WHERE sr.status = 'pending'
      AND sr.created_at <= v_cutoff
  ) INTO v_has_more;

  RETURN jsonb_build_object(
    'cancelled_count', v_cancelled_count,
    'cancelled_request_ids', to_jsonb(v_cancelled_ids),
    'expiration_days', v_expiration_days,
    'cutoff_at', v_cutoff,
    'batch_limit', v_effective_limit,
    'has_more', v_has_more,
    'executed_at', v_now
  );
END;
$$;

COMMENT ON FUNCTION public.cancel_expired_pending_service_requests(integer) IS
  'Idempotently and concurrency-safely cancels pending service requests older than the configured `request_auto_cancel_days` policy using FOR UPDATE SKIP LOCKED. Strictly executable by service_role / server-side scheduled jobs.';

REVOKE ALL ON FUNCTION public.cancel_expired_pending_service_requests(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_expired_pending_service_requests(integer) TO service_role;

COMMIT;
