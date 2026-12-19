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
            throw new RuntimeException('R06 migration requires isolated PostgreSQL database dalilak_local or dalilak_test.');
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
            throw new RuntimeException('Least-privilege roles dalilak_reader, dalilak_app, and dalilak_auth are required before running R06 migration.');
        }

        DB::unprepared(<<<'SQL'
            -- 1. Extend owner-bound file inventory helpers (`app_private.file_inventory`) to support
            --    the private `request-deliveries` bucket (`<request_id>/<provider_user_id>/<uuid>.<ext>`)
            --    while preserving all R04/R05 bucket checks and blocking deletion of committed delivery files.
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
                    'request-deliveries'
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

                DELETE FROM app_private.file_inventory
                WHERE bucket_id = v_bucket
                  AND name = v_name;

                GET DIAGNOSTICS v_deleted = ROW_COUNT;
                RETURN v_deleted > 0;
            END;
            $$;

            REVOKE ALL ON FUNCTION
                app_private.record_file_inventory(text, text, jsonb),
                app_private.delete_file_inventory(text, text),
                app_private.storage_list_orphan_candidates(text, integer, integer),
                app_private.storage_delete_orphan_inventory(text, text)
            FROM PUBLIC;

            -- 2. Narrow RLS-enforced table & audited RPC grants for `dalilak_member` (`dalilak_app`).
            --    CRITICAL INVARIANTS:
            --    - NO direct INSERT/UPDATE/DELETE on `request_deliveries`, `request_delivery_files`,
            --      `request_deadline_extensions`, `request_messages`, or `request_chat_read_states`
            --      (all writes flow exclusively through audited SECURITY DEFINER RPCs!).
            --    - `notifications`: recipient-scoped SELECT, UPDATE, DELETE only (inserts happen via triggers/RPCs).
            --    - `reviews`: INSERT, UPDATE, DELETE enforced by RLS + `check_review_eligibility` +
            --      `guard_review_moderation_columns` (`SELECT` was granted in R03).
            --    - ZERO new grants to `dalilak_guest` / `dalilak_reader`.
            --    - Preserves exact 41 RLS tables & 113 policies on `public`.
            GRANT SELECT ON TABLE
                public.request_deliveries,
                public.request_delivery_files,
                public.request_deadline_extensions
            TO dalilak_member;

            GRANT SELECT, UPDATE, DELETE ON TABLE public.notifications TO dalilak_member;
            GRANT INSERT, UPDATE, DELETE ON TABLE public.reviews TO dalilak_member;

            GRANT EXECUTE ON FUNCTION
                public.submit_request_delivery(uuid, text, text, text, jsonb, jsonb),
                public.request_delivery_revision(uuid, uuid, text),
                public.confirm_request_delivery_and_complete(uuid, uuid),
                public.get_transaction_deadline_policy(),
                public.request_stage_deadline_extension(uuid, integer, text),
                public.respond_stage_deadline_extension(uuid, text, text),
                public.send_order_chat_message(uuid, text, uuid),
                public.mark_order_chat_read(uuid, uuid),
                public.can_read_admin_reviews(),
                public.get_public_provider_trust_metrics(uuid[]),
                app_private.record_file_inventory(text, text, jsonb),
                app_private.delete_file_inventory(text, text)
            TO dalilak_member;

            -- Re-confirm worker grants on replaced orphan reconciliation functions
            GRANT EXECUTE ON FUNCTION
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
