-- ============================================================================
-- Migration: 20261128000031_public_contact_and_request_counterpart_rpcs.sql
-- Purpose:   Provide tightly scoped SECURITY DEFINER RPCs for:
--            1. Opt-in public provider contact channels (`get_public_provider_contact`)
--               without loosening raw `public.profiles` SELECT RLS.
--            2. Request counterpart safe identity & status-gated contact details
--               (`get_request_counterpart_profile`) strictly authorized to the
--               request's customer or assigned provider.
-- ============================================================================

BEGIN;

-- 1. Opt-in Public Provider Contact RPC
-- Callable by guests (`anon`) and authenticated visitors on `/providers/[slug]`
-- and `/services/[id]`. Returns `phone` ONLY when `is_phone_visible = true`
-- and `contact_email` ONLY when `is_email_visible = true`, strictly for active
-- accounts that have a published `provider_profiles` row.
CREATE OR REPLACE FUNCTION public.get_public_provider_contact(
  p_provider_user_id uuid
)
RETURNS TABLE (
  phone text,
  contact_email text,
  is_phone_visible boolean,
  is_email_visible boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    CASE WHEN p.is_phone_visible = true THEN p.phone ELSE NULL END AS phone,
    CASE WHEN p.is_email_visible = true THEN p.contact_email ELSE NULL END AS contact_email,
    COALESCE(p.is_phone_visible, false) AS is_phone_visible,
    COALESCE(p.is_email_visible, false) AS is_email_visible
  FROM public.profiles p
  JOIN public.provider_profiles pp ON pp.user_id = p.id
  WHERE p.id = p_provider_user_id
    AND p.is_active = true
    AND p.account_status = 'active'
    AND pp.is_published = true
  LIMIT 1;
$$;

COMMENT ON FUNCTION public.get_public_provider_contact(uuid) IS
  'Returns strictly opt-in public contact details (phone/contact_email) for an active, published provider without exposing raw public.profiles rows.';

REVOKE ALL ON FUNCTION public.get_public_provider_contact(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_provider_contact(uuid) TO anon, authenticated, service_role;

-- 2. Service Request Counterpart Profile RPC
-- Strictly verifies `auth.uid()` is either the request's `customer_id` or the
-- owning `user_id` of the request's `provider_id`.
-- Returns safe display fields (`full_name`, `avatar_url`, `city`, `area`), and
-- exposes `phone`/`contact_email` ONLY when permitted:
--   - Customer viewing Provider: when provider opted in (`is_phone_visible` / `is_email_visible`)
--     and the provider account is active.
--   - Provider viewing Customer: ONLY when request status is in
--     ('accepted', 'in_progress', 'completed'), customer opted in, and customer account is active.
CREATE OR REPLACE FUNCTION public.get_request_counterpart_profile(
  p_request_id uuid
)
RETURNS TABLE (
  user_id uuid,
  counterpart_role text,
  full_name text,
  avatar_url text,
  city text,
  area text,
  phone text,
  contact_email text,
  is_phone_visible boolean,
  is_email_visible boolean
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_req record;
  v_counterpart_user_id uuid;
  v_counterpart_role text;
  v_is_active_coordination boolean := false;
  v_profile record;
  v_allow_phone boolean := false;
  v_allow_email boolean := false;
BEGIN
  IF v_uid IS NULL OR p_request_id IS NULL THEN
    RETURN;
  END IF;

  SELECT
    sr.id,
    sr.customer_id,
    sr.provider_id,
    sr.status,
    pp.user_id AS provider_user_id
  INTO v_req
  FROM public.service_requests sr
  JOIN public.provider_profiles pp ON pp.id = sr.provider_id
  WHERE sr.id = p_request_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_uid = v_req.customer_id THEN
    v_counterpart_user_id := v_req.provider_user_id;
    v_counterpart_role := 'provider';
  ELSIF v_uid = v_req.provider_user_id THEN
    v_counterpart_user_id := v_req.customer_id;
    v_counterpart_role := 'customer';
  ELSE
    RETURN;
  END IF;

  v_is_active_coordination := (v_req.status IN ('accepted', 'in_progress', 'completed'));

  SELECT
    p.id,
    p.full_name,
    p.avatar_url,
    p.city,
    p.area,
    p.phone,
    p.contact_email,
    COALESCE(p.is_phone_visible, false) AS is_phone_visible,
    COALESCE(p.is_email_visible, false) AS is_email_visible,
    (p.is_active = true AND p.account_status = 'active') AS is_account_active
  INTO v_profile
  FROM public.profiles p
  WHERE p.id = v_counterpart_user_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_profile.is_account_active THEN
    IF v_counterpart_role = 'provider' THEN
      v_allow_phone := v_profile.is_phone_visible;
      v_allow_email := v_profile.is_email_visible;
    ELSE
      v_allow_phone := v_is_active_coordination AND v_profile.is_phone_visible;
      v_allow_email := v_is_active_coordination AND v_profile.is_email_visible;
    END IF;
  END IF;

  RETURN QUERY SELECT
    v_profile.id,
    v_counterpart_role,
    v_profile.full_name,
    v_profile.avatar_url,
    v_profile.city,
    v_profile.area,
    CASE WHEN v_allow_phone THEN v_profile.phone ELSE NULL END,
    CASE WHEN v_allow_email THEN v_profile.contact_email ELSE NULL END,
    v_allow_phone,
    v_allow_email;
END;
$$;

COMMENT ON FUNCTION public.get_request_counterpart_profile(uuid) IS
  'Returns safe counterpart display fields and privacy/status-gated contact details for an authorized service request participant.';

REVOKE ALL ON FUNCTION public.get_request_counterpart_profile(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_request_counterpart_profile(uuid) TO authenticated, service_role;

COMMIT;
