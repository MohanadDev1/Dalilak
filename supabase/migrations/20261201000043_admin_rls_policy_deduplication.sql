-- ============================================================================
-- Migration: 20261201000043_admin_rls_policy_deduplication.sql
-- Purpose:   Resolve the 2 `multiple_permissive_policies` findings reported by
--            Supabase Advisors after migrations 038-042:
--            1. Drop the superseded legacy `request_status_history_select`
--               policy on `public.request_status_history` (which used broader
--               `is_moderator_or_admin()`), leaving the granular
--               `request_status_history_select_participants_or_staff` policy
--               (`can_read_admin_requests()`) as the sole SELECT policy.
--            2. Consolidate `reviews_update_customer` and
--               `reviews_update_admin_moderation` on `public.reviews` into one
--               permissive UPDATE policy (`reviews_update_customer_or_admin`),
--               preserving column-level separation enforced by
--               `trg_reviews_guard_moderation_columns`.
-- ============================================================================

BEGIN;

-- 1. Remove legacy duplicate SELECT policy on `public.request_status_history`
DROP POLICY IF EXISTS "request_status_history_select" ON public.request_status_history;

-- 2. Consolidate permissive UPDATE policies on `public.reviews`
DROP POLICY IF EXISTS "reviews_update_customer" ON public.reviews;
DROP POLICY IF EXISTS "reviews_update_admin_moderation" ON public.reviews;
DROP POLICY IF EXISTS "reviews_update_customer_or_admin" ON public.reviews;

CREATE POLICY "reviews_update_customer_or_admin"
  ON public.reviews
  FOR UPDATE
  TO authenticated
  USING (
    customer_id = (select auth.uid())
    OR public.has_admin_permission('reviews:manage')
  )
  WITH CHECK (
    customer_id = (select auth.uid())
    OR public.has_admin_permission('reviews:manage')
  );

COMMIT;
