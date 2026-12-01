-- ============================================================================
-- Migration: 20261202000048_ai_ecosystem.sql
-- Purpose:   Dalilak AI Ecosystem — Free-Plan Storage-Optimized Schema:
--            1. `public.ai_usage_logs`: compact numeric token, latency, and
--               estimated USD cost telemetry (no chat text, no PII, strict RLS,
--               written only for actual upstream LLM calls).
--            2. `public.get_recommendation_signals(uuid[], uuid[])`: zero-storage
--               bounded read-only aggregate counts of genuine `service_requests`,
--               `qualifications`, and `portfolio_items` for published services
--               and published active providers (zero PII, preserves strict
--               `service_requests` RLS).
--
-- Storage Note:
--   Customer AI chat turns stay strictly client-side (zero Postgres tables for
--   chat transcripts) to protect Supabase Free Plan database storage limits.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. `public.ai_usage_logs`
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.ai_usage_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NULL,
  actor_scope text NOT NULL DEFAULT 'guest',
  feature text NOT NULL,
  model text NOT NULL,
  provider_name text NOT NULL DEFAULT 'openai-compatible',
  status text NOT NULL,
  prompt_tokens integer NOT NULL DEFAULT 0,
  completion_tokens integer NOT NULL DEFAULT 0,
  total_tokens integer NOT NULL DEFAULT 0,
  estimated_cost_usd numeric(10, 6) NOT NULL DEFAULT 0,
  latency_ms integer NOT NULL DEFAULT 0,
  locale text NOT NULL DEFAULT 'ar',
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_ai_usage_logs_user
    FOREIGN KEY (user_id)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL,
  CONSTRAINT chk_ai_usage_logs_actor_scope
    CHECK (actor_scope IN ('guest', 'customer', 'provider', 'admin')),
  CONSTRAINT chk_ai_usage_logs_feature
    CHECK (
      feature IN (
        'service_draft',
        'category_check',
        'description_refine',
        'profile_improve',
        'reply_suggest',
        'customer_chat',
        'recommendation_rerank'
      )
    ),
  CONSTRAINT chk_ai_usage_logs_status
    CHECK (
      status IN (
        'success',
        'fallback',
        'rate_limited',
        'timeout',
        'error',
        'invalid_output'
      )
    ),
  CONSTRAINT chk_ai_usage_logs_tokens_nonnegative
    CHECK (prompt_tokens >= 0 AND completion_tokens >= 0 AND total_tokens >= 0),
  CONSTRAINT chk_ai_usage_logs_cost_nonnegative
    CHECK (estimated_cost_usd >= 0),
  CONSTRAINT chk_ai_usage_logs_latency_nonnegative
    CHECK (latency_ms >= 0),
  CONSTRAINT chk_ai_usage_logs_locale
    CHECK (locale IN ('ar', 'en'))
);

COMMENT ON TABLE public.ai_usage_logs IS
  'Compact numeric AI API usage, latency, and estimated token cost logs. Never stores chat transcripts, API keys, or PII.';

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_created_at
  ON public.ai_usage_logs (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_user_created
  ON public.ai_usage_logs (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ai_usage_logs_feature_created
  ON public.ai_usage_logs (feature, created_at DESC);

ALTER TABLE public.ai_usage_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.ai_usage_logs FROM PUBLIC, anon;
GRANT SELECT, INSERT ON TABLE public.ai_usage_logs TO authenticated;
GRANT ALL ON TABLE public.ai_usage_logs TO service_role;

CREATE POLICY "ai_usage_logs_select_own_or_admin"
  ON public.ai_usage_logs
  FOR SELECT
  TO authenticated
  USING (
    ((SELECT auth.uid()) = user_id AND public.is_account_active((SELECT auth.uid())))
    OR public.is_active_admin()
  );

CREATE POLICY "ai_usage_logs_insert_own"
  ON public.ai_usage_logs
  FOR INSERT
  TO authenticated
  WITH CHECK (
    (SELECT auth.uid()) = user_id
    AND public.is_account_active((SELECT auth.uid()))
  );

-- ----------------------------------------------------------------------------
-- 2. Bounded Anonymized Demand & Completeness Signals RPC for Recommendations
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_recommendation_signals(
  p_service_ids uuid[] DEFAULT ARRAY[]::uuid[],
  p_provider_ids uuid[] DEFAULT ARRAY[]::uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_service_ids uuid[] := COALESCE(p_service_ids[1:100], ARRAY[]::uuid[]);
  v_provider_ids uuid[] := COALESCE(p_provider_ids[1:100], ARRAY[]::uuid[]);
  v_services_json jsonb := '[]'::jsonb;
  v_providers_json jsonb := '[]'::jsonb;
BEGIN
  IF cardinality(v_service_ids) > 0 THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'service_id', s.id,
          'total_requests', COALESCE(sr_agg.total_requests, 0),
          'completed_requests', COALESCE(sr_agg.completed_requests, 0),
          'recent_requests_30d', COALESCE(sr_agg.recent_requests_30d, 0)
        )
      ),
      '[]'::jsonb
    )
    INTO v_services_json
    FROM public.services s
    JOIN public.provider_profiles pp ON pp.id = s.provider_id AND pp.is_published = true
    JOIN public.profiles prof ON prof.id = pp.user_id AND prof.is_active = true
    LEFT JOIN LATERAL (
      SELECT
        count(*) FILTER (WHERE sr.status <> 'cancelled')::int AS total_requests,
        count(*) FILTER (WHERE sr.status = 'completed')::int AS completed_requests,
        count(*) FILTER (
          WHERE sr.status <> 'cancelled'
            AND sr.created_at >= timezone('utc', now()) - interval '30 days'
        )::int AS recent_requests_30d
      FROM public.service_requests sr
      WHERE sr.service_id = s.id
    ) sr_agg ON true
    WHERE s.id = ANY(v_service_ids)
      AND s.status = 'published'
      AND s.is_active = true;
  END IF;

  IF cardinality(v_provider_ids) > 0 THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'provider_id', pp.id,
          'total_requests', COALESCE(sr_agg.total_requests, 0),
          'completed_requests', COALESCE(sr_agg.completed_requests, 0),
          'recent_requests_30d', COALESCE(sr_agg.recent_requests_30d, 0),
          'qualifications_count', COALESCE(q_agg.qualifications_count, 0),
          'portfolio_count', COALESCE(pf_agg.portfolio_count, 0)
        )
      ),
      '[]'::jsonb
    )
    INTO v_providers_json
    FROM public.provider_profiles pp
    JOIN public.profiles prof ON prof.id = pp.user_id AND prof.is_active = true
    LEFT JOIN LATERAL (
      SELECT
        count(*) FILTER (WHERE sr.status <> 'cancelled')::int AS total_requests,
        count(*) FILTER (WHERE sr.status = 'completed')::int AS completed_requests,
        count(*) FILTER (
          WHERE sr.status <> 'cancelled'
            AND sr.created_at >= timezone('utc', now()) - interval '30 days'
        )::int AS recent_requests_30d
      FROM public.service_requests sr
      WHERE sr.provider_id = pp.id
    ) sr_agg ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS qualifications_count
      FROM public.qualifications q
      WHERE q.provider_id = pp.id
    ) q_agg ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS portfolio_count
      FROM public.portfolio_items pf
      WHERE pf.provider_id = pp.id
        AND pf.is_published = true
    ) pf_agg ON true
    WHERE pp.id = ANY(v_provider_ids)
      AND pp.is_published = true;
  END IF;

  RETURN jsonb_build_object(
    'services', v_services_json,
    'providers', v_providers_json
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_recommendation_signals(uuid[], uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_recommendation_signals(uuid[], uuid[]) TO anon, authenticated, service_role;

COMMENT ON FUNCTION public.get_recommendation_signals(uuid[], uuid[]) IS
  'Returns anonymized aggregate demand (service_requests) and profile-completeness counts strictly for published services and active published providers.';
