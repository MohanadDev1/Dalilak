-- ============================================================================
-- Migration 047: WP-08 Payments RLS Hardening & Public Operations Policy Access
-- ============================================================================
-- 1. Closes the WP-08 RLS hardening note by narrowing admin SELECT policies on:
--    - `public.payment_receipt_audit_logs`
--    - `storage.objects` (`payment-receipts` bucket)
--    - `public.provider_payment_methods`
--    from broad `is_admin() / is_moderator_or_admin()` to granular
--    `public.can_read_admin_payments()` (`payments:read` OR `requests:read`).
-- 2. Enables safe, narrow public read access to ONLY `operations_policy`
--    (bilingual banner + maintenance notice) without exposing any other
--    `platform_settings` keys or adding an `anon` SECURITY DEFINER function.
-- ============================================================================

BEGIN;

-- 1. Granular helper for payment receipt & local transfer oversight reads
CREATE OR REPLACE FUNCTION public.can_read_admin_payments()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT
    public.has_admin_permission('payments:read')
    OR public.can_read_admin_requests();
$$;

REVOKE ALL ON FUNCTION public.can_read_admin_payments() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_read_admin_payments() TO authenticated;

-- 2. Narrow `payment_receipt_audit_logs` SELECT policy to participants or `can_read_admin_payments()`
DROP POLICY IF EXISTS "payment_receipt_audit_logs_select_participants_or_staff"
  ON public.payment_receipt_audit_logs;

CREATE POLICY "payment_receipt_audit_logs_select_participants_or_staff"
  ON public.payment_receipt_audit_logs
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.service_requests sr
      WHERE sr.id = payment_receipt_audit_logs.request_id
        AND (
          sr.customer_id = (SELECT auth.uid())
          OR EXISTS (
            SELECT 1
            FROM public.provider_profiles pp
            WHERE pp.id = sr.provider_id
              AND pp.user_id = (SELECT auth.uid())
          )
        )
    )
    OR public.can_read_admin_payments()
  );

-- 3. Narrow `storage.objects` SELECT policy for private `payment-receipts` bucket
DROP POLICY IF EXISTS "payment_receipts_storage_select_authorized"
  ON storage.objects;

CREATE POLICY "payment_receipts_storage_select_authorized"
  ON storage.objects
  FOR SELECT
  TO authenticated
  USING (
    bucket_id = 'payment-receipts'
    AND (
      public.can_read_admin_payments()
      OR EXISTS (
        SELECT 1
        FROM public.service_requests sr
        LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
        WHERE sr.id::text = (storage.foldername(objects.name))[1]
          AND (
            sr.customer_id = (SELECT auth.uid())
            OR pp.user_id = (SELECT auth.uid())
          )
      )
    )
  );

-- 4. Narrow `provider_payment_methods` SELECT policy to owner, active request customer,
--    payment oversight admins, or provider review admins
DROP POLICY IF EXISTS "provider_payment_methods_select_authorized"
  ON public.provider_payment_methods;

CREATE POLICY "provider_payment_methods_select_authorized"
  ON public.provider_payment_methods
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = provider_payment_methods.provider_id
        AND pp.user_id = (SELECT auth.uid())
    )
    OR public.can_read_admin_payments()
    OR public.has_admin_permission('providers:read')
    OR (
      is_active = true
      AND EXISTS (
        SELECT 1
        FROM public.service_requests sr
        WHERE sr.provider_id = provider_payment_methods.provider_id
          AND sr.customer_id = (SELECT auth.uid())
          AND sr.status = ANY (ARRAY['accepted'::text, 'in_progress'::text, 'completed'::text])
      )
    )
  );

-- 5. Safe narrow read access to ONLY `operations_policy` (key, value) for public banner & maintenance UI
--    Single permissive SELECT policy per role (`anon` vs `authenticated`) => zero advisor warnings.
GRANT SELECT (key, value) ON TABLE public.platform_settings TO anon;

DROP POLICY IF EXISTS "platform_settings_select_public_operations_anon"
  ON public.platform_settings;
CREATE POLICY "platform_settings_select_public_operations_anon"
  ON public.platform_settings
  FOR SELECT
  TO anon
  USING (key = 'operations_policy');

DROP POLICY IF EXISTS "platform_settings_select_admin"
  ON public.platform_settings;
CREATE POLICY "platform_settings_select_admin"
  ON public.platform_settings
  FOR SELECT
  TO authenticated
  USING (
    key = 'operations_policy'
    OR public.is_active_admin()
  );

COMMIT;
