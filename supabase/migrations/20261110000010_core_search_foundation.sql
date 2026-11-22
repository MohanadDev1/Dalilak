-- ============================================================================
-- Migration: 20261110000010_core_search_foundation.sql
-- Purpose:   Implement Core Search Foundation (TASK T-011):
--            1. Reinforce RLS on `public.services` so public visitors can
--               only discover published services (`status = 'published'` AND
--               `is_active = true`) whose parent provider profile is also
--               publicly published (`pp.is_published = true`).
--            2. Add GIN & partial discovery indexes on `public.provider_profiles`
--               and `public.services` for efficient bilingual marketplace search.
-- ============================================================================

BEGIN;

-- 1. Reinforce `public.services` SELECT RLS Policy
-- Ensures services belonging to unpublished provider profiles are never publicly visible.
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "services_select_active_published_or_owner_or_staff" ON public.services;
CREATE POLICY "services_select_active_published_or_owner_or_staff"
  ON public.services
  FOR SELECT
  USING (
    (
      status = 'published'
      AND is_active = true
      AND EXISTS (
        SELECT 1
        FROM public.provider_profiles pp
        WHERE pp.id = services.provider_id
          AND pp.is_published = true
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  );

-- 2. Partial Indexes for Published Marketplace Discovery
CREATE INDEX IF NOT EXISTS idx_provider_profiles_published_created_at
  ON public.provider_profiles (created_at DESC)
  WHERE is_published = true;

CREATE INDEX IF NOT EXISTS idx_services_published_created_at
  ON public.services (created_at DESC)
  WHERE status = 'published' AND is_active = true;

-- 3. GIN Index on `provider_profiles.skills` Array
CREATE INDEX IF NOT EXISTS idx_provider_profiles_skills_gin
  ON public.provider_profiles
  USING gin (skills);

-- 4. Bilingual Trigram Search Indexes (when `pg_trgm` extension is enabled)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') THEN
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_provider_profiles_specialization_trgm ON public.provider_profiles USING gin (primary_specialization gin_trgm_ops)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_provider_profiles_headline_ar_trgm ON public.provider_profiles USING gin (headline_ar gin_trgm_ops)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_provider_profiles_headline_en_trgm ON public.provider_profiles USING gin (headline_en gin_trgm_ops)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS idx_services_title_en_trgm ON public.services USING gin (title_en gin_trgm_ops)';
  END IF;
END
$$;

COMMIT;
