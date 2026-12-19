<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;

/**
 * R08 Forward-Only Least-Privilege Admin RBAC & Console Grants (`F-050`..`F-065`).
 *
 * Security invariants strictly preserved:
 * - Zero changes to `dalilak_guest` / `dalilak_reader`.
 * - Preserves exact 41 RLS tables & 113 policies on `public`.
 * - Zero direct write privileges on `admin_roles`, `admin_audit_logs`,
 *   `admin_activity_logs`, `platform_setting_audit_logs`, `system_announcements`,
 *   `payment_receipts`, `reviews`, or `users` (every sensitive write flows
 *   exclusively through audited SECURITY DEFINER RPCs with granular RBAC checks).
 * - Zero grants on R09 AI functions (`get_daily_ai_spend_usd`, `get_recommendation_signals`).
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
            throw new RuntimeException('R08 migration requires isolated PostgreSQL database dalilak_local or dalilak_test.');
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
            throw new RuntimeException('Least-privilege roles dalilak_reader, dalilak_app, and dalilak_auth are required before running R08 migration.');
        }

        DB::unprepared(<<<'SQL'
            -- 1. Narrow RLS-enforced table privileges for `dalilak_member` (`dalilak_app`).
            --    - Read-only on immutable audit/log/role/announcement tables (writes via RPC/triggers only).
            --    - INSERT/UPDATE ONLY (NO direct DELETE; deletes go via atomic audited RPCs) on
            --      `categories`, `subcategories`, `locations`, and `platform_settings` under strict RLS.
            GRANT SELECT ON TABLE
                public.admin_roles,
                public.admin_activity_logs,
                public.admin_audit_logs,
                public.platform_setting_audit_logs,
                public.system_announcements,
                public.platform_settings
            TO dalilak_member;

            GRANT INSERT, UPDATE ON TABLE
                public.categories,
                public.subcategories,
                public.locations,
                public.platform_settings
            TO dalilak_member;

            -- 2. Audited EXECUTE grants for all 48 R08 administrative RPCs (+ auto-cancel policy readers)
            --    strictly to `dalilak_member` ONLY (NEVER `dalilak_guest` or `PUBLIC`).
            --    Every function below enforces `app_private.actor_id()` + granular RBAC checks internally.
            GRANT EXECUTE ON FUNCTION
                public.get_admin_platform_stats(),
                public.can_manage_platform_settings(),
                public.admin_get_schema_health(),
                public.get_request_auto_cancel_days(),
                public.is_request_auto_cancel_enabled(),
                public.admin_list_users(text, text, text, integer, integer, text, text, text, text),
                public.admin_get_user_detail(uuid, integer, integer),
                public.admin_set_user_account_status(uuid, text, text),
                public.admin_list_admin_roles(),
                public.admin_search_promotable_users(text, integer),
                public.admin_assign_admin_role(uuid, text, text[], text),
                public.admin_update_admin_role(uuid, text, text[], text),
                public.admin_set_admin_role_status(uuid, boolean, text),
                public.admin_delete_category(uuid, uuid, uuid),
                public.admin_reassign_category_services(uuid, uuid, uuid),
                public.admin_swap_category_order(uuid, uuid),
                public.admin_delete_subcategory(uuid, uuid, boolean),
                public.admin_list_locations(text, text, text, integer, integer),
                public.admin_delete_location(uuid, uuid),
                public.admin_swap_location_order(uuid, uuid),
                public.admin_list_providers(text, text, text, text, uuid, text, boolean, integer, integer),
                public.admin_list_pending_qualifications(integer, integer),
                public.admin_get_provider_detail(uuid),
                public.admin_review_provider_verification(uuid, text, text, text),
                public.admin_review_qualification(uuid, text, text),
                public.admin_set_provider_publication_status(uuid, boolean, text),
                public.admin_set_provider_service_restriction(uuid, boolean, boolean, text),
                public.admin_list_services(text, text, uuid, uuid, text, text, uuid, integer, integer),
                public.admin_get_service_detail(uuid),
                public.admin_deactivate_service(uuid, text),
                public.admin_reactivate_service(uuid, text),
                public.admin_recategorize_service(uuid, uuid, uuid, text),
                public.admin_delete_service(uuid, text),
                public.admin_list_service_requests(text, text, text, uuid, uuid, timestamp with time zone, timestamp with time zone, integer, integer),
                public.admin_get_request_detail(uuid),
                public.admin_force_cancel_service_request(uuid, text),
                public.admin_list_dispute_cases(text, text, text, boolean, integer, integer),
                public.admin_get_dispute_case_detail(uuid),
                public.admin_list_safety_reports(text, text, text, integer, integer),
                public.admin_list_trust_ledger(text, text, integer, integer),
                public.admin_update_trust_enforcement_policy(integer, integer, integer, jsonb),
                public.admin_list_reviews(text, integer, text, uuid, uuid, integer, integer),
                public.admin_hide_review(uuid, text),
                public.admin_unhide_review(uuid, text),
                public.admin_delete_review(uuid, text),
                public.admin_list_system_announcements(integer, integer),
                public.admin_send_system_announcement(text, text, text, text, text, uuid, text),
                public.admin_list_activity_logs(uuid, text, text, timestamp with time zone, timestamp with time zone, text, integer, integer),
                public.admin_preview_expired_pending_requests(integer),
                public.admin_execute_auto_cancel_expired_requests(integer)
            TO dalilak_member;
            SQL);
    }

    public function down(): void
    {
        throw new LogicException('Forward-only migration. Restore a snapshot into an empty database.');
    }
};
