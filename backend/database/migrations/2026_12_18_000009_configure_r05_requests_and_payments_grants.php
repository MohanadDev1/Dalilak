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
            throw new RuntimeException('R05 migration requires isolated PostgreSQL database dalilak_local or dalilak_test.');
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
            throw new RuntimeException('Least-privilege roles dalilak_reader, dalilak_app, and dalilak_auth are required before running R05 migration.');
        }

        DB::unprepared(<<<'SQL'
            -- 1. Extend owner-bound file inventory helpers (`app_private.file_inventory`) to support
            --    the private `payment-receipts` bucket (`<request_id>/<customer_id>/<uuid>.<ext>`)
            --    while preserving owner-folder checks for all R04 buckets and blocking deletion of
            --    committed payment receipts alongside committed KYC identity documents.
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
                    'payment-receipts'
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

                DELETE FROM app_private.file_inventory
                WHERE bucket_id = v_bucket
                  AND name = v_name;

                GET DIAGNOSTICS v_deleted = ROW_COUNT;
                RETURN v_deleted > 0;
            END;
            $$;

            -- 2. Durable scoped API idempotency key store strictly inside `app_private`
            --    (preserves exact 41 RLS tables & 113 policies on `public`).
            CREATE TABLE IF NOT EXISTS app_private.api_idempotency_keys (
                actor_id uuid NOT NULL,
                scope text NOT NULL,
                idempotency_key text NOT NULL,
                request_hash text NOT NULL,
                response_status smallint NOT NULL,
                response_body jsonb NOT NULL,
                created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
                expires_at timestamptz NOT NULL DEFAULT (timezone('utc', now()) + interval '24 hours'),
                CONSTRAINT pk_app_private_api_idempotency_keys PRIMARY KEY (actor_id, scope, idempotency_key),
                CONSTRAINT chk_api_idempotency_scope_len CHECK (char_length(btrim(scope)) BETWEEN 3 AND 160),
                CONSTRAINT chk_api_idempotency_key_len CHECK (char_length(btrim(idempotency_key)) BETWEEN 8 AND 128),
                CONSTRAINT chk_api_idempotency_hash_len CHECK (char_length(btrim(request_hash)) = 64),
                CONSTRAINT chk_api_idempotency_status CHECK (response_status BETWEEN 200 AND 599)
            );

            CREATE INDEX IF NOT EXISTS idx_api_idempotency_expires_at
                ON app_private.api_idempotency_keys (expires_at);

            REVOKE ALL ON TABLE app_private.api_idempotency_keys FROM PUBLIC;

            CREATE OR REPLACE FUNCTION app_private.idempotency_lookup(
                p_scope text,
                p_key text
            )
            RETURNS jsonb
            LANGUAGE plpgsql
            STABLE
            SECURITY DEFINER
            SET search_path = pg_catalog, public, app_private, pg_temp
            AS $$
            DECLARE
                v_uid uuid := app_private.actor_id();
                v_scope text := btrim(COALESCE(p_scope, ''));
                v_key text := btrim(COALESCE(p_key, ''));
                v_row app_private.api_idempotency_keys%ROWTYPE;
            BEGIN
                IF v_uid IS NULL OR v_scope = '' OR v_key = '' THEN
                    RETURN NULL;
                END IF;

                SELECT *
                INTO v_row
                FROM app_private.api_idempotency_keys
                WHERE actor_id = v_uid
                  AND scope = v_scope
                  AND idempotency_key = v_key
                  AND expires_at > timezone('utc', now());

                IF NOT FOUND THEN
                    RETURN NULL;
                END IF;

                RETURN jsonb_build_object(
                    'request_hash', v_row.request_hash,
                    'response_status', v_row.response_status,
                    'response_body', v_row.response_body,
                    'created_at', v_row.created_at
                );
            END;
            $$;

            CREATE OR REPLACE FUNCTION app_private.idempotency_store(
                p_scope text,
                p_key text,
                p_request_hash text,
                p_response_status smallint,
                p_response_body jsonb,
                p_ttl_hours integer DEFAULT 24
            )
            RETURNS jsonb
            LANGUAGE plpgsql
            SECURITY DEFINER
            SET search_path = pg_catalog, public, app_private, pg_temp
            AS $$
            DECLARE
                v_uid uuid := app_private.actor_id();
                v_scope text := btrim(COALESCE(p_scope, ''));
                v_key text := btrim(COALESCE(p_key, ''));
                v_hash text := lower(btrim(COALESCE(p_request_hash, '')));
                v_ttl integer := GREATEST(1, LEAST(COALESCE(p_ttl_hours, 24), 168));
                v_now timestamptz := timezone('utc', now());
                v_existing app_private.api_idempotency_keys%ROWTYPE;
            BEGIN
                IF v_uid IS NULL OR NOT app_private.is_account_active(v_uid) THEN
                    RAISE EXCEPTION 'UNAUTHORIZED: active authenticated account required.';
                END IF;

                IF char_length(v_scope) < 3 OR char_length(v_scope) > 160
                   OR char_length(v_key) < 8 OR char_length(v_key) > 128
                   OR char_length(v_hash) <> 64 THEN
                    RAISE EXCEPTION 'VALIDATION_ERROR: invalid idempotency parameters.';
                END IF;

                SELECT *
                INTO v_existing
                FROM app_private.api_idempotency_keys
                WHERE actor_id = v_uid
                  AND scope = v_scope
                  AND idempotency_key = v_key
                FOR UPDATE;

                IF FOUND THEN
                    IF v_existing.expires_at > v_now THEN
                        IF v_existing.request_hash <> v_hash THEN
                            RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT: Idempotency key already used with a different request payload.';
                        END IF;

                        RETURN jsonb_build_object(
                            'replayed', true,
                            'request_hash', v_existing.request_hash,
                            'response_status', v_existing.response_status,
                            'response_body', v_existing.response_body
                        );
                    END IF;

                    UPDATE app_private.api_idempotency_keys
                    SET request_hash = v_hash,
                        response_status = p_response_status,
                        response_body = p_response_body,
                        created_at = v_now,
                        expires_at = v_now + make_interval(hours => v_ttl)
                    WHERE actor_id = v_uid
                      AND scope = v_scope
                      AND idempotency_key = v_key;
                ELSE
                    INSERT INTO app_private.api_idempotency_keys (
                        actor_id, scope, idempotency_key, request_hash,
                        response_status, response_body, created_at, expires_at
                    ) VALUES (
                        v_uid, v_scope, v_key, v_hash,
                        p_response_status, p_response_body, v_now,
                        v_now + make_interval(hours => v_ttl)
                    );
                END IF;

                RETURN jsonb_build_object(
                    'replayed', false,
                    'request_hash', v_hash,
                    'response_status', p_response_status,
                    'response_body', p_response_body
                );
            END;
            $$;

            REVOKE ALL ON FUNCTION
                app_private.record_file_inventory(text, text, jsonb),
                app_private.delete_file_inventory(text, text),
                app_private.storage_list_orphan_candidates(text, integer, integer),
                app_private.storage_delete_orphan_inventory(text, text),
                app_private.idempotency_lookup(text, text),
                app_private.idempotency_store(text, text, text, smallint, jsonb, integer)
            FROM PUBLIC;

            -- 3. Narrow RLS-enforced table & RPC grants for `dalilak_member` (`dalilak_app`).
            --    CRITICAL INVARIANTS:
            --    - NO DELETE on `service_requests`
            --    - NO UPDATE or DELETE on `payment_receipts` (all reviews via `review_payment_receipt_atomic`)
            --    - NO INSERT/UPDATE/DELETE on `request_status_history` or `payment_receipt_audit_logs`
            --    - ZERO new grants to `dalilak_guest` / `dalilak_reader`
            GRANT INSERT, UPDATE ON TABLE public.service_requests TO dalilak_member;
            GRANT SELECT ON TABLE public.request_status_history TO dalilak_member;
            GRANT SELECT, INSERT ON TABLE public.payment_receipts TO dalilak_member;
            GRANT SELECT ON TABLE public.payment_receipt_audit_logs TO dalilak_member;
            GRANT SELECT ON TABLE public.request_chat_read_states, public.request_messages TO dalilak_member;

            GRANT EXECUTE ON FUNCTION
                public.propose_request_financial_agreement(uuid, text, numeric, text, numeric, text, boolean, integer),
                public.approve_request_financial_agreement(uuid, integer),
                public.review_payment_receipt_atomic(uuid, text, text, text),
                public.start_service_request_execution(uuid),
                public.compute_request_payment_gate(uuid),
                public.get_request_counterpart_profile(uuid),
                public.get_order_chat_unread_counts(uuid[]),
                public.is_active_request_chat_participant(uuid),
                public.is_open_order_chat_status(text),
                app_private.record_file_inventory(text, text, jsonb),
                app_private.delete_file_inventory(text, text),
                app_private.idempotency_lookup(text, text),
                app_private.idempotency_store(text, text, text, smallint, jsonb, integer)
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
