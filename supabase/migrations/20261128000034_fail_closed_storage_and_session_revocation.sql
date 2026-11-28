-- ============================================================================
-- Migration: 20261128000034_fail_closed_storage_and_session_revocation.sql
-- Purpose:   Enforce Fail-Closed account suspension at the Supabase Storage
--            and Auth Session layers:
--            1. Update Storage INSERT / UPDATE / DELETE RLS policies on
--               `avatars`, `service-images`, `portfolio`, `provider-documents`,
--               and `payment-receipts` (DELETE) to strictly require
--               `public.is_account_active((select auth.uid()))` alongside
--               cached `(select auth.uid())` checks.
--            2. Add a `service_role`-only session revocation helper
--               `public.revoke_user_auth_sessions(uuid)` and invoke it inside
--               `public.admin_set_user_account_status` whenever an admin
--               suspends an account so existing sessions & refresh tokens are
--               immediately invalidated.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Storage Bucket Write Policies Requiring Active Non-Suspended Accounts
-- ============================================================================
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    -- 1a. `avatars` bucket (INSERT / UPDATE / DELETE)
    DROP POLICY IF EXISTS "avatars_insert_own_folder" ON storage.objects;
    CREATE POLICY "avatars_insert_own_folder"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'avatars'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    DROP POLICY IF EXISTS "avatars_update_own_folder" ON storage.objects;
    CREATE POLICY "avatars_update_own_folder"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'avatars'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      )
      WITH CHECK (
        bucket_id = 'avatars'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    DROP POLICY IF EXISTS "avatars_delete_own_folder" ON storage.objects;
    CREATE POLICY "avatars_delete_own_folder"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'avatars'
        AND public.is_account_active((select auth.uid()))
        AND (
          (storage.foldername(name))[1] = (select auth.uid())::text
          OR public.is_active_admin()
        )
      );

    -- 1b. `service-images` bucket (INSERT / UPDATE / DELETE)
    DROP POLICY IF EXISTS "service_images_insert_owner" ON storage.objects;
    CREATE POLICY "service_images_insert_owner"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'service-images'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    DROP POLICY IF EXISTS "service_images_update_owner" ON storage.objects;
    CREATE POLICY "service_images_update_owner"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'service-images'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      )
      WITH CHECK (
        bucket_id = 'service-images'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    DROP POLICY IF EXISTS "service_images_delete_owner_or_admin" ON storage.objects;
    CREATE POLICY "service_images_delete_owner_or_admin"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'service-images'
        AND public.is_account_active((select auth.uid()))
        AND (
          (storage.foldername(name))[1] = (select auth.uid())::text
          OR public.is_active_admin()
        )
      );

    -- 1c. `portfolio` bucket (INSERT / UPDATE / DELETE)
    DROP POLICY IF EXISTS "portfolio_insert_owner" ON storage.objects;
    CREATE POLICY "portfolio_insert_owner"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'portfolio'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    DROP POLICY IF EXISTS "portfolio_update_owner" ON storage.objects;
    CREATE POLICY "portfolio_update_owner"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'portfolio'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      )
      WITH CHECK (
        bucket_id = 'portfolio'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    DROP POLICY IF EXISTS "portfolio_delete_owner_or_admin" ON storage.objects;
    CREATE POLICY "portfolio_delete_owner_or_admin"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'portfolio'
        AND public.is_account_active((select auth.uid()))
        AND (
          (storage.foldername(name))[1] = (select auth.uid())::text
          OR public.is_active_admin()
        )
      );

    -- 1d. `provider-documents` bucket (INSERT / UPDATE / DELETE)
    DROP POLICY IF EXISTS "provider_documents_insert_owner" ON storage.objects;
    CREATE POLICY "provider_documents_insert_owner"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'provider-documents'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    DROP POLICY IF EXISTS "provider_documents_update_owner" ON storage.objects;
    CREATE POLICY "provider_documents_update_owner"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'provider-documents'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      )
      WITH CHECK (
        bucket_id = 'provider-documents'
        AND public.is_account_active((select auth.uid()))
        AND (storage.foldername(name))[1] = (select auth.uid())::text
      );

    DROP POLICY IF EXISTS "provider_documents_delete_owner_or_admin" ON storage.objects;
    CREATE POLICY "provider_documents_delete_owner_or_admin"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'provider-documents'
        AND public.is_account_active((select auth.uid()))
        AND (
          (storage.foldername(name))[1] = (select auth.uid())::text
          OR public.is_active_admin()
        )
      );

    -- 1e. `payment-receipts` bucket (DELETE — INSERT already checks `is_account_active`)
    IF EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = 'payment_receipts'
    ) THEN
      DROP POLICY IF EXISTS "payment_receipts_storage_delete_cleanup_or_admin" ON storage.objects;
      CREATE POLICY "payment_receipts_storage_delete_cleanup_or_admin"
        ON storage.objects
        FOR DELETE
        TO authenticated
        USING (
          bucket_id = 'payment-receipts'
          AND public.is_account_active((select auth.uid()))
          AND (
            public.is_active_admin()
            OR (
              (storage.foldername(name))[2] = (select auth.uid())::text
              AND NOT EXISTS (
                SELECT 1
                FROM public.payment_receipts pr
                WHERE pr.receipt_storage_path = storage.objects.name
              )
            )
          )
        );
    END IF;
  END IF;
END
$$;

-- ============================================================================
-- 2. Strictly Server-Only Auth Session Revocation Helper
-- ============================================================================
CREATE OR REPLACE FUNCTION public.revoke_user_auth_sessions(
  p_target_user_id uuid
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_target_user_id IS NULL THEN
    RETURN;
  END IF;

  BEGIN
    DELETE FROM auth.refresh_tokens
    WHERE user_id = p_target_user_id::text;
  EXCEPTION
    WHEN undefined_table OR undefined_column OR insufficient_privilege THEN
      NULL;
  END;

  BEGIN
    DELETE FROM auth.sessions
    WHERE user_id = p_target_user_id;
  EXCEPTION
    WHEN undefined_table OR undefined_column OR insufficient_privilege THEN
      NULL;
  END;
END;
$$;

COMMENT ON FUNCTION public.revoke_user_auth_sessions(uuid) IS
  'Immediately purges active Supabase Auth sessions and refresh tokens for a suspended user. Strictly service_role and internal SECURITY DEFINER callers only.';

REVOKE ALL ON FUNCTION public.revoke_user_auth_sessions(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_user_auth_sessions(uuid) TO service_role;

-- ============================================================================
-- 3. Update `admin_set_user_account_status` to Immediately Revoke Auth Sessions
--    When Suspending an Account
-- ============================================================================
CREATE OR REPLACE FUNCTION public.admin_set_user_account_status(
  p_target_user_id uuid,
  p_new_status text,
  p_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_id uuid := auth.uid();
  v_admin_name text;
  v_admin_email text;
  v_previous_status text;
  v_target_role text;
  v_clean_reason text;
  v_action_type text;
  v_updated_profile record;
  v_audit_row record;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Unauthorized: administrator privileges required.';
  END IF;

  IF p_new_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'Validation error: invalid account status "%".', p_new_status;
  END IF;

  IF p_target_user_id = v_admin_id AND p_new_status = 'suspended' THEN
    RAISE EXCEPTION 'Validation error: administrators cannot suspend their own account.';
  END IF;

  v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');
  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'Validation error: suspension reason cannot exceed 500 characters.';
  END IF;

  SELECT p.account_status, p.role::text
  INTO v_previous_status, v_target_role
  FROM public.profiles p
  WHERE p.id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not found: target user account does not exist.';
  END IF;

  IF v_previous_status = p_new_status THEN
    RAISE EXCEPTION 'No status change: account is already %.', p_new_status;
  END IF;

  v_action_type := CASE
    WHEN p_new_status = 'suspended' THEN 'suspend_user'
    ELSE 'reactivate_user'
  END;

  UPDATE public.profiles
  SET
    account_status = p_new_status,
    is_active = (p_new_status = 'active'),
    suspended_at = CASE WHEN p_new_status = 'suspended' THEN timezone('utc', now()) ELSE NULL END,
    suspended_by = CASE WHEN p_new_status = 'suspended' THEN v_admin_id ELSE NULL END,
    suspension_reason = CASE WHEN p_new_status = 'suspended' THEN v_clean_reason ELSE NULL END
  WHERE id = p_target_user_id
  RETURNING id, account_status, is_active, suspended_at, suspension_reason
  INTO v_updated_profile;

  -- Immediately revoke all active Supabase Auth sessions & refresh tokens upon suspension
  IF p_new_status = 'suspended' THEN
    PERFORM public.revoke_user_auth_sessions(p_target_user_id);
  END IF;

  INSERT INTO public.admin_audit_logs (
    admin_id,
    target_user_id,
    action_type,
    previous_status,
    new_status,
    reason
  ) VALUES (
    v_admin_id,
    p_target_user_id,
    v_action_type,
    v_previous_status,
    p_new_status,
    v_clean_reason
  )
  RETURNING id, admin_id, target_user_id, action_type, previous_status, new_status, reason, created_at
  INTO v_audit_row;

  SELECT p.full_name, COALESCE(p.email, au.email)
  INTO v_admin_name, v_admin_email
  FROM public.profiles p
  LEFT JOIN auth.users au ON au.id = p.id
  WHERE p.id = v_admin_id;

  RETURN jsonb_build_object(
    'target_user_id', v_updated_profile.id,
    'account_status', v_updated_profile.account_status,
    'is_active', v_updated_profile.is_active,
    'suspended_at', v_updated_profile.suspended_at,
    'suspension_reason', v_updated_profile.suspension_reason,
    'audit_log', jsonb_build_object(
      'id', v_audit_row.id,
      'admin_id', v_audit_row.admin_id,
      'admin_name', v_admin_name,
      'admin_email', v_admin_email,
      'target_user_id', v_audit_row.target_user_id,
      'action_type', v_audit_row.action_type,
      'previous_status', v_audit_row.previous_status,
      'new_status', v_audit_row.new_status,
      'reason', v_audit_row.reason,
      'created_at', v_audit_row.created_at
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_set_user_account_status(uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_set_user_account_status(uuid, text, text) TO authenticated;

COMMIT;
