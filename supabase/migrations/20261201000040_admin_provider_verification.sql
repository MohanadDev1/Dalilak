-- ============================================================================
-- Migration: 20261201000040_admin_provider_verification.sql
-- Purpose:   WP-03 — Provider Verification & Qualification Review Module:
--            1. Extend `public.provider_profiles` with verification review
--               metadata (`verified_by`, `verification_notes`, `rejection_reason`)
--               and `public.qualifications` with `rejection_reason`.
--            2. Harden privileged column protection triggers and RLS policies
--               on `provider_profiles`, `qualifications`, and `storage.objects`
--               (`provider-documents`) to enforce granular permissions
--               (`providers:read`, `providers:verify`, `providers:manage`)
--               with zero permanent storage access.
--            3. Create atomic transactional RPCs:
--               - `public.admin_review_provider_verification`
--               - `public.admin_review_qualification`
--               - `public.admin_set_provider_publication_status`
--               Each executes DB update + `admin_activity_logs` audit entry +
--               localized `verification_updated` notification (`ar` / `en` from
--               `profiles.preferred_locale`) in ONE single transaction.
--            4. Create optimized read RPCs:
--               - `public.admin_list_providers` (filters, queue view, window count)
--               - `public.admin_list_pending_qualifications`
--               - `public.admin_get_provider_detail` (omits storage paths)
--
-- Prerequisites:
--   Migrations 20261201000038_admin_rbac_hardening.sql and
--   20261201000039_admin_audit_and_atomic_categories.sql MUST be applied.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Extend `public.provider_profiles` & `public.qualifications`
-- ============================================================================
ALTER TABLE public.provider_profiles
  ADD COLUMN IF NOT EXISTS verified_by uuid NULL,
  ADD COLUMN IF NOT EXISTS verification_notes text NULL,
  ADD COLUMN IF NOT EXISTS rejection_reason text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'fk_provider_profiles_verified_by'
      AND conrelid = 'public.provider_profiles'::regclass
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT fk_provider_profiles_verified_by
      FOREIGN KEY (verified_by)
      REFERENCES public.profiles (id)
      ON DELETE SET NULL;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_provider_profiles_verification_notes_length'
      AND conrelid = 'public.provider_profiles'::regclass
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT chk_provider_profiles_verification_notes_length
      CHECK (
        verification_notes IS NULL
        OR char_length(btrim(verification_notes)) <= 2000
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_provider_profiles_rejection_reason_length'
      AND conrelid = 'public.provider_profiles'::regclass
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT chk_provider_profiles_rejection_reason_length
      CHECK (
        rejection_reason IS NULL
        OR char_length(btrim(rejection_reason)) <= 1000
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_provider_profiles_verified_by
  ON public.provider_profiles (verified_by)
  WHERE verified_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_provider_profiles_admin_queue
  ON public.provider_profiles (verification_status, updated_at DESC);

ALTER TABLE public.qualifications
  ADD COLUMN IF NOT EXISTS rejection_reason text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'chk_qualifications_rejection_reason_length'
      AND conrelid = 'public.qualifications'::regclass
  ) THEN
    ALTER TABLE public.qualifications
      ADD CONSTRAINT chk_qualifications_rejection_reason_length
      CHECK (
        rejection_reason IS NULL
        OR char_length(btrim(rejection_reason)) <= 1000
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS idx_qualifications_pending_queue
  ON public.qualifications (verification_status, created_at ASC)
  WHERE verification_status = 'pending';

-- ============================================================================
-- 2. Harden Privileged Column Triggers & RLS Policies
-- ============================================================================

-- Helper: returns true when caller holds any provider inspection/review permission
CREATE OR REPLACE FUNCTION public.can_read_admin_providers()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT
    public.has_admin_permission('providers:read')
    OR public.has_admin_permission('providers:verify')
    OR public.has_admin_permission('providers:manage');
$$;

REVOKE ALL ON FUNCTION public.can_read_admin_providers() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_admin_providers() TO authenticated, service_role;

-- Prevent unauthorized mutation of provider verification metadata columns
CREATE OR REPLACE FUNCTION public.protect_provider_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_admin_permission('providers:verify') THEN
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
       OR NEW.verification_notes IS DISTINCT FROM OLD.verification_notes
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
      RAISE EXCEPTION 'FORBIDDEN: providers:verify permission required to modify provider verification status or review metadata.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_provider_privileged_columns ON public.provider_profiles;
CREATE TRIGGER trg_protect_provider_privileged_columns
  BEFORE UPDATE ON public.provider_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_provider_privileged_columns();

-- Prevent unauthorized mutation of qualification verification metadata columns
CREATE OR REPLACE FUNCTION public.protect_qualification_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.has_admin_permission('providers:verify') THEN
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
      RAISE EXCEPTION 'FORBIDDEN: providers:verify permission required to modify qualification verification status.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_qualification_privileged_columns ON public.qualifications;
CREATE TRIGGER trg_protect_qualification_privileged_columns
  BEFORE UPDATE ON public.qualifications
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_qualification_privileged_columns();

-- Preserve existing public/owner RLS on `public.provider_profiles` and align admin checks
DROP POLICY IF EXISTS "provider_profiles_insert_owner" ON public.provider_profiles;
CREATE POLICY "provider_profiles_insert_owner"
  ON public.provider_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND verification_status = 'unverified'
    AND verified_at IS NULL
    AND verified_by IS NULL
    AND verification_notes IS NULL
    AND rejection_reason IS NULL
  );

DROP POLICY IF EXISTS "provider_profiles_select_published_or_owner_or_staff" ON public.provider_profiles;
CREATE POLICY "provider_profiles_select_published_or_owner_or_staff"
  ON public.provider_profiles
  FOR SELECT
  TO authenticated
  USING (
    is_published = true
    OR user_id = (select auth.uid())
    OR public.can_read_admin_providers()
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "provider_profiles_update_owner_or_staff" ON public.provider_profiles;
CREATE POLICY "provider_profiles_update_owner_or_staff"
  ON public.provider_profiles
  FOR UPDATE
  TO authenticated
  USING (
    user_id = (select auth.uid())
    OR public.has_admin_permission('providers:verify')
    OR public.has_admin_permission('providers:manage')
  )
  WITH CHECK (
    user_id = (select auth.uid())
    OR public.has_admin_permission('providers:verify')
    OR public.has_admin_permission('providers:manage')
  );

-- Align `public.qualifications` RLS while keeping zero anon access & owner privileges
DROP POLICY IF EXISTS "qualifications_select_owner_or_staff" ON public.qualifications;
CREATE POLICY "qualifications_select_owner_or_staff"
  ON public.qualifications
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.can_read_admin_providers()
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "qualifications_insert_provider_owner" ON public.qualifications;
CREATE POLICY "qualifications_insert_provider_owner"
  ON public.qualifications
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = (select auth.uid())
    )
    AND verification_status = 'pending'
    AND verified_at IS NULL
    AND verified_by IS NULL
    AND rejection_reason IS NULL
  );

DROP POLICY IF EXISTS "qualifications_update_provider_owner_or_staff" ON public.qualifications;
CREATE POLICY "qualifications_update_provider_owner_or_staff"
  ON public.qualifications
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.has_admin_permission('providers:verify')
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.has_admin_permission('providers:verify')
  );

-- Tighten private `provider-documents` Storage SELECT policy so only the owner
-- OR staff explicitly authorized to read/verify providers can request short-lived
-- server-generated Signed URLs (never permanent public links).
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "provider_documents_select_owner_or_staff" ON storage.objects;
    CREATE POLICY "provider_documents_select_owner_or_staff"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'provider-documents'
        AND public.is_account_active((select auth.uid()))
        AND (
          (storage.foldername(name))[1] = (select auth.uid())::text
          OR public.can_read_admin_providers()
        )
      );
  END IF;
END
$$;

-- ============================================================================
-- 3. Atomic RPC: `public.admin_review_provider_verification`
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_review_provider_verification(
  p_provider_id uuid,
  p_decision text,
  p_rejection_reason text DEFAULT NULL,
  p_verification_notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_clean_reason text := NULLIF(btrim(COALESCE(p_rejection_reason, '')), '');
  v_clean_notes text := NULLIF(btrim(COALESCE(p_verification_notes, '')), '');
  v_now timestamptz := timezone('utc', now());
  v_provider public.provider_profiles%ROWTYPE;
  v_owner_locale text := 'ar';
  v_next_status public.provider_verification_status;
  v_next_verified_at timestamptz := NULL;
  v_next_rejection_reason text := NULL;
  v_action_type text;
  v_notif_title text;
  v_notif_message text;
  v_notification_id uuid;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('providers:verify') THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:verify permission required.';
  END IF;

  IF p_provider_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: provider_id is required.';
  END IF;

  IF v_decision NOT IN ('approve', 'reject', 'revoke') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: decision must be approve, reject, or revoke.';
  END IF;

  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: verification_notes cannot exceed 2000 characters.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: rejection_reason cannot exceed 1000 characters.';
  END IF;

  -- Lock target provider profile row for atomic transition
  SELECT *
  INTO v_provider
  FROM public.provider_profiles
  WHERE id = p_provider_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: provider profile does not exist.';
  END IF;

  -- Resolve provider owner's preferred locale ('ar' or 'en')
  SELECT CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_owner_locale
  FROM public.profiles p
  WHERE p.id = v_provider.user_id;
  v_owner_locale := COALESCE(v_owner_locale, 'ar');

  IF v_decision = 'approve' THEN
    IF v_provider.verification_status = 'verified' THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: provider is already verified.';
    END IF;
    v_next_status := 'verified';
    v_next_verified_at := v_now;
    v_next_rejection_reason := NULL;
    v_action_type := 'approve_provider_verification';

    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Provider Verification Approved';
      v_notif_message := format(
        'Congratulations! Your provider profile "%s" has been verified. The verified badge is now displayed on your public profile.',
        v_provider.display_name
      );
    ELSE
      v_notif_title := 'تم اعتماد توثيق ملف مقدم الخدمة';
      v_notif_message := format(
        'تهانينا! تم اعتماد توثيق ملفك المهني "%s" بنجاح، وأصبحت شارة التوثيق ظاهرة في صفحتك العامة.',
        v_provider.display_name
      );
    END IF;

  ELSIF v_decision = 'reject' THEN
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
      RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: a rejection reason of at least 5 characters is required.';
    END IF;
    IF v_provider.verification_status = 'rejected' THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: provider verification is already rejected.';
    END IF;
    v_next_status := 'rejected';
    v_next_verified_at := NULL;
    v_next_rejection_reason := v_clean_reason;
    v_action_type := 'reject_provider_verification';

    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Provider Verification Update';
      v_notif_message := left(
        format(
          'Your verification review for "%s" could not be approved at this time. Reason: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_notif_title := 'تحديث حول طلب توثيق مقدم الخدمة';
      v_notif_message := left(
        format(
          'تعذر اعتماد توثيق ملفك المهني "%s" حالياً. السبب: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    END IF;

  ELSE
    -- v_decision = 'revoke'
    IF v_provider.verification_status <> 'verified' THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: only verified providers can have verification revoked.';
    END IF;
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
      RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: a revocation reason of at least 5 characters is required.';
    END IF;
    v_next_status := 'unverified';
    v_next_verified_at := NULL;
    v_next_rejection_reason := v_clean_reason;
    v_action_type := 'revoke_provider_verification';

    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Provider Verification Revoked';
      v_notif_message := left(
        format(
          'The verification badge on your provider profile "%s" has been revoked by platform administration. Reason: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_notif_title := 'تم إلغاء توثيق ملف مقدم الخدمة';
      v_notif_message := left(
        format(
          'تم إلغاء شارة التوثيق عن ملفك المهني "%s" من قبل إدارة المنصة. السبب: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    END IF;
  END IF;

  -- 1) Update provider_profiles (honors chk_provider_profiles_verified_timestamp)
  UPDATE public.provider_profiles
  SET
    verification_status = v_next_status,
    verified_at = v_next_verified_at,
    verified_by = v_admin_id,
    verification_notes = v_clean_notes,
    rejection_reason = v_next_rejection_reason
  WHERE id = v_provider.id;

  -- 2) Record immutable administrative audit entry
  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'provider',
    v_provider.id::text,
    v_action_type,
    jsonb_build_object(
      'verification_status', v_provider.verification_status::text,
      'verified_at', v_provider.verified_at,
      'verified_by', v_provider.verified_by,
      'verification_notes', v_provider.verification_notes,
      'rejection_reason', v_provider.rejection_reason
    ),
    jsonb_build_object(
      'verification_status', v_next_status::text,
      'verified_at', v_next_verified_at,
      'verified_by', v_admin_id,
      'verification_notes', v_clean_notes,
      'rejection_reason', v_next_rejection_reason
    ),
    COALESCE(v_next_rejection_reason, v_clean_notes)
  );

  -- 3) Insert localized `verification_updated` notification in the same transaction
  INSERT INTO public.notifications (
    recipient_id,
    type,
    title,
    message,
    related_entity_id,
    is_read
  ) VALUES (
    v_provider.user_id,
    'verification_updated',
    v_notif_title,
    v_notif_message,
    v_provider.id,
    false
  )
  RETURNING id INTO v_notification_id;

  RETURN jsonb_build_object(
    'provider_id', v_provider.id,
    'slug', v_provider.slug,
    'user_id', v_provider.user_id,
    'previous_status', v_provider.verification_status::text,
    'verification_status', v_next_status::text,
    'verified_at', v_next_verified_at,
    'verified_by', v_admin_id,
    'verification_notes', v_clean_notes,
    'rejection_reason', v_next_rejection_reason,
    'notification_id', v_notification_id,
    'notification_locale', v_owner_locale,
    'audit_log_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_review_provider_verification(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_provider_verification(uuid, text, text, text) TO authenticated;

-- ============================================================================
-- 4. Atomic RPC: `public.admin_review_qualification`
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_review_qualification(
  p_qualification_id uuid,
  p_decision text,
  p_rejection_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_clean_reason text := NULLIF(btrim(COALESCE(p_rejection_reason, '')), '');
  v_now timestamptz := timezone('utc', now());
  v_qual public.qualifications%ROWTYPE;
  v_provider record;
  v_owner_locale text := 'ar';
  v_next_status public.qualification_verification_status;
  v_next_verified_at timestamptz := NULL;
  v_next_rejection_reason text := NULL;
  v_action_type text;
  v_notif_title text;
  v_notif_message text;
  v_notification_id uuid;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('providers:verify') THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:verify permission required.';
  END IF;

  IF p_qualification_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: qualification_id is required.';
  END IF;

  IF v_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: decision must be approve or reject.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: rejection_reason cannot exceed 1000 characters.';
  END IF;

  SELECT *
  INTO v_qual
  FROM public.qualifications
  WHERE id = p_qualification_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: qualification does not exist.';
  END IF;

  SELECT
    pp.id,
    pp.user_id,
    pp.slug,
    pp.display_name,
    CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END AS preferred_locale
  INTO v_provider
  FROM public.provider_profiles pp
  JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.id = v_qual.provider_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: owning provider profile does not exist.';
  END IF;

  v_owner_locale := COALESCE(v_provider.preferred_locale, 'ar');

  IF v_decision = 'approve' THEN
    IF v_qual.verification_status = 'verified' THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: qualification is already verified.';
    END IF;
    v_next_status := 'verified';
    v_next_verified_at := v_now;
    v_next_rejection_reason := NULL;
    v_action_type := 'approve_qualification';

    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Qualification Approved';
      v_notif_message := left(
        format(
          'Your qualification "%s" has been verified and approved by platform administration.',
          v_qual.title
        ),
        1000
      );
    ELSE
      v_notif_title := 'تم اعتماد المؤهل المهني';
      v_notif_message := left(
        format(
          'تمت مراجعة واعتماد مؤهلك "%s" بنجاح من قبل إدارة المنصة.',
          v_qual.title
        ),
        1000
      );
    END IF;

  ELSE
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
      RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: a rejection reason of at least 5 characters is required.';
    END IF;
    IF v_qual.verification_status = 'rejected' THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: qualification is already rejected.';
    END IF;
    v_next_status := 'rejected';
    v_next_verified_at := NULL;
    v_next_rejection_reason := v_clean_reason;
    v_action_type := 'reject_qualification';

    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Qualification Review Update';
      v_notif_message := left(
        format(
          'Your qualification "%s" was not approved. Reason: %s',
          v_qual.title,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_notif_title := 'تحديث حول مراجعة المؤهل المهني';
      v_notif_message := left(
        format(
          'تعذر اعتماد مؤهلك "%s". السبب: %s',
          v_qual.title,
          v_clean_reason
        ),
        1000
      );
    END IF;
  END IF;

  -- 1) Update qualification
  UPDATE public.qualifications
  SET
    verification_status = v_next_status,
    verified_at = v_next_verified_at,
    verified_by = v_admin_id,
    rejection_reason = v_next_rejection_reason
  WHERE id = v_qual.id;

  -- 2) Record audit log
  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'qualification',
    v_qual.id::text,
    v_action_type,
    jsonb_build_object(
      'provider_id', v_qual.provider_id,
      'title', v_qual.title,
      'verification_status', v_qual.verification_status::text,
      'verified_at', v_qual.verified_at,
      'verified_by', v_qual.verified_by,
      'rejection_reason', v_qual.rejection_reason
    ),
    jsonb_build_object(
      'provider_id', v_qual.provider_id,
      'title', v_qual.title,
      'verification_status', v_next_status::text,
      'verified_at', v_next_verified_at,
      'verified_by', v_admin_id,
      'rejection_reason', v_next_rejection_reason
    ),
    v_next_rejection_reason
  );

  -- 3) Insert localized `verification_updated` notification
  INSERT INTO public.notifications (
    recipient_id,
    type,
    title,
    message,
    related_entity_id,
    is_read
  ) VALUES (
    v_provider.user_id,
    'verification_updated',
    v_notif_title,
    v_notif_message,
    v_provider.id,
    false
  )
  RETURNING id INTO v_notification_id;

  RETURN jsonb_build_object(
    'qualification_id', v_qual.id,
    'provider_id', v_provider.id,
    'provider_slug', v_provider.slug,
    'previous_status', v_qual.verification_status::text,
    'verification_status', v_next_status::text,
    'verified_at', v_next_verified_at,
    'verified_by', v_admin_id,
    'rejection_reason', v_next_rejection_reason,
    'notification_id', v_notification_id,
    'notification_locale', v_owner_locale,
    'audit_log_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_review_qualification(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_review_qualification(uuid, text, text) TO authenticated;

-- ============================================================================
-- 5. Atomic RPC: `public.admin_set_provider_publication_status`
--    (Dedicated `providers:manage` permission for unpublishing violations)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_set_provider_publication_status(
  p_provider_id uuid,
  p_is_published boolean,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_provider public.provider_profiles%ROWTYPE;
  v_owner_locale text := 'ar';
  v_action_type text;
  v_notif_title text;
  v_notif_message text;
  v_notification_id uuid;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('providers:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:manage permission required.';
  END IF;

  IF p_provider_id IS NULL OR p_is_published IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: provider_id and is_published are required.';
  END IF;

  IF p_is_published = false AND (v_clean_reason IS NULL OR char_length(v_clean_reason) < 5) THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a reason of at least 5 characters is required when unpublishing a provider profile.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 1000 characters.';
  END IF;

  SELECT *
  INTO v_provider
  FROM public.provider_profiles
  WHERE id = p_provider_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: provider profile does not exist.';
  END IF;

  IF v_provider.is_published = p_is_published THEN
    RAISE EXCEPTION 'NO_STATUS_CHANGE: provider publication status is already set to this value.';
  END IF;

  SELECT CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_owner_locale
  FROM public.profiles p
  WHERE p.id = v_provider.user_id;
  v_owner_locale := COALESCE(v_owner_locale, 'ar');

  v_action_type := CASE
    WHEN p_is_published THEN 'publish_provider_profile'
    ELSE 'unpublish_provider_profile'
  END;

  UPDATE public.provider_profiles
  SET is_published = p_is_published
  WHERE id = v_provider.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'provider',
    v_provider.id::text,
    v_action_type,
    jsonb_build_object('is_published', v_provider.is_published),
    jsonb_build_object('is_published', p_is_published),
    v_clean_reason
  );

  IF p_is_published = false THEN
    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Provider Profile Unpublished';
      v_notif_message := left(
        format(
          'Your provider profile "%s" has been temporarily hidden from the public marketplace by administration. Reason: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_notif_title := 'تم إخفاء ملف مقدم الخدمة مؤقتاً';
      v_notif_message := left(
        format(
          'تم إخفاء ملفك المهني "%s" من الظهور العام بواسطة إدارة المنصة. السبب: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    END IF;
  ELSE
    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Provider Profile Republished';
      v_notif_message := left(
        format(
          'Your provider profile "%s" is visible in the public marketplace again.',
          v_provider.display_name
        ),
        1000
      );
    ELSE
      v_notif_title := 'تمت إعادة نشر ملف مقدم الخدمة';
      v_notif_message := left(
        format(
          'تمت إعادة إظهار ملفك المهني "%s" في الدليل العام للمنصة.',
          v_provider.display_name
        ),
        1000
      );
    END IF;
  END IF;

  INSERT INTO public.notifications (
    recipient_id,
    type,
    title,
    message,
    related_entity_id,
    is_read
  ) VALUES (
    v_provider.user_id,
    'verification_updated',
    v_notif_title,
    v_notif_message,
    v_provider.id,
    false
  )
  RETURNING id INTO v_notification_id;

  RETURN jsonb_build_object(
    'provider_id', v_provider.id,
    'slug', v_provider.slug,
    'is_published', p_is_published,
    'reason', v_clean_reason,
    'notification_id', v_notification_id,
    'audit_log_id', v_audit_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_provider_publication_status(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_provider_publication_status(uuid, boolean, text) TO authenticated;

-- ============================================================================
-- 6. Optimized Read RPCs: `admin_list_providers`, `admin_list_pending_qualifications`,
--    and `admin_get_provider_detail`
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_list_providers(
  p_search text DEFAULT NULL,
  p_verification_status text DEFAULT 'all',
  p_publication_status text DEFAULT 'all',
  p_availability text DEFAULT 'all',
  p_category_id uuid DEFAULT NULL,
  p_city text DEFAULT NULL,
  p_queue_only boolean DEFAULT false,
  p_limit integer DEFAULT 20,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_search text;
  v_verification text;
  v_publication text;
  v_availability text;
  v_city text;
  v_limit integer;
  v_offset integer;
  v_items jsonb := '[]'::jsonb;
  v_filtered_count bigint := 0;
  v_summary jsonb;
  v_cities jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_read_admin_providers() THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:read permission required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;
  v_verification := CASE
    WHEN p_verification_status IN ('all', 'pending', 'unverified', 'verified', 'rejected')
      THEN p_verification_status
    ELSE 'all'
  END;
  v_publication := CASE
    WHEN p_publication_status IN ('all', 'published', 'draft')
      THEN p_publication_status
    ELSE 'all'
  END;
  v_availability := CASE
    WHEN p_availability IN ('all', 'available', 'unavailable')
      THEN p_availability
    ELSE 'all'
  END;
  v_city := NULLIF(btrim(COALESCE(p_city, '')), '');
  v_limit := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_offset := GREATEST(COALESCE(p_offset, 0), 0);

  SELECT jsonb_build_object(
    'total_providers', count(*)::bigint,
    'pending_providers', count(*) FILTER (WHERE verification_status = 'pending')::bigint,
    'unverified_providers', count(*) FILTER (WHERE verification_status = 'unverified')::bigint,
    'verified_providers', count(*) FILTER (WHERE verification_status = 'verified')::bigint,
    'rejected_providers', count(*) FILTER (WHERE verification_status = 'rejected')::bigint,
    'published_providers', count(*) FILTER (WHERE is_published = true)::bigint,
    'pending_qualifications', (
      SELECT count(*)::bigint
      FROM public.qualifications q
      WHERE q.verification_status = 'pending'
    )
  )
  INTO v_summary
  FROM public.provider_profiles;

  SELECT COALESCE(jsonb_agg(city_val ORDER BY city_val), '[]'::jsonb)
  INTO v_cities
  FROM (
    SELECT DISTINCT btrim(city) AS city_val
    FROM public.provider_profiles
    WHERE city IS NOT NULL AND btrim(city) <> ''
  ) c;

  WITH qual_counts AS (
    SELECT
      q.provider_id,
      count(*)::integer AS total_qualifications,
      count(*) FILTER (WHERE q.verification_status = 'pending')::integer AS pending_qualifications,
      count(*) FILTER (WHERE q.verification_status = 'verified')::integer AS verified_qualifications
    FROM public.qualifications q
    GROUP BY q.provider_id
  ),
  svc_counts AS (
    SELECT
      s.provider_id,
      count(*)::integer AS total_services
    FROM public.services s
    GROUP BY s.provider_id
  ),
  filtered AS (
    SELECT
      pp.id,
      pp.user_id,
      pp.slug,
      pp.display_name,
      p.full_name AS owner_name,
      COALESCE(p.email, au.email) AS owner_email,
      p.avatar_url AS owner_avatar_url,
      p.account_status AS owner_account_status,
      pp.primary_category_id,
      cat.name_ar AS category_name_ar,
      cat.name_en AS category_name_en,
      pp.primary_specialization,
      pp.city,
      pp.area,
      pp.delivery_preference::text AS delivery_preference,
      pp.verification_status::text AS verification_status,
      pp.verified_at,
      pp.verified_by,
      pp.is_published,
      pp.is_available,
      pp.years_of_experience,
      pp.created_at,
      pp.updated_at,
      COALESCE(qc.total_qualifications, 0) AS qualifications_count,
      COALESCE(qc.pending_qualifications, 0) AS pending_qualifications_count,
      COALESCE(qc.verified_qualifications, 0) AS verified_qualifications_count,
      COALESCE(sc.total_services, 0) AS services_count,
      count(*) OVER()::bigint AS _total_filtered
    FROM public.provider_profiles pp
    JOIN public.profiles p ON p.id = pp.user_id
    LEFT JOIN auth.users au ON au.id = pp.user_id
    LEFT JOIN public.categories cat ON cat.id = pp.primary_category_id
    LEFT JOIN qual_counts qc ON qc.provider_id = pp.id
    LEFT JOIN svc_counts sc ON sc.provider_id = pp.id
    WHERE
      (v_verification = 'all' OR pp.verification_status::text = v_verification)
      AND (
        v_publication = 'all'
        OR (v_publication = 'published' AND pp.is_published = true)
        OR (v_publication = 'draft' AND pp.is_published = false)
      )
      AND (
        v_availability = 'all'
        OR (v_availability = 'available' AND pp.is_available = true)
        OR (v_availability = 'unavailable' AND pp.is_available = false)
      )
      AND (p_category_id IS NULL OR pp.primary_category_id = p_category_id)
      AND (v_city IS NULL OR lower(btrim(COALESCE(pp.city, ''))) = lower(v_city))
      AND (
        NOT COALESCE(p_queue_only, false)
        OR pp.verification_status = 'pending'
        OR COALESCE(qc.pending_qualifications, 0) > 0
      )
      AND (
        v_search IS NULL
        OR pp.display_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR pp.slug ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(pp.primary_specialization, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR p.full_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.email, au.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(pp.city, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY
      CASE WHEN verification_status = 'pending' THEN 0 ELSE 1 END ASC,
      CASE WHEN pending_qualifications_count > 0 THEN 0 ELSE 1 END ASC,
      updated_at DESC,
      id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(
      (SELECT max(_total_filtered) FROM paged),
      (SELECT count(*)::bigint FROM filtered)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          to_jsonb(paged) - '_total_filtered'
          ORDER BY
            CASE WHEN paged.verification_status = 'pending' THEN 0 ELSE 1 END ASC,
            CASE WHEN paged.pending_qualifications_count > 0 THEN 0 ELSE 1 END ASC,
            paged.updated_at DESC,
            paged.id DESC
        )
        FROM paged
      ),
      '[]'::jsonb
    )
  INTO v_filtered_count, v_items;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_filtered_count,
    'summary', v_summary,
    'cities', v_cities
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_providers(text, text, text, text, uuid, text, boolean, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_providers(text, text, text, text, uuid, text, boolean, integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_list_pending_qualifications(
  p_limit integer DEFAULT 30,
  p_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_total bigint := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_read_admin_providers() THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:read permission required.';
  END IF;

  WITH pending_q AS (
    SELECT
      q.id,
      q.provider_id,
      pp.display_name AS provider_display_name,
      pp.slug AS provider_slug,
      pp.verification_status::text AS provider_verification_status,
      q.title,
      q.institution_name,
      q.credential_type::text AS credential_type,
      q.issue_year,
      (q.document_storage_path IS NOT NULL) AS has_supporting_document,
      q.document_file_name,
      q.verification_status::text AS verification_status,
      q.created_at,
      count(*) OVER()::bigint AS _total
    FROM public.qualifications q
    JOIN public.provider_profiles pp ON pp.id = q.provider_id
    WHERE q.verification_status = 'pending'
  ),
  paged AS (
    SELECT *
    FROM pending_q
    ORDER BY created_at ASC, id ASC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(
      (SELECT max(_total) FROM paged),
      (SELECT count(*)::bigint FROM pending_q)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          to_jsonb(paged) - '_total'
          ORDER BY paged.created_at ASC, paged.id ASC
        )
        FROM paged
      ),
      '[]'::jsonb
    )
  INTO v_total, v_items;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_list_pending_qualifications(integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_pending_qualifications(integer, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.admin_get_provider_detail(
  p_provider_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_provider record;
  v_qualifications jsonb := '[]'::jsonb;
  v_qual_ids text[] := ARRAY[]::text[];
  v_audit_logs jsonb := '[]'::jsonb;
  v_services_count bigint := 0;
  v_published_services_count bigint := 0;
  v_portfolio_count bigint := 0;
  v_reviews_count bigint := 0;
BEGIN
  IF auth.uid() IS NULL OR NOT public.can_read_admin_providers() THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:read permission required.';
  END IF;

  IF p_provider_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    pp.*,
    p.full_name AS owner_full_name,
    COALESCE(p.email, au.email) AS owner_email,
    p.phone AS owner_phone,
    p.avatar_url AS owner_avatar_url,
    p.account_status AS owner_account_status,
    p.preferred_locale AS owner_preferred_locale,
    cat.slug AS category_slug,
    cat.name_ar AS category_name_ar,
    cat.name_en AS category_name_en,
    rv.full_name AS verified_by_name,
    COALESCE(rv.email, rvau.email) AS verified_by_email
  INTO v_provider
  FROM public.provider_profiles pp
  JOIN public.profiles p ON p.id = pp.user_id
  LEFT JOIN auth.users au ON au.id = pp.user_id
  LEFT JOIN public.categories cat ON cat.id = pp.primary_category_id
  LEFT JOIN public.profiles rv ON rv.id = pp.verified_by
  LEFT JOIN auth.users rvau ON rvau.id = pp.verified_by
  WHERE pp.id = p_provider_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Qualifications (STRICTLY omits `document_storage_path`)
  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', q.id,
          'provider_id', q.provider_id,
          'title', q.title,
          'institution_name', q.institution_name,
          'credential_type', q.credential_type::text,
          'issue_year', q.issue_year,
          'has_supporting_document', (q.document_storage_path IS NOT NULL),
          'document_file_name', q.document_file_name,
          'verification_status', q.verification_status::text,
          'verified_at', q.verified_at,
          'verified_by', q.verified_by,
          'verified_by_name', qrv.full_name,
          'rejection_reason', q.rejection_reason,
          'created_at', q.created_at,
          'updated_at', q.updated_at
        )
        ORDER BY
          CASE WHEN q.verification_status = 'pending' THEN 0 ELSE 1 END ASC,
          q.created_at DESC
      ),
      '[]'::jsonb
    ),
    COALESCE(array_agg(q.id::text), ARRAY[]::text[])
  INTO v_qualifications, v_qual_ids
  FROM public.qualifications q
  LEFT JOIN public.profiles qrv ON qrv.id = q.verified_by
  WHERE q.provider_id = p_provider_id;

  SELECT
    count(*)::bigint,
    count(*) FILTER (WHERE status = 'published' AND is_active = true)::bigint
  INTO v_services_count, v_published_services_count
  FROM public.services
  WHERE provider_id = p_provider_id;

  SELECT count(*)::bigint INTO v_portfolio_count
  FROM public.portfolio_items
  WHERE provider_id = p_provider_id;

  SELECT count(*)::bigint INTO v_reviews_count
  FROM public.reviews
  WHERE provider_id = p_provider_id;

  -- Bounded audit history for this provider & its qualifications
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', al.id,
        'admin_id', al.admin_id,
        'admin_name', ap.full_name,
        'admin_email', COALESCE(ap.email, aau.email),
        'entity_type', al.entity_type,
        'entity_id', al.entity_id,
        'action_type', al.action_type,
        'previous_data', al.previous_data,
        'new_data', al.new_data,
        'reason', al.reason,
        'created_at', al.created_at
      )
      ORDER BY al.created_at DESC, al.id DESC
    ),
    '[]'::jsonb
  )
  INTO v_audit_logs
  FROM (
    SELECT *
    FROM public.admin_activity_logs
    WHERE
      (entity_type = 'provider' AND entity_id = p_provider_id::text)
      OR (entity_type = 'qualification' AND entity_id = ANY(v_qual_ids))
    ORDER BY created_at DESC, id DESC
    LIMIT 30
  ) al
  LEFT JOIN public.profiles ap ON ap.id = al.admin_id
  LEFT JOIN auth.users aau ON aau.id = al.admin_id;

  RETURN jsonb_build_object(
    'provider', jsonb_build_object(
      'id', v_provider.id,
      'user_id', v_provider.user_id,
      'slug', v_provider.slug,
      'display_name', v_provider.display_name,
      'headline_ar', v_provider.headline_ar,
      'headline_en', v_provider.headline_en,
      'bio_ar', v_provider.bio_ar,
      'bio_en', v_provider.bio_en,
      'primary_category_id', v_provider.primary_category_id,
      'category_slug', v_provider.category_slug,
      'category_name_ar', v_provider.category_name_ar,
      'category_name_en', v_provider.category_name_en,
      'primary_specialization', v_provider.primary_specialization,
      'skills', COALESCE(v_provider.skills, ARRAY[]::text[]),
      'years_of_experience', v_provider.years_of_experience,
      'experience_summary', v_provider.experience_summary,
      'city', v_provider.city,
      'area', v_provider.area,
      'delivery_preference', v_provider.delivery_preference::text,
      'verification_status', v_provider.verification_status::text,
      'verified_at', v_provider.verified_at,
      'verified_by', v_provider.verified_by,
      'verified_by_name', v_provider.verified_by_name,
      'verified_by_email', v_provider.verified_by_email,
      'verification_notes', v_provider.verification_notes,
      'rejection_reason', v_provider.rejection_reason,
      'is_available', v_provider.is_available,
      'is_published', v_provider.is_published,
      'created_at', v_provider.created_at,
      'updated_at', v_provider.updated_at
    ),
    'owner', jsonb_build_object(
      'id', v_provider.user_id,
      'full_name', v_provider.owner_full_name,
      'email', v_provider.owner_email,
      'phone', v_provider.owner_phone,
      'avatar_url', v_provider.owner_avatar_url,
      'account_status', v_provider.owner_account_status,
      'preferred_locale', CASE WHEN v_provider.owner_preferred_locale = 'en' THEN 'en' ELSE 'ar' END
    ),
    'counts', jsonb_build_object(
      'services_count', v_services_count,
      'published_services_count', v_published_services_count,
      'portfolio_count', v_portfolio_count,
      'reviews_count', v_reviews_count
    ),
    'qualifications', v_qualifications,
    'audit_logs', v_audit_logs
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_get_provider_detail(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_get_provider_detail(uuid) TO authenticated;

COMMIT;
