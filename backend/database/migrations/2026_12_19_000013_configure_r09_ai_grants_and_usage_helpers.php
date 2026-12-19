<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * R09 Forward-Only Least-Privilege AI Grants & Telemetry Helper (`F-066`..`F-069`).
 *
 * Security invariants strictly preserved:
 * - Preserves exact 41 RLS tables & 113 policies on `public` (zero changes to `public` RLS).
 * - Preserves Migration 060 revocation of direct `INSERT` on `public.ai_usage_logs` for
 *   `authenticated` / `dalilak_member` / `dalilak_guest`.
 * - Grants `EXECUTE` on `public.get_recommendation_signals(uuid[], uuid[])` (public
 *   published-only aggregate counts, zero PII) to `dalilak_guest` and `dalilak_member`.
 * - Grants `EXECUTE` on `public.get_daily_ai_spend_usd()` strictly to `dalilak_auth` ONLY.
 * - Creates audited `app_private.record_ai_usage_log(...)` (`SECURITY DEFINER`, compact
 *   numeric/metadata telemetry only, zero prompt/chat text or secrets) granted strictly
 *   to `dalilak_auth` ONLY.
 * - Grants `SELECT` on `public.ai_usage_logs` to `dalilak_member` ONLY (RLS policy
 *   `ai_usage_logs_select_own_or_admin` restricts reads to own rows or active admins).
 */
return new class extends Migration
{
    public function up(): void
    {
        if (
            ! app()->environment('local', 'testing')
            || DB::getDriverName() !== 'pgsql'
            || ! in_array(DB::getDatabaseName(), ['dalilak_local', 'dalilak_test'], true)
        ) {
            throw new RuntimeException('R09 migration requires isolated PostgreSQL database dalilak_local or dalilak_test.');
        }

        $validRoles = (int) DB::scalar(<<<'SQL'
            SELECT count(*)
            FROM pg_roles
            WHERE rolname IN ('dalilak_reader', 'dalilak_app', 'dalilak_auth')
              AND rolcanlogin
              AND NOT rolsuper
              AND NOT rolcreatedb
              AND NOT rolcreaterole
              AND NOT rolbypassrls
              AND NOT pg_has_role(rolname, 'dalilak_owner', 'MEMBER')
            SQL);

        if ($validRoles !== 3) {
            throw new RuntimeException('Least-privilege roles dalilak_reader, dalilak_app, and dalilak_auth are required before running R09 migration.');
        }

        DB::unprepared(<<<'SQL'
            -- 1. Public-only recommendation demand & profile completeness aggregate RPC
            --    (strictly published services & active published providers, zero PII).
            GRANT EXECUTE ON FUNCTION
                public.get_recommendation_signals(uuid[], uuid[])
            TO dalilak_guest, dalilak_member;

            -- 2. Authoritative daily AI USD spend reader strictly for `dalilak_auth` (service role).
            REVOKE ALL ON FUNCTION public.get_daily_ai_spend_usd() FROM PUBLIC, dalilak_guest, dalilak_member;
            GRANT EXECUTE ON FUNCTION public.get_daily_ai_spend_usd() TO dalilak_auth;

            -- 3. Narrow RLS-enforced SELECT on `public.ai_usage_logs` for `dalilak_member`
            --    (existing policy `ai_usage_logs_select_own_or_admin` enforces self-or-admin only;
            --    direct INSERT/UPDATE/DELETE remains strictly revoked).
            GRANT SELECT ON TABLE public.ai_usage_logs TO dalilak_member;

            -- 4. Audited `app_private.record_ai_usage_log(...)` SECURITY DEFINER helper
            --    for compact numeric telemetry writes strictly by `dalilak_auth`.
            CREATE OR REPLACE FUNCTION app_private.record_ai_usage_log(
                p_user_id uuid DEFAULT NULL::uuid,
                p_actor_scope text DEFAULT 'guest'::text,
                p_feature text DEFAULT 'customer_chat'::text,
                p_model text DEFAULT 'unknown'::text,
                p_provider_name text DEFAULT 'openai-compatible'::text,
                p_status text DEFAULT 'success'::text,
                p_prompt_tokens integer DEFAULT 0,
                p_completion_tokens integer DEFAULT 0,
                p_total_tokens integer DEFAULT 0,
                p_estimated_cost_usd numeric DEFAULT 0,
                p_latency_ms integer DEFAULT 0,
                p_locale text DEFAULT 'ar'::text,
                p_metadata jsonb DEFAULT '{}'::jsonb
            )
            RETURNS uuid
            LANGUAGE plpgsql
            SECURITY DEFINER
            SET search_path = public, pg_catalog
            AS $$
            DECLARE
                v_id uuid;
                v_scope text := CASE
                    WHEN p_actor_scope IN ('guest', 'customer', 'provider', 'admin') THEN p_actor_scope
                    ELSE 'guest'
                END;
                v_locale text := CASE WHEN p_locale = 'en' THEN 'en' ELSE 'ar' END;
                v_prompt integer := GREATEST(0, COALESCE(p_prompt_tokens, 0));
                v_completion integer := GREATEST(0, COALESCE(p_completion_tokens, 0));
                v_total integer := GREATEST(0, COALESCE(p_total_tokens, v_prompt + v_completion));
                v_cost numeric(10, 6) := ROUND(GREATEST(0::numeric, COALESCE(p_estimated_cost_usd, 0::numeric)), 6);
                v_latency integer := GREATEST(0, COALESCE(p_latency_ms, 0));
                v_meta jsonb := CASE
                    WHEN p_metadata IS NOT NULL AND jsonb_typeof(p_metadata) = 'object' THEN p_metadata
                    ELSE '{}'::jsonb
                END;
            BEGIN
                IF p_feature NOT IN (
                    'service_draft',
                    'category_check',
                    'description_refine',
                    'profile_improve',
                    'reply_suggest',
                    'customer_chat',
                    'recommendation_rerank',
                    'identity_document_screening'
                ) THEN
                    RAISE EXCEPTION 'INVALID_AI_USAGE_FEATURE: %', p_feature;
                END IF;

                IF p_status NOT IN (
                    'success',
                    'fallback',
                    'rate_limited',
                    'timeout',
                    'error',
                    'invalid_output'
                ) THEN
                    RAISE EXCEPTION 'INVALID_AI_USAGE_STATUS: %', p_status;
                END IF;

                INSERT INTO public.ai_usage_logs (
                    user_id,
                    actor_scope,
                    feature,
                    model,
                    provider_name,
                    status,
                    prompt_tokens,
                    completion_tokens,
                    total_tokens,
                    estimated_cost_usd,
                    latency_ms,
                    locale,
                    metadata
                )
                VALUES (
                    p_user_id,
                    v_scope,
                    p_feature,
                    LEFT(COALESCE(NULLIF(BTRIM(p_model), ''), 'unknown'), 120),
                    LEFT(COALESCE(NULLIF(BTRIM(p_provider_name), ''), 'openai-compatible'), 64),
                    p_status,
                    v_prompt,
                    v_completion,
                    v_total,
                    v_cost,
                    v_latency,
                    v_locale,
                    v_meta
                )
                RETURNING id INTO v_id;

                RETURN v_id;
            END;
            $$;

            REVOKE ALL ON FUNCTION app_private.record_ai_usage_log(
                uuid, text, text, text, text, text, integer, integer, integer, numeric, integer, text, jsonb
            ) FROM PUBLIC, dalilak_guest, dalilak_member;

            GRANT EXECUTE ON FUNCTION app_private.record_ai_usage_log(
                uuid, text, text, text, text, text, integer, integer, integer, numeric, integer, text, jsonb
            ) TO dalilak_auth;
            SQL);
    }

    public function down(): void
    {
        throw new LogicException('Forward-only migration. Restore a snapshot into an empty database.');
    }
};
