<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

/**
 * Deterministic isolated synthetic fixtures for R07 PHPUnit & E2E verification (`dalilak_test` ONLY).
 *
 * Strictly uses `@example.invalid` addresses and deterministic `00000000-0000-4007-*` UUIDs.
 * Seeds ZERO published providers or services so R03 catalog assertion counts remain completely untouched.
 *
 * Includes:
 * 1. Explicit opt-in WP05/WP06 RBAC admin fixtures (`generic_admin`, `disputes_resolver_1/2`,
 *    `reports_manager`, `trust_manager`, `trust_approver_1/2`).
 * 2. Time-aged deterministic scheduler fixtures (`T-JOB-01`, `T-JOB-02`, `T-JOB-03`):
 *    - `EXPIRED_PENDING_REQUEST_ID` (35 days old -> auto-cancelled by 03:00 UTC job)
 *    - `OVERDUE_STAGE_REQUEST_ID` (stage_deadline_at 4h in the past -> overdue marked & notified by 06:00 UTC job)
 *    - `RETENTION_EXPIRED_REQUEST_ID` (completed + hold + resolved dispute with retention_release_at 2h past
 *      + ephemeral chat message + payment receipt + dispute evidence -> hold lifted & chat-only purged by 06:00 UTC job)
 *    - `EXPIRED_RESTRICTION_USER` (expired progressive_engine restriction -> lifted by 07:00 UTC job)
 *    - `MANUAL_SUSPENDED_USER` (manual account suspension + manual_admin restriction -> strictly preserved by 07:00 UTC job)
 */
final class R07SyntheticFixtureSeeder extends Seeder
{
    public const PASSWORD = 'R07FixturePass123';

    public const AGED_PROVIDER_USER_ID = '00000000-0000-4007-8100-000000000001';

    public const AGED_PROVIDER_PROFILE_ID = '00000000-0000-4007-8100-000000000002';

    public const AGED_SERVICE_ID = '00000000-0000-4007-8100-000000000003';

    public const AGED_CUSTOMER_1_ID = '00000000-0000-4007-8100-000000000011';

    public const AGED_CUSTOMER_2_ID = '00000000-0000-4007-8100-000000000012';

    public const AGED_CUSTOMER_3_ID = '00000000-0000-4007-8100-000000000013';

    public const AGED_CUSTOMER_4_ID = '00000000-0000-4007-8100-000000000014';

    public const EXPIRED_PENDING_REQUEST_ID = '00000000-0000-4007-9000-000000000001';

    public const OVERDUE_STAGE_REQUEST_ID = '00000000-0000-4007-9000-000000000002';

    public const UPCOMING_REMINDER_REQUEST_ID = '00000000-0000-4007-9000-000000000008';

    public const RETENTION_EXPIRED_REQUEST_ID = '00000000-0000-4007-9000-000000000003';

    public const RETENTION_EXPIRED_DISPUTE_ID = '00000000-0000-4007-9000-000000000004';

    public const RETENTION_EXPIRED_RECEIPT_ID = '00000000-0000-4007-9000-000000000005';

    public const RETENTION_EXPIRED_EVIDENCE_ID = '00000000-0000-4007-9000-000000000006';

    public const EXPIRED_RESTRICTION_USER_ID = '00000000-0000-4007-8100-000000000021';

    public const EXPIRED_RESTRICTION_ID = '00000000-0000-4007-9000-000000000021';

    public const MANUAL_SUSPENDED_USER_ID = '00000000-0000-4007-8100-000000000022';

    public const MANUAL_RESTRICTION_ID = '00000000-0000-4007-9000-000000000022';

    public const USERS = [
        'generic_admin' => [
            'id' => '00000000-0000-4007-8000-000000000001',
            'email' => 'r07-generic-admin@example.invalid',
            'full_name' => 'R07 Generic Admin Without Sensitive Opt-In',
            'role' => 'admin',
            'admin_role' => 'admin',
            'permissions' => ['all', '*', 'requests:manage'],
        ],
        'disputes_resolver_1' => [
            'id' => '00000000-0000-4007-8000-000000000002',
            'email' => 'r07-disputes-resolver-1@example.invalid',
            'full_name' => 'R07 Disputes Resolver One',
            'role' => 'admin',
            'admin_role' => 'admin',
            'permissions' => ['disputes:read', 'disputes:manage', 'disputes:resolve', 'requests:read'],
        ],
        'disputes_resolver_2' => [
            'id' => '00000000-0000-4007-8000-000000000003',
            'email' => 'r07-disputes-resolver-2@example.invalid',
            'full_name' => 'R07 Disputes Appeal Reviewer Two',
            'role' => 'admin',
            'admin_role' => 'admin',
            'permissions' => ['disputes:read', 'disputes:manage', 'disputes:resolve'],
        ],
        'reports_manager' => [
            'id' => '00000000-0000-4007-8000-000000000004',
            'email' => 'r07-reports-manager@example.invalid',
            'full_name' => 'R07 Safety Reports Manager',
            'role' => 'admin',
            'admin_role' => 'support_admin',
            'permissions' => ['reports:read', 'reports:manage'],
        ],
        'trust_manager' => [
            'id' => '00000000-0000-4007-8000-000000000005',
            'email' => 'r07-trust-manager@example.invalid',
            'full_name' => 'R07 Trust Manager Without Approve',
            'role' => 'admin',
            'admin_role' => 'support_admin',
            'permissions' => ['trust:read', 'trust:manage'],
        ],
        'trust_approver_1' => [
            'id' => '00000000-0000-4007-8000-000000000006',
            'email' => 'r07-trust-approver-1@example.invalid',
            'full_name' => 'R07 Trust Approver One',
            'role' => 'admin',
            'admin_role' => 'admin',
            'permissions' => ['trust:read', 'trust:manage', 'trust:approve'],
        ],
        'trust_approver_2' => [
            'id' => '00000000-0000-4007-8000-000000000007',
            'email' => 'r07-trust-approver-2@example.invalid',
            'full_name' => 'R07 Trust Approver Two',
            'role' => 'admin',
            'admin_role' => 'admin',
            'permissions' => ['trust:read', 'trust:manage', 'trust:approve'],
        ],
    ];

    public function run(): void
    {
        self::seed();
    }

    public static function seed(?string $connection = null): void
    {
        $connName = $connection ?? config('database.default');
        $db = DB::connection($connName);

        if (
            ! app()->environment('local', 'testing')
            || $db->getDriverName() !== 'pgsql'
            || $db->getDatabaseName() !== 'dalilak_test'
        ) {
            throw new RuntimeException('R07SyntheticFixtureSeeder may only run on isolated dalilak_test.');
        }

        $now = now()->utc();
        $nowIso = $now->toISOString();
        $passwordHash = Hash::make(self::PASSWORD);

        $db->transaction(function () use ($db, $now, $nowIso, $passwordHash): void {
            // 1. Seed R07 RBAC admin fixtures
            foreach (self::USERS as $u) {
                self::upsertUserProfile($db, $u['id'], $u['email'], $u['full_name'], $u['role'], true, 'active', $passwordHash, $nowIso);
                $permsLiteral = '{'.implode(',', $u['permissions']).'}';
                $db->statement(
                    'INSERT INTO public.admin_roles (user_id, role, permissions, is_active, created_at, updated_at)
                     VALUES (?::uuid, ?, ?::text[], true, ?::timestamptz, ?::timestamptz)
                     ON CONFLICT (user_id) DO UPDATE
                     SET role = EXCLUDED.role,
                         permissions = EXCLUDED.permissions,
                         is_active = true,
                         updated_at = EXCLUDED.updated_at',
                    [$u['id'], $u['admin_role'], $permsLiteral, $nowIso, $nowIso],
                );
            }

            // 2. Seed unpublished synthetic provider + unpublished service for aged scheduler orders (0 public catalog impact!)
            self::upsertUserProfile($db, self::AGED_PROVIDER_USER_ID, 'r07-aged-provider@example.invalid', 'R07 Aged Scheduler Provider', 'user', true, 'active', $passwordHash, $nowIso);
            self::upsertUserProfile($db, self::AGED_CUSTOMER_1_ID, 'r07-aged-cust-1@example.invalid', 'R07 Aged Customer 1', 'user', true, 'active', $passwordHash, $nowIso);
            self::upsertUserProfile($db, self::AGED_CUSTOMER_2_ID, 'r07-aged-cust-2@example.invalid', 'R07 Aged Customer 2', 'user', true, 'active', $passwordHash, $nowIso);
            self::upsertUserProfile($db, self::AGED_CUSTOMER_3_ID, 'r07-aged-cust-3@example.invalid', 'R07 Aged Customer 3', 'user', true, 'active', $passwordHash, $nowIso);
            self::upsertUserProfile($db, self::AGED_CUSTOMER_4_ID, 'r07-aged-cust-4@example.invalid', 'R07 Aged Customer 4', 'user', true, 'active', $passwordHash, $nowIso);
            self::upsertUserProfile($db, self::EXPIRED_RESTRICTION_USER_ID, 'r07-expired-restrict@example.invalid', 'R07 Expired Restriction User', 'user', true, 'active', $passwordHash, $nowIso);
            self::upsertUserProfile($db, self::MANUAL_SUSPENDED_USER_ID, 'r07-manual-suspended@example.invalid', 'R07 Manually Suspended User', 'user', false, 'suspended', $passwordHash, $nowIso);

            $categoryId = (string) $db->scalar('SELECT id FROM public.categories WHERE is_active = true ORDER BY sort_order ASC LIMIT 1');

            $db->statement(
                "INSERT INTO public.provider_profiles (
                    id, user_id, slug, display_name, headline_ar, bio_ar, primary_category_id,
                    city, area, delivery_preference, is_available, is_published,
                    identity_verification_status, provider_terms_accepted_at, provider_terms_version,
                    created_at, updated_at
                 ) VALUES (
                    ?::uuid, ?::uuid, 'r07-aged-scheduler-provider', 'R07 Aged Scheduler Provider',
                    'مقدم خدمة اختبار مجدول', 'حساب اختبار معزول وغير منشور لمهام الجدولة R07.', ?::uuid,
                    'صنعاء', 'حدة', 'remote', false, false,
                    'approved', ?::timestamptz, '2026-12-v1', ?::timestamptz, ?::timestamptz
                 )
                 ON CONFLICT (id) DO NOTHING",
                [self::AGED_PROVIDER_PROFILE_ID, self::AGED_PROVIDER_USER_ID, $categoryId, $nowIso, $nowIso, $nowIso],
            );

            $db->statement(
                "INSERT INTO public.provider_payment_methods (
                    id, provider_id, method_type, provider_name, beneficiary_name,
                    account_identifier, currency_code, is_active, created_at, updated_at
                 ) VALUES (
                    '00000000-0000-4007-8100-000000000009'::uuid, ?::uuid, 'kuraimi',
                    'بنك الكريمي الإسلامي', 'R07 Aged Scheduler Provider',
                    '3012998877', 'YER', true, ?::timestamptz, ?::timestamptz
                 )
                 ON CONFLICT (id) DO NOTHING",
                [self::AGED_PROVIDER_PROFILE_ID, $nowIso, $nowIso],
            );

            $db->statement(
                "INSERT INTO public.services (
                    id, provider_id, category_id, slug, title_ar, title_en, description_ar,
                    pricing_model, price_amount, currency_code, delivery_type, status, is_active,
                    created_at, updated_at
                 ) VALUES (
                    ?::uuid, ?::uuid, ?::uuid, 'r07-aged-scheduler-service',
                    'خدمة اختبار مجدول R07', 'R07 Aged Scheduler Service',
                    'خدمة اختبار معزولة وغير منشورة للتحقق من مهام الجدولة R07.',
                    'fixed', 10000, 'YER', 'remote', 'inactive', false,
                    ?::timestamptz, ?::timestamptz
                 )
                 ON CONFLICT (id) DO NOTHING",
                [self::AGED_SERVICE_ID, self::AGED_PROVIDER_PROFILE_ID, $categoryId, $nowIso, $nowIso],
            );

            // 3A. Aged expired pending request (35 days old -> T-JOB-01)
            $existsExpired = (bool) $db->scalar('SELECT EXISTS (SELECT 1 FROM public.service_requests WHERE id = ?::uuid)', [self::EXPIRED_PENDING_REQUEST_ID]);
            if (! $existsExpired) {
                $daysAgo35 = $now->copy()->subDays(35)->toISOString();
                $db->statement(
                    "INSERT INTO public.service_requests (
                        id, customer_id, provider_id, service_id, description, delivery_type, location,
                        status, created_at, updated_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid,
                        'R07 aged pending request (35 days old) for T-JOB-01 auto-cancellation.',
                        'remote', NULL, 'pending', ?::timestamptz, ?::timestamptz
                     )",
                    [self::EXPIRED_PENDING_REQUEST_ID, self::AGED_CUSTOMER_1_ID, self::AGED_PROVIDER_PROFILE_ID, self::AGED_SERVICE_ID, $daysAgo35, $daysAgo35],
                );
            }

            // 3B. Aged overdue stage deadline request (pending -> accepted, stage_deadline_at 4h ago -> T-JOB-02)
            $existsOverdue = (bool) $db->scalar('SELECT EXISTS (SELECT 1 FROM public.service_requests WHERE id = ?::uuid)', [self::OVERDUE_STAGE_REQUEST_ID]);
            if (! $existsOverdue) {
                $hoursAgo4 = $now->copy()->subHours(4)->toISOString();
                $hoursAgo52 = $now->copy()->subHours(52)->toISOString();
                $db->statement(
                    "INSERT INTO public.service_requests (
                        id, customer_id, provider_id, service_id, description, delivery_type, location,
                        status, created_at, updated_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid,
                        'R07 aged accepted request with overdue stage deadline for T-JOB-02.',
                        'remote', NULL, 'pending', ?::timestamptz, ?::timestamptz
                     )",
                    [self::OVERDUE_STAGE_REQUEST_ID, self::AGED_CUSTOMER_2_ID, self::AGED_PROVIDER_PROFILE_ID, self::AGED_SERVICE_ID, $hoursAgo52, $hoursAgo52],
                );
                $db->statement("SELECT set_config('app.wp04_rpc_context', 'process_deadlines', true)");
                $db->statement(
                    "UPDATE public.service_requests
                     SET status = 'accepted'
                     WHERE id = ?::uuid",
                    [self::OVERDUE_STAGE_REQUEST_ID],
                );
                $db->statement(
                    "UPDATE public.service_requests
                     SET current_stage_type = 'customer_payment',
                         stage_started_at = ?::timestamptz,
                         stage_deadline_at = ?::timestamptz,
                         original_stage_deadline_at = ?::timestamptz,
                         deadline_paused_at = NULL,
                         deadline_overdue_at = NULL
                     WHERE id = ?::uuid",
                    [$hoursAgo52, $hoursAgo4, $hoursAgo4, self::OVERDUE_STAGE_REQUEST_ID],
                );
            }

            // 3B-2. Pending request whose stage deadline is 6h in the future (inside <=24h daily reminder window)
            $existsUpcoming = (bool) $db->scalar('SELECT EXISTS (SELECT 1 FROM public.service_requests WHERE id = ?::uuid)', [self::UPCOMING_REMINDER_REQUEST_ID]);
            if (! $existsUpcoming) {
                $hoursAgo66 = $now->copy()->subHours(66)->toISOString();
                $hoursAhead6 = $now->copy()->addHours(6)->toISOString();
                $db->statement(
                    "INSERT INTO public.service_requests (
                        id, customer_id, provider_id, service_id, description, delivery_type, location,
                        status, created_at, updated_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid,
                        'R07 upcoming stage deadline request within 24h reminder window for T-JOB-02.',
                        'remote', NULL, 'pending', ?::timestamptz, ?::timestamptz
                     )",
                    [self::UPCOMING_REMINDER_REQUEST_ID, self::AGED_CUSTOMER_4_ID, self::AGED_PROVIDER_PROFILE_ID, self::AGED_SERVICE_ID, $hoursAgo66, $hoursAgo66],
                );
                $db->statement("SELECT set_config('app.wp04_rpc_context', 'process_deadlines', true)");
                $db->statement(
                    "UPDATE public.service_requests
                     SET current_stage_type = 'provider_response',
                         stage_started_at = ?::timestamptz,
                         stage_deadline_at = ?::timestamptz,
                         original_stage_deadline_at = ?::timestamptz,
                         deadline_paused_at = NULL,
                         deadline_overdue_at = NULL
                     WHERE id = ?::uuid",
                    [$hoursAgo66, $hoursAhead6, $hoursAhead6, self::UPCOMING_REMINDER_REQUEST_ID],
                );
            }

            // 3C. Closed completed order with expired `retention_release_at` (2h past) + ephemeral chat + payment receipt + dispute evidence (`T-JOB-02` retention release)
            $existsRetention = (bool) $db->scalar('SELECT EXISTS (SELECT 1 FROM public.service_requests WHERE id = ?::uuid)', [self::RETENTION_EXPIRED_REQUEST_ID]);
            if (! $existsRetention) {
                $daysAgo12 = $now->copy()->subDays(12)->toISOString();
                $hoursAgo2 = $now->copy()->subHours(2)->toISOString();
                $db->statement(
                    "INSERT INTO public.service_requests (
                        id, customer_id, provider_id, service_id, description, delivery_type, location,
                        status, created_at, updated_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid,
                        'R07 closed completed order with expired retention_release_at for lawful ephemeral chat-only purge.',
                        'remote', NULL, 'pending', ?::timestamptz, ?::timestamptz
                     )",
                    [self::RETENTION_EXPIRED_REQUEST_ID, self::AGED_CUSTOMER_3_ID, self::AGED_PROVIDER_PROFILE_ID, self::AGED_SERVICE_ID, $daysAgo12, $daysAgo12],
                );

                // Send ephemeral chat message while order is still open (MUST be purged once retention_release_at expires!)
                $db->statement("SELECT set_config('app.wp02_rpc_context', 'send_message', true)");
                $db->statement(
                    "INSERT INTO public.request_messages (request_id, sender_id, body, created_at)
                     VALUES (?::uuid, ?::uuid, 'Ephemeral chat message held until retention_release_at expires.', ?::timestamptz)",
                    [self::RETENTION_EXPIRED_REQUEST_ID, self::AGED_CUSTOMER_3_ID, $daysAgo12],
                );

                // Transition lawfully: pending -> accepted -> in_progress -> delivered -> completed (with hold active so chat survives completion!)
                $db->statement(
                    "UPDATE public.service_requests
                     SET status = 'accepted',
                         agreed_amount = 10000,
                         agreed_currency = 'YER',
                         payment_timing = 'upfront_full',
                         upfront_required_amount = 10000,
                         agreement_status = 'approved',
                         agreement_version = 1,
                         agreement_proposed_by = ?::uuid,
                         agreement_proposed_at = ?::timestamptz,
                         agreement_approved_by = ?::uuid,
                         agreement_approved_at = ?::timestamptz
                     WHERE id = ?::uuid",
                    [self::AGED_PROVIDER_USER_ID, $daysAgo12, self::AGED_CUSTOMER_3_ID, $daysAgo12, self::RETENTION_EXPIRED_REQUEST_ID],
                );

                // Preserved payment receipt (starts pending_review -> confirmed lawfully; MUST survive retention chat purge!)
                $receiptPath = self::RETENTION_EXPIRED_REQUEST_ID.'/'.self::AGED_CUSTOMER_3_ID.'/r07-retention-receipt.pdf';
                $db->statement(
                    "INSERT INTO public.payment_receipts (
                        id, request_id, customer_id, provider_id, uploaded_by, agreement_version,
                        transferred_amount, currency_code, transfer_channel_name, transfer_reference,
                        transfer_date, sender_name, receipt_storage_path, receipt_file_name,
                        receipt_mime_type, receipt_file_size, status, created_at, updated_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::uuid, 1,
                        10000, 'YER', 'بنك الكريمي', 'R07-RET-REC-001',
                        CURRENT_DATE - 12, 'R07 Aged Customer 3', ?, 'r07-retention-receipt.pdf',
                        'application/pdf', 64, 'pending_review', ?::timestamptz, ?::timestamptz
                     )",
                    [self::RETENTION_EXPIRED_RECEIPT_ID, self::RETENTION_EXPIRED_REQUEST_ID, self::AGED_CUSTOMER_3_ID, self::AGED_PROVIDER_PROFILE_ID, self::AGED_CUSTOMER_3_ID, $receiptPath, $daysAgo12, $daysAgo12],
                );
                $db->statement(
                    "UPDATE public.payment_receipts
                     SET status = 'confirmed', reviewed_by = ?::uuid, reviewed_at = ?::timestamptz
                     WHERE id = ?::uuid",
                    [self::AGED_PROVIDER_USER_ID, $daysAgo12, self::RETENTION_EXPIRED_RECEIPT_ID],
                );

                $db->statement("SELECT set_config('app.wp03_rpc_context', 'open_dispute', true)");
                $db->statement("UPDATE public.service_requests SET evidence_preservation_hold = true WHERE id = ?::uuid", [self::RETENTION_EXPIRED_REQUEST_ID]);
                $db->statement("UPDATE public.service_requests SET status = 'in_progress' WHERE id = ?::uuid", [self::RETENTION_EXPIRED_REQUEST_ID]);
                $deliveryId = '00000000-0000-4007-9000-000000000007';
                $db->statement("SELECT set_config('app.wp01_rpc_context', 'submit_delivery', true)");
                $db->statement(
                    "INSERT INTO public.request_deliveries (
                        id, request_id, provider_id, submitted_by, version_number, delivery_mode,
                        summary, external_links, review_status, created_at, updated_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid, 1, 'external_links',
                        'Historical delivery for R07 retention hold release fixture.',
                        '[{\"label\":\"Archive\",\"url\":\"https://example.org/r07-ret\"}]'::jsonb,
                        'pending_review', ?::timestamptz, ?::timestamptz
                     )",
                    [$deliveryId, self::RETENTION_EXPIRED_REQUEST_ID, self::AGED_PROVIDER_PROFILE_ID, self::AGED_PROVIDER_USER_ID, $daysAgo12, $daysAgo12],
                );
                $db->statement("UPDATE public.service_requests SET status = 'delivered', current_delivery_id = ?::uuid WHERE id = ?::uuid", [$deliveryId, self::RETENTION_EXPIRED_REQUEST_ID]);
                $db->statement("SELECT set_config('app.wp01_rpc_context', 'confirm_delivery', true)");
                $db->statement("UPDATE public.request_deliveries SET review_status = 'accepted', reviewed_by = ?::uuid, reviewed_at = ?::timestamptz WHERE id = ?::uuid", [self::AGED_CUSTOMER_3_ID, $daysAgo12, $deliveryId]);
                $db->statement(
                    "UPDATE public.service_requests
                     SET status = 'completed', completed_at = ?::timestamptz, completed_by = ?::uuid, has_active_dispute = false, evidence_preservation_hold = true
                     WHERE id = ?::uuid",
                    [$daysAgo12, self::AGED_CUSTOMER_3_ID, self::RETENTION_EXPIRED_REQUEST_ID],
                );

                // Resolved dispute whose retention_release_at is 2 hours in the past
                $db->statement(
                    "INSERT INTO public.request_disputes (
                        id, request_id, opened_by, opened_by_role, reason_category, summary, status,
                        preserve_evidence_hold, resolution_outcome, resolution_note, participant_visible_reason,
                        resolved_by, resolved_at, appeal_eligible_until, retention_release_at, created_at, updated_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, 'customer', 'delivery_quality',
                        'Historical resolved dispute whose chat retention window has expired.',
                        'resolved_completed', true, 'dismiss_dispute',
                        'Historical resolved case note for retention release verification.',
                        'تم إغلاق النزاع وتحديد مهلة الاحتفاظ النظامية.',
                        ?::uuid, ?::timestamptz, ?::timestamptz, ?::timestamptz, ?::timestamptz, ?::timestamptz
                     )",
                    [
                        self::RETENTION_EXPIRED_DISPUTE_ID,
                        self::RETENTION_EXPIRED_REQUEST_ID,
                        self::AGED_CUSTOMER_3_ID,
                        self::USERS['disputes_resolver_1']['id'],
                        $daysAgo12,
                        $hoursAgo2,
                        $hoursAgo2,
                        $daysAgo12,
                        $daysAgo12,
                    ],
                );

                // Preserved dispute evidence (MUST survive retention chat purge!)
                $evidencePath = self::RETENTION_EXPIRED_DISPUTE_ID.'/'.self::AGED_CUSTOMER_3_ID.'/r07-retention-evidence.pdf';
                Storage::disk('local')->put("dispute-evidence/{$evidencePath}", "%PDF-1.7\n%%EOF\n");
                $db->statement(
                    "INSERT INTO public.dispute_case_evidence (
                        id, dispute_id, request_id, uploaded_by, uploader_role,
                        storage_path, file_name, mime_type, file_size, description, visibility, created_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid, 'customer',
                        ?, 'r07-retention-evidence.pdf', 'application/pdf', 15,
                        'Permanent dispute evidence that MUST survive ephemeral chat purge.',
                        'participants_and_admins', ?::timestamptz
                     )",
                    [self::RETENTION_EXPIRED_EVIDENCE_ID, self::RETENTION_EXPIRED_DISPUTE_ID, self::RETENTION_EXPIRED_REQUEST_ID, self::AGED_CUSTOMER_3_ID, $evidencePath, $daysAgo12],
                );
            }

            // 3D. Aged expired progressive_engine restriction vs manual_admin restriction (`T-JOB-03`)
            $existsExpRestrict = (bool) $db->scalar('SELECT EXISTS (SELECT 1 FROM public.user_trust_restrictions WHERE id = ?::uuid)', [self::EXPIRED_RESTRICTION_ID]);
            if (! $existsExpRestrict) {
                $daysAgo8 = $now->copy()->subDays(8)->toISOString();
                $hoursAgo2 = $now->copy()->subHours(2)->toISOString();
                $db->statement(
                    "INSERT INTO public.user_trust_restrictions (
                        id, user_id, restriction_type, role_scope, source, source_points_snapshot,
                        reason_visible, is_active, starts_at, expires_at, created_at
                     ) VALUES (
                        ?::uuid, ?::uuid, 'restrict_new_requests', 'customer', 'progressive_engine', 25,
                        'Temporary restriction whose expiry timestamp has elapsed.',
                        true, ?::timestamptz, ?::timestamptz, ?::timestamptz
                     )",
                    [self::EXPIRED_RESTRICTION_ID, self::EXPIRED_RESTRICTION_USER_ID, $daysAgo8, $hoursAgo2, $daysAgo8],
                );
            }

            $existsManualRestrict = (bool) $db->scalar('SELECT EXISTS (SELECT 1 FROM public.user_trust_restrictions WHERE id = ?::uuid)', [self::MANUAL_RESTRICTION_ID]);
            if (! $existsManualRestrict) {
                $daysAgo10 = $now->copy()->subDays(10)->toISOString();
                $db->statement(
                    "INSERT INTO public.user_trust_restrictions (
                        id, user_id, restriction_type, role_scope, source, source_points_snapshot,
                        reason_visible, internal_reason, is_active, starts_at, expires_at, created_at
                     ) VALUES (
                        ?::uuid, ?::uuid, 'elevated_review_hold', 'both', 'manual_admin', 0,
                        'Manual administrative hold that scheduled jobs MUST never lift.',
                        'Manual security hold fixture for T-JOB-03.',
                        true, ?::timestamptz, NULL, ?::timestamptz
                     )",
                    [self::MANUAL_RESTRICTION_ID, self::MANUAL_SUSPENDED_USER_ID, $daysAgo10, $daysAgo10],
                );
            }
        });
    }

    private static function upsertUserProfile(
        \Illuminate\Database\ConnectionInterface $db,
        string $id,
        string $email,
        string $fullName,
        string $role,
        bool $isActive,
        string $accountStatus,
        string $passwordHash,
        string $nowIso,
    ): void {
        $db->table('users')->upsert([
            'id' => $id,
            'email' => $email,
            'email_verified_at' => $nowIso,
            'password' => $passwordHash,
            'banned_until' => $isActive ? null : '2099-01-01T00:00:00Z',
            'created_at' => $nowIso,
            'updated_at' => $nowIso,
        ], ['id'], ['email', 'email_verified_at', 'password', 'banned_until', 'updated_at']);

        $db->table('profiles')->upsert([
            'id' => $id,
            'full_name' => $fullName,
            'email' => $email,
            'role' => $role,
            'preferred_locale' => 'ar',
            'is_active' => $isActive,
            'account_status' => $accountStatus,
            'city' => 'صنعاء',
            'area' => 'حدة',
            'terms_accepted_at' => $nowIso,
            'terms_version' => '2026-12-v1',
            'service_policy_version' => '2026-12-v1',
            'created_at' => $nowIso,
            'updated_at' => $nowIso,
        ], ['id'], ['full_name', 'email', 'role', 'is_active', 'account_status', 'updated_at']);
    }
}
