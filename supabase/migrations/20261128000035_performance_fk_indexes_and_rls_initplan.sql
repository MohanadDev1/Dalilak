-- ============================================================================
-- Migration: 20261128000035_performance_fk_indexes_and_rls_initplan.sql
-- Purpose:   Resolve all remaining Supabase Performance Advisor warnings:
--            1. Add missing non-partial B-tree indexes covering the 2 unindexed
--               foreign keys:
--               - `public.qualifications (verified_by)`
--               - `public.services (subcategory_id, category_id)`
--            2. Rewrite all remaining RLS policies with bare `auth.uid()` calls
--               to use cached `(select auth.uid())` InitPlan expressions and
--               explicit `TO authenticated` targeting (eliminating all
--               `auth_rls_initplan` warnings across `public.*` and `storage.objects`).
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Missing Foreign Key Indexes (Non-Partial B-Tree Indexes)
-- ============================================================================
CREATE INDEX IF NOT EXISTS idx_qualifications_verified_by
  ON public.qualifications (verified_by);

CREATE INDEX IF NOT EXISTS idx_services_subcategory_category
  ON public.services (subcategory_id, category_id);

-- ============================================================================
-- 2. Rewrite Remaining RLS Policies to Use `(select auth.uid())` InitPlan
-- ============================================================================

-- 2a. public.profiles
DROP POLICY IF EXISTS "profiles_insert_own" ON public.profiles;
CREATE POLICY "profiles_insert_own"
  ON public.profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (select auth.uid()) = id
    AND role = 'user'
    AND is_active = true
  );

-- 2b. public.provider_profiles
DROP POLICY IF EXISTS "provider_profiles_insert_owner" ON public.provider_profiles;
CREATE POLICY "provider_profiles_insert_owner"
  ON public.provider_profiles
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND verification_status = 'unverified'
    AND verified_at IS NULL
  );

DROP POLICY IF EXISTS "provider_profiles_update_owner_or_staff" ON public.provider_profiles;
CREATE POLICY "provider_profiles_update_owner_or_staff"
  ON public.provider_profiles
  FOR UPDATE
  TO authenticated
  USING (
    user_id = (select auth.uid())
    OR public.is_moderator_or_admin()
  )
  WITH CHECK (
    user_id = (select auth.uid())
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "provider_profiles_delete_owner_or_admin" ON public.provider_profiles;
CREATE POLICY "provider_profiles_delete_owner_or_admin"
  ON public.provider_profiles
  FOR DELETE
  TO authenticated
  USING (
    user_id = (select auth.uid())
    OR public.is_active_admin()
  );

-- 2c. public.services
DROP POLICY IF EXISTS "services_insert_provider_owner" ON public.services;
CREATE POLICY "services_insert_provider_owner"
  ON public.services
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "services_update_provider_owner_or_staff" ON public.services;
CREATE POLICY "services_update_provider_owner_or_staff"
  ON public.services
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_moderator_or_admin()
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "services_delete_provider_owner_or_admin" ON public.services;
CREATE POLICY "services_delete_provider_owner_or_admin"
  ON public.services
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_active_admin()
  );

-- 2d. public.portfolio_items
DROP POLICY IF EXISTS "portfolio_items_insert_owner" ON public.portfolio_items;
CREATE POLICY "portfolio_items_insert_owner"
  ON public.portfolio_items
  FOR INSERT
  TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = portfolio_items.provider_id
        AND pp.user_id = (select auth.uid())
    )
  );

DROP POLICY IF EXISTS "portfolio_items_update_owner" ON public.portfolio_items;
CREATE POLICY "portfolio_items_update_owner"
  ON public.portfolio_items
  FOR UPDATE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = portfolio_items.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_moderator_or_admin()
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = portfolio_items.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "portfolio_items_delete_owner" ON public.portfolio_items;
CREATE POLICY "portfolio_items_delete_owner"
  ON public.portfolio_items
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = portfolio_items.provider_id
        AND pp.user_id = (select auth.uid())
    )
    OR public.is_active_admin()
  );

-- 2e. public.service_requests
DROP POLICY IF EXISTS "service_requests_delete" ON public.service_requests;
CREATE POLICY "service_requests_delete"
  ON public.service_requests
  FOR DELETE
  TO authenticated
  USING (
    (customer_id = (select auth.uid()) AND status = 'pending')
    OR public.is_active_admin()
  );

-- 2f. public.notifications
DROP POLICY IF EXISTS "notifications_select_recipient" ON public.notifications;
CREATE POLICY "notifications_select_recipient"
  ON public.notifications
  FOR SELECT
  TO authenticated
  USING (recipient_id = (select auth.uid()));

DROP POLICY IF EXISTS "notifications_update_recipient" ON public.notifications;
CREATE POLICY "notifications_update_recipient"
  ON public.notifications
  FOR UPDATE
  TO authenticated
  USING (recipient_id = (select auth.uid()))
  WITH CHECK (recipient_id = (select auth.uid()));

DROP POLICY IF EXISTS "notifications_delete_recipient" ON public.notifications;
CREATE POLICY "notifications_delete_recipient"
  ON public.notifications
  FOR DELETE
  TO authenticated
  USING (recipient_id = (select auth.uid()));

-- 2g. storage.objects (`provider-documents` SELECT policy)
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
        AND (
          (storage.foldername(name))[1] = (select auth.uid())::text
          OR public.is_moderator_or_admin()
        )
      );
  END IF;
END
$$;

COMMIT;
