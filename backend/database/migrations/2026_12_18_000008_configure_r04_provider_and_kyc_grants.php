<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        if (
            ! app()->environment('local', 'testing')
            || DB::getDriverName() !== 'pgsql'
            || ! in_array(DB::getDatabaseName(), ['dalilak_local', 'dalilak_test'], true)
        ) {
            throw new RuntimeException('R04 migration requires isolated PostgreSQL database dalilak_local or dalilak_test.');
        }

        // Confirm constrained runtime roles exist and remain strictly least-privileged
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
            throw new RuntimeException('Least-privilege roles dalilak_reader, dalilak_app, and dalilak_auth are required before running R04 migration.');
        }

        DB::unprepared(<<<'SQL'
            -- 1. Actor-bound trust capability wrapper for dalilak_member (never lets a caller probe another user's restrictions)
            CREATE OR REPLACE FUNCTION app_private.evaluate_actor_trust_capability(p_capability text)
            RETURNS jsonb
            LANGUAGE plpgsql
            STABLE
            SECURITY DEFINER
            SET search_path = pg_catalog, public, app_private, pg_temp
            AS $$
            DECLARE
                v_uid uuid := app_private.actor_id();
            BEGIN
                IF v_uid IS NULL THEN
                    RETURN jsonb_build_object('allowed', false, 'reason_code', 'UNAUTHORIZED');
                END IF;
                RETURN app_private.evaluate_user_trust_capability_internal(v_uid, p_capability);
            END;
            $$;

            -- 2. Owner-bound storage inventory helpers (`app_private.file_inventory`) for dalilak_member.
            --    Enforces bucket allow-list, owner folder prefix (`<actor_id>/...`), traversal blocking,
            --    and blocks deleting committed KYC identity documents (`T-SEC-16`).
            CREATE OR REPLACE FUNCTION app_private.record_file_inventory(
                p_bucket_id text,
                p_name text,
                p_metadata jsonb
            )
            RETURNS void
            LANGUAGE plpgsql
            SECURITY DEFINER
            SET search_path = pg_catalog, public, app_private, pg_temp
            AS $$
            DECLARE
                v_uid uuid := app_private.actor_id();
                v_bucket text := lower(btrim(COALESCE(p_bucket_id, '')));
                v_name text := btrim(COALESCE(p_name, ''));
                v_prefix text;
            BEGIN
                IF v_uid IS NULL OR NOT app_private.is_account_active(v_uid) THEN
                    RAISE EXCEPTION 'UNAUTHORIZED: active authenticated account required.';
                END IF;

                IF v_bucket NOT IN ('avatars', 'portfolio', 'service-images', 'provider-documents', 'provider-identity-documents') THEN
                    RAISE EXCEPTION 'VALIDATION_ERROR: unsupported storage bucket.';
                END IF;

                v_prefix := v_uid::text || '/';
                IF left(v_name, char_length(v_prefix)) <> v_prefix
                   OR position('..' IN v_name) > 0
                   OR position('\' IN v_name) > 0
                   OR v_name ~ '[[:cntrl:]]' THEN
                    RAISE EXCEPTION 'FORBIDDEN: storage path must be scoped under caller folder.';
                END IF;

                IF p_metadata IS NULL OR jsonb_typeof(p_metadata) <> 'object' THEN
                    RAISE EXCEPTION 'VALIDATION_ERROR: storage metadata object required.';
                END IF;

                INSERT INTO app_private.file_inventory (bucket_id, name, metadata, owner_id, recorded_at)
                VALUES (v_bucket, v_name, p_metadata, v_uid, timezone('utc', now()))
                ON CONFLICT (bucket_id, name) DO UPDATE
                    SET metadata = EXCLUDED.metadata,
                        recorded_at = EXCLUDED.recorded_at
                    WHERE app_private.file_inventory.owner_id = v_uid;
            END;
            $$;

            CREATE OR REPLACE FUNCTION app_private.delete_file_inventory(
                p_bucket_id text,
                p_name text
            )
            RETURNS boolean
            LANGUAGE plpgsql
            SECURITY DEFINER
            SET search_path = pg_catalog, public, app_private, pg_temp
            AS $$
            DECLARE
                v_uid uuid := app_private.actor_id();
                v_bucket text := lower(btrim(COALESCE(p_bucket_id, '')));
                v_name text := btrim(COALESCE(p_name, ''));
                v_deleted integer := 0;
            BEGIN
                IF v_uid IS NULL THEN
                    RAISE EXCEPTION 'UNAUTHORIZED: authentication required.';
                END IF;

                IF v_bucket = 'provider-identity-documents' AND app_private.is_identity_storage_path_committed(v_name) THEN
                    RAISE EXCEPTION 'FORBIDDEN: COMMITTED_DOCUMENT_DELETE_BLOCKED.';
                END IF;

                DELETE FROM app_private.file_inventory
                WHERE bucket_id = v_bucket
                  AND name = v_name
                  AND owner_id = v_uid;

                GET DIAGNOSTICS v_deleted = ROW_COUNT;
                RETURN v_deleted > 0;
            END;
            $$;

            -- 3. Narrow internal screening-worker, retention-purge, and orphan-reconciliation helpers
            --    granted STRICTLY to `dalilak_auth` (NEVER `dalilak_guest` or `dalilak_member`).
            CREATE OR REPLACE FUNCTION app_private.identity_worker_load_job_context(p_submission_id uuid)
            RETURNS jsonb
            LANGUAGE plpgsql
            STABLE
            SECURITY DEFINER
            SET search_path = pg_catalog, public, app_private, pg_temp
            AS $$
            DECLARE
                v_sub record;
                v_docs jsonb;
                v_policy jsonb;
            BEGIN
                SELECT
                    s.id,
                    s.provider_id,
                    s.user_id,
                    s.document_type,
                    s.status,
                    pp.display_name AS provider_display_name,
                    p.full_name AS account_full_name
                INTO v_sub
                FROM public.provider_identity_submissions s
                LEFT JOIN public.provider_profiles pp ON pp.id = s.provider_id
                LEFT JOIN public.profiles p ON p.id = s.user_id
                WHERE s.id = p_submission_id;

                IF NOT FOUND THEN
                    RETURN NULL;
                END IF;

                SELECT COALESCE(
                    jsonb_agg(
                        jsonb_build_object(
                            'id', d.id,
                            'document_side', d.document_side,
                            'storage_path', d.storage_path,
                            'mime_type', d.mime_type,
                            'file_size_bytes', d.file_size_bytes,
                            'sha256_hash', d.sha256_hash,
                            'image_width', d.image_width,
                            'image_height', d.image_height,
                            'metadata_stripped', d.metadata_stripped
                        )
                        ORDER BY d.created_at ASC
                    ),
                    '[]'::jsonb
                )
                INTO v_docs
                FROM public.provider_identity_documents d
                WHERE d.submission_id = v_sub.id;

                SELECT ps.value INTO v_policy
                FROM public.platform_settings ps
                WHERE ps.key = 'identity_verification_policy';

                RETURN jsonb_build_object(
                    'submission', jsonb_build_object(
                        'id', v_sub.id,
                        'provider_id', v_sub.provider_id,
                        'user_id', v_sub.user_id,
                        'document_type', v_sub.document_type,
                        'status', v_sub.status
                    ),
                    'provider_display_name', COALESCE(v_sub.provider_display_name, ''),
                    'account_full_name', COALESCE(v_sub.account_full_name, ''),
                    'documents', v_docs,
                    'policy', COALESCE(v_policy, '{}'::jsonb)
                );
            END;
            $$;

            CREATE OR REPLACE FUNCTION app_private.identity_worker_daily_external_usage()
            RETURNS jsonb
            LANGUAGE sql
            STABLE
            SECURITY DEFINER
            SET search_path = pg_catalog, public, app_private, pg_temp
            AS $$
                SELECT jsonb_build_object(
                    'calls', count(*)::integer,
                    'spend_usd', COALESCE(sum(estimated_cost_usd), 0)::numeric
                )
                FROM public.provider_identity_screening_jobs
                WHERE screening_mode = 'external_ai_vision'
                  AND created_at >= (timezone('utc', now()) - interval '24 hours');
            $$;

            CREATE OR REPLACE FUNCTION app_private.identity_worker_list_retention_candidates(p_limit integer DEFAULT 25)
            RETURNS jsonb
            LANGUAGE sql
            STABLE
            SECURITY DEFINER
            SET search_path = pg_catalog, public, app_private, pg_temp
            AS $$
                WITH expired AS (
                    SELECT s.id, s.provider_id, s.status
                    FROM public.provider_identity_submissions s
                    WHERE s.documents_purged_at IS NULL
                      AND s.legal_hold = false
                      AND s.retention_delete_after IS NOT NULL
                      AND s.retention_delete_after <= timezone('utc', now())
                      AND s.status IN ('approved', 'rejected', 'resubmission_required')
                    ORDER BY s.retention_delete_after ASC
                    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 25), 50))
                )
                SELECT COALESCE(
                    jsonb_agg(
                        jsonb_build_object(
                            'id', e.id,
                            'provider_id', e.provider_id,
                            'status', e.status,
                            'storage_paths', COALESCE(
                                (
                                    SELECT jsonb_agg(d.storage_path)
                                    FROM public.provider_identity_documents d
                                    WHERE d.submission_id = e.id
                                      AND d.storage_path IS NOT NULL
                                ),
                                '[]'::jsonb
                            )
                        )
                    ),
                    '[]'::jsonb
                )
                FROM expired e;
            $$;

            CREATE OR REPLACE FUNCTION app_private.identity_worker_mark_submission_purged(
                p_submission_id uuid,
                p_purged_paths text[] DEFAULT ARRAY[]::text[]
            )
            RETURNS boolean
            LANGUAGE plpgsql
            SECURITY DEFINER
            SET search_path = pg_catalog, public, app_private, pg_temp
            AS $$
            DECLARE
                v_sub public.provider_identity_submissions%ROWTYPE;
                v_now timestamptz := timezone('utc', now());
                v_count integer := COALESCE(cardinality(p_purged_paths), 0);
            BEGIN
                SELECT * INTO v_sub
                FROM public.provider_identity_submissions
                WHERE id = p_submission_id
                FOR UPDATE;

                IF NOT FOUND OR v_sub.legal_hold = true OR v_sub.documents_purged_at IS NOT NULL THEN
                    RETURN false;
                END IF;

                UPDATE public.provider_identity_submissions
                SET documents_purged_at = v_now
                WHERE id = v_sub.id
                  AND legal_hold = false;

                IF v_count > 0 THEN
                    DELETE FROM app_private.file_inventory
                    WHERE bucket_id = 'provider-identity-documents'
                      AND name = ANY(p_purged_paths);
                END IF;

                INSERT INTO public.provider_identity_audit_logs (
                    submission_id,
                    provider_id,
                    actor_id,
                    actor_role,
                    action,
                    previous_status,
                    new_status,
                    metadata
                ) VALUES (
                    v_sub.id,
                    v_sub.provider_id,
                    NULL,
                    'system',
                    'documents_purged',
                    v_sub.status,
                    v_sub.status,
                    jsonb_build_object('purged_files_count', v_count)
                );

                RETURN true;
            END;
            $$;

            CREATE OR REPLACE FUNCTION app_private.storage_list_orphan_candidates(
                p_bucket_id text,
                p_older_than_minutes integer DEFAULT 60,
                p_limit integer DEFAULT 100
            )
            RETURNS jsonb
            LANGUAGE plpgsql
            STABLE
            SECURITY DEFINER
            SET search_path = pg_catalog, public, app_private, pg_temp
            AS $$
            DECLARE
                v_bucket text := lower(btrim(COALESCE(p_bucket_id, '')));
                v_cutoff timestamptz := timezone('utc', now()) - make_interval(mins => GREATEST(0, COALESCE(p_older_than_minutes, 60)));
                v_lim integer := GREATEST(1, LEAST(COALESCE(p_limit, 100), 500));
                v_result jsonb := '[]'::jsonb;
            BEGIN
                IF v_bucket = 'provider-identity-documents' THEN
                    SELECT COALESCE(jsonb_agg(f.name), '[]'::jsonb) INTO v_result
                    FROM (
                        SELECT fi.name
                        FROM app_private.file_inventory fi
                        WHERE fi.bucket_id = 'provider-identity-documents'
                          AND fi.recorded_at <= v_cutoff
                          AND NOT EXISTS (
                              SELECT 1 FROM public.provider_identity_documents d WHERE d.storage_path = fi.name
                          )
                        ORDER BY fi.recorded_at ASC
                        LIMIT v_lim
                    ) f;
                ELSIF v_bucket = 'provider-documents' THEN
                    SELECT COALESCE(jsonb_agg(f.name), '[]'::jsonb) INTO v_result
                    FROM (
                        SELECT fi.name
                        FROM app_private.file_inventory fi
                        WHERE fi.bucket_id = 'provider-documents'
                          AND fi.recorded_at <= v_cutoff
                          AND NOT EXISTS (
                              SELECT 1 FROM public.qualifications q WHERE q.document_storage_path = fi.name
                          )
                        ORDER BY fi.recorded_at ASC
                        LIMIT v_lim
                    ) f;
                ELSIF v_bucket = 'portfolio' THEN
                    SELECT COALESCE(jsonb_agg(f.name), '[]'::jsonb) INTO v_result
                    FROM (
                        SELECT fi.name
                        FROM app_private.file_inventory fi
                        WHERE fi.bucket_id = 'portfolio'
                          AND fi.recorded_at <= v_cutoff
                          AND NOT EXISTS (
                              SELECT 1 FROM public.portfolio_items pi WHERE pi.image_url LIKE '%' || fi.name
                          )
                        ORDER BY fi.recorded_at ASC
                        LIMIT v_lim
                    ) f;
                ELSIF v_bucket = 'service-images' THEN
                    SELECT COALESCE(jsonb_agg(f.name), '[]'::jsonb) INTO v_result
                    FROM (
                        SELECT fi.name
                        FROM app_private.file_inventory fi
                        WHERE fi.bucket_id = 'service-images'
                          AND fi.recorded_at <= v_cutoff
                          AND NOT EXISTS (
                              SELECT 1 FROM public.services s WHERE s.cover_image_url LIKE '%' || fi.name
                          )
                        ORDER BY fi.recorded_at ASC
                        LIMIT v_lim
                    ) f;
                END IF;

                RETURN v_result;
            END;
            $$;

            CREATE OR REPLACE FUNCTION app_private.storage_delete_orphan_inventory(
                p_bucket_id text,
                p_name text
            )
            RETURNS boolean
            LANGUAGE plpgsql
            SECURITY DEFINER
            SET search_path = pg_catalog, public, app_private, pg_temp
            AS $$
            DECLARE
                v_bucket text := lower(btrim(COALESCE(p_bucket_id, '')));
                v_name text := btrim(COALESCE(p_name, ''));
                v_deleted integer := 0;
            BEGIN
                IF v_bucket = 'provider-identity-documents' AND app_private.is_identity_storage_path_committed(v_name) THEN
                    RETURN false;
                END IF;

                DELETE FROM app_private.file_inventory
                WHERE bucket_id = v_bucket
                  AND name = v_name;

                GET DIAGNOSTICS v_deleted = ROW_COUNT;
                RETURN v_deleted > 0;
            END;
            $$;

            -- Revoke PUBLIC execute on every newly created app_private helper immediately
            REVOKE ALL ON FUNCTION
                app_private.evaluate_actor_trust_capability(text),
                app_private.record_file_inventory(text, text, jsonb),
                app_private.delete_file_inventory(text, text),
                app_private.identity_worker_load_job_context(uuid),
                app_private.identity_worker_daily_external_usage(),
                app_private.identity_worker_list_retention_candidates(integer),
                app_private.identity_worker_mark_submission_purged(uuid, text[]),
                app_private.storage_list_orphan_candidates(text, integer, integer),
                app_private.storage_delete_orphan_inventory(text, text)
            FROM PUBLIC;

            -- 4. Narrow RLS-enforced table & RPC grants for `dalilak_member` (`dalilak_app`)
            GRANT INSERT, UPDATE ON TABLE public.provider_profiles TO dalilak_member;
            GRANT INSERT, UPDATE, DELETE ON TABLE
                public.qualifications,
                public.services,
                public.portfolio_items
            TO dalilak_member;
            GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.provider_payment_methods TO dalilak_member;
            GRANT SELECT ON TABLE public.service_requests TO dalilak_member;

            GRANT EXECUTE ON FUNCTION
                public.accept_provider_terms(text),
                public.get_provider_readiness(uuid),
                public.get_provider_readiness_policy(),
                public.get_provider_own_identity_status(),
                public.submit_provider_identity_verification(text, jsonb, text, boolean),
                public.admin_list_identity_submissions(text, text, text, text, text, timestamptz, timestamptz, integer, integer),
                public.admin_get_identity_submission_detail(uuid),
                public.admin_assign_identity_submission(uuid, uuid),
                public.admin_decide_identity_submission(uuid, text, integer, text, text, text),
                public.admin_record_identity_document_preview(uuid, uuid),
                public.has_admin_permission(text),
                public.has_identity_review_permission(),
                public.can_read_admin_payments(),
                public.can_read_admin_requests(),
                public.is_admin(),
                public.is_valid_provider_payment_method_identifier(text, text),
                app_private.evaluate_actor_trust_capability(text),
                app_private.record_file_inventory(text, text, jsonb),
                app_private.delete_file_inventory(text, text)
            TO dalilak_member;

            -- 5. Narrow internal worker & reconciliation execute grants strictly for `dalilak_auth`
            GRANT USAGE ON SCHEMA public TO dalilak_auth;
            GRANT EXECUTE ON FUNCTION
                public.claim_identity_screening_jobs(text, integer, integer),
                public.complete_identity_screening_job(uuid, text, text, jsonb, text, text, text, text, numeric, text, text),
                app_private.identity_worker_load_job_context(uuid),
                app_private.identity_worker_daily_external_usage(),
                app_private.identity_worker_list_retention_candidates(integer),
                app_private.identity_worker_mark_submission_purged(uuid, text[]),
                app_private.storage_list_orphan_candidates(text, integer, integer),
                app_private.storage_delete_orphan_inventory(text, text)
            TO dalilak_auth;
            SQL);
    }

    public function down(): void
    {
        throw new LogicException('Forward-only migration. Restore a snapshot into an empty database.');
    }
};
