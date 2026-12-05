-- ============================================================================
-- Migration 059: Restore Public `anon` Read Visibility on `public.services` &
--                `public.search_marketplace` (Fixing WP02 `42501` Regression)
-- ============================================================================
-- Root Cause Fixed:
--   Migration 054 (`20261204000054_wp02_provider_readiness_enforcement.sql`)
--   updated the `TO anon` SELECT policy `"services_select_active_published_anon"`
--   on `public.services` to invoke `app_private.is_account_active(pp.user_id)`.
--   However, Migration 037 had previously executed:
--     `REVOKE ALL ON FUNCTION app_private.is_account_active(uuid) FROM PUBLIC, anon;`
--   As a result, every unauthenticated (`anon`) query against `public.services`
--   and `public.search_marketplace` (which runs as `SECURITY INVOKER`) failed
--   with PostgreSQL `42501: permission denied for function is_account_active`,
--   causing public search and guest AI marketplace discovery to return empty/error
--   results even when published providers and services existed.
--
-- Security & Privacy Preservation:
--   1. `app_private` is NOT exposed in PostgREST `db-schemas` (only `public` is),
--      so `app_private.is_account_active(uuid)` CANNOT be called directly as an
--      arbitrary-UUID enumeration RPC over `/rest/v1/rpc/*` (preserving SEC-05).
--   2. Consistent with `app_private.list_public_profiles()` (Migration 032) and
--      `app_private.normalize_search_text()` (Migration 033), granting `USAGE`
--      on `app_private` and `EXECUTE` on `app_private.is_account_active(uuid)` to
--      `anon` allows PostgreSQL to evaluate the `services_select_active_published_anon`
--      RLS policy safely during `SELECT` on `public.services` and `search_marketplace`.
--   3. All visibility gates remain strictly enforced:
--      - `services.status = 'published' AND services.is_active = true`
--      - `provider_profiles.is_published = true`
--      - `provider_profiles.service_publication_restricted = false`
--      - `app_private.is_account_active(pp.user_id) = true`
-- ============================================================================

GRANT USAGE ON SCHEMA app_private TO anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION app_private.is_account_active(uuid)
  TO anon, authenticated, service_role;

DROP POLICY IF EXISTS "services_select_active_published_anon" ON public.services;
CREATE POLICY "services_select_active_published_anon"
  ON public.services
  FOR SELECT
  TO anon
  USING (
    status = 'published'
    AND is_active = true
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.is_published = true
        AND pp.service_publication_restricted = false
        AND app_private.is_account_active(pp.user_id)
    )
  );
