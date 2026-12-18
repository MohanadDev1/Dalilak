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
            throw new RuntimeException('R03 migration requires isolated PostgreSQL database dalilak_local or dalilak_test.');
        }

        // Verify constrained roles exist and remain strictly least-privileged
        $validRoles = (int) DB::scalar(<<<'SQL'
            SELECT count(*)
            FROM pg_roles
            WHERE rolname IN ('dalilak_reader', 'dalilak_app')
              AND rolcanlogin
              AND NOT rolsuper
              AND NOT rolcreatedb
              AND NOT rolcreaterole
              AND NOT rolbypassrls
              AND NOT pg_has_role(rolname, 'dalilak_owner', 'MEMBER')
            SQL);

        if ($validRoles !== 2) {
            throw new RuntimeException('Least-privilege roles dalilak_reader and dalilak_app are required before running R03 migration.');
        }

        DB::unprepared(<<<'SQL'
            -- 1. Narrow read-only public catalog & search grants for dalilak_guest (inherited by dalilak_reader).
            --    Every underlying table enforces strict TO dalilak_guest RLS policies (published + active only;
            --    platform_settings restricted strictly to key='operations_policy'; reviews restricted to is_visible=true;
            --    public_profiles & public_qualifications views project sanitized public columns only).
            GRANT USAGE ON SCHEMA app_private TO dalilak_guest;

            GRANT SELECT ON TABLE
                public.provider_profiles,
                public.services,
                public.portfolio_items,
                public.reviews,
                public.platform_settings,
                public.public_profiles,
                public.public_qualifications
            TO dalilak_guest;

            -- Audited R03 public-read and pg_trgm search_marketplace functions ONLY (zero writes, zero private data):
            GRANT EXECUTE ON FUNCTION
                app_private.list_public_profiles(),
                app_private.list_public_qualifications(),
                public.get_public_provider_contact(uuid),
                public.get_public_provider_trust_metrics(uuid[]),
                public.search_marketplace(
                    text, text[], text[], text, text, text, text[], text[],
                    text, numeric, numeric, integer, numeric, text, integer, integer
                ),
                app_private.sanitize_search_array(text[], integer, integer),
                app_private.token_patterns(text[]),
                app_private.normalize_search_text(text),
                app_private.service_search_doc(text, text, text, text, text, text, text),
                app_private.provider_search_doc(text, text, text, text, text, text, text, text[], text, text),
                app_private.immutable_array_text(text[]),
                app_private.location_matches(text[], text[]),
                app_private.token_coverage(text[], text[]),
                app_private.escape_like(text)
            TO dalilak_guest;

            -- 2. Narrow RLS-enforced catalog preview & user-private favorites grants for dalilak_member
            --    (inherited by dalilak_app). provider_favorites RLS policies strictly bind user_id = actor_id()
            --    with NO admin read/write bypass (`T-SEC-15`).
            GRANT SELECT ON TABLE
                public.services,
                public.portfolio_items,
                public.reviews,
                public.qualifications,
                public.platform_settings,
                public.public_profiles,
                public.public_qualifications
            TO dalilak_member;

            GRANT SELECT, INSERT, DELETE ON TABLE public.provider_favorites TO dalilak_member;

            GRANT EXECUTE ON FUNCTION
                app_private.list_public_profiles(),
                app_private.list_public_qualifications(),
                app_private.has_customer_request_for_service(uuid, uuid),
                public.can_read_admin_services(),
                public.can_read_admin_reviews(),
                public.get_public_provider_contact(uuid),
                public.get_public_provider_trust_metrics(uuid[]),
                public.search_marketplace(
                    text, text[], text[], text, text, text, text[], text[],
                    text, numeric, numeric, integer, numeric, text, integer, integer
                ),
                app_private.sanitize_search_array(text[], integer, integer),
                app_private.token_patterns(text[]),
                app_private.normalize_search_text(text),
                app_private.service_search_doc(text, text, text, text, text, text, text),
                app_private.provider_search_doc(text, text, text, text, text, text, text, text[], text, text),
                app_private.immutable_array_text(text[]),
                app_private.location_matches(text[], text[]),
                app_private.token_coverage(text[], text[]),
                app_private.escape_like(text)
            TO dalilak_member;
            SQL);
    }

    public function down(): void
    {
        throw new LogicException('Forward-only migration. Restore a snapshot into an empty database.');
    }
};
