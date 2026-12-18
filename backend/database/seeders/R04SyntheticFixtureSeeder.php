<?php

namespace Database\Seeders;

use App\Support\ProviderStorageManager;
use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Storage;
use RuntimeException;

/**
 * Deterministic isolated synthetic fixtures for R04 PHPUnit verification (`dalilak_test` ONLY).
 *
 * Strictly uses `@example.invalid` addresses and deterministic `00000000-0000-4004-*` UUIDs.
 * Keeps all seeded provider profiles `is_published = false` and services `status = 'inactive'`
 * so R03 catalog assertion counts remain completely untouched.
 */
final class R04SyntheticFixtureSeeder extends Seeder
{
    public const PASSWORD = 'R04FixturePass123';

    public const USERS = [
        'generic_admin' => [
            'id' => '00000000-0000-4004-8000-000000000001',
            'email' => 'r04-generic-admin@example.invalid',
            'full_name' => 'R04 Generic Admin No KYC',
            'role' => 'admin',
        ],
        'kyc_reviewer_1' => [
            'id' => '00000000-0000-4004-8000-000000000002',
            'email' => 'r04-kyc-reviewer-1@example.invalid',
            'full_name' => 'R04 KYC Reviewer One',
            'role' => 'admin',
        ],
        'kyc_reviewer_2' => [
            'id' => '00000000-0000-4004-8000-000000000003',
            'email' => 'r04-kyc-reviewer-2@example.invalid',
            'full_name' => 'R04 KYC Reviewer Two',
            'role' => 'admin',
        ],
        'restricted_provider' => [
            'id' => '00000000-0000-4004-8000-000000000004',
            'email' => 'r04-restricted-provider@example.invalid',
            'full_name' => 'R04 Restricted Provider',
            'role' => 'user',
        ],
        'retention_expired_provider' => [
            'id' => '00000000-0000-4004-8000-000000000005',
            'email' => 'r04-retention-expired@example.invalid',
            'full_name' => 'R04 Retention Expired Provider',
            'role' => 'user',
        ],
        'retention_legalhold_provider' => [
            'id' => '00000000-0000-4004-8000-000000000006',
            'email' => 'r04-retention-legalhold@example.invalid',
            'full_name' => 'R04 Retention LegalHold Provider',
            'role' => 'user',
        ],
        'ordered_service_provider' => [
            'id' => '00000000-0000-4004-8000-000000000007',
            'email' => 'r04-ordered-service@example.invalid',
            'full_name' => 'R04 Ordered Service Provider',
            'role' => 'user',
        ],
    ];

    public const PROVIDERS = [
        'restricted' => '00000000-0000-4004-8100-000000000004',
        'retention_expired' => '00000000-0000-4004-8100-000000000005',
        'retention_legalhold' => '00000000-0000-4004-8100-000000000006',
        'ordered_service' => '00000000-0000-4004-8100-000000000007',
    ];

    public const SUBMISSIONS = [
        'retention_expired' => '00000000-0000-4004-8200-000000000005',
        'retention_legalhold' => '00000000-0000-4004-8200-000000000006',
    ];

    public const DOCUMENTS = [
        'retention_expired_front' => '00000000-0000-4004-8300-000000000005',
        'retention_legalhold_front' => '00000000-0000-4004-8300-000000000006',
    ];

    public const ORDERED_SERVICE_ID = '00000000-0000-4004-8400-000000000007';

    public const ORDERED_REQUEST_ID = '00000000-0000-4004-8500-000000000007';

    public static function retentionExpiredPath(): string
    {
        return self::USERS['retention_expired_provider']['id'].'/'.self::PROVIDERS['retention_expired'].'/00000000-0000-4004-8600-000000000005.png';
    }

    public static function retentionLegalHoldPath(): string
    {
        return self::USERS['retention_legalhold_provider']['id'].'/'.self::PROVIDERS['retention_legalhold'].'/00000000-0000-4004-8600-000000000006.png';
    }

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
            throw new RuntimeException('R04SyntheticFixtureSeeder may only run on isolated dalilak_test.');
        }

        $now = now()->utc()->toISOString();
        $expiredAt = now()->utc()->subDays(2)->toISOString();
        $passwordHash = Hash::make(self::PASSWORD);
        $techCategoryId = (string) $db->table('categories')->where('slug', 'technical-services')->value('id');
        if ($techCategoryId === '') {
            throw new RuntimeException('technical-services category must be seeded before R04SyntheticFixtureSeeder.');
        }

        $customerId = (string) $db->table('profiles')->where('email', 'r03-customer@example.invalid')->value('id');
        if ($customerId === '') {
            throw new RuntimeException('R03SyntheticCatalogSeeder must be seeded into dalilak_test before R04SyntheticFixtureSeeder.');
        }

        $syntheticPng = self::buildSyntheticPngBytes('expired-seed');
        $syntheticPngHold = self::buildSyntheticPngBytes('legalhold-seed');

        Storage::disk('local')->put(
            ProviderStorageManager::BUCKET_IDENTITY_DOCUMENTS.'/'.self::retentionExpiredPath(),
            $syntheticPng,
        );
        Storage::disk('local')->put(
            ProviderStorageManager::BUCKET_IDENTITY_DOCUMENTS.'/'.self::retentionLegalHoldPath(),
            $syntheticPngHold,
        );

        $db->transaction(function () use (
            $db,
            $now,
            $expiredAt,
            $passwordHash,
            $techCategoryId,
            $customerId,
            $syntheticPng,
            $syntheticPngHold,
        ): void {
            // 1. Users & Profiles
            foreach (self::USERS as $u) {
                $db->table('users')->upsert([
                    'id' => $u['id'],
                    'email' => $u['email'],
                    'email_verified_at' => $now,
                    'password' => $passwordHash,
                    'banned_until' => null,
                    'created_at' => $now,
                    'updated_at' => $now,
                ], ['id'], ['email', 'email_verified_at', 'password', 'banned_until', 'updated_at']);

                $db->table('profiles')->upsert([
                    'id' => $u['id'],
                    'full_name' => $u['full_name'],
                    'email' => $u['email'],
                    'role' => $u['role'],
                    'preferred_locale' => 'ar',
                    'is_active' => true,
                    'account_status' => 'active',
                    'city' => 'صنعاء',
                    'area' => 'حدة',
                    'terms_accepted_at' => $now,
                    'terms_version' => '2026-12-v1',
                    'service_policy_version' => '2026-12-v1',
                    'created_at' => $now,
                    'updated_at' => $now,
                ], ['id'], ['full_name', 'email', 'role', 'is_active', 'account_status', 'updated_at']);
            }

            // 2. Explicit RBAC admin_roles
            // generic_admin: active admin with `providers:read` ONLY (NO `identity:review`)
            $db->table('admin_roles')->upsert([
                'id' => '00000000-0000-4004-8700-000000000001',
                'user_id' => self::USERS['generic_admin']['id'],
                'role' => 'admin',
                'permissions' => '{providers:read}',
                'is_active' => true,
                'created_at' => $now,
                'updated_at' => $now,
            ], ['id'], ['role', 'permissions', 'is_active', 'updated_at']);

            // kyc_reviewer_1: explicit `identity:review` + `providers:read`
            $db->table('admin_roles')->upsert([
                'id' => '00000000-0000-4004-8700-000000000002',
                'user_id' => self::USERS['kyc_reviewer_1']['id'],
                'role' => 'support_admin',
                'permissions' => '{identity:review,providers:read}',
                'is_active' => true,
                'created_at' => $now,
                'updated_at' => $now,
            ], ['id'], ['role', 'permissions', 'is_active', 'updated_at']);

            // kyc_reviewer_2: explicit `identity:review`
            $db->table('admin_roles')->upsert([
                'id' => '00000000-0000-4004-8700-000000000003',
                'user_id' => self::USERS['kyc_reviewer_2']['id'],
                'role' => 'support_admin',
                'permissions' => '{identity:review}',
                'is_active' => true,
                'created_at' => $now,
                'updated_at' => $now,
            ], ['id'], ['role', 'permissions', 'is_active', 'updated_at']);

            // 3. Provider Profiles (all `is_published = false` so R03 catalog counts stay exact!)
            $providerSpecs = [
                [
                    'id' => self::PROVIDERS['restricted'],
                    'user_id' => self::USERS['restricted_provider']['id'],
                    'slug' => 'r04-restricted-provider',
                    'display_name' => 'R04 Restricted Provider',
                    'identity_status' => 'approved',
                    'creation_restricted' => true,
                    'pub_restricted' => true,
                    'restriction_reason' => 'Suspended service creation for compliance review',
                ],
                [
                    'id' => self::PROVIDERS['retention_expired'],
                    'user_id' => self::USERS['retention_expired_provider']['id'],
                    'slug' => 'r04-retention-expired',
                    'display_name' => 'R04 Retention Expired Provider',
                    'identity_status' => 'approved',
                    'creation_restricted' => false,
                    'pub_restricted' => false,
                    'restriction_reason' => null,
                ],
                [
                    'id' => self::PROVIDERS['retention_legalhold'],
                    'user_id' => self::USERS['retention_legalhold_provider']['id'],
                    'slug' => 'r04-retention-legalhold',
                    'display_name' => 'R04 Retention LegalHold Provider',
                    'identity_status' => 'approved',
                    'creation_restricted' => false,
                    'pub_restricted' => false,
                    'restriction_reason' => null,
                ],
                [
                    'id' => self::PROVIDERS['ordered_service'],
                    'user_id' => self::USERS['ordered_service_provider']['id'],
                    'slug' => 'r04-ordered-service-provider',
                    'display_name' => 'R04 Ordered Service Provider',
                    'identity_status' => 'approved',
                    'creation_restricted' => false,
                    'pub_restricted' => false,
                    'restriction_reason' => null,
                ],
            ];

            foreach ($providerSpecs as $ps) {
                $db->statement(
                    <<<'SQL'
                    INSERT INTO public.provider_profiles (
                        id, user_id, slug, display_name, headline_ar, headline_en,
                        bio_ar, bio_en, primary_category_id, primary_specialization,
                        skills, years_of_experience, city, area, delivery_preference,
                        identity_verification_status, identity_verified_at,
                        provider_terms_accepted_at, provider_terms_version,
                        service_creation_restricted, service_publication_restricted,
                        service_restriction_reason, service_restricted_at,
                        is_available, is_published, created_at, updated_at
                    ) VALUES (
                        ?, ?, ?, ?, 'مطور برمجيات معتمد للتجربة', 'Synthetic Certified Developer',
                        'خبرة عملية في تطوير تطبيقات الويب والنظم الحديثة بشكل كامل للتجربة المحلية.',
                        'Hands-on software engineering experience for isolated local testing.',
                        ?, 'تطوير برمجيات', ARRAY['Laravel', 'PostgreSQL'], 4, 'صنعاء', 'حدة', 'both'::public.provider_delivery_preference,
                        ?, ?, ?, '2026-12-v1',
                        ?, ?, ?, ?,
                        true, false, ?, ?
                    )
                    ON CONFLICT (id) DO UPDATE SET
                        identity_verification_status = EXCLUDED.identity_verification_status,
                        identity_verified_at = EXCLUDED.identity_verified_at,
                        provider_terms_accepted_at = EXCLUDED.provider_terms_accepted_at,
                        provider_terms_version = EXCLUDED.provider_terms_version,
                        service_creation_restricted = EXCLUDED.service_creation_restricted,
                        service_publication_restricted = EXCLUDED.service_publication_restricted,
                        service_restriction_reason = EXCLUDED.service_restriction_reason,
                        service_restricted_at = EXCLUDED.service_restricted_at,
                        is_published = false,
                        updated_at = EXCLUDED.updated_at
                    SQL,
                    [
                        $ps['id'],
                        $ps['user_id'],
                        $ps['slug'],
                        $ps['display_name'],
                        $techCategoryId,
                        $ps['identity_status'],
                        $now,
                        $now,
                        $ps['creation_restricted'],
                        $ps['pub_restricted'],
                        $ps['restriction_reason'],
                        $ps['creation_restricted'] ? $now : null,
                        $now,
                        $now,
                    ],
                );

                // Active valid Kuraimi payment method for each fixture provider
                $db->table('provider_payment_methods')->upsert([
                    'id' => substr($ps['id'], 0, 24).'9999'.substr($ps['id'], 28),
                    'provider_id' => $ps['id'],
                    'method_type' => 'kuraimi',
                    'provider_name' => 'بنك الكريمي',
                    'beneficiary_name' => $ps['display_name'],
                    'account_identifier' => '3012345678',
                    'currency_code' => 'YER',
                    'is_active' => true,
                    'created_at' => $now,
                    'updated_at' => $now,
                ], ['id'], ['is_active', 'updated_at']);
            }

            // 4. Retention-expired & Legal-hold KYC submissions + documents + file_inventory
            $retentionSpecs = [
                [
                    'sub_id' => self::SUBMISSIONS['retention_expired'],
                    'doc_id' => self::DOCUMENTS['retention_expired_front'],
                    'provider_id' => self::PROVIDERS['retention_expired'],
                    'user_id' => self::USERS['retention_expired_provider']['id'],
                    'path' => self::retentionExpiredPath(),
                    'bytes' => $syntheticPng,
                    'legal_hold' => false,
                    'legal_hold_reason' => null,
                ],
                [
                    'sub_id' => self::SUBMISSIONS['retention_legalhold'],
                    'doc_id' => self::DOCUMENTS['retention_legalhold_front'],
                    'provider_id' => self::PROVIDERS['retention_legalhold'],
                    'user_id' => self::USERS['retention_legalhold_provider']['id'],
                    'path' => self::retentionLegalHoldPath(),
                    'bytes' => $syntheticPngHold,
                    'legal_hold' => true,
                    'legal_hold_reason' => 'Dispute investigation hold',
                ],
            ];

            foreach ($retentionSpecs as $rs) {
                $sha = hash('sha256', $rs['bytes']);
                $db->statement(
                    <<<'SQL'
                    INSERT INTO app_private.file_inventory (bucket_id, name, metadata, owner_id, recorded_at)
                    VALUES ('provider-identity-documents', ?, ?::jsonb, ?, ?)
                    ON CONFLICT (bucket_id, name) DO UPDATE SET
                        metadata = EXCLUDED.metadata,
                        recorded_at = EXCLUDED.recorded_at
                    SQL,
                    [
                        $rs['path'],
                        json_encode(['size' => strlen($rs['bytes']), 'mimetype' => 'image/png'], JSON_THROW_ON_ERROR),
                        $rs['user_id'],
                        $now,
                    ],
                );

                $db->statement(
                    <<<'SQL'
                    INSERT INTO public.provider_identity_submissions (
                        id, provider_id, user_id, document_type, submission_version,
                        status, screening_status, review_queue, review_priority,
                        reviewer_id, decision, decision_at,
                        content_hash, provider_consent_accepted, provider_consent_at,
                        submitted_at, retention_delete_after, legal_hold, legal_hold_reason,
                        documents_purged_at
                    ) VALUES (
                        ?, ?, ?, 'passport', 1,
                        'approved', 'completed', 'ready_quick_review', 'low',
                        ?, 'approved', ?,
                        ?, true, ?,
                        ?, ?, ?, ?,
                        NULL
                    )
                    ON CONFLICT (id) DO UPDATE SET
                        retention_delete_after = EXCLUDED.retention_delete_after,
                        legal_hold = EXCLUDED.legal_hold,
                        legal_hold_reason = EXCLUDED.legal_hold_reason,
                        documents_purged_at = NULL
                    SQL,
                    [
                        $rs['sub_id'],
                        $rs['provider_id'],
                        $rs['user_id'],
                        self::USERS['kyc_reviewer_1']['id'],
                        $expiredAt,
                        hash('sha256', 'passport|passport_photo_page:'.$sha),
                        $expiredAt,
                        $expiredAt,
                        $expiredAt,
                        $rs['legal_hold'],
                        $rs['legal_hold_reason'],
                    ],
                );

                $db->statement(
                    <<<'SQL'
                    INSERT INTO public.provider_identity_documents (
                        id, submission_id, provider_id, user_id, document_side,
                        storage_path, file_name, mime_type, file_size_bytes,
                        sha256_hash, image_width, image_height, metadata_stripped
                    ) VALUES (
                        ?, ?, ?, ?, 'passport_photo_page',
                        ?, 'synthetic_passport.png', 'image/png', ?,
                        ?, 800, 500, true
                    )
                    ON CONFLICT (id) DO UPDATE SET
                        storage_path = EXCLUDED.storage_path,
                        file_size_bytes = EXCLUDED.file_size_bytes,
                        sha256_hash = EXCLUDED.sha256_hash
                    SQL,
                    [
                        $rs['doc_id'],
                        $rs['sub_id'],
                        $rs['provider_id'],
                        $rs['user_id'],
                        $rs['path'],
                        strlen($rs['bytes']),
                        $sha,
                    ],
                );
            }

            // 5. Ordered service (`status = 'inactive'` so R03 published count stays 3) + referencing `service_requests` row
            $db->statement(
                <<<'SQL'
                INSERT INTO public.services (
                    id, provider_id, category_id, slug, title_ar, title_en,
                    description_ar, description_en, pricing_model, price_amount,
                    currency_code, delivery_mode, delivery_type, city, area,
                    status, is_active, created_at, updated_at
                ) VALUES (
                    ?, ?, ?, 'r04-ordered-service-fixture',
                    'خدمة مرتبطة بطلب قائم للاختبار', 'Service With Active Order Fixture',
                    'هذه الخدمة مرتبطة بطلب عميل للتحقق من منع الحذف وحماية سجل الطلبات.',
                    'Service bound to a customer order to verify deletion restriction.',
                    'fixed'::public.service_pricing_model, 25000, 'YER',
                    'remote'::public.service_delivery_mode, 'remote'::public.provider_delivery_preference,
                    'صنعاء', 'حدة', 'inactive'::public.service_publication_status, false, ?, ?
                )
                ON CONFLICT (id) DO UPDATE SET
                    status = 'inactive'::public.service_publication_status,
                    is_active = false,
                    updated_at = EXCLUDED.updated_at
                SQL,
                [self::ORDERED_SERVICE_ID, self::PROVIDERS['ordered_service'], $techCategoryId, $now, $now],
            );

            if (! $db->table('service_requests')->where('id', self::ORDERED_REQUEST_ID)->exists()) {
                $db->table('service_requests')->insert([
                    'id' => self::ORDERED_REQUEST_ID,
                    'customer_id' => $customerId,
                    'provider_id' => self::PROVIDERS['ordered_service'],
                    'service_id' => self::ORDERED_SERVICE_ID,
                    'description' => 'طلب تجريبي للتحقق من منع حذف خدمة مرتبطة بطلبات.',
                    'delivery_type' => 'remote',
                    'status' => 'pending',
                    'created_at' => $now,
                    'updated_at' => $now,
                ]);
            }
        });
    }

    public static function buildSyntheticPngBytes(string $seed): string
    {
        $width = 800;
        $height = 500;
        $ihdrData = pack('NNCCCCC', $width, $height, 8, 2, 0, 0, 0);
        // Generate minimal scanlines (16 rows repeated / lightweight PNG with varied bytes so size > 4KB)
        $row = "\x00".str_repeat(hash('sha256', $seed, true), 75); // 2400 bytes per RGB row (800*3)
        $raw = str_repeat($row, $height);
        $compressed = gzcompress($raw, 1);

        $chunk = static function (string $type, string $data): string {
            return pack('N', strlen($data)).$type.$data.pack('N', crc32($type.$data));
        };

        return "\x89PNG\r\n\x1A\n"
            .$chunk('IHDR', $ihdrData)
            .$chunk('IDAT', $compressed !== false ? $compressed : '')
            .$chunk('IEND', '');
    }
}
