<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

/**
 * Deterministic isolated synthetic fixtures for R08 Admin Console & RBAC (`dalilak_test` ONLY).
 *
 * Strictly uses `@example.invalid` addresses and deterministic `00000000-0000-4008-*` UUIDs.
 * Seeds ZERO published providers or services so R03 catalog assertion counts remain untouched.
 */
final class R08SyntheticFixtureSeeder extends Seeder
{
    public const PASSWORD = 'R08FixturePass123';

    public const PROVIDER_USER_ID = '00000000-0000-4008-8100-000000000001';

    public const PROVIDER_PROFILE_ID = '00000000-0000-4008-8100-000000000002';

    public const PROVIDER_PAYMENT_METHOD_ID = '00000000-0000-4008-8100-000000000003';

    public const PROVIDER_QUALIFICATION_ID = '00000000-0000-4008-8100-000000000004';

    public const SERVICE_ID = '00000000-0000-4008-8100-000000000005';

    public const DELETABLE_SERVICE_ID = '00000000-0000-4008-8100-000000000006';

    public const CUSTOMER_USER_ID = '00000000-0000-4008-8100-000000000011';

    public const FORMULA_USER_ID = '00000000-0000-4008-8100-000000000012';

    public const PROMOTABLE_USER_ID = '00000000-0000-4008-8100-000000000013';

    public const REQUEST_ID = '00000000-0000-4008-9000-000000000001';

    public const COMPLETED_REQUEST_ID = '00000000-0000-4008-9000-000000000002';

    public const PAYMENT_RECEIPT_ID = '00000000-0000-4008-9000-000000000003';

    public const REVIEW_ID = '00000000-0000-4008-9000-000000000004';

    public const PRIVATE_CHAT_SECRET_MARKER = 'R08_STRICTLY_PRIVATE_CHAT_BODY_NEVER_EXPOSE_TO_ADMIN';

    public const FULL_ACCOUNT_IDENTIFIER = '9988776655443322';

    public const USERS = [
        'super_admin_1' => [
            'id' => '00000000-0000-4008-8000-000000000001',
            'email' => 'r08-super-admin-1@example.invalid',
            'full_name' => 'R08 Super Administrator One',
            'role' => 'admin',
            'is_active' => true,
            'account_status' => 'active',
            'admin_role' => 'super_admin',
            'admin_active' => true,
            'permissions' => [],
        ],
        'standard_admin' => [
            'id' => '00000000-0000-4008-8000-000000000002',
            'email' => 'r08-standard-admin@example.invalid',
            'full_name' => 'R08 Standard Admin No Sensitive Opt-In',
            'role' => 'admin',
            'is_active' => true,
            'account_status' => 'active',
            'admin_role' => 'admin',
            'admin_active' => true,
            'permissions' => [],
        ],
        'support_users_only' => [
            'id' => '00000000-0000-4008-8000-000000000003',
            'email' => 'r08-support-users@example.invalid',
            'full_name' => 'R08 Support Users Only',
            'role' => 'admin',
            'is_active' => true,
            'account_status' => 'active',
            'admin_role' => 'support_admin',
            'admin_active' => true,
            'permissions' => ['users:read', 'users:manage'],
        ],
        'support_catalog_only' => [
            'id' => '00000000-0000-4008-8000-000000000004',
            'email' => 'r08-support-catalog@example.invalid',
            'full_name' => 'R08 Support Catalog Only',
            'role' => 'admin',
            'is_active' => true,
            'account_status' => 'active',
            'admin_role' => 'support_admin',
            'admin_active' => true,
            'permissions' => ['categories:read', 'categories:manage', 'locations:manage'],
        ],
        'support_readonly' => [
            'id' => '00000000-0000-4008-8000-000000000005',
            'email' => 'r08-support-readonly@example.invalid',
            'full_name' => 'R08 Support Readonly',
            'role' => 'admin',
            'is_active' => true,
            'account_status' => 'active',
            'admin_role' => 'support_admin',
            'admin_active' => true,
            'permissions' => ['users:read', 'audit:read', 'settings:read', 'payments:read', 'reviews:read', 'requests:read', 'providers:read', 'services:read', 'announcements:read'],
        ],
        'revoked_admin' => [
            'id' => '00000000-0000-4008-8000-000000000006',
            'email' => 'r08-revoked-admin@example.invalid',
            'full_name' => 'R08 Revoked Admin Legacy Trap',
            'role' => 'admin',
            'is_active' => true,
            'account_status' => 'active',
            'admin_role' => 'admin',
            'admin_active' => false,
            'permissions' => ['all'],
        ],
        'suspended_admin' => [
            'id' => '00000000-0000-4008-8000-000000000007',
            'email' => 'r08-suspended-admin@example.invalid',
            'full_name' => 'R08 Suspended Super Admin',
            'role' => 'admin',
            'is_active' => false,
            'account_status' => 'suspended',
            'admin_role' => 'super_admin',
            'admin_active' => true,
            'permissions' => [],
        ],
        'regular_user' => [
            'id' => '00000000-0000-4008-8000-000000000008',
            'email' => 'r08-regular-user@example.invalid',
            'full_name' => 'R08 Regular Member',
            'role' => 'user',
            'is_active' => true,
            'account_status' => 'active',
            'admin_role' => null,
            'admin_active' => false,
            'permissions' => [],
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
            throw new RuntimeException('R08SyntheticFixtureSeeder may only run on isolated dalilak_test.');
        }

        $now = now()->utc();
        $nowIso = $now->toISOString();
        $passwordHash = Hash::make(self::PASSWORD);

        $db->transaction(function () use ($db, $now, $nowIso, $passwordHash): void {
            // 1. Seed role matrix users
            foreach (self::USERS as $u) {
                self::upsertUserProfile(
                    $db,
                    $u['id'],
                    $u['email'],
                    $u['full_name'],
                    $u['role'],
                    $u['is_active'],
                    $u['account_status'],
                    $passwordHash,
                    $nowIso,
                );
                if ($u['admin_role'] !== null) {
                    $permsLiteral = '{'.implode(',', $u['permissions']).'}';
                    $db->statement(
                        'INSERT INTO public.admin_roles (user_id, role, permissions, is_active, created_at, updated_at)
                         VALUES (?::uuid, ?, ?::text[], ?, ?::timestamptz, ?::timestamptz)
                         ON CONFLICT (user_id) DO UPDATE
                         SET role = EXCLUDED.role,
                             permissions = EXCLUDED.permissions,
                             is_active = EXCLUDED.is_active,
                             updated_at = EXCLUDED.updated_at',
                        [$u['id'], $u['admin_role'], $permsLiteral, $u['admin_active'], $nowIso, $nowIso],
                    );
                }
            }

            // 2. Seed additional test users (provider, customer, formula-injection user, promotable user)
            self::upsertUserProfile($db, self::PROVIDER_USER_ID, 'r08-provider@example.invalid', 'R08 Synthetic Provider', 'user', true, 'active', $passwordHash, $nowIso);
            self::upsertUserProfile($db, self::CUSTOMER_USER_ID, 'r08-customer@example.invalid', 'R08 Synthetic Customer', 'user', true, 'active', $passwordHash, $nowIso);
            self::upsertUserProfile($db, self::FORMULA_USER_ID, 'r08-formula@example.invalid', '=SUM(1,2) Formula User', 'user', true, 'active', $passwordHash, $nowIso);
            self::upsertUserProfile($db, self::PROMOTABLE_USER_ID, 'r08-promotable@example.invalid', 'R08 Promotable Candidate', 'user', true, 'active', $passwordHash, $nowIso);

            $categoryId = (string) $db->scalar('SELECT id FROM public.categories WHERE is_active = true ORDER BY sort_order ASC LIMIT 1');

            // 3. Unpublished provider profile (0 catalog pollution)
            $db->statement(
                "INSERT INTO public.provider_profiles (
                    id, user_id, slug, display_name, headline_ar, bio_ar, primary_category_id,
                    city, area, delivery_preference, is_available, is_published,
                    verification_status, identity_verification_status,
                    provider_terms_accepted_at, provider_terms_version, created_at, updated_at
                 ) VALUES (
                    ?::uuid, ?::uuid, 'r08-synthetic-provider', 'R08 Synthetic Provider',
                    'مقدم خدمة اختبار R08', 'حساب اختبار معزول وغير منشور لإدارة مقدمي الخدمات R08.', ?::uuid,
                    'صنعاء', 'حدة', 'remote', false, false,
                    'pending', 'approved',
                    ?::timestamptz, '2026-12-v1', ?::timestamptz, ?::timestamptz
                 )
                 ON CONFLICT (id) DO UPDATE
                 SET is_published = false,
                     verification_status = 'pending',
                     service_creation_restricted = false,
                     service_publication_restricted = false,
                     updated_at = EXCLUDED.updated_at",
                [self::PROVIDER_PROFILE_ID, self::PROVIDER_USER_ID, $categoryId, $nowIso, $nowIso, $nowIso],
            );

            $db->statement(
                "INSERT INTO public.provider_payment_methods (
                    id, provider_id, method_type, provider_name, beneficiary_name,
                    account_identifier, currency_code, is_active, created_at, updated_at
                 ) VALUES (
                    ?::uuid, ?::uuid, 'kuraimi', 'بنك الكريمي الإسلامي', 'R08 Synthetic Provider',
                    ?, 'YER', true, ?::timestamptz, ?::timestamptz
                 )
                 ON CONFLICT (id) DO NOTHING",
                [self::PROVIDER_PAYMENT_METHOD_ID, self::PROVIDER_PROFILE_ID, self::FULL_ACCOUNT_IDENTIFIER, $nowIso, $nowIso],
            );

            // Pending qualification with private synthetic PDF document
            $qualPath = self::PROVIDER_USER_ID.'/r08-qualification-certificate.pdf';
            Storage::disk('local')->put("provider-documents/{$qualPath}", "%PDF-1.7\n% R08 synthetic cert\n%%EOF\n");
            $db->statement(
                "INSERT INTO public.qualifications (
                    id, provider_id, title, institution_name, issue_year, credential_type,
                    document_storage_path, document_file_name,
                    verification_status, created_at, updated_at
                 ) VALUES (
                    ?::uuid, ?::uuid, 'شهادة اختبار R08', 'معهد اختبار معزول', 2025, 'certificate'::public.qualification_type,
                    ?, 'r08-qualification-certificate.pdf',
                    'pending', ?::timestamptz, ?::timestamptz
                 )
                 ON CONFLICT (id) DO UPDATE
                 SET verification_status = 'pending',
                     verified_at = NULL,
                     rejection_reason = NULL,
                     updated_at = EXCLUDED.updated_at",
                [self::PROVIDER_QUALIFICATION_ID, self::PROVIDER_PROFILE_ID, $qualPath, $nowIso, $nowIso],
            );

            // Two unpublished services (0 public catalog pollution)
            $db->statement(
                "INSERT INTO public.services (
                    id, provider_id, category_id, slug, title_ar, title_en, description_ar,
                    pricing_model, price_amount, currency_code, delivery_type, status, is_active,
                    created_at, updated_at
                 ) VALUES (
                    ?::uuid, ?::uuid, ?::uuid, 'r08-synthetic-service',
                    'خدمة اختبار إداري R08', 'R08 Synthetic Admin Service',
                    'خدمة اختبار معزولة وغير منشورة للتحقق من إشراف الخدمات R08.',
                    'fixed', 25000, 'YER', 'remote', 'inactive', false,
                    ?::timestamptz, ?::timestamptz
                 )
                 ON CONFLICT (id) DO NOTHING",
                [self::SERVICE_ID, self::PROVIDER_PROFILE_ID, $categoryId, $nowIso, $nowIso],
            );

            $db->statement(
                "INSERT INTO public.services (
                    id, provider_id, category_id, slug, title_ar, title_en, description_ar,
                    pricing_model, price_amount, currency_code, delivery_type, status, is_active,
                    created_at, updated_at
                 ) VALUES (
                    ?::uuid, ?::uuid, ?::uuid, 'r08-deletable-service',
                    'خدمة قابلة للحذف R08', 'R08 Deletable Service',
                    'خدمة اختبار بدون طلبات للتحقق من الحذف الإداري الموثّق R08.',
                    'fixed', 15000, 'YER', 'remote', 'inactive', false,
                    ?::timestamptz, ?::timestamptz
                 )
                 ON CONFLICT (id) DO NOTHING",
                [self::DELETABLE_SERVICE_ID, self::PROVIDER_PROFILE_ID, $categoryId, $nowIso, $nowIso],
            );

            // 4. Completed request with payment receipt + verified customer review (inserted FIRST so duplicate-active-request guard stays green!)
            $existsCompleted = (bool) $db->scalar('SELECT EXISTS (SELECT 1 FROM public.service_requests WHERE id = ?::uuid)', [self::COMPLETED_REQUEST_ID]);
            if (! $existsCompleted) {
                $daysAgo5 = $now->copy()->subDays(5)->toISOString();
                $db->statement(
                    "INSERT INTO public.service_requests (
                        id, customer_id, provider_id, service_id, description, delivery_type, location,
                        status, created_at, updated_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid,
                        'R08 completed order for read-only payment oversight & review moderation.',
                        'remote', NULL, 'pending', ?::timestamptz, ?::timestamptz
                     )",
                    [self::COMPLETED_REQUEST_ID, self::CUSTOMER_USER_ID, self::PROVIDER_PROFILE_ID, self::SERVICE_ID, $daysAgo5, $daysAgo5],
                );
                $db->statement(
                    "UPDATE public.service_requests
                     SET status = 'accepted',
                         agreed_amount = 25000,
                         agreed_currency = 'YER',
                         payment_timing = 'upfront_full',
                         upfront_required_amount = 25000,
                         agreement_status = 'approved',
                         agreement_version = 1,
                         agreement_proposed_by = ?::uuid,
                         agreement_proposed_at = ?::timestamptz,
                         agreement_approved_by = ?::uuid,
                         agreement_approved_at = ?::timestamptz
                     WHERE id = ?::uuid",
                    [self::PROVIDER_USER_ID, $daysAgo5, self::CUSTOMER_USER_ID, $daysAgo5, self::COMPLETED_REQUEST_ID],
                );
                $receiptPath = self::COMPLETED_REQUEST_ID.'/'.self::CUSTOMER_USER_ID.'/r08-secret-receipt.pdf';
                $db->statement(
                    "INSERT INTO public.payment_receipts (
                        id, request_id, customer_id, provider_id, uploaded_by, agreement_version,
                        transferred_amount, currency_code, transfer_channel_name, transfer_reference,
                        transfer_date, sender_name, receipt_storage_path, receipt_file_name,
                        receipt_mime_type, receipt_file_size, status, created_at, updated_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::uuid, 1,
                        25000, 'YER', 'بنك الكريمي الإسلامي', 'R08-PAY-REF-001',
                        CURRENT_DATE - 5, 'R08 Synthetic Customer', ?, 'r08-secret-receipt.pdf',
                        'application/pdf', 128, 'pending_review', ?::timestamptz, ?::timestamptz
                     )",
                    [self::PAYMENT_RECEIPT_ID, self::COMPLETED_REQUEST_ID, self::CUSTOMER_USER_ID, self::PROVIDER_PROFILE_ID, self::CUSTOMER_USER_ID, $receiptPath, $daysAgo5, $daysAgo5],
                );
                $db->statement(
                    "UPDATE public.payment_receipts
                     SET status = 'confirmed', reviewed_by = ?::uuid, reviewed_at = ?::timestamptz
                     WHERE id = ?::uuid",
                    [self::PROVIDER_USER_ID, $daysAgo5, self::PAYMENT_RECEIPT_ID],
                );
                $db->statement("UPDATE public.service_requests SET status = 'in_progress' WHERE id = ?::uuid", [self::COMPLETED_REQUEST_ID]);
                $deliveryId = '00000000-0000-4008-9000-000000000005';
                $db->statement("SELECT set_config('app.wp01_rpc_context', 'submit_delivery', true)");
                $db->statement(
                    "INSERT INTO public.request_deliveries (
                        id, request_id, provider_id, submitted_by, version_number, delivery_mode,
                        summary, external_links, review_status, created_at, updated_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid, 1, 'external_links',
                        'R08 completed delivery.',
                        '[{\"label\":\"Deliverable\",\"url\":\"https://example.org/r08-del\"}]'::jsonb,
                        'pending_review', ?::timestamptz, ?::timestamptz
                     )",
                    [$deliveryId, self::COMPLETED_REQUEST_ID, self::PROVIDER_PROFILE_ID, self::PROVIDER_USER_ID, $daysAgo5, $daysAgo5],
                );
                $db->statement("UPDATE public.service_requests SET status = 'delivered', current_delivery_id = ?::uuid WHERE id = ?::uuid", [$deliveryId, self::COMPLETED_REQUEST_ID]);
                $db->statement("SELECT set_config('app.wp01_rpc_context', 'confirm_delivery', true)");
                $db->statement("UPDATE public.request_deliveries SET review_status = 'accepted', reviewed_by = ?::uuid, reviewed_at = ?::timestamptz WHERE id = ?::uuid", [self::CUSTOMER_USER_ID, $daysAgo5, $deliveryId]);
                $db->statement(
                    "UPDATE public.service_requests
                     SET status = 'completed', completed_at = ?::timestamptz, completed_by = ?::uuid
                     WHERE id = ?::uuid",
                    [$daysAgo5, self::CUSTOMER_USER_ID, self::COMPLETED_REQUEST_ID],
                );
                $db->statement(
                    "INSERT INTO public.reviews (
                        id, service_request_id, provider_id, customer_id, rating, comment, is_visible, created_at, updated_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid, 5,
                        'تقييم عميل موثّق لاختبار الإشراف الإداري R08.',
                        true, ?::timestamptz, ?::timestamptz
                     )
                     ON CONFLICT (id) DO NOTHING",
                    [self::REVIEW_ID, self::COMPLETED_REQUEST_ID, self::PROVIDER_PROFILE_ID, self::CUSTOMER_USER_ID, $daysAgo5, $daysAgo5],
                );
            }

            // 5. Open service request WITH a private chat message (admin MUST NEVER see chat!)
            $existsReq = (bool) $db->scalar('SELECT EXISTS (SELECT 1 FROM public.service_requests WHERE id = ?::uuid)', [self::REQUEST_ID]);
            if (! $existsReq) {
                $db->statement(
                    "INSERT INTO public.service_requests (
                        id, customer_id, provider_id, service_id, description, delivery_type, location,
                        status, created_at, updated_at
                     ) VALUES (
                        ?::uuid, ?::uuid, ?::uuid, ?::uuid,
                        'R08 synthetic open request for admin oversight and force-cancel tests.',
                        'remote', NULL, 'pending', ?::timestamptz, ?::timestamptz
                     )",
                    [self::REQUEST_ID, self::CUSTOMER_USER_ID, self::PROVIDER_PROFILE_ID, self::SERVICE_ID, $nowIso, $nowIso],
                );
                $db->statement("SELECT set_config('app.wp02_rpc_context', 'send_message', true)");
                $db->statement(
                    'INSERT INTO public.request_messages (request_id, sender_id, body, created_at)
                     VALUES (?::uuid, ?::uuid, ?, ?::timestamptz)',
                    [self::REQUEST_ID, self::CUSTOMER_USER_ID, self::PRIVATE_CHAT_SECRET_MARKER, $nowIso],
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
