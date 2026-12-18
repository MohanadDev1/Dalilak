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
            throw new RuntimeException('R02 OTP helper migration requires isolated PostgreSQL database dalilak_local or dalilak_test.');
        }

        DB::unprepared(<<<'SQL'
            -- public.email_otp_challenges has RLS enabled with 0 public policies so raw table
            -- access is denied to non-owner roles (`dalilak_auth` has NOBYPASSRLS).
            -- Route all OTP challenge lifecycle operations through tightly scoped, audited
            -- SECURITY DEFINER helpers in app_private granted exclusively to dalilak_auth.
            REVOKE ALL ON TABLE public.email_otp_challenges FROM dalilak_auth;

            CREATE OR REPLACE FUNCTION app_private.otp_get_recent_challenges(
                p_email text,
                p_since timestamptz,
                p_limit integer DEFAULT 10
            ) RETURNS TABLE (
                id uuid,
                created_at timestamptz,
                purpose text
            )
                LANGUAGE sql STABLE SECURITY DEFINER
                SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
                AS $_$
                SELECT c.id, c.created_at, c.purpose
                FROM public.email_otp_challenges c
                WHERE c.email = lower(btrim(COALESCE(p_email, '')))
                  AND c.created_at >= p_since
                ORDER BY c.created_at DESC
                LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 10), 25));
            $_$;

            CREATE OR REPLACE FUNCTION app_private.otp_replace_and_insert_challenge(
                p_id uuid,
                p_email text,
                p_purpose text,
                p_code_hash text,
                p_salt text,
                p_max_attempts smallint,
                p_expires_at timestamptz,
                p_created_at timestamptz
            ) RETURNS uuid
                LANGUAGE plpgsql SECURITY DEFINER
                SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
                AS $_$
            DECLARE
                v_email text := lower(btrim(COALESCE(p_email, '')));
                v_purpose text := lower(btrim(COALESCE(p_purpose, '')));
                v_id uuid := COALESCE(p_id, gen_random_uuid());
                v_now timestamptz := COALESCE(p_created_at, timezone('utc', now()));
            BEGIN
                IF v_email = '' OR position('@' IN v_email) < 2 THEN
                    RAISE EXCEPTION 'Invalid email address for OTP challenge.' USING ERRCODE = '22023';
                END IF;
                IF v_purpose NOT IN ('signup', 'recovery') THEN
                    RAISE EXCEPTION 'Invalid OTP purpose.' USING ERRCODE = '22023';
                END IF;
                IF p_code_hash IS NULL OR length(p_code_hash) < 32 OR p_salt IS NULL OR length(p_salt) < 16 THEN
                    RAISE EXCEPTION 'Invalid OTP hash payload.' USING ERRCODE = '22023';
                END IF;

                UPDATE public.email_otp_challenges
                SET consumed_at = v_now
                WHERE email = v_email
                  AND purpose = v_purpose
                  AND consumed_at IS NULL;

                INSERT INTO public.email_otp_challenges (
                    id,
                    email,
                    purpose,
                    code_hash,
                    salt,
                    attempts,
                    max_attempts,
                    expires_at,
                    consumed_at,
                    created_at
                )
                VALUES (
                    v_id,
                    v_email,
                    v_purpose,
                    p_code_hash,
                    p_salt,
                    0,
                    GREATEST(1, LEAST(COALESCE(p_max_attempts, 5), 10)),
                    p_expires_at,
                    NULL,
                    v_now
                );

                RETURN v_id;
            END;
            $_$;

            CREATE OR REPLACE FUNCTION app_private.otp_delete_challenge(p_challenge_id uuid) RETURNS boolean
                LANGUAGE plpgsql SECURITY DEFINER
                SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
                AS $_$
            DECLARE
                v_deleted integer := 0;
            BEGIN
                IF p_challenge_id IS NULL THEN
                    RETURN false;
                END IF;

                DELETE FROM public.email_otp_challenges
                WHERE id = p_challenge_id;

                GET DIAGNOSTICS v_deleted = ROW_COUNT;
                RETURN v_deleted > 0;
            END;
            $_$;

            CREATE OR REPLACE FUNCTION app_private.otp_get_latest_challenge(
                p_email text,
                p_purpose text
            ) RETURNS TABLE (
                id uuid,
                salt text,
                attempts smallint,
                max_attempts smallint,
                consumed_at timestamptz,
                expires_at timestamptz
            )
                LANGUAGE sql STABLE SECURITY DEFINER
                SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
                AS $_$
                SELECT c.id, c.salt, c.attempts, c.max_attempts, c.consumed_at, c.expires_at
                FROM public.email_otp_challenges c
                WHERE c.email = lower(btrim(COALESCE(p_email, '')))
                  AND c.purpose = lower(btrim(COALESCE(p_purpose, '')))
                ORDER BY c.created_at DESC
                LIMIT 1;
            $_$;

            -- Strictly scoped cleanup helper for synthetic local/CI test addresses only.
            CREATE OR REPLACE FUNCTION app_private.otp_cleanup_test_email(p_email text) RETURNS integer
                LANGUAGE plpgsql SECURITY DEFINER
                SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
                AS $_$
            DECLARE
                v_email text := lower(btrim(COALESCE(p_email, '')));
                v_deleted integer := 0;
            BEGIN
                IF v_email NOT LIKE '%@example.invalid' THEN
                    RAISE EXCEPTION 'otp_cleanup_test_email only accepts synthetic @example.invalid addresses.' USING ERRCODE = '42501';
                END IF;

                DELETE FROM public.email_otp_challenges
                WHERE email = v_email;

                GET DIAGNOSTICS v_deleted = ROW_COUNT;
                RETURN v_deleted;
            END;
            $_$;

            REVOKE EXECUTE ON FUNCTION app_private.otp_get_recent_challenges(text, timestamptz, integer) FROM PUBLIC;
            REVOKE EXECUTE ON FUNCTION app_private.otp_replace_and_insert_challenge(uuid, text, text, text, text, smallint, timestamptz, timestamptz) FROM PUBLIC;
            REVOKE EXECUTE ON FUNCTION app_private.otp_delete_challenge(uuid) FROM PUBLIC;
            REVOKE EXECUTE ON FUNCTION app_private.otp_get_latest_challenge(text, text) FROM PUBLIC;
            REVOKE EXECUTE ON FUNCTION app_private.otp_cleanup_test_email(text) FROM PUBLIC;

            GRANT EXECUTE ON FUNCTION
                app_private.otp_get_recent_challenges(text, timestamptz, integer),
                app_private.otp_replace_and_insert_challenge(uuid, text, text, text, text, smallint, timestamptz, timestamptz),
                app_private.otp_delete_challenge(uuid),
                app_private.otp_get_latest_challenge(text, text),
                app_private.otp_cleanup_test_email(text)
            TO dalilak_auth;
            SQL);
    }

    public function down(): void
    {
        throw new LogicException('Forward-only migration. Restore a snapshot into an empty database.');
    }
};
