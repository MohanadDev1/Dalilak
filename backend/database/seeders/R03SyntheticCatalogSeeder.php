<?php

namespace Database\Seeders;

use Illuminate\Database\Seeder;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use RuntimeException;

/**
 * Deterministic isolated synthetic catalog seeder for R03 & R09 verification.
 *
 * Seeds programmer, teacher, designer, suspended owner, unpublished draft provider,
 * active provider with no eligible service, customer, admin, reviews (visible & hidden),
 * qualifications (with private doc path to test non-leakage), and portfolio items.
 *
 * Strictly uses @example.invalid addresses and deterministic 00000000-0000-4003-* UUIDs.
 * Never invoked by default baseline DatabaseSeeder so verify-local.sql remains reference-only.
 */
final class R03SyntheticCatalogSeeder extends Seeder
{
    public const PASSWORD = 'R03FixturePass123';

    /** @return array<string, mixed> */
    public static function manifest(): array
    {
        $path = dirname(base_path()).'/recovery/evidence/r03-search-fixtures.json';
        $decoded = json_decode((string) file_get_contents($path), true);
        if (! is_array($decoded)) {
            throw new RuntimeException("Unable to load R03 fixture manifest at {$path}");
        }

        return $decoded;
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
            || ! in_array($db->getDatabaseName(), ['dalilak_local', 'dalilak_test'], true)
        ) {
            throw new RuntimeException('R03SyntheticCatalogSeeder may only run on isolated dalilak_local or dalilak_test.');
        }

        $manifest = self::manifest();
        $now = now()->utc()->toISOString();
        $passwordHash = Hash::make(self::PASSWORD);

        $categories = $db->table('categories')->pluck('id', 'slug')->all();
        $subcategories = $db->table('subcategories')->pluck('id', 'slug')->all();

        $db->transaction(function () use ($db, $manifest, $now, $passwordHash, $categories, $subcategories): void {
            // 1. Users + Profiles
            foreach ($manifest['users'] as $key => $u) {
                $isActive = (bool) ($u['is_active'] ?? true);
                $accountStatus = (string) ($u['account_status'] ?? 'active');
                $role = (string) ($u['role'] ?? 'user');

                $db->table('users')->upsert([
                    'id' => $u['id'],
                    'email' => $u['email'],
                    'email_verified_at' => $now,
                    'password' => $passwordHash,
                    'banned_until' => $isActive ? null : now()->utc()->addYears(5)->toISOString(),
                    'created_at' => $now,
                    'updated_at' => $now,
                ], ['id'], ['email', 'email_verified_at', 'password', 'banned_until', 'updated_at']);

                $db->table('profiles')->upsert([
                    'id' => $u['id'],
                    'full_name' => $u['full_name'],
                    'email' => $u['email'],
                    'role' => $role,
                    'preferred_locale' => 'ar',
                    'is_active' => $isActive,
                    'account_status' => $accountStatus,
                    'suspended_at' => $isActive ? null : $now,
                    'city' => $u['city'] ?? null,
                    'area' => $u['area'] ?? null,
                    'phone' => $u['phone'] ?? null,
                    'contact_email' => $u['contact_email'] ?? null,
                    'is_phone_visible' => (bool) ($u['is_phone_visible'] ?? false),
                    'is_email_visible' => (bool) ($u['is_email_visible'] ?? false),
                    'terms_accepted_at' => $now,
                    'terms_version' => '2026-12-v1',
                    'service_policy_version' => '2026-12-v1',
                    'created_at' => $now,
                    'updated_at' => $now,
                ], ['id'], [
                    'full_name', 'email', 'role', 'is_active', 'account_status', 'suspended_at',
                    'city', 'area', 'phone', 'contact_email', 'is_phone_visible', 'is_email_visible', 'updated_at',
                ]);
            }

            // Explicit active admin role for synthetic admin
            $adminUserId = $manifest['users']['admin']['id'];
            $db->table('admin_roles')->upsert([
                'id' => '00000000-0000-4003-8500-000000000001',
                'user_id' => $adminUserId,
                'role' => 'super_admin',
                'permissions' => '{all}',
                'is_active' => true,
                'created_at' => $now,
                'updated_at' => $now,
            ], ['id'], ['role', 'permissions', 'is_active', 'updated_at']);

            // 2. Provider Profiles
            $providerUserKeyMap = [
                'programmer' => 'programmer',
                'teacher' => 'teacher',
                'designer' => 'designer',
                'suspended' => 'suspended_owner',
                'unpublished_draft' => 'draft_provider_owner',
                'no_eligible_service' => 'no_service_owner',
            ];

            foreach ($manifest['providers'] as $pKey => $p) {
                $userKey = $providerUserKeyMap[$pKey];
                $userId = $manifest['users'][$userKey]['id'];
                $catId = $categories[$p['category_slug']] ?? null;
                if ($catId === null) {
                    throw new RuntimeException("Unknown category_slug [{$p['category_slug']}] for provider fixture [{$pKey}]");
                }
                $skills = array_values((array) ($p['skills'] ?? []));
                $pgSkills = '{'.implode(',', array_map(
                    static fn (string $s): string => '"'.str_replace(['\\', '"'], ['\\\\', '\\"'], $s).'"',
                    $skills,
                )).'}';

                $verification = (string) ($p['verification_status'] ?? 'unverified');

                $db->statement(
                    <<<'SQL'
                    INSERT INTO public.provider_profiles (
                        id, user_id, slug, display_name, headline_ar, headline_en,
                        bio_ar, bio_en, primary_category_id, primary_specialization,
                        skills, years_of_experience, experience_summary,
                        city, area, delivery_preference,
                        verification_status, verified_at, is_available, is_published,
                        created_at, updated_at
                    ) VALUES (
                        ?, ?, ?, ?, ?, ?,
                        ?, ?, ?, ?,
                        ?::text[], ?, ?,
                        ?, ?, ?::public.provider_delivery_preference,
                        ?::public.provider_verification_status, ?, true, ?,
                        ?, ?
                    )
                    ON CONFLICT (id) DO UPDATE SET
                        slug = EXCLUDED.slug,
                        display_name = EXCLUDED.display_name,
                        headline_ar = EXCLUDED.headline_ar,
                        headline_en = EXCLUDED.headline_en,
                        primary_category_id = EXCLUDED.primary_category_id,
                        skills = EXCLUDED.skills,
                        years_of_experience = EXCLUDED.years_of_experience,
                        city = EXCLUDED.city,
                        area = EXCLUDED.area,
                        delivery_preference = EXCLUDED.delivery_preference,
                        verification_status = EXCLUDED.verification_status,
                        is_published = EXCLUDED.is_published,
                        updated_at = EXCLUDED.updated_at
                    SQL,
                    [
                        $p['id'],
                        $userId,
                        $p['slug'],
                        $p['display_name'],
                        $p['display_name'],
                        ucwords(str_replace('-', ' ', $p['slug'])),
                        'نبذة اختبارية لمقدم الخدمة '.$p['display_name'],
                        'Synthetic provider bio for '.$p['slug'],
                        $catId,
                        $p['display_name'],
                        $pgSkills,
                        (int) ($p['years_of_experience'] ?? 2),
                        'خبرة عملية في المجال',
                        $p['city'] ?? null,
                        $p['area'] ?? null,
                        (string) ($p['delivery_preference'] ?? 'both'),
                        $verification,
                        $verification === 'verified' ? $now : null,
                        (bool) ($p['is_published'] ?? false),
                        $now,
                        $now,
                    ],
                );
            }

            // 3. Services
            foreach ($manifest['services'] as $s) {
                $providerId = $manifest['providers'][$s['provider_key']]['id'];
                $catId = $categories[$s['category_slug']] ?? null;
                if ($catId === null) {
                    throw new RuntimeException("Unknown category_slug [{$s['category_slug']}] for service fixture [{$s['slug']}]");
                }
                $subId = isset($s['subcategory_slug']) ? ($subcategories[$s['subcategory_slug']] ?? null) : null;
                if (isset($s['subcategory_slug']) && $subId === null) {
                    throw new RuntimeException("Unknown subcategory_slug [{$s['subcategory_slug']}] for service fixture [{$s['slug']}]");
                }
                $deliveryType = (string) ($s['delivery_type'] ?? 'both');
                $deliveryMode = match ($deliveryType) {
                    'remote' => 'remote',
                    'in_person' => 'onsite',
                    default => 'hybrid',
                };
                $status = (string) ($s['status'] ?? 'published');

                $db->statement(
                    <<<'SQL'
                    INSERT INTO public.services (
                        id, provider_id, category_id, subcategory_id, slug,
                        title_ar, title_en, description_ar, description_en,
                        pricing_model, price_amount, currency_code, pricing_unit,
                        delivery_mode, delivery_type, city, area,
                        status, is_active, created_at, updated_at
                    ) VALUES (
                        ?, ?, ?, ?, ?,
                        ?, ?, ?, ?,
                        'fixed'::public.service_pricing_model, ?, ?, 'مشروع',
                        ?::public.service_delivery_mode, ?::public.provider_delivery_preference, ?, ?,
                        ?::public.service_publication_status, ?, ?, ?
                    )
                    ON CONFLICT (id) DO UPDATE SET
                        title_ar = EXCLUDED.title_ar,
                        title_en = EXCLUDED.title_en,
                        description_ar = EXCLUDED.description_ar,
                        description_en = EXCLUDED.description_en,
                        price_amount = EXCLUDED.price_amount,
                        delivery_mode = EXCLUDED.delivery_mode,
                        delivery_type = EXCLUDED.delivery_type,
                        city = EXCLUDED.city,
                        area = EXCLUDED.area,
                        status = EXCLUDED.status,
                        is_active = EXCLUDED.is_active,
                        updated_at = EXCLUDED.updated_at
                    SQL,
                    [
                        $s['id'],
                        $providerId,
                        $catId,
                        $subId,
                        $s['slug'],
                        $s['title_ar'],
                        $s['title_en'] ?? null,
                        $s['description_ar'] ?? ('وصف تفصيلي لخدمة '.$s['title_ar']),
                        $s['description_en'] ?? ($s['title_en'] ? 'Detailed synthetic service: '.$s['title_en'] : null),
                        $s['price_amount'],
                        $s['currency_code'] ?? 'YER',
                        $deliveryMode,
                        $deliveryType,
                        $s['city'] ?? null,
                        $s['area'] ?? null,
                        $status,
                        $status === 'published',
                        $now,
                        $now,
                    ],
                );
            }

            // 4. Qualification (with private document_storage_path to assert non-leakage on public endpoints)
            $qual = $manifest['qualifications']['programmer_private_doc'];
            $db->statement(
                <<<'SQL'
                INSERT INTO public.qualifications (
                    id, provider_id, title, institution_name, credential_type,
                    issue_year, document_storage_path, document_file_name,
                    verification_status, verified_at, created_at, updated_at
                ) VALUES (
                    ?, ?, ?, 'جامعة صنعاء', 'academic_degree'::public.qualification_type,
                    2020, ?, 'secret-degree.pdf',
                    'verified'::public.qualification_verification_status, ?, ?, ?
                )
                ON CONFLICT (id) DO UPDATE SET
                    title = EXCLUDED.title,
                    document_storage_path = EXCLUDED.document_storage_path,
                    updated_at = EXCLUDED.updated_at
                SQL,
                [
                    $qual['id'],
                    $manifest['providers'][$qual['provider_key']]['id'],
                    $qual['title'],
                    $qual['document_storage_path'],
                    $now,
                    $now,
                    $now,
                ],
            );

            // 5. Portfolio Items (1 published + 1 unpublished)
            foreach ($manifest['portfolio'] as $item) {
                $db->table('portfolio_items')->upsert([
                    'id' => $item['id'],
                    'provider_id' => $manifest['providers'][$item['provider_key']]['id'],
                    'title' => $item['title'],
                    'description' => 'وصف نموذج عمل '.$item['title'],
                    'image_url' => 'https://images.unsplash.com/photo-1498050108023-c5249f4df085?auto=format&fit=crop&w=800&q=80',
                    'is_published' => (bool) $item['is_published'],
                    'created_at' => $now,
                    'updated_at' => $now,
                ], ['id'], ['title', 'is_published', 'updated_at']);
            }
        });
    }

    public static function cleanup(?string $connection = null): void
    {
        $connName = $connection ?? config('database.default');
        $db = DB::connection($connName);

        if (
            ! app()->environment('local', 'testing')
            || $db->getDriverName() !== 'pgsql'
            || ! in_array($db->getDatabaseName(), ['dalilak_local', 'dalilak_test'], true)
        ) {
            throw new RuntimeException('R03SyntheticCatalogSeeder cleanup may only run on isolated dalilak_local or dalilak_test.');
        }

        $manifest = self::manifest();
        $userIds = array_values(array_map(static fn (array $u): string => (string) $u['id'], $manifest['users']));

        $db->transaction(function () use ($db, $userIds): void {
            $db->table('personal_access_tokens')->whereIn('tokenable_id', $userIds)->delete();
            $db->table('provider_favorites')->whereIn('user_id', $userIds)->delete();
            $db->table('admin_roles')->whereIn('user_id', $userIds)->delete();
            $db->table('users')->whereIn('id', $userIds)->delete();
        });
    }
}
