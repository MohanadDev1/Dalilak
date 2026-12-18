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
            throw new RuntimeException('R02 migration requires isolated PostgreSQL database dalilak_local or dalilak_test.');
        }

        // Verify constrained server roles exist and are strictly least-privileged (non-superuser, NOBYPASSRLS, not dalilak_owner)
        $validRoles = (int) DB::scalar(<<<'SQL'
            SELECT count(*)
            FROM pg_roles
            WHERE rolname IN ('dalilak_auth', 'dalilak_app')
              AND rolcanlogin
              AND NOT rolsuper
              AND NOT rolcreatedb
              AND NOT rolcreaterole
              AND NOT rolbypassrls
              AND NOT pg_has_role(rolname, 'dalilak_owner', 'MEMBER')
            SQL);

        if ($validRoles !== 2) {
            throw new RuntimeException('Prepare constrained login roles dalilak_auth and dalilak_app (bootstrap-r02-roles.psql) before migrating R02.');
        }

        $appInMember = (bool) DB::scalar("SELECT pg_has_role('dalilak_app', 'dalilak_member', 'MEMBER')");
        $authInMember = (bool) DB::scalar("SELECT pg_has_role('dalilak_auth', 'dalilak_member', 'MEMBER')");
        if (! $appInMember || $authInMember) {
            throw new RuntimeException('dalilak_app must inherit dalilak_member and dalilak_auth must remain strictly isolated from dalilak_member.');
        }

        DB::unprepared(<<<'SQL'
            -- 1. Single-use signed callback exchange tokens stored strictly inside app_private
            CREATE TABLE IF NOT EXISTS app_private.auth_callback_tokens (
                id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
                user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
                purpose text NOT NULL CHECK (purpose IN ('signup', 'recovery', 'magiclink', 'email_change')),
                token_hash text NOT NULL UNIQUE,
                expires_at timestamptz NOT NULL,
                consumed_at timestamptz,
                created_at timestamptz NOT NULL DEFAULT timezone('utc', now())
            );
            CREATE INDEX IF NOT EXISTS idx_auth_callback_tokens_user_purpose
                ON app_private.auth_callback_tokens (user_id, purpose, created_at DESC);
            REVOKE ALL ON TABLE app_private.auth_callback_tokens FROM PUBLIC;

            -- 2. Harden public.is_active_admin() so a deactivated explicit admin_roles row
            --    NEVER falls back to legacy public.profiles.role = 'admin'.
            CREATE OR REPLACE FUNCTION public.is_active_admin() RETURNS boolean
                LANGUAGE plpgsql STABLE SECURITY DEFINER
                SET search_path TO 'pg_catalog', 'public', 'pg_temp'
                AS $_$
            DECLARE
                v_uid uuid := app_private.actor_id();
                v_profile_role public.platform_role;
                v_is_active boolean := false;
                v_has_any_explicit boolean := false;
                v_has_active_explicit boolean := false;
            BEGIN
                IF v_uid IS NULL THEN
                    RETURN false;
                END IF;

                SELECT
                    p.role,
                    (p.is_active = true AND p.account_status = 'active')
                INTO v_profile_role, v_is_active
                FROM public.profiles p
                WHERE p.id = v_uid;

                IF NOT COALESCE(v_is_active, false) THEN
                    RETURN false;
                END IF;

                SELECT EXISTS (
                    SELECT 1 FROM public.admin_roles ar WHERE ar.user_id = v_uid
                ) INTO v_has_any_explicit;

                IF COALESCE(v_has_any_explicit, false) THEN
                    SELECT EXISTS (
                        SELECT 1 FROM public.admin_roles ar
                        WHERE ar.user_id = v_uid AND ar.is_active = true
                    ) INTO v_has_active_explicit;

                    RETURN COALESCE(v_has_active_explicit, false);
                END IF;

                RETURN (v_profile_role = 'admin');
            END;
            $_$;

            -- 3. Audited SECURITY DEFINER registration helper: atomically creates public.users
            --    and public.profiles in one transaction, synchronizes normalized email, records
            --    server-side consent versions, and forces role='user', is_active=true, account_status='active'.
            CREATE OR REPLACE FUNCTION app_private.auth_register_user_atomic(
                p_email text,
                p_password_hash text,
                p_full_name text,
                p_preferred_locale text DEFAULT 'ar',
                p_terms_version text DEFAULT '2026-12-v1',
                p_service_policy_version text DEFAULT '2026-12-v1'
            ) RETURNS uuid
                LANGUAGE plpgsql SECURITY DEFINER
                SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
                AS $_$
            DECLARE
                v_email text := lower(btrim(COALESCE(p_email, '')));
                v_name text := btrim(COALESCE(p_full_name, ''));
                v_locale text := CASE WHEN lower(btrim(COALESCE(p_preferred_locale, ''))) = 'en' THEN 'en' ELSE 'ar' END;
                v_now timestamptz := timezone('utc', now());
                v_user_id uuid := gen_random_uuid();
            BEGIN
                IF v_email = '' OR position('@' IN v_email) < 2 THEN
                    RAISE EXCEPTION 'Invalid email address.' USING ERRCODE = '22023';
                END IF;
                IF char_length(v_name) < 2 OR char_length(v_name) > 120 THEN
                    RAISE EXCEPTION 'Invalid full name length.' USING ERRCODE = '22023';
                END IF;
                IF p_password_hash IS NULL OR length(btrim(p_password_hash)) < 20 THEN
                    RAISE EXCEPTION 'Invalid password hash.' USING ERRCODE = '22023';
                END IF;
                IF p_terms_version IS NULL OR char_length(btrim(p_terms_version)) < 1
                   OR p_service_policy_version IS NULL OR char_length(btrim(p_service_policy_version)) < 1 THEN
                    RAISE EXCEPTION 'Terms consent versions are required.' USING ERRCODE = '22023';
                END IF;

                INSERT INTO public.users (id, email, email_verified_at, password, created_at, updated_at)
                VALUES (v_user_id, v_email, NULL, p_password_hash, v_now, v_now);

                INSERT INTO public.profiles (
                    id,
                    full_name,
                    email,
                    role,
                    preferred_locale,
                    is_active,
                    account_status,
                    terms_accepted_at,
                    terms_version,
                    service_policy_version,
                    created_at,
                    updated_at
                )
                VALUES (
                    v_user_id,
                    v_name,
                    v_email,
                    'user'::public.platform_role,
                    v_locale,
                    true,
                    'active',
                    v_now,
                    btrim(p_terms_version),
                    btrim(p_service_policy_version),
                    v_now,
                    v_now
                );

                RETURN v_user_id;
            END;
            $_$;

            -- 4. Audited read-only account state lookup for session validation, login fail-closed
            --    verification, and admin-role inspection (returns ALL admin_roles rows including
            --    inactive rows so deactivated-admin lockout never falls back to profiles.role).
            CREATE OR REPLACE FUNCTION app_private.auth_get_account_state(p_user_id uuid) RETURNS jsonb
                LANGUAGE plpgsql STABLE SECURITY DEFINER
                SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
                AS $_$
            DECLARE
                v_user jsonb;
                v_profile jsonb;
                v_provider jsonb;
                v_admin_roles jsonb;
            BEGIN
                IF p_user_id IS NULL THEN
                    RETURN NULL;
                END IF;

                SELECT jsonb_build_object(
                    'id', u.id,
                    'email', u.email,
                    'email_verified_at', u.email_verified_at,
                    'banned_until', u.banned_until,
                    'last_sign_in_at', u.last_sign_in_at,
                    'created_at', u.created_at
                )
                INTO v_user
                FROM public.users u
                WHERE u.id = p_user_id;

                IF v_user IS NULL THEN
                    RETURN NULL;
                END IF;

                SELECT jsonb_build_object(
                    'id', p.id,
                    'full_name', p.full_name,
                    'avatar_url', p.avatar_url,
                    'phone', p.phone,
                    'location_id', p.location_id,
                    'role', p.role::text,
                    'preferred_locale', p.preferred_locale,
                    'is_active', p.is_active,
                    'account_status', p.account_status,
                    'suspended_at', p.suspended_at,
                    'bio', p.bio,
                    'city', p.city,
                    'area', p.area,
                    'contact_email', p.contact_email,
                    'is_phone_visible', p.is_phone_visible,
                    'is_email_visible', p.is_email_visible,
                    'email', p.email,
                    'terms_accepted_at', p.terms_accepted_at,
                    'terms_version', p.terms_version,
                    'service_policy_version', p.service_policy_version,
                    'created_at', p.created_at,
                    'updated_at', p.updated_at
                )
                INTO v_profile
                FROM public.profiles p
                WHERE p.id = p_user_id;

                SELECT jsonb_build_object(
                    'id', pp.id,
                    'slug', pp.slug,
                    'display_name', pp.display_name,
                    'is_published', pp.is_published,
                    'is_available', pp.is_available,
                    'verification_status', pp.verification_status::text,
                    'identity_verification_status', pp.identity_verification_status
                )
                INTO v_provider
                FROM public.provider_profiles pp
                WHERE pp.user_id = p_user_id
                LIMIT 1;

                SELECT COALESCE(
                    jsonb_agg(
                        jsonb_build_object(
                            'id', ar.id,
                            'role', ar.role,
                            'permissions', ar.permissions,
                            'is_active', ar.is_active
                        )
                        ORDER BY ar.created_at ASC
                    ),
                    '[]'::jsonb
                )
                INTO v_admin_roles
                FROM public.admin_roles ar
                WHERE ar.user_id = p_user_id;

                RETURN jsonb_build_object(
                    'user', v_user,
                    'profile', v_profile,
                    'provider_profile', v_provider,
                    'admin_roles', v_admin_roles
                );
            END;
            $_$;

            -- 5. Audited shell-account rollback helper when signup OTP delivery fails.
            --    Strictly refuses to delete any confirmed user or user who has signed in.
            CREATE OR REPLACE FUNCTION app_private.auth_delete_unconfirmed_user(p_user_id uuid) RETURNS boolean
                LANGUAGE plpgsql SECURITY DEFINER
                SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
                AS $_$
            DECLARE
                v_deleted integer := 0;
            BEGIN
                IF p_user_id IS NULL THEN
                    RETURN false;
                END IF;

                DELETE FROM public.users u
                WHERE u.id = p_user_id
                  AND u.email_verified_at IS NULL
                  AND u.last_sign_in_at IS NULL;

                GET DIAGNOSTICS v_deleted = ROW_COUNT;
                RETURN v_deleted > 0;
            END;
            $_$;

            -- Ensure PUBLIC cannot execute any new or updated functions
            REVOKE EXECUTE ON FUNCTION public.is_active_admin() FROM PUBLIC;
            REVOKE EXECUTE ON FUNCTION app_private.auth_register_user_atomic(text, text, text, text, text, text) FROM PUBLIC;
            REVOKE EXECUTE ON FUNCTION app_private.auth_get_account_state(uuid) FROM PUBLIC;
            REVOKE EXECUTE ON FUNCTION app_private.auth_delete_unconfirmed_user(uuid) FROM PUBLIC;

            -- 6. Narrow least-privilege grants for dalilak_auth (identity, OTP, Sanctum tokens, callback tokens ONLY)
            GRANT USAGE ON SCHEMA public, app_private TO dalilak_auth;
            GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
                public.users,
                public.personal_access_tokens,
                public.email_otp_challenges,
                app_private.auth_callback_tokens
            TO dalilak_auth;
            GRANT USAGE, SELECT ON SEQUENCE public.personal_access_tokens_id_seq TO dalilak_auth;
            GRANT EXECUTE ON FUNCTION
                public.get_auth_user_for_otp(text),
                public.verify_or_increment_otp_attempt(uuid, text),
                public.revoke_user_auth_sessions(uuid),
                app_private.auth_register_user_atomic(text, text, text, text, text, text),
                app_private.auth_get_account_state(uuid),
                app_private.auth_delete_unconfirmed_user(uuid)
            TO dalilak_auth;

            -- 7. Narrow least-privilege RLS-enforced grants for dalilak_member (inherited by dalilak_app)
            GRANT USAGE ON SCHEMA public, app_private TO dalilak_member;
            GRANT SELECT, UPDATE ON TABLE public.profiles TO dalilak_member;
            GRANT SELECT ON TABLE
                public.locations,
                public.categories,
                public.subcategories,
                public.provider_profiles,
                public.admin_roles
            TO dalilak_member;
            GRANT EXECUTE ON FUNCTION
                app_private.actor_id(),
                app_private.actor_class(),
                app_private.is_account_active(uuid),
                public.is_account_active(uuid),
                public.is_active_admin(),
                public.is_moderator_or_admin(),
                public.has_admin_permission(text),
                public.can_read_admin_providers(),
                public.is_super_admin(),
                public.current_user_role()
            TO dalilak_member;
            SQL);
    }

    public function down(): void
    {
        throw new LogicException('Forward-only migration. Restore a snapshot into an empty database.');
    }
};
