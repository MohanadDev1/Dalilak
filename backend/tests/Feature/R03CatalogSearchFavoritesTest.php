<?php

namespace Tests\Feature;

use App\Services\PublicCatalogService;
use App\Support\ActorContext;
use Database\Seeders\R03SyntheticCatalogSeeder;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Tests\TestCase;

final class R03CatalogSearchFavoritesTest extends TestCase
{
    /** @var array<string, mixed> */
    private array $manifest;

    protected function setUp(): void
    {
        parent::setUp();
        $this->manifest = R03SyntheticCatalogSeeder::manifest();
        PublicCatalogService::invalidatePublicCatalogCaches();
        config(['dalilak.trusted_proxies' => ['127.0.0.1']]);
    }

    protected function tearDown(): void
    {
        // Clean up any favorites/tokens created during tests so synthetic fixtures remain pristine
        $customerId = $this->manifest['users']['customer']['id'];
        $adminId = $this->manifest['users']['admin']['id'];
        $progUserId = $this->manifest['users']['programmer']['id'];
        $draftOwnerId = $this->manifest['users']['draft_provider_owner']['id'];

        foreach ([$customerId, $adminId, $progUserId, $draftOwnerId] as $uid) {
            try {
                ActorContext::runAs($uid, static function ($conn) use ($uid): void {
                    $conn->table('provider_favorites')->where('user_id', $uid)->delete();
                });
            } catch (\Throwable) {
                // ignore if DB connection was intentionally broken inside an outage test
            }
        }
        try {
            DB::connection('pgsql_auth')
                ->table('personal_access_tokens')
                ->whereIn('tokenable_id', [$customerId, $adminId, $progUserId, $draftOwnerId])
                ->delete();
        } catch (\Throwable) {
            // ignore
        }

        PublicCatalogService::invalidatePublicCatalogCaches();
        parent::tearDown();
    }

    private function loginFixture(string $userKey): string
    {
        $email = (string) $this->manifest['users'][$userKey]['email'];
        $ip = '198.51.100.'.random_int(10, 240);

        $res = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->postJson('/api/v1/auth/login', [
                'email' => $email,
                'password' => R03SyntheticCatalogSeeder::PASSWORD,
                'deviceName' => 'r03-phpunit-'.$userKey,
            ], ['X-Forwarded-For' => $ip])
            ->assertOk();

        return (string) $res->json('data.token');
    }

    public function test_t_cat_01_03_04_home_categories_locations_and_operations_policy_cache(): void
    {
        // 1. `GET /api/v1/public/home` renders live featured providers, active categories, showcase, active-only stats,
        //    and excludes suspended owner & unpublished draft provider & unpublished portfolio item.
        $home = $this->getJson('/api/v1/public/home')->assertOk();
        $featuredIds = array_column((array) $home->json('data.featuredProviders'), 'id');

        $this->assertContains($this->manifest['providers']['programmer']['id'], $featuredIds);
        $this->assertContains($this->manifest['providers']['teacher']['id'], $featuredIds);
        $this->assertContains($this->manifest['providers']['designer']['id'], $featuredIds);
        $this->assertContains($this->manifest['providers']['no_eligible_service']['id'], $featuredIds);
        $this->assertNotContains($this->manifest['providers']['suspended']['id'], $featuredIds);
        $this->assertNotContains($this->manifest['providers']['unpublished_draft']['id'], $featuredIds);

        // Active-only counts strictly separate from total catalog rows
        $this->assertSame(5, (int) $home->json('data.stats.activeCategoriesCount'));
        $this->assertSame(21, (int) $home->json('data.stats.activeSubcategoriesCount'));
        $this->assertSame(4, (int) $home->json('data.stats.publishedProvidersCount'));
        $this->assertSame(3, (int) $home->json('data.stats.publishedServicesCount'));

        // Unpublished portfolio MUST NOT appear in showcase
        $showcaseJson = json_encode($home->json('data.showcaseItems'));
        $this->assertStringNotContainsString('عمل داخلي غير منشور', (string) $showcaseJson);

        // 2. `T-CAT-03`: Categories tree, active category detail pagination, and city alias resolution
        $cats = $this->getJson('/api/v1/public/categories')->assertOk();
        $this->assertCount(5, (array) $cats->json('data.categories'));

        $catDetail = $this->getJson('/api/v1/public/categories/technical-services?servicesPage=1&providersPage=1&pageSize=12')
            ->assertOk()
            ->assertJsonPath('data.category.slug', 'technical-services');
        $catProvIds = array_column((array) $catDetail->json('data.providers'), 'id');
        $this->assertContains($this->manifest['providers']['programmer']['id'], $catProvIds);
        $this->assertContains($this->manifest['providers']['no_eligible_service']['id'], $catProvIds);
        $this->assertNotContains($this->manifest['providers']['suspended']['id'], $catProvIds);
        $catSvcIds = array_column((array) $catDetail->json('data.services'), 'id');
        $this->assertSame([$this->manifest['services']['programmer_published']['id']], $catSvcIds);

        // Nonexistent OR inactive legacy category returns 404
        $this->getJson('/api/v1/public/categories/nonexistent-category-slug')->assertStatus(404);
        $this->getJson('/api/v1/public/categories/software-digital')->assertStatus(404);

        // Locations with `?city=Sana'a` resolves Sanaa cleanly
        $loc = $this->getJson('/api/v1/public/locations?city='.urlencode("Sana'a"))
            ->assertOk()
            ->assertJsonPath('data.matchedCity.slug', 'sanaa');
        $this->assertGreaterThanOrEqual(20, count((array) $loc->json('data.locations')));

        // 3. `T-CAT-04`: Operations policy caching + immediate invalidation
        $pol1 = $this->getJson('/api/v1/public/operations-policy')
            ->assertOk()
            ->assertJsonPath('data.policy.maintenanceMode', false);
        $this->assertStringContainsString('s-maxage=60', (string) $pol1->headers->get('Cache-Control'));

        // Mutate cached entry -> served from cache while warm
        Cache::put(PublicCatalogService::OPERATIONS_POLICY_CACHE_KEY, [
            ...PublicCatalogService::DEFAULT_OPERATIONS_POLICY,
            'announcementBannerEnabled' => true,
            'announcementBannerAr' => 'إعلان مؤقت بالكاش',
        ], 60);
        $this->getJson('/api/v1/public/operations-policy')
            ->assertOk()
            ->assertJsonPath('data.policy.announcementBannerEnabled', true);

        // Immediate invalidation reloads authoritative DB state
        PublicCatalogService::invalidatePublicCatalogCaches();
        $this->getJson('/api/v1/public/operations-policy')
            ->assertOk()
            ->assertJsonPath('data.policy.announcementBannerEnabled', false);
    }

    public function test_t_srch_01_02_arabic_english_search_city_aliases_roles_errors_and_throttling(): void
    {
        $expected = $this->manifest['expected_queries'];
        $ip = '198.51.100.'.random_int(10, 240);

        // 1. Arabic programmer query + English Sana'a city alias (`Sana'a` -> `صنعاء`), excluding suspended owner
        $q1 = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->getJson('/api/v1/search?q='.urlencode($expected['arabic_programmer_sanaa_alias']['query']).'&city='.urlencode($expected['arabic_programmer_sanaa_alias']['city']), ['X-Forwarded-For' => $ip])
            ->assertOk();
        $this->assertStringContainsString('s-maxage=30', (string) $q1->headers->get('Cache-Control'));
        $this->assertSame(
            $expected['arabic_programmer_sanaa_alias']['expected_provider_ids'],
            array_column((array) $q1->json('data.providers'), 'id'),
        );
        $this->assertSame(
            $expected['arabic_programmer_sanaa_alias']['expected_service_ids'],
            array_map(static fn (array $item): string => (string) $item['service']['id'], (array) $q1->json('data.services')),
        );
        $this->assertNotContains($this->manifest['providers']['suspended']['id'], array_column((array) $q1->json('data.providers'), 'id'));

        // 2. Arabic teacher query with remote delivery WITHOUT city
        $q2 = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->getJson('/api/v1/search?q='.urlencode($expected['arabic_teacher_remote_no_city']['query']).'&deliveryType=remote', ['X-Forwarded-For' => $ip])
            ->assertOk();
        $this->assertSame(
            $expected['arabic_teacher_remote_no_city']['expected_provider_ids'],
            array_column((array) $q2->json('data.providers'), 'id'),
        );
        $this->assertSame(
            $expected['arabic_teacher_remote_no_city']['expected_service_ids'],
            array_map(static fn (array $item): string => (string) $item['service']['id'], (array) $q2->json('data.services')),
        );

        // 3. English tag (`Branding`) matching Arabic-title service + English city alias (`Aden` -> `عدن`)
        $q3 = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->getJson('/api/v1/search?q=Branding&city=Aden', ['X-Forwarded-For' => $ip])
            ->assertOk();
        $this->assertSame(
            $expected['english_tag_on_arabic_title_designer']['expected_provider_ids'],
            array_column((array) $q3->json('data.providers'), 'id'),
        );
        $this->assertSame(
            $expected['english_tag_on_arabic_title_designer']['expected_service_ids'],
            array_map(static fn (array $item): string => (string) $item['service']['id'], (array) $q3->json('data.services')),
        );

        // 4. Published provider WITH NO eligible service appears in providers (publishedServicesCount=0), NOT in services
        $q4 = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->getJson('/api/v1/search?q='.urlencode($expected['provider_without_eligible_service']['query']), ['X-Forwarded-For' => $ip])
            ->assertOk();
        $this->assertSame(
            $expected['provider_without_eligible_service']['expected_provider_ids'],
            array_column((array) $q4->json('data.providers'), 'id'),
        );
        $this->assertSame(0, (int) $q4->json('data.providers.0.publishedServicesCount'));
        $this->assertSame([], (array) $q4->json('data.services'));

        // 5. Genuine no-match returns clean 200 with zero counts & error=null
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->getJson('/api/v1/search?q='.urlencode($expected['no_match_query']['query']), ['X-Forwarded-For' => $ip])
            ->assertOk()
            ->assertJsonPath('data.totalResultsCount', 0)
            ->assertJsonPath('data.error', null);

        // 6. Signed-in customer gets exact same public search parity, with `Cache-Control: no-store` (never shared cache!)
        $customerToken = $this->loginFixture('customer');
        $signedSearch = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->getJson('/api/v1/search?q='.urlencode('مبرمج').'&city='.urlencode("Sana'a"), [
                'Authorization' => 'Bearer '.$customerToken,
                'X-Forwarded-For' => $ip,
            ])
            ->assertOk();
        $this->assertStringContainsString('no-store', (string) $signedSearch->headers->get('Cache-Control'));
        $this->assertSame(
            $expected['arabic_programmer_sanaa_alias']['expected_provider_ids'],
            array_column((array) $signedSearch->json('data.providers'), 'id'),
        );

        // 7. `T-SRCH-02`: Overlong query (>120 chars) returns 400 INVALID_QUERY
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->getJson('/api/v1/search?q='.str_repeat('a', 125), ['X-Forwarded-For' => $ip])
            ->assertStatus(400)
            ->assertJsonPath('error.code', 'INVALID_QUERY');

        // 8. Database outage returns explicit 503 error (NEVER empty 200 and NEVER SQLSTATE leak!)
        $origPort = config('database.connections.pgsql.port');
        try {
            config(['database.connections.pgsql.port' => 1]);
            DB::purge('pgsql');
            $outage = $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
                ->getJson('/api/v1/search?q=Laravel', ['X-Forwarded-For' => $ip])
                ->assertStatus(503)
                ->assertJsonPath('success', false)
                ->assertDontSee('SQLSTATE');
            $this->assertContains($outage->json('error.code'), ['SEARCH_FAILED', 'SERVICE_UNAVAILABLE']);
        } finally {
            config(['database.connections.pgsql.port' => $origPort]);
            DB::purge('pgsql');
        }

        // 9. `T-SRCH-02`: Rate limiter enforces 429 RATE_LIMITED with Retry-After after 60 req/min on dedicated IP
        $throttleIp = '198.51.100.'.random_int(10, 240);
        $limiterKey = md5('search'.'search:ip:'.$throttleIp);
        RateLimiter::clear($limiterKey);
        for ($i = 0; $i < 60; $i++) {
            $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
                ->getJson('/api/v1/search', ['X-Forwarded-For' => $throttleIp])
                ->assertOk();
        }
        $this->withServerVariables(['REMOTE_ADDR' => '127.0.0.1'])
            ->getJson('/api/v1/search', ['X-Forwarded-For' => $throttleIp])
            ->assertStatus(429)
            ->assertHeader('Retry-After')
            ->assertJsonPath('error.code', 'RATE_LIMITED');
    }

    public function test_t_prv_01_t_sec_12_providers_services_opt_in_contact_and_owner_preview(): void
    {
        // 1. Public providers directory hides suspended & unpublished draft providers
        $dir = $this->getJson('/api/v1/public/providers?page=1&pageSize=20')->assertOk();
        $dirIds = array_column((array) $dir->json('data.providers'), 'id');
        $this->assertContains($this->manifest['providers']['programmer']['id'], $dirIds);
        $this->assertContains($this->manifest['providers']['teacher']['id'], $dirIds);
        $this->assertContains($this->manifest['providers']['designer']['id'], $dirIds);
        $this->assertContains($this->manifest['providers']['no_eligible_service']['id'], $dirIds);
        $this->assertNotContains($this->manifest['providers']['suspended']['id'], $dirIds);
        $this->assertNotContains($this->manifest['providers']['unpublished_draft']['id'], $dirIds);

        // 2. Programmer detail: phone opted-in, email opted-out, qualification hides private storage path, unpublished portfolio hidden
        $progDetail = $this->getJson('/api/v1/public/providers/r03-tariq-programmer')->assertOk();
        $progDetail->assertJsonPath('data.provider.contactPhone', '+967771000001')
            ->assertJsonPath('data.provider.contactEmail', null)
            ->assertJsonPath('data.provider.isPhoneVisible', true)
            ->assertJsonPath('data.provider.isEmailVisible', false)
            ->assertJsonPath('data.provider.qualifications.0.hasSupportingDocument', true);
        $rawBody = $progDetail->getContent();
        $this->assertStringNotContainsString('secret-degree.pdf', (string) $rawBody);
        $this->assertStringNotContainsString('provider-documents/', (string) $rawBody);
        $this->assertStringNotContainsString('عمل داخلي غير منشور', (string) $rawBody);
        $this->assertStringNotContainsString('مسودة برمجة داخلية غير منشورة', (string) $rawBody);

        // 3. `T-SEC-12`: Opt-in contact endpoint strictly enforces privacy toggles
        // Programmer -> phone visible, email null
        $this->getJson('/api/v1/public/providers/'.$this->manifest['providers']['programmer']['id'].'/contact')
            ->assertOk()
            ->assertJsonPath('data.contact.phone', '+967771000001')
            ->assertJsonPath('data.contact.contactEmail', null);

        // Teacher -> email visible, phone null
        $this->getJson('/api/v1/public/providers/'.$this->manifest['providers']['teacher']['id'].'/contact')
            ->assertOk()
            ->assertJsonPath('data.contact.phone', null)
            ->assertJsonPath('data.contact.contactEmail', 'noura-teach@example.invalid');

        // Designer -> BOTH opted out -> both null
        $this->getJson('/api/v1/public/providers/'.$this->manifest['providers']['designer']['id'].'/contact')
            ->assertOk()
            ->assertJsonPath('data.contact.phone', null)
            ->assertJsonPath('data.contact.contactEmail', null);

        // Suspended & unpublished providers -> 404 on BOTH detail and contact
        $this->getJson('/api/v1/public/providers/r03-suspended-programmer')->assertStatus(404);
        $this->getJson('/api/v1/public/providers/'.$this->manifest['providers']['suspended']['id'].'/contact')->assertStatus(404);
        $this->getJson('/api/v1/public/providers/r03-draft-designer')->assertStatus(404);
        $this->getJson('/api/v1/public/providers/'.$this->manifest['providers']['unpublished_draft']['id'].'/contact')->assertStatus(404);

        // Unpublished draft provider IS visible ONLY to its owner (no-store)
        $draftOwnerToken = $this->loginFixture('draft_provider_owner');
        $ownerPreview = $this->getJson('/api/v1/public/providers/r03-draft-designer', [
            'Authorization' => 'Bearer '.$draftOwnerToken,
        ])->assertOk()
            ->assertJsonPath('data.provider.isOwner', true)
            ->assertJsonPath('data.provider.isOwnerPreview', true);
        $this->assertStringContainsString('no-store', (string) $ownerPreview->headers->get('Cache-Control'));

        // 4. Public services directory & service detail (published vs draft owner preview vs suspended hidden)
        $svcs = $this->getJson('/api/v1/public/services?page=1&pageSize=20')->assertOk();
        $svcIds = array_column((array) $svcs->json('data.services'), 'id');
        $this->assertContains($this->manifest['services']['programmer_published']['id'], $svcIds);
        $this->assertContains($this->manifest['services']['teacher_remote_no_city']['id'], $svcIds);
        $this->assertContains($this->manifest['services']['designer_ar_title_en_tags']['id'], $svcIds);
        $this->assertNotContains($this->manifest['services']['programmer_draft']['id'], $svcIds);
        $this->assertNotContains($this->manifest['services']['suspended_published']['id'], $svcIds);

        // Detail by UUID and slug
        $this->getJson('/api/v1/public/services/'.$this->manifest['services']['programmer_published']['id'])
            ->assertOk()
            ->assertJsonPath('data.service.slug', 'r03-web-app-laravel-nextjs')
            ->assertJsonPath('data.contactPhone', '+967771000001')
            ->assertJsonPath('data.contactEmail', null);

        $this->getJson('/api/v1/public/services/r03-branding-identity-design')
            ->assertOk()
            ->assertJsonPath('data.contactPhone', null)
            ->assertJsonPath('data.contactEmail', null);

        // Suspended owner's published service -> 404 for guest
        $this->getJson('/api/v1/public/services/'.$this->manifest['services']['suspended_published']['id'])->assertStatus(404);

        // Draft service -> 404 for guest & other customer, 200 ownerPreview for owning programmer
        $draftSvcId = $this->manifest['services']['programmer_draft']['id'];
        $this->getJson('/api/v1/public/services/'.$draftSvcId)->assertStatus(404);

        $progToken = $this->loginFixture('programmer');
        $this->getJson('/api/v1/public/services/'.$draftSvcId, ['Authorization' => 'Bearer '.$progToken])
            ->assertOk()
            ->assertJsonPath('data.isOwner', true)
            ->assertJsonPath('data.isOwnerPreview', true);
    }

    public function test_t_fav_01_t_sec_15_favorites_idempotency_self_block_and_admin_privacy(): void
    {
        $progId = $this->manifest['providers']['programmer']['id'];
        $teacherId = $this->manifest['providers']['teacher']['id'];
        $suspendedId = $this->manifest['providers']['suspended']['id'];
        $draftId = $this->manifest['providers']['unpublished_draft']['id'];

        // Guest strictly denied (401)
        $this->getJson('/api/v1/favorites/providers')->assertStatus(401);
        $this->putJson('/api/v1/favorites/providers/'.$progId)->assertStatus(401);

        $customerToken = $this->loginFixture('customer');
        $progToken = $this->loginFixture('programmer');
        $adminToken = $this->loginFixture('admin');

        // Self-favorite rejected (422 SELF_FAVORITE_NOT_ALLOWED)
        $this->putJson('/api/v1/favorites/providers/'.$progId, [], ['Authorization' => 'Bearer '.$progToken])
            ->assertStatus(422)
            ->assertJsonPath('error.code', 'SELF_FAVORITE_NOT_ALLOWED');

        // Unpublished & suspended providers rejected (404 PROVIDER_UNAVAILABLE)
        $this->putJson('/api/v1/favorites/providers/'.$suspendedId, [], ['Authorization' => 'Bearer '.$customerToken])
            ->assertStatus(404)
            ->assertJsonPath('error.code', 'PROVIDER_UNAVAILABLE');
        $this->putJson('/api/v1/favorites/providers/'.$draftId, [], ['Authorization' => 'Bearer '.$customerToken])
            ->assertStatus(404)
            ->assertJsonPath('error.code', 'PROVIDER_UNAVAILABLE');

        // Idempotent add (`PUT` twice -> single row, no duplicates)
        $this->putJson('/api/v1/favorites/providers/'.$progId, [], ['Authorization' => 'Bearer '.$customerToken])
            ->assertOk()
            ->assertJsonPath('data.isFavorited', true);
        $this->putJson('/api/v1/favorites/providers/'.$progId, [], ['Authorization' => 'Bearer '.$customerToken])
            ->assertOk()
            ->assertJsonPath('data.isFavorited', true);
        $this->putJson('/api/v1/favorites/providers/'.$teacherId, [], ['Authorization' => 'Bearer '.$customerToken])
            ->assertOk();

        // Batch membership check (`?providerIds=...`)
        $membership = $this->getJson('/api/v1/favorites/providers?providerIds='.$progId.','.$suspendedId, [
            'Authorization' => 'Bearer '.$customerToken,
        ])->assertOk();
        $this->assertSame([$progId], (array) $membership->json('data.favoriteIds'));

        // Paginated list returns exactly 2 deduplicated items
        $list = $this->getJson('/api/v1/favorites/providers?page=1&pageSize=12', [
            'Authorization' => 'Bearer '.$customerToken,
        ])->assertOk()
            ->assertJsonPath('data.totalCount', 2);
        $this->assertCount(2, (array) $list->json('data.items'));
        $this->assertStringContainsString('no-store', (string) $list->headers->get('Cache-Control'));

        // `T-SEC-15`: Strictly private — another user AND super_admin see ZERO of customer's favorites
        $this->getJson('/api/v1/favorites/providers', ['Authorization' => 'Bearer '.$adminToken])
            ->assertOk()
            ->assertJsonPath('data.totalCount', 0)
            ->assertJsonPath('data.items', []);
        $this->getJson('/api/v1/favorites/providers', ['Authorization' => 'Bearer '.$progToken])
            ->assertOk()
            ->assertJsonPath('data.totalCount', 0);

        // Direct DB RLS check as super_admin actor MUST return 0 rows of customer's favorites
        $adminUserId = $this->manifest['users']['admin']['id'];
        $adminDbCount = ActorContext::runAs($adminUserId, static fn ($conn): int => (int) $conn->table('provider_favorites')->count());
        $this->assertSame(0, $adminDbCount, 'Super admin must NEVER see other users favorites under RLS.');

        // Idempotent DELETE (twice -> succeeds cleanly without error)
        $this->deleteJson('/api/v1/favorites/providers/'.$progId, [], ['Authorization' => 'Bearer '.$customerToken])
            ->assertOk()
            ->assertJsonPath('data.isFavorited', false);
        $this->deleteJson('/api/v1/favorites/providers/'.$progId, [], ['Authorization' => 'Bearer '.$customerToken])
            ->assertOk()
            ->assertJsonPath('data.isFavorited', false);

        $this->getJson('/api/v1/favorites/providers', ['Authorization' => 'Bearer '.$customerToken])
            ->assertOk()
            ->assertJsonPath('data.totalCount', 1);
    }

    public function test_openapi_r03_operations_documented(): void
    {
        $yaml = (string) file_get_contents(base_path('openapi/openapi.yaml'));
        foreach ([
            '/api/v1/public/home:',
            '/api/v1/public/operations-policy:',
            '/api/v1/public/categories:',
            '/api/v1/public/categories/{slug}:',
            '/api/v1/public/locations:',
            '/api/v1/search:',
            '/api/v1/public/providers:',
            '/api/v1/public/providers/{slug}:',
            '/api/v1/public/providers/{id}/contact:',
            '/api/v1/public/services:',
            '/api/v1/public/services/{id}:',
            '/api/v1/favorites/providers:',
            '/api/v1/favorites/providers/{providerId}:',
            'operationId: catalogPublicHome',
            'operationId: catalogOperationsPolicy',
            'operationId: catalogCategoryDetail',
            'operationId: catalogMarketplaceSearch',
            'operationId: catalogListProviders',
            'operationId: catalogProviderDetail',
            'operationId: catalogProviderContact',
            'operationId: catalogListServices',
            'operationId: catalogServiceDetail',
            'operationId: favoritesListProviders',
            'operationId: favoritesAddProvider',
            'operationId: favoritesRemoveProvider',
        ] as $needle) {
            $this->assertStringContainsString($needle, $yaml, "OpenAPI missing R03 snippet: {$needle}");
        }
    }
}
