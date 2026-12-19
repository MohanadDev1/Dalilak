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
            throw new RuntimeException('R07 migration requires isolated PostgreSQL database dalilak_local or dalilak_test.');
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
            throw new RuntimeException('Least-privilege roles dalilak_reader, dalilak_app, and dalilak_auth are required before running R07 migration.');
        }

        DB::unprepared(<<<'SQL'
            -- 1. Extend owner-bound file inventory helpers (`app_private.file_inventory`) to support
            --    the 8th bucket (`dispute-evidence`, strictly private, `<dispute_id>/<uploader_user_id>/<file>`),
            --    while preserving all R04–R06 bucket checks and permanently blocking deletion of committed
            --    dispute evidence files (`COMMITTED_DISPUTE_EVIDENCE_DELETE_BLOCKED`).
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
                v_req_part text;
                v_actor_part text;
                v_file_part text;
                v_owns_request boolean := false;
                v_can_attach_dispute boolean := false;
            BEGIN
                IF v_uid IS NULL OR NOT app_private.is_account_active(v_uid) THEN
                    RAISE EXCEPTION 'UNAUTHORIZED: active authenticated account required.';
                END IF;

                IF v_bucket NOT IN (
                    'avatars',
                    'portfolio',
                    'service-images',
                    'provider-documents',
                    'provider-identity-documents',
                    'payment-receipts',
                    'request-deliveries',
                    'dispute-evidence'
                ) THEN
                    RAISE EXCEPTION 'VALIDATION_ERROR: unsupported storage bucket.';
                END IF;

                IF position('..' IN v_name) > 0
                   OR position('\' IN v_name) > 0
                   OR v_name ~ '[[:cntrl:]]' THEN
                    RAISE EXCEPTION 'FORBIDDEN: invalid storage path.';
                END IF;

                IF v_bucket = 'payment-receipts' THEN
                    v_req_part := split_part(v_name, '/', 1);
                    v_actor_part := split_part(v_name, '/', 2);
                    v_file_part := split_part(v_name, '/', 3);

                    IF v_actor_part <> v_uid::text
                       OR v_file_part = ''
                       OR split_part(v_name, '/', 4) <> ''
                       OR v_req_part !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
                        RAISE EXCEPTION 'FORBIDDEN: payment receipt path must match <request_id>/<customer_id>/<file>.';
                    END IF;

                    SELECT EXISTS (
                        SELECT 1
                        FROM public.service_requests sr
                        WHERE sr.id = v_req_part::uuid
                          AND sr.customer_id = v_uid
                    ) INTO v_owns_request;

                    IF NOT v_owns_request THEN
                        RAISE EXCEPTION 'FORBIDDEN: payment receipt path must belong to caller service request.';
                    END IF;
                ELSIF v_bucket = 'request-deliveries' THEN
                    v_req_part := split_part(v_name, '/', 1);
                    v_actor_part := split_part(v_name, '/', 2);
                    v_file_part := split_part(v_name, '/', 3);

                    IF v_actor_part <> v_uid::text
                       OR v_file_part = ''
                       OR split_part(v_name, '/', 4) <> ''
                       OR v_req_part !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
                        RAISE EXCEPTION 'FORBIDDEN: delivery file path must match <request_id>/<provider_user_id>/<file>.';
                    END IF;

                    SELECT EXISTS (
                        SELECT 1
                        FROM public.service_requests sr
                        JOIN public.provider_profiles pp ON pp.id = sr.provider_id
                        WHERE sr.id = v_req_part::uuid
                          AND pp.user_id = v_uid
                    ) INTO v_owns_request;

                    IF NOT v_owns_request THEN
                        RAISE EXCEPTION 'FORBIDDEN: delivery file path must belong to assigned provider service request.';
                    END IF;
                ELSIF v_bucket = 'dispute-evidence' THEN
                    v_req_part := split_part(v_name, '/', 1);
                    v_actor_part := split_part(v_name, '/', 2);
                    v_file_part := split_part(v_name, '/', 3);

                    IF v_actor_part <> v_uid::text
                       OR v_file_part = ''
                       OR split_part(v_name, '/', 4) <> ''
                       OR v_req_part !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
                        RAISE EXCEPTION 'FORBIDDEN: dispute evidence path must match <dispute_id>/<uploader_user_id>/<file>.';
                    END IF;

                    SELECT EXISTS (
                        SELECT 1
                        FROM public.request_disputes d
                        JOIN public.service_requests sr ON sr.id = d.request_id
                        LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
                        WHERE d.id = v_req_part::uuid
                          AND d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
                          AND (
                              sr.customer_id = v_uid
                              OR pp.user_id = v_uid
                              OR public.has_admin_permission('disputes:manage')
                          )
                    ) INTO v_can_attach_dispute;

                    IF NOT v_can_attach_dispute THEN
                        RAISE EXCEPTION 'FORBIDDEN: caller is not authorized to upload evidence for this dispute case.';
                    END IF;
                ELSE
                    v_prefix := v_uid::text || '/';
                    IF left(v_name, char_length(v_prefix)) <> v_prefix THEN
                        RAISE EXCEPTION 'FORBIDDEN: storage path must be scoped under caller folder.';
                    END IF;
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

                IF v_bucket = 'payment-receipts' AND EXISTS (
                    SELECT 1
                    FROM public.payment_receipts pr
                    WHERE pr.receipt_storage_path = v_name
                ) THEN
                    RAISE EXCEPTION 'FORBIDDEN: COMMITTED_RECEIPT_DELETE_BLOCKED.';
                END IF;

                IF v_bucket = 'request-deliveries' AND EXISTS (
                    SELECT 1
                    FROM public.request_delivery_files rdf
                    WHERE rdf.storage_path = v_name
                ) THEN
                    RAISE EXCEPTION 'FORBIDDEN: COMMITTED_DELIVERY_FILE_DELETE_BLOCKED.';
                END IF;

                IF v_bucket = 'dispute-evidence' AND EXISTS (
                    SELECT 1
                    FROM public.dispute_case_evidence dce
                    WHERE dce.storage_path = v_name
                ) THEN
                    RAISE EXCEPTION 'FORBIDDEN: COMMITTED_DISPUTE_EVIDENCE_DELETE_BLOCKED.';
                END IF;

                DELETE FROM app_private.file_inventory
                WHERE bucket_id = v_bucket
                  AND name = v_name
                  AND owner_id = v_uid;

                GET DIAGNOSTICS v_deleted = ROW_COUNT;
                RETURN v_deleted > 0;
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
                ELSIF v_bucket = 'payment-receipts' THEN
                    SELECT COALESCE(jsonb_agg(f.name), '[]'::jsonb) INTO v_result
                    FROM (
                        SELECT fi.name
                        FROM app_private.file_inventory fi
                        WHERE fi.bucket_id = 'payment-receipts'
                          AND fi.recorded_at <= v_cutoff
                          AND NOT EXISTS (
                              SELECT 1 FROM public.payment_receipts pr WHERE pr.receipt_storage_path = fi.name
                          )
                        ORDER BY fi.recorded_at ASC
                        LIMIT v_lim
                    ) f;
                ELSIF v_bucket = 'request-deliveries' THEN
                    SELECT COALESCE(jsonb_agg(f.name), '[]'::jsonb) INTO v_result
                    FROM (
                        SELECT fi.name
                        FROM app_private.file_inventory fi
                        WHERE fi.bucket_id = 'request-deliveries'
                          AND fi.recorded_at <= v_cutoff
                          AND NOT EXISTS (
                              SELECT 1 FROM public.request_delivery_files rdf WHERE rdf.storage_path = fi.name
                          )
                        ORDER BY fi.recorded_at ASC
                        LIMIT v_lim
                    ) f;
                ELSIF v_bucket = 'dispute-evidence' THEN
                    SELECT COALESCE(jsonb_agg(f.name), '[]'::jsonb) INTO v_result
                    FROM (
                        SELECT fi.name
                        FROM app_private.file_inventory fi
                        WHERE fi.bucket_id = 'dispute-evidence'
                          AND fi.recorded_at <= v_cutoff
                          AND NOT EXISTS (
                              SELECT 1 FROM public.dispute_case_evidence dce WHERE dce.storage_path = fi.name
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

                IF v_bucket = 'payment-receipts' AND EXISTS (
                    SELECT 1 FROM public.payment_receipts pr WHERE pr.receipt_storage_path = v_name
                ) THEN
                    RETURN false;
                END IF;

                IF v_bucket = 'request-deliveries' AND EXISTS (
                    SELECT 1 FROM public.request_delivery_files rdf WHERE rdf.storage_path = v_name
                ) THEN
                    RETURN false;
                END IF;

                IF v_bucket = 'dispute-evidence' AND EXISTS (
                    SELECT 1 FROM public.dispute_case_evidence dce WHERE dce.storage_path = v_name
                ) THEN
                    RETURN false;
                END IF;

                DELETE FROM app_private.file_inventory
                WHERE bucket_id = v_bucket
                  AND name = v_name;

                GET DIAGNOSTICS v_deleted = ROW_COUNT;
                RETURN v_deleted > 0;
            END;
            $$;

            -- 2. Private scheduler observability table & helpers (`app_private`, strictly `dalilak_auth` only;
            --    NEVER adds tables or policies to `public`, keeping exact 41 RLS tables & 113 policies intact).
            CREATE TABLE IF NOT EXISTS app_private.scheduler_job_runs (
                id uuid PRIMARY KEY,
                job_name text NOT NULL CHECK (job_name IN (
                    'cancel-expired-requests',
                    'process-identity-screening',
                    'process-transaction-deadlines',
                    'reconcile-trust-enforcement'
                )),
                trigger_source text NOT NULL CHECK (trigger_source IN ('scheduler', 'artisan', 'internal_http')),
                status text NOT NULL CHECK (status IN ('succeeded', 'failed', 'skipped_overlap')),
                attempts smallint NOT NULL DEFAULT 1 CHECK (attempts >= 1 AND attempts <= 10),
                duration_ms integer NOT NULL DEFAULT 0 CHECK (duration_ms >= 0),
                effective_now_utc timestamptz NOT NULL,
                summary jsonb NOT NULL DEFAULT '{}'::jsonb,
                error_code text NULL,
                error_message text NULL,
                recorded_at timestamptz NOT NULL DEFAULT timezone('utc', now())
            );

            CREATE INDEX IF NOT EXISTS idx_scheduler_job_runs_job_recorded
                ON app_private.scheduler_job_runs (job_name, recorded_at DESC);

            CREATE OR REPLACE FUNCTION app_private.scheduler_record_run(
                p_id uuid,
                p_job_name text,
                p_trigger_source text,
                p_status text,
                p_attempts smallint,
                p_duration_ms integer,
                p_effective_now_utc timestamptz,
                p_summary jsonb DEFAULT '{}'::jsonb,
                p_error_code text DEFAULT NULL,
                p_error_message text DEFAULT NULL
            )
            RETURNS uuid
            LANGUAGE plpgsql
            SECURITY DEFINER
            SET search_path = pg_catalog, app_private, pg_temp
            AS $$
            BEGIN
                INSERT INTO app_private.scheduler_job_runs (
                    id, job_name, trigger_source, status, attempts,
                    duration_ms, effective_now_utc, summary, error_code, error_message, recorded_at
                ) VALUES (
                    p_id,
                    lower(btrim(p_job_name)),
                    lower(btrim(p_trigger_source)),
                    lower(btrim(p_status)),
                    GREATEST(1, LEAST(COALESCE(p_attempts, 1), 10))::smallint,
                    GREATEST(0, COALESCE(p_duration_ms, 0)),
                    COALESCE(p_effective_now_utc, timezone('utc', now())),
                    COALESCE(p_summary, '{}'::jsonb),
                    NULLIF(left(btrim(COALESCE(p_error_code, '')), 80), ''),
                    NULLIF(left(btrim(COALESCE(p_error_message, '')), 500), ''),
                    timezone('utc', now())
                );
                RETURN p_id;
            END;
            $$;

            CREATE OR REPLACE FUNCTION app_private.scheduler_recent_runs(
                p_job_name text DEFAULT NULL,
                p_limit integer DEFAULT 20
            )
            RETURNS jsonb
            LANGUAGE sql
            STABLE
            SECURITY DEFINER
            SET search_path = pg_catalog, app_private, pg_temp
            AS $$
                SELECT COALESCE(jsonb_agg(row_to_json(r)), '[]'::jsonb)
                FROM (
                    SELECT id, job_name, trigger_source, status, attempts, duration_ms,
                           effective_now_utc, summary, error_code, error_message, recorded_at
                    FROM app_private.scheduler_job_runs
                    WHERE p_job_name IS NULL OR job_name = lower(btrim(p_job_name))
                    ORDER BY recorded_at DESC
                    LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 20), 100))
                ) r;
            $$;

            REVOKE ALL ON TABLE app_private.scheduler_job_runs FROM PUBLIC;
            REVOKE ALL ON FUNCTION
                app_private.record_file_inventory(text, text, jsonb),
                app_private.delete_file_inventory(text, text),
                app_private.storage_list_orphan_candidates(text, integer, integer),
                app_private.storage_delete_orphan_inventory(text, text),
                app_private.scheduler_record_run(uuid, text, text, text, smallint, integer, timestamptz, jsonb, text, text),
                app_private.scheduler_recent_runs(text, integer)
            FROM PUBLIC;

            -- 3. Narrow RLS-enforced table & audited RPC grants for `dalilak_member` (`dalilak_app`).
            --    CRITICAL INVARIANTS:
            --    - Strictly SELECT ONLY on all 8 R07 tables (ZERO direct INSERT/UPDATE/DELETE;
            --      every write flows exclusively through audited SECURITY DEFINER RPCs!).
            --    - ZERO new grants to `dalilak_guest` / `dalilak_reader`.
            --    - Preserves exact 41 RLS tables & 113 policies on `public`.
            GRANT SELECT ON TABLE
                public.request_disputes,
                public.dispute_case_entries,
                public.dispute_case_evidence,
                public.safety_reports,
                public.safety_report_events,
                public.trust_violation_ledger,
                public.user_trust_restrictions,
                public.request_deadline_reminders
            TO dalilak_member;

            GRANT EXECUTE ON FUNCTION
                public.get_dispute_resolution_policy(),
                public.get_trust_enforcement_policy(),
                public.open_request_dispute(uuid, text, text),
                public.submit_dispute_participant_response(uuid, text),
                public.attach_dispute_evidence(uuid, text, text, text, integer, text),
                public.request_dispute_appeal(uuid, text),
                public.submit_safety_report(text, uuid, text, text),
                public.get_my_trust_center(),
                public.request_trust_violation_appeal(uuid, text),
                public.evaluate_user_trust_capability(uuid, text),
                public.admin_manage_dispute_case(uuid, text, text, uuid, text),
                public.admin_resolve_request_dispute(uuid, text, text, boolean, text, text),
                public.admin_decide_dispute_appeal(uuid, text, text, boolean),
                public.admin_set_request_evidence_hold(uuid, boolean, text),
                public.admin_set_request_trust_attribution(uuid, boolean, boolean, text),
                public.admin_manage_safety_report(uuid, text, text, text, text, text),
                public.admin_record_trust_violation(uuid, text, text, text, text, text, uuid, uuid, uuid, text),
                public.admin_approve_trust_violation(uuid, text, text),
                public.admin_reverse_trust_violation(uuid, text),
                public.admin_decide_trust_appeal(uuid, text, text),
                public.admin_issue_permanent_trust_restriction(uuid, text, text),
                app_private.record_file_inventory(text, text, jsonb),
                app_private.delete_file_inventory(text, text)
            TO dalilak_member;

            -- 4. Strictly internal worker / scheduler grants for `dalilak_auth` ONLY
            --    (NEVER granted to `dalilak_member` or `dalilak_guest`!).
            GRANT EXECUTE ON FUNCTION
                public.cancel_expired_pending_service_requests(integer),
                public.process_transaction_deadlines_and_reminders(integer),
                public.reconcile_expired_trust_enforcements(integer),
                public.get_request_auto_cancel_days(),
                public.is_request_auto_cancel_enabled(),
                public.get_transaction_deadline_policy(),
                public.get_trust_enforcement_policy(),
                app_private.storage_list_orphan_candidates(text, integer, integer),
                app_private.storage_delete_orphan_inventory(text, text),
                app_private.scheduler_record_run(uuid, text, text, text, smallint, integer, timestamptz, jsonb, text, text),
                app_private.scheduler_recent_runs(text, integer)
            TO dalilak_auth;
            SQL);
    }

    public function down(): void
    {
        throw new LogicException('Forward-only migration. Restore a snapshot into an empty database.');
    }
};
