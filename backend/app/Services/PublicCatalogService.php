<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\SearchNormalizer;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;

/**
 * Authoritative R03 Public Catalog, Homepage, Operations Policy, Categories,
 * Providers Directory/Detail, Opt-In Contact, and Services Detail service.
 *
 * Security invariants:
 * - Public reads strictly run on least-privilege `dalilak_reader` (`dalilak_guest` RLS).
 * - Owner/admin previews run strictly inside transaction-local `ActorContext::runAs(...)`
 *   on `dalilak_app` (`dalilak_member` RLS) and NEVER enter shared cache.
 * - Never returns private profile columns, raw qualification document storage paths,
 *   unpublished items to non-owners, or records belonging to suspended owners.
 */
final class PublicCatalogService
{
    public const OPERATIONS_POLICY_CACHE_KEY = 'dalilak:r03:public:operations_policy';

    public const HOME_LANDING_CACHE_KEY = 'dalilak:r03:public:home_landing';

    public const DEFAULT_OPERATIONS_POLICY = [
        'maintenanceMode' => false,
        'maintenanceMessageAr' => '',
        'maintenanceMessageEn' => '',
        'announcementBannerEnabled' => false,
        'announcementBannerTone' => 'info',
        'announcementBannerAr' => '',
        'announcementBannerEn' => '',
    ];

    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    public static function invalidatePublicCatalogCaches(): void
    {
        Cache::forget(self::OPERATIONS_POLICY_CACHE_KEY);
        Cache::forget(self::HOME_LANDING_CACHE_KEY);
    }

    /**
     * Returns active categories with active subcategories (both camelCase ViewModel
     * and snake_case compatibility helper).
     *
     * @return array<int, array<string, mixed>>
     */
    public function getActiveCategoriesWithSubcategories(): array
    {
        $conn = DB::connection('pgsql');
        $parents = $conn->table('categories')
            ->where('is_active', true)
            ->orderBy('sort_order')
            ->orderBy('name_en')
            ->orderBy('id')
            ->get(['id', 'slug', 'name_ar', 'name_en', 'description_ar', 'description_en', 'icon_name', 'sort_order', 'is_active']);

        if ($parents->isEmpty()) {
            return [];
        }

        $childrenByParent = $conn->table('subcategories')
            ->where('is_active', true)
            ->whereIn('category_id', $parents->pluck('id')->all())
            ->orderBy('sort_order')
            ->orderBy('name_en')
            ->orderBy('id')
            ->get(['id', 'category_id', 'slug', 'name_ar', 'name_en', 'description_ar', 'description_en', 'sort_order', 'is_active'])
            ->groupBy('category_id');

        $out = [];
        foreach ($parents as $cat) {
            $subs = [];
            foreach ($childrenByParent->get($cat->id, collect()) as $sub) {
                $subs[] = [
                    'id' => (string) $sub->id,
                    'categoryId' => (string) $sub->category_id,
                    'slug' => (string) $sub->slug,
                    'nameAr' => (string) $sub->name_ar,
                    'nameEn' => (string) $sub->name_en,
                    'descriptionAr' => $sub->description_ar !== null ? (string) $sub->description_ar : null,
                    'descriptionEn' => $sub->description_en !== null ? (string) $sub->description_en : null,
                    'iconName' => null,
                    'sortOrder' => (int) $sub->sort_order,
                    'isActive' => (bool) $sub->is_active,
                ];
            }

            $out[] = [
                'id' => (string) $cat->id,
                'slug' => (string) $cat->slug,
                'nameAr' => (string) $cat->name_ar,
                'nameEn' => (string) $cat->name_en,
                'descriptionAr' => $cat->description_ar !== null ? (string) $cat->description_ar : null,
                'descriptionEn' => $cat->description_en !== null ? (string) $cat->description_en : null,
                'iconName' => $cat->icon_name !== null ? (string) $cat->icon_name : null,
                'sortOrder' => (int) $cat->sort_order,
                'isActive' => (bool) $cat->is_active,
                'subcategories' => $subs,
            ];
        }

        return $out;
    }

    /**
     * Reads public operations policy (`key = 'operations_policy'`) strictly as `dalilak_reader`.
     * Cached for 60 seconds and immediately invalidatable via `invalidatePublicCatalogCaches()`.
     *
     * @return array<string, mixed>
     */
    public function getOperationsPolicy(): array
    {
        return Cache::remember(self::OPERATIONS_POLICY_CACHE_KEY, 60, function (): array {
            $row = DB::connection('pgsql')
                ->table('platform_settings')
                ->select(['value'])
                ->where('key', 'operations_policy')
                ->first();

            if ($row === null || $row->value === null) {
                return self::DEFAULT_OPERATIONS_POLICY;
            }

            $raw = is_string($row->value) ? json_decode($row->value, true) : (array) $row->value;
            if (! is_array($raw)) {
                return self::DEFAULT_OPERATIONS_POLICY;
            }

            $rawTone = $raw['announcementBannerTone'] ?? $raw['announcement_banner_tone'] ?? 'info';
            $tone = in_array($rawTone, ['info', 'warning', 'success'], true)
                ? (string) $rawTone
                : 'info';

            $maintenanceMessageAr = $raw['maintenanceMessageAr'] ?? $raw['maintenance_message_ar'] ?? null;
            $maintenanceMessageEn = $raw['maintenanceMessageEn'] ?? $raw['maintenance_message_en'] ?? null;
            $announcementBannerAr = $raw['announcementBannerAr'] ?? $raw['announcement_banner_ar'] ?? null;
            $announcementBannerEn = $raw['announcementBannerEn'] ?? $raw['announcement_banner_en'] ?? null;

            return [
                'maintenanceMode' => (bool) ($raw['maintenanceMode'] ?? $raw['maintenance_mode'] ?? false),
                'maintenanceMessageAr' => is_string($maintenanceMessageAr) ? trim($maintenanceMessageAr) : '',
                'maintenanceMessageEn' => is_string($maintenanceMessageEn) ? trim($maintenanceMessageEn) : '',
                'announcementBannerEnabled' => (bool) ($raw['announcementBannerEnabled'] ?? $raw['announcement_banner_enabled'] ?? false),
                'announcementBannerTone' => $tone,
                'announcementBannerAr' => is_string($announcementBannerAr) ? trim($announcementBannerAr) : '',
                'announcementBannerEn' => is_string($announcementBannerEn) ? trim($announcementBannerEn) : '',
            ];
        });
    }

    /**
     * Returns public homepage landing aggregates strictly from active/published data.
     *
     * @return array<string, mixed>
     */
    public function getHomeLandingData(): array
    {
        return Cache::remember(self::HOME_LANDING_CACHE_KEY, 60, function (): array {
            $conn = DB::connection('pgsql');
            $categories = $this->getActiveCategoriesWithSubcategories();

            $providerRows = $conn->table('provider_profiles')
                ->where('is_published', true)
                ->orderByDesc('created_at')
                ->limit(24)
                ->get([
                    'id', 'user_id', 'slug', 'display_name', 'headline_ar', 'headline_en',
                    'bio_ar', 'bio_en', 'primary_category_id', 'primary_specialization',
                    'skills', 'years_of_experience', 'experience_summary', 'city', 'area',
                    'delivery_preference', 'verification_status', 'verified_at',
                    'is_available', 'is_published', 'created_at',
                ]);

            $featuredProviders = $this->assembleFeaturedProviders($conn, $categories, $providerRows->all());

            $serviceRows = $conn->table('services')
                ->where('status', 'published')
                ->where('is_active', true)
                ->orderByDesc('created_at')
                ->limit(16)
                ->get([
                    'id', 'provider_id', 'category_id', 'slug', 'title_ar', 'title_en',
                    'description_ar', 'description_en', 'pricing_model', 'price_amount',
                    'currency_code', 'pricing_unit', 'delivery_mode', 'delivery_type',
                    'city', 'cover_image_url', 'status', 'is_active', 'created_at',
                ]);

            $portfolioRows = $conn->table('portfolio_items')
                ->where('is_published', true)
                ->orderByDesc('created_at')
                ->limit(6)
                ->get(['id', 'provider_id', 'title', 'description', 'image_url', 'is_published', 'created_at']);

            $searchSuggestions = $this->buildSearchSuggestionChips($categories, 6);
            $showcaseItems = $this->assembleShowcaseItems(
                $categories,
                $featuredProviders,
                $serviceRows->all(),
                $portfolioRows->all(),
            );

            // Strictly active-only public stats (separate from internal/total catalog rows)
            $activeSubcategoriesCount = array_sum(array_map(
                static fn (array $c): int => count($c['subcategories'] ?? []),
                $categories,
            ));

            return [
                'categories' => $categories,
                'searchSuggestions' => $searchSuggestions,
                'featuredProviders' => $featuredProviders,
                'showcaseItems' => $showcaseItems,
                'stats' => [
                    'activeCategoriesCount' => count($categories),
                    'activeSubcategoriesCount' => $activeSubcategoriesCount,
                    'publishedProvidersCount' => (int) $conn->table('provider_profiles')->where('is_published', true)->count(),
                    'verifiedProvidersCount' => (int) $conn->table('provider_profiles')->where('is_published', true)->where('verification_status', 'verified')->count(),
                    'publishedServicesCount' => (int) $conn->table('services')->where('status', 'published')->where('is_active', true)->count(),
                ],
            ];
        });
    }

    /**
     * Returns active category detail with independent pagination for published services & providers.
     *
     * @return array<string, mixed>|null
     */
    public function getCategoryDetailBySlug(
        string $slug,
        int $servicesPage = 1,
        int $providersPage = 1,
        int $pageSize = 12,
    ): ?array {
        $normalizedSlug = strtolower(trim($slug));
        $servicesPage = max(1, $servicesPage);
        $providersPage = max(1, $providersPage);
        $pageSize = max(1, min(48, $pageSize));

        $allCategoriesWithSubs = $this->getActiveCategoriesWithSubcategories();
        $matched = null;
        foreach ($allCategoriesWithSubs as $cat) {
            if ($cat['slug'] === $normalizedSlug && $cat['isActive']) {
                $matched = $cat;
                break;
            }
        }
        if ($matched === null) {
            return null;
        }

        $conn = DB::connection('pgsql');
        $categoryId = $matched['id'];

        $allCategories = array_map(static function (array $c): array {
            unset($c['subcategories']);

            return $c;
        }, $allCategoriesWithSubs);

        $categoryMeta = $matched;
        unset($categoryMeta['subcategories']);

        $subById = [];
        foreach ($matched['subcategories'] as $sub) {
            $subById[$sub['id']] = $sub;
        }

        // Providers whose primary_category_id matches OR who have at least one published service in this category
        $providersQuery = $conn->table('provider_profiles as pp')
            ->where('pp.is_published', true)
            ->where(static function ($q) use ($categoryId): void {
                $q->where('pp.primary_category_id', $categoryId)
                    ->orWhereExists(static function ($sub) use ($categoryId): void {
                        $sub->selectRaw('1')
                            ->from('services as s')
                            ->whereColumn('s.provider_id', 'pp.id')
                            ->where('s.category_id', $categoryId)
                            ->where('s.status', 'published')
                            ->where('s.is_active', true);
                    });
            });

        $totalProviders = (int) (clone $providersQuery)->count();
        $providerRows = $providersQuery
            ->orderByDesc('pp.created_at')
            ->offset(($providersPage - 1) * $pageSize)
            ->limit($pageSize)
            ->get([
                'pp.id', 'pp.user_id', 'pp.slug', 'pp.display_name', 'pp.headline_ar',
                'pp.headline_en', 'pp.primary_specialization', 'pp.skills', 'pp.city',
                'pp.area', 'pp.years_of_experience', 'pp.is_available', 'pp.verification_status',
            ]);

        $providerIds = $providerRows->pluck('id')->all();
        $providerUserIds = $providerRows->pluck('user_id')->unique()->values()->all();
        $avatars = $this->fetchPublicProfilesMap($conn, $providerUserIds);
        $reviewsMap = $this->fetchReviewAggregatesMap($conn, $providerIds);
        $trustMap = $this->fetchTrustMetricsMap($conn, $providerIds);

        $providers = [];
        foreach ($providerRows as $p) {
            $rev = $reviewsMap[(string) $p->id] ?? null;
            $providers[] = [
                'id' => (string) $p->id,
                'slug' => (string) $p->slug,
                'displayName' => (string) $p->display_name,
                'avatarUrl' => $avatars[(string) $p->user_id]['avatar_url'] ?? null,
                'headlineAr' => $p->headline_ar !== null ? (string) $p->headline_ar : null,
                'headlineEn' => $p->headline_en !== null ? (string) $p->headline_en : null,
                'primarySpecialization' => $p->primary_specialization !== null ? (string) $p->primary_specialization : null,
                'skills' => $this->parsePgTextArray($p->skills),
                'city' => $p->city !== null ? (string) $p->city : null,
                'area' => $p->area !== null ? (string) $p->area : null,
                'yearsOfExperience' => (int) ($p->years_of_experience ?? 0),
                'isAvailable' => (bool) $p->is_available,
                'isVerified' => ((string) $p->verification_status) === 'verified',
                'rating' => $rev['rating'] ?? null,
                'reviewCount' => $rev['reviewCount'] ?? 0,
                'trustMetrics' => $trustMap[(string) $p->id] ?? null,
            ];
        }

        // Published services in this category belonging to published active providers
        $servicesQuery = $conn->table('services as s')
            ->join('provider_profiles as pp', static function ($join): void {
                $join->on('pp.id', '=', 's.provider_id')->where('pp.is_published', '=', true);
            })
            ->where('s.category_id', $categoryId)
            ->where('s.status', 'published')
            ->where('s.is_active', true);

        $totalServices = (int) (clone $servicesQuery)->count();
        $serviceRows = $servicesQuery
            ->orderByDesc('s.created_at')
            ->offset(($servicesPage - 1) * $pageSize)
            ->limit($pageSize)
            ->get([
                's.id', 's.slug', 's.provider_id', 's.category_id', 's.subcategory_id',
                's.title_ar', 's.title_en', 's.description_ar', 's.description_en',
                's.pricing_model', 's.price_amount', 's.currency_code', 's.pricing_unit',
                's.delivery_mode', 's.delivery_type', 's.city', 's.area',
                's.cover_image_url', 's.status', 's.is_active', 's.created_at', 's.updated_at',
                'pp.user_id as p_user_id', 'pp.slug as p_slug', 'pp.display_name as p_display_name',
                'pp.headline_ar as p_headline_ar', 'pp.headline_en as p_headline_en',
                'pp.primary_specialization as p_primary_specialization',
                'pp.city as p_city', 'pp.area as p_area', 'pp.years_of_experience as p_exp',
                'pp.is_available as p_is_available', 'pp.verification_status as p_verification',
            ]);

        $svcUserIds = $serviceRows->pluck('p_user_id')->unique()->values()->all();
        $svcAvatars = $this->fetchPublicProfilesMap($conn, $svcUserIds);

        $services = [];
        foreach ($serviceRows as $row) {
            $providerSummary = [
                'id' => (string) $row->provider_id,
                'userId' => (string) $row->p_user_id,
                'slug' => (string) $row->p_slug,
                'displayName' => (string) $row->p_display_name,
                'avatarUrl' => $svcAvatars[(string) $row->p_user_id]['avatar_url'] ?? null,
                'headlineAr' => $row->p_headline_ar !== null ? (string) $row->p_headline_ar : null,
                'headlineEn' => $row->p_headline_en !== null ? (string) $row->p_headline_en : null,
                'primarySpecialization' => $row->p_primary_specialization !== null ? (string) $row->p_primary_specialization : null,
                'city' => $row->p_city !== null ? (string) $row->p_city : null,
                'area' => $row->p_area !== null ? (string) $row->p_area : null,
                'yearsOfExperience' => (int) ($row->p_exp ?? 0),
                'isAvailable' => (bool) $row->p_is_available,
                'isVerified' => ((string) $row->p_verification) === 'verified',
            ];

            $services[] = $this->mapServiceRowToViewModel(
                $row,
                $providerSummary,
                $categoryMeta,
                $row->subcategory_id !== null ? ($subById[(string) $row->subcategory_id] ?? null) : null,
            );
        }

        $servicesTotalPages = max(1, (int) ceil($totalServices / $pageSize));
        $providersTotalPages = max(1, (int) ceil($totalProviders / $pageSize));

        return [
            'category' => $matched,
            'allCategories' => $allCategories,
            'providers' => $providers,
            'services' => $services,
            'page' => $servicesPage,
            'servicesPage' => $servicesPage,
            'providersPage' => $providersPage,
            'pageSize' => $pageSize,
            'totalProviders' => $totalProviders,
            'totalServices' => $totalServices,
            'totalPages' => max($servicesTotalPages, $providersTotalPages),
            'servicesTotalPages' => $servicesTotalPages,
            'providersTotalPages' => $providersTotalPages,
        ];
    }

    /**
     * Paginated public providers directory (browse or indexed search query).
     *
     * @return array<string, mixed>
     */
    public function listPublishedProviders(?string $rawQuery, int $page = 1, int $pageSize = 12): array
    {
        $page = max(1, $page);
        $pageSize = max(1, min(36, $pageSize));
        $tokenized = SearchNormalizer::tokenize($rawQuery);
        $sanitizedQuery = $tokenized['sanitizedQuery'];

        $conn = DB::connection('pgsql');
        $categories = $this->getActiveCategoriesWithSubcategories();
        $categoryMap = $this->buildCategoryOptionMap($categories);

        if ($sanitizedQuery === '') {
            $query = $conn->table('provider_profiles')->where('is_published', true);
            $totalCount = (int) (clone $query)->count();
            $rows = $query
                ->orderByDesc('created_at')
                ->offset(($page - 1) * $pageSize)
                ->limit($pageSize)
                ->get([
                    'id', 'user_id', 'slug', 'display_name', 'headline_ar', 'headline_en',
                    'bio_ar', 'bio_en', 'primary_category_id', 'primary_specialization',
                    'skills', 'years_of_experience', 'experience_summary', 'city', 'area',
                    'delivery_preference', 'verification_status', 'verified_at',
                    'is_available', 'is_published', 'created_at',
                ]);

            $providerIds = $rows->pluck('id')->all();
            $userIds = $rows->pluck('user_id')->unique()->values()->all();
            $profiles = $this->fetchPublicProfilesMap($conn, $userIds);
            $reviews = $this->fetchReviewAggregatesMap($conn, $providerIds);
            $trust = $this->fetchTrustMetricsMap($conn, $providerIds);

            $providers = [];
            foreach ($rows as $row) {
                $rev = $reviews[(string) $row->id] ?? null;
                $providers[] = $this->mapProviderSummaryRow(
                    $row,
                    $profiles[(string) $row->user_id] ?? null,
                    $categoryMap,
                    $rev['rating'] ?? null,
                    $rev['reviewCount'] ?? 0,
                    $trust[(string) $row->id] ?? null,
                );
            }

            $totalPages = $totalCount > 0 ? (int) ceil($totalCount / $pageSize) : 0;

            return [
                'providers' => $providers,
                'totalCount' => $totalCount,
                'page' => $page,
                'pageSize' => $pageSize,
                'totalPages' => $totalPages,
                'hasNextPage' => $page < $totalPages,
                'hasPreviousPage' => $page > 1,
                'query' => '',
            ];
        }

        // Indexed search path via public.search_marketplace
        $rpcRow = $conn->selectOne(
            'SELECT public.search_marketplace(p_scope => ?, p_tokens => ?::text[], p_core_tokens => ?::text[], p_normalized_query => ?, p_sort => ?, p_page => ?, p_page_size => ?) AS payload',
            [
                'providers',
                SearchNormalizer::toPgTextArray($tokenized['tokens']),
                SearchNormalizer::toPgTextArray($tokenized['coreTokens']),
                $tokenized['normalizedQuery'],
                'relevance',
                $page,
                $pageSize,
            ],
        );

        $payload = is_string($rpcRow?->payload ?? null) ? json_decode((string) $rpcRow->payload, true) : [];
        $rpcItems = is_array($payload['providers']['items'] ?? null) ? $payload['providers']['items'] : [];
        $totalCount = max(0, (int) ($payload['providers']['total'] ?? 0));
        $totalPages = $totalCount > 0 ? (int) ceil($totalCount / $pageSize) : 0;

        if ($rpcItems === []) {
            return [
                'providers' => [],
                'totalCount' => $totalCount,
                'page' => $page,
                'pageSize' => $pageSize,
                'totalPages' => $totalPages,
                'hasNextPage' => false,
                'hasPreviousPage' => $page > 1,
                'query' => $sanitizedQuery,
            ];
        }

        $providerIds = array_map(static fn (array $item): string => (string) $item['id'], $rpcItems);
        $rows = $conn->table('provider_profiles')
            ->whereIn('id', $providerIds)
            ->where('is_published', true)
            ->get([
                'id', 'user_id', 'slug', 'display_name', 'headline_ar', 'headline_en',
                'bio_ar', 'bio_en', 'primary_category_id', 'primary_specialization',
                'skills', 'years_of_experience', 'experience_summary', 'city', 'area',
                'delivery_preference', 'verification_status', 'verified_at',
                'is_available', 'is_published', 'created_at',
            ])
            ->keyBy('id');

        $userIds = $rows->pluck('user_id')->unique()->values()->all();
        $profiles = $this->fetchPublicProfilesMap($conn, $userIds);
        $trust = $this->fetchTrustMetricsMap($conn, $providerIds);

        $providers = [];
        foreach ($rpcItems as $item) {
            $row = $rows->get((string) $item['id']);
            if ($row === null) {
                continue;
            }
            $reviewCount = max(0, (int) ($item['review_count'] ?? 0));
            $avg = $item['avg_rating'] !== null ? (float) $item['avg_rating'] : null;
            $rating = ($reviewCount > 0 && $avg !== null && $avg > 0) ? round($avg, 1) : null;

            $providers[] = $this->mapProviderSummaryRow(
                $row,
                $profiles[(string) $row->user_id] ?? null,
                $categoryMap,
                $rating,
                $reviewCount,
                $trust[(string) $row->id] ?? null,
            );
        }

        return [
            'providers' => $providers,
            'totalCount' => $totalCount,
            'page' => $page,
            'pageSize' => $pageSize,
            'totalPages' => $totalPages,
            'hasNextPage' => $page < $totalPages,
            'hasPreviousPage' => $page > 1,
            'query' => $sanitizedQuery,
        ];
    }

    /**
     * Public provider detail (or authenticated owner preview) matching `PublicProviderProfileViewModel`.
     *
     * @return array<string, mixed>|null
     */
    public function getProviderDetailBySlug(string $slug, ?string $actorId = null): ?array
    {
        $normalizedSlug = strtolower(trim($slug));
        if ($normalizedSlug === '') {
            return null;
        }

        $categories = $this->getActiveCategoriesWithSubcategories();

        if ($actorId !== null) {
            return ActorContext::runAs(
                $actorId,
                fn (ConnectionInterface $conn): ?array => $this->assembleProviderDetail($conn, $normalizedSlug, $actorId, $categories),
            );
        }

        return $this->assembleProviderDetail(DB::connection('pgsql'), $normalizedSlug, null, $categories);
    }

    /**
     * Opt-in public contact disclosure (`GET /api/v1/public/providers/{id}/contact`).
     * Accepts either `provider_profiles.id` or `profiles.id` (`user_id`).
     *
     * @return array{phone: string|null, contactEmail: string|null, isPhoneVisible: bool, isEmailVisible: bool}|null
     */
    public function getProviderPublicContact(string $id): ?array
    {
        $trimmed = trim($id);
        if (preg_match(self::UUID_REGEX, $trimmed) !== 1) {
            return null;
        }

        $conn = DB::connection('pgsql');

        // Resolve provider_profiles.id -> user_id when caller passes provider profile ID
        $providerRow = $conn->table('provider_profiles')
            ->where('id', $trimmed)
            ->orWhere('user_id', $trimmed)
            ->first(['id', 'user_id', 'is_published']);

        if ($providerRow === null || ! (bool) $providerRow->is_published) {
            return null;
        }

        $rows = $conn->select(
            'SELECT phone, contact_email, is_phone_visible, is_email_visible FROM public.get_public_provider_contact(?::uuid)',
            [(string) $providerRow->user_id],
        );

        if ($rows === []) {
            return null;
        }

        $row = $rows[0];
        $isPhoneVisible = (bool) $row->is_phone_visible;
        $isEmailVisible = (bool) $row->is_email_visible;

        return [
            'phone' => $isPhoneVisible && $row->phone !== null ? (string) $row->phone : null,
            'contactEmail' => $isEmailVisible && $row->contact_email !== null ? (string) $row->contact_email : null,
            'isPhoneVisible' => $isPhoneVisible,
            'isEmailVisible' => $isEmailVisible,
        ];
    }

    /**
     * Public service detail (or authenticated owner/admin preview) matching `PublicServiceDetailViewModel`.
     *
     * @return array<string, mixed>|null
     */
    public function getServiceDetail(string $idOrSlug, ?string $actorId = null, bool $isAdmin = false): ?array
    {
        $trimmed = trim($idOrSlug);
        if ($trimmed === '') {
            return null;
        }

        $categories = $this->getActiveCategoriesWithSubcategories();

        if ($actorId !== null) {
            return ActorContext::runAs(
                $actorId,
                fn (ConnectionInterface $conn): ?array => $this->assembleServiceDetail($conn, $trimmed, $actorId, $isAdmin, $categories),
            );
        }

        return $this->assembleServiceDetail(DB::connection('pgsql'), $trimmed, null, false, $categories);
    }

    /**
     * @param  array<int, array<string, mixed>>  $categories
     * @return array<string, mixed>|null
     */
    private function assembleProviderDetail(
        ConnectionInterface $conn,
        string $normalizedSlug,
        ?string $actorId,
        array $categories,
    ): ?array {
        $provider = $conn->table('provider_profiles')
            ->where('slug', $normalizedSlug)
            ->first([
                'id', 'user_id', 'slug', 'display_name', 'headline_ar', 'headline_en',
                'bio_ar', 'bio_en', 'primary_category_id', 'primary_specialization',
                'skills', 'years_of_experience', 'experience_summary', 'city', 'area',
                'delivery_preference', 'verification_status', 'verified_at',
                'is_available', 'is_published', 'created_at',
            ]);

        if ($provider === null) {
            return null;
        }

        $isOwner = $actorId !== null && $actorId === (string) $provider->user_id;
        if (! (bool) $provider->is_published && ! $isOwner) {
            return null;
        }

        // For non-owner viewers, double-check owner is in public_profiles (active & non-suspended)
        $pubProfile = $conn->table('public_profiles')
            ->where('id', (string) $provider->user_id)
            ->first(['id', 'avatar_url', 'city', 'area']);

        if (! $isOwner && $pubProfile === null) {
            return null;
        }

        // Qualifications: owner sees own rows (without leaking storage paths in response); public strictly reads public_qualifications view
        if ($isOwner) {
            $qualRows = $conn->table('qualifications')
                ->where('provider_id', (string) $provider->id)
                ->orderByDesc('created_at')
                ->get(['id', 'title', 'institution_name', 'credential_type', 'issue_year', 'document_storage_path', 'verification_status', 'verified_at', 'created_at']);
            $qualifications = $qualRows->map(static fn (object $q): array => [
                'id' => (string) $q->id,
                'title' => (string) $q->title,
                'institutionName' => $q->institution_name !== null ? (string) $q->institution_name : null,
                'credentialType' => (string) $q->credential_type,
                'issueYear' => $q->issue_year !== null ? (int) $q->issue_year : null,
                'hasSupportingDocument' => $q->document_storage_path !== null && trim((string) $q->document_storage_path) !== '',
                'verificationStatus' => (string) $q->verification_status,
                'verifiedAt' => $q->verified_at !== null ? (string) $q->verified_at : null,
                'createdAt' => (string) $q->created_at,
            ])->all();
        } else {
            $qualRows = $conn->table('public_qualifications')
                ->where('provider_id', (string) $provider->id)
                ->orderByDesc('created_at')
                ->get(['id', 'title', 'institution_name', 'credential_type', 'issue_year', 'has_supporting_document', 'verification_status', 'verified_at', 'created_at']);
            $qualifications = $qualRows->map(static fn (object $q): array => [
                'id' => (string) $q->id,
                'title' => (string) $q->title,
                'institutionName' => $q->institution_name !== null ? (string) $q->institution_name : null,
                'credentialType' => (string) $q->credential_type,
                'issueYear' => $q->issue_year !== null ? (int) $q->issue_year : null,
                'hasSupportingDocument' => (bool) $q->has_supporting_document,
                'verificationStatus' => (string) $q->verification_status,
                'verifiedAt' => $q->verified_at !== null ? (string) $q->verified_at : null,
                'createdAt' => (string) $q->created_at,
            ])->all();
        }

        // Services
        $svcQuery = $conn->table('services')
            ->where('provider_id', (string) $provider->id)
            ->where('is_active', true);
        if (! $isOwner) {
            $svcQuery->where('status', 'published');
        }
        $services = $svcQuery->orderByDesc('created_at')
            ->get([
                'id', 'slug', 'title_ar', 'title_en', 'description_ar', 'description_en',
                'pricing_model', 'price_amount', 'currency_code', 'pricing_unit',
                'delivery_mode', 'delivery_type', 'cover_image_url', 'city', 'area', 'status',
            ])
            ->map(static fn (object $s): array => [
                'id' => (string) $s->id,
                'slug' => (string) $s->slug,
                'titleAr' => (string) $s->title_ar,
                'titleEn' => $s->title_en !== null ? (string) $s->title_en : null,
                'descriptionAr' => (string) $s->description_ar,
                'descriptionEn' => $s->description_en !== null ? (string) $s->description_en : null,
                'pricingModel' => (string) $s->pricing_model,
                'priceAmount' => $s->price_amount !== null ? (float) $s->price_amount : null,
                'currencyCode' => trim((string) ($s->currency_code ?: 'YER')),
                'pricingUnit' => $s->pricing_unit !== null ? (string) $s->pricing_unit : null,
                'deliveryMode' => (string) $s->delivery_mode,
                'deliveryType' => (string) ($s->delivery_type ?? 'both'),
                'coverImageUrl' => $s->cover_image_url !== null ? (string) $s->cover_image_url : null,
                'city' => $s->city !== null ? (string) $s->city : null,
                'area' => $s->area !== null ? (string) $s->area : null,
                'status' => (string) $s->status,
            ])->all();

        // Published portfolio items
        $portfolioRows = $conn->table('portfolio_items')
            ->where('provider_id', (string) $provider->id)
            ->where('is_published', true)
            ->orderByDesc('created_at')
            ->get(['id', 'provider_id', 'title', 'description', 'image_url', 'is_published', 'created_at']);

        $portfolioItems = [];
        foreach ($portfolioRows as $idx => $item) {
            $portfolioItems[] = [
                'id' => (string) $item->id,
                'providerId' => (string) $item->provider_id,
                'serviceId' => null,
                'categoryId' => null,
                'titleAr' => (string) $item->title,
                'titleEn' => (string) $item->title,
                'descriptionAr' => (string) ($item->description ?? ''),
                'descriptionEn' => $item->description !== null ? (string) $item->description : null,
                'coverImageUrl' => (string) $item->image_url,
                'projectUrl' => null,
                'completedAt' => null,
                'sortOrder' => $idx,
                'isPublished' => (bool) $item->is_published,
            ];
        }

        // Visible reviews + reviewer public profile
        $rawReviews = $conn->table('reviews')
            ->where('provider_id', (string) $provider->id)
            ->where('is_visible', true)
            ->orderByDesc('created_at')
            ->get(['id', 'customer_id', 'rating', 'comment', 'created_at']);

        $reviewerIds = $rawReviews->pluck('customer_id')->filter()->unique()->values()->all();
        $reviewerProfiles = $this->fetchPublicProfilesMap($conn, $reviewerIds);

        $reviewCount = $rawReviews->count();
        $averageRating = null;
        if ($reviewCount > 0) {
            $sum = $rawReviews->sum(static fn (object $r): float => (float) $r->rating);
            $averageRating = round($sum / $reviewCount, 1);
        }

        $reviews = $rawReviews->map(static function (object $r) use ($reviewerProfiles): array {
            $revProf = $reviewerProfiles[(string) $r->customer_id] ?? null;

            return [
                'id' => (string) $r->id,
                'rating' => (int) $r->rating,
                'comment' => $r->comment !== null ? (string) $r->comment : null,
                'createdAt' => (string) $r->created_at,
                'reviewerName' => isset($revProf['full_name']) && trim((string) $revProf['full_name']) !== ''
                    ? trim((string) $revProf['full_name'])
                    : null,
                'reviewerAvatarUrl' => $revProf['avatar_url'] ?? null,
            ];
        })->all();

        // Opt-in contact disclosure (owner sees own settings; public calls get_public_provider_contact)
        $isPhoneVisible = false;
        $isEmailVisible = false;
        $contactPhone = null;
        $contactEmail = null;

        if ($isOwner) {
            $ownProfile = $conn->table('profiles')
                ->where('id', (string) $provider->user_id)
                ->first(['phone', 'contact_email', 'is_phone_visible', 'is_email_visible']);
            if ($ownProfile !== null) {
                $isPhoneVisible = (bool) $ownProfile->is_phone_visible;
                $isEmailVisible = (bool) $ownProfile->is_email_visible;
                $contactPhone = $ownProfile->phone !== null ? (string) $ownProfile->phone : null;
                $contactEmail = $ownProfile->contact_email !== null ? (string) $ownProfile->contact_email : null;
            }
        } else {
            $contactRows = $conn->select(
                'SELECT phone, contact_email, is_phone_visible, is_email_visible FROM public.get_public_provider_contact(?::uuid)',
                [(string) $provider->user_id],
            );
            if ($contactRows !== []) {
                $c = $contactRows[0];
                $isPhoneVisible = (bool) $c->is_phone_visible;
                $isEmailVisible = (bool) $c->is_email_visible;
                $contactPhone = $isPhoneVisible && $c->phone !== null ? (string) $c->phone : null;
                $contactEmail = $isEmailVisible && $c->contact_email !== null ? (string) $c->contact_email : null;
            }
        }

        $categoryMap = $this->buildCategoryOptionMap($categories);
        $trustMap = $this->fetchTrustMetricsMap($conn, [(string) $provider->id]);

        return [
            'id' => (string) $provider->id,
            'userId' => (string) $provider->user_id,
            'slug' => (string) $provider->slug,
            'displayName' => (string) $provider->display_name,
            'avatarUrl' => $pubProfile?->avatar_url !== null ? (string) $pubProfile->avatar_url : null,
            'headlineAr' => $provider->headline_ar !== null ? (string) $provider->headline_ar : null,
            'headlineEn' => $provider->headline_en !== null ? (string) $provider->headline_en : null,
            'bioAr' => $provider->bio_ar !== null ? (string) $provider->bio_ar : null,
            'bioEn' => $provider->bio_en !== null ? (string) $provider->bio_en : null,
            'primaryCategory' => $provider->primary_category_id !== null
                ? ($categoryMap[(string) $provider->primary_category_id] ?? null)
                : null,
            'primarySpecialization' => $provider->primary_specialization !== null ? (string) $provider->primary_specialization : null,
            'skills' => $this->parsePgTextArray($provider->skills),
            'yearsOfExperience' => (int) ($provider->years_of_experience ?? 0),
            'experienceSummary' => $provider->experience_summary !== null ? (string) $provider->experience_summary : null,
            'city' => $provider->city !== null ? (string) $provider->city : ($pubProfile?->city !== null ? (string) $pubProfile->city : null),
            'area' => $provider->area !== null ? (string) $provider->area : ($pubProfile?->area !== null ? (string) $pubProfile->area : null),
            'deliveryPreference' => (string) ($provider->delivery_preference ?? 'both'),
            'verificationStatus' => (string) $provider->verification_status,
            'verifiedAt' => $provider->verified_at !== null ? (string) $provider->verified_at : null,
            'isAvailable' => (bool) $provider->is_available,
            'isPublished' => (bool) $provider->is_published,
            'isOwner' => $isOwner,
            'isOwnerPreview' => $isOwner && ! (bool) $provider->is_published,
            'createdAt' => (string) $provider->created_at,
            'qualifications' => $qualifications,
            'services' => $services,
            'portfolioItems' => $portfolioItems,
            'reviews' => $reviews,
            'rating' => $averageRating,
            'reviewCount' => $reviewCount,
            'trustMetrics' => $trustMap[(string) $provider->id] ?? null,
            'contactPhone' => $contactPhone,
            'contactEmail' => $contactEmail,
            'isPhoneVisible' => $isPhoneVisible,
            'isEmailVisible' => $isEmailVisible,
        ];
    }

    /**
     * @param  array<int, array<string, mixed>>  $categories
     * @return array<string, mixed>|null
     */
    private function assembleServiceDetail(
        ConnectionInterface $conn,
        string $idOrSlug,
        ?string $actorId,
        bool $isAdmin,
        array $categories,
    ): ?array {
        $isUuid = preg_match(self::UUID_REGEX, $idOrSlug) === 1;
        $serviceRow = $conn->table('services')
            ->where($isUuid ? 'id' : 'slug', $isUuid ? $idOrSlug : strtolower($idOrSlug))
            ->first([
                'id', 'provider_id', 'category_id', 'subcategory_id', 'slug',
                'title_ar', 'title_en', 'description_ar', 'description_en',
                'pricing_model', 'price_amount', 'currency_code', 'pricing_unit',
                'delivery_mode', 'delivery_type', 'city', 'area', 'cover_image_url',
                'status', 'is_active', 'created_at', 'updated_at',
            ]);

        if ($serviceRow === null) {
            return null;
        }

        $providerRow = $conn->table('provider_profiles')
            ->where('id', (string) $serviceRow->provider_id)
            ->first([
                'id', 'user_id', 'slug', 'display_name', 'headline_ar', 'headline_en',
                'primary_specialization', 'city', 'area', 'years_of_experience',
                'is_available', 'is_published', 'verification_status',
            ]);

        if ($providerRow === null) {
            return null;
        }

        $isOwner = $actorId !== null && $actorId === (string) $providerRow->user_id;
        $effectiveStatus = (string) ($serviceRow->status ?? ((bool) $serviceRow->is_active ? 'published' : 'inactive'));

        if (($effectiveStatus !== 'published' || ! (bool) $providerRow->is_published || ! (bool) $serviceRow->is_active) && ! $isOwner && ! $isAdmin) {
            return null;
        }

        $pubProfile = $conn->table('public_profiles')
            ->where('id', (string) $providerRow->user_id)
            ->first(['id', 'avatar_url', 'city', 'area']);

        if (! $isOwner && ! $isAdmin && $pubProfile === null) {
            return null;
        }

        // Opt-in contact
        $isPhoneVisible = false;
        $isEmailVisible = false;
        $contactPhone = null;
        $contactEmail = null;

        if ($isOwner) {
            $ownProfile = $conn->table('profiles')
                ->where('id', (string) $providerRow->user_id)
                ->first(['phone', 'contact_email', 'is_phone_visible', 'is_email_visible']);
            if ($ownProfile !== null) {
                $isPhoneVisible = (bool) $ownProfile->is_phone_visible;
                $isEmailVisible = (bool) $ownProfile->is_email_visible;
                $contactPhone = $ownProfile->phone !== null ? (string) $ownProfile->phone : null;
                $contactEmail = $ownProfile->contact_email !== null ? (string) $ownProfile->contact_email : null;
            }
        } else {
            $contactRows = $conn->select(
                'SELECT phone, contact_email, is_phone_visible, is_email_visible FROM public.get_public_provider_contact(?::uuid)',
                [(string) $providerRow->user_id],
            );
            if ($contactRows !== []) {
                $c = $contactRows[0];
                $isPhoneVisible = (bool) $c->is_phone_visible;
                $isEmailVisible = (bool) $c->is_email_visible;
                $contactPhone = $isPhoneVisible && $c->phone !== null ? (string) $c->phone : null;
                $contactEmail = $isEmailVisible && $c->contact_email !== null ? (string) $c->contact_email : null;
            }
        }

        $revAgg = $this->fetchReviewAggregatesMap($conn, [(string) $providerRow->id]);
        $providerRating = $revAgg[(string) $providerRow->id]['rating'] ?? null;
        $providerReviewCount = $revAgg[(string) $providerRow->id]['reviewCount'] ?? 0;

        $providerSummary = [
            'id' => (string) $providerRow->id,
            'userId' => (string) $providerRow->user_id,
            'slug' => (string) $providerRow->slug,
            'displayName' => (string) $providerRow->display_name,
            'avatarUrl' => $pubProfile?->avatar_url !== null ? (string) $pubProfile->avatar_url : null,
            'headlineAr' => $providerRow->headline_ar !== null ? (string) $providerRow->headline_ar : null,
            'headlineEn' => $providerRow->headline_en !== null ? (string) $providerRow->headline_en : null,
            'primarySpecialization' => $providerRow->primary_specialization !== null ? (string) $providerRow->primary_specialization : null,
            'city' => $providerRow->city !== null ? (string) $providerRow->city : ($pubProfile?->city !== null ? (string) $pubProfile->city : null),
            'area' => $providerRow->area !== null ? (string) $providerRow->area : ($pubProfile?->area !== null ? (string) $pubProfile->area : null),
            'yearsOfExperience' => (int) ($providerRow->years_of_experience ?? 0),
            'isAvailable' => (bool) $providerRow->is_available,
            'isVerified' => ((string) $providerRow->verification_status) === 'verified',
            'rating' => $providerRating,
            'reviewCount' => $providerReviewCount,
            'contactPhone' => $contactPhone,
            'contactEmail' => $contactEmail,
        ];

        [$catById, $subById] = $this->buildCategoryAndSubMaps($categories);
        $serviceVm = $this->mapServiceRowToViewModel(
            $serviceRow,
            $providerSummary,
            $catById[(string) $serviceRow->category_id] ?? null,
            $serviceRow->subcategory_id !== null ? ($subById[(string) $serviceRow->subcategory_id] ?? null) : null,
        );

        // Related published services in the same category (always read strictly via public guest role)
        $publicConn = DB::connection('pgsql');
        $relatedRows = $publicConn->table('services as s')
            ->join('provider_profiles as pp', static function ($join): void {
                $join->on('pp.id', '=', 's.provider_id')->where('pp.is_published', '=', true);
            })
            ->where('s.status', 'published')
            ->where('s.is_active', true)
            ->where('s.category_id', (string) $serviceRow->category_id)
            ->where('s.id', '!=', (string) $serviceRow->id)
            ->orderByDesc('s.created_at')
            ->limit(3)
            ->get([
                's.id', 's.slug', 's.provider_id', 's.category_id', 's.subcategory_id',
                's.title_ar', 's.title_en', 's.description_ar', 's.description_en',
                's.pricing_model', 's.price_amount', 's.currency_code', 's.pricing_unit',
                's.delivery_mode', 's.delivery_type', 's.city', 's.area', 's.cover_image_url',
                's.status', 's.is_active', 's.created_at', 's.updated_at',
                'pp.user_id as p_user_id', 'pp.slug as p_slug', 'pp.display_name as p_display_name',
                'pp.headline_ar as p_headline_ar', 'pp.headline_en as p_headline_en',
                'pp.primary_specialization as p_primary_specialization',
                'pp.city as p_city', 'pp.area as p_area', 'pp.years_of_experience as p_exp',
                'pp.is_available as p_is_available', 'pp.verification_status as p_verification',
            ]);

        $relProfiles = $this->fetchPublicProfilesMap($publicConn, $relatedRows->pluck('p_user_id')->unique()->values()->all());
        $relatedServices = [];
        foreach ($relatedRows as $r) {
            $relProv = [
                'id' => (string) $r->provider_id,
                'userId' => (string) $r->p_user_id,
                'slug' => (string) $r->p_slug,
                'displayName' => (string) $r->p_display_name,
                'avatarUrl' => $relProfiles[(string) $r->p_user_id]['avatar_url'] ?? null,
                'headlineAr' => $r->p_headline_ar !== null ? (string) $r->p_headline_ar : null,
                'headlineEn' => $r->p_headline_en !== null ? (string) $r->p_headline_en : null,
                'primarySpecialization' => $r->p_primary_specialization !== null ? (string) $r->p_primary_specialization : null,
                'city' => $r->p_city !== null ? (string) $r->p_city : null,
                'area' => $r->p_area !== null ? (string) $r->p_area : null,
                'yearsOfExperience' => (int) ($r->p_exp ?? 0),
                'isAvailable' => (bool) $r->p_is_available,
                'isVerified' => ((string) $r->p_verification) === 'verified',
            ];
            $relatedServices[] = $this->mapServiceRowToViewModel(
                $r,
                $relProv,
                $catById[(string) $r->category_id] ?? null,
                $r->subcategory_id !== null ? ($subById[(string) $r->subcategory_id] ?? null) : null,
            );
        }

        return [
            'service' => $serviceVm,
            'isOwner' => $isOwner,
            'isOwnerPreview' => $isOwner && $effectiveStatus !== 'published',
            'relatedServices' => $relatedServices,
            'providerRating' => $providerRating,
            'providerReviewCount' => $providerReviewCount,
            'contactPhone' => $contactPhone,
            'contactEmail' => $contactEmail,
            'isPhoneVisible' => $isPhoneVisible,
            'isEmailVisible' => $isEmailVisible,
        ];
    }

    /**
     * @param  array<int, array<string, mixed>>  $categories
     * @param  array<int, object>  $providerRows
     * @return array<int, array<string, mixed>>
     */
    private function assembleFeaturedProviders(ConnectionInterface $conn, array $categories, array $providerRows): array
    {
        if ($providerRows === []) {
            return [];
        }

        $userIds = array_values(array_unique(array_map(static fn (object $p): string => (string) $p->user_id, $providerRows)));
        $providerIds = array_map(static fn (object $p): string => (string) $p->id, $providerRows);

        $profiles = $this->fetchPublicProfilesMap($conn, $userIds);
        $reviews = $this->fetchReviewAggregatesMap($conn, $providerIds);
        $categoryMap = $this->buildCategoryOptionMap($categories);

        $vms = [];
        foreach ($providerRows as $p) {
            if (! isset($profiles[(string) $p->user_id])) {
                continue;
            }
            $rev = $reviews[(string) $p->id] ?? null;
            $vms[] = $this->mapProviderSummaryRow(
                $p,
                $profiles[(string) $p->user_id],
                $categoryMap,
                $rev['rating'] ?? null,
                $rev['reviewCount'] ?? 0,
                null,
            );
        }

        usort($vms, static function (array $a, array $b): int {
            $ver = ((int) ($b['verificationStatus'] === 'verified')) <=> ((int) ($a['verificationStatus'] === 'verified'));
            if ($ver !== 0) {
                return $ver;
            }
            $avail = ((int) $b['isAvailable']) <=> ((int) $a['isAvailable']);
            if ($avail !== 0) {
                return $avail;
            }
            $rat = ((float) ($b['rating'] ?? 0)) <=> ((float) ($a['rating'] ?? 0));
            if ($rat !== 0) {
                return $rat;
            }
            $exp = ((int) $b['yearsOfExperience']) <=> ((int) $a['yearsOfExperience']);
            if ($exp !== 0) {
                return $exp;
            }

            return strcmp((string) $b['createdAt'], (string) $a['createdAt']);
        });

        return array_slice($vms, 0, 6);
    }

    /**
     * @param  array<int, array<string, mixed>>  $categories
     * @param  array<int, array<string, mixed>>  $featuredProviders
     * @param  array<int, object>  $serviceRows
     * @param  array<int, object>  $portfolioRows
     * @return array<int, array<string, mixed>>
     */
    private function assembleShowcaseItems(
        array $categories,
        array $featuredProviders,
        array $serviceRows,
        array $portfolioRows,
    ): array {
        $providerById = [];
        foreach ($featuredProviders as $p) {
            $providerById[$p['id']] = $p;
        }
        $catById = [];
        foreach ($categories as $c) {
            $catById[$c['id']] = ['nameAr' => $c['nameAr'], 'nameEn' => $c['nameEn']];
        }

        $pickedServices = [];
        $remainingServices = [];
        $seenCats = [];

        foreach ($serviceRows as $svc) {
            $prov = $providerById[(string) $svc->provider_id] ?? null;
            if ($prov === null) {
                continue;
            }
            if (! isset($seenCats[(string) $svc->category_id]) && count($pickedServices) < 5) {
                $seenCats[(string) $svc->category_id] = true;
                $pickedServices[] = $this->toHomeShowcaseServiceCard($svc, $prov, $catById[(string) $svc->category_id] ?? null);
            } else {
                $remainingServices[] = $svc;
            }
        }

        $providerCards = array_map(static fn (array $p): array => [
            'kind' => 'provider',
            'id' => $p['id'],
            'slug' => $p['slug'],
            'displayName' => $p['displayName'],
            'avatarUrl' => $p['avatarUrl'],
            'headlineAr' => $p['headlineAr'],
            'headlineEn' => $p['headlineEn'],
            'primarySpecialization' => $p['primarySpecialization'],
            'categoryNameAr' => $p['primaryCategory']['nameAr'] ?? null,
            'categoryNameEn' => $p['primaryCategory']['nameEn'] ?? null,
            'city' => $p['city'],
            'area' => $p['area'],
            'yearsOfExperience' => $p['yearsOfExperience'],
            'isVerified' => $p['verificationStatus'] === 'verified',
            'isAvailable' => $p['isAvailable'],
            'skills' => array_slice($p['skills'], 0, 3),
            'rating' => $p['rating'],
            'reviewCount' => $p['reviewCount'],
        ], array_slice($featuredProviders, 0, 3));

        $portfolioCards = [];
        $seenPortProviders = [];
        foreach ($portfolioRows as $row) {
            if (count($portfolioCards) >= 2) {
                break;
            }
            $pid = (string) $row->provider_id;
            $prov = $providerById[$pid] ?? null;
            $img = (string) ($row->image_url ?? '');
            $title = (string) ($row->title ?? '');
            if ($prov === null || $img === '' || $title === '' || isset($seenPortProviders[$pid])) {
                continue;
            }
            $seenPortProviders[$pid] = true;
            $portfolioCards[] = [
                'kind' => 'portfolio',
                'id' => (string) $row->id,
                'title' => $title,
                'description' => $row->description !== null ? (string) $row->description : null,
                'imageUrl' => $img,
                'providerSlug' => $prov['slug'],
                'providerDisplayName' => $prov['displayName'],
                'providerAvatarUrl' => $prov['avatarUrl'],
                'providerIsVerified' => $prov['verificationStatus'] === 'verified',
                'categoryNameAr' => $prov['primaryCategory']['nameAr'] ?? null,
                'categoryNameEn' => $prov['primaryCategory']['nameEn'] ?? null,
            ];
        }

        $interleaved = [];
        $sIdx = 0;
        $pIdx = 0;
        $fIdx = 0;
        while (count($interleaved) < 9 && ($sIdx < count($pickedServices) || $pIdx < count($providerCards) || $fIdx < count($portfolioCards))) {
            if ($sIdx < count($pickedServices)) {
                $interleaved[] = $pickedServices[$sIdx++];
            }
            if (count($interleaved) < 9 && $pIdx < count($providerCards)) {
                $interleaved[] = $providerCards[$pIdx++];
            }
            if (count($interleaved) < 9 && $sIdx < count($pickedServices)) {
                $interleaved[] = $pickedServices[$sIdx++];
            }
            if (count($interleaved) < 9 && $fIdx < count($portfolioCards)) {
                $interleaved[] = $portfolioCards[$fIdx++];
            }
        }

        foreach ($remainingServices as $svc) {
            if (count($interleaved) >= 9) {
                break;
            }
            $prov = $providerById[(string) $svc->provider_id] ?? null;
            if ($prov === null) {
                continue;
            }
            $interleaved[] = $this->toHomeShowcaseServiceCard($svc, $prov, $catById[(string) $svc->category_id] ?? null);
        }

        return $interleaved;
    }

    /**
     * @param  array<string, mixed>  $prov
     * @param  array{nameAr: string, nameEn: string}|null  $cat
     * @return array<string, mixed>
     */
    private function toHomeShowcaseServiceCard(object $svc, array $prov, ?array $cat): array
    {
        return [
            'kind' => 'service',
            'id' => (string) $svc->id,
            'slug' => (string) $svc->slug,
            'titleAr' => (string) $svc->title_ar,
            'titleEn' => $svc->title_en !== null ? (string) $svc->title_en : null,
            'descriptionAr' => (string) $svc->description_ar,
            'descriptionEn' => $svc->description_en !== null ? (string) $svc->description_en : null,
            'coverImageUrl' => $svc->cover_image_url !== null ? (string) $svc->cover_image_url : null,
            'pricingModel' => (string) $svc->pricing_model,
            'priceAmount' => $svc->price_amount !== null ? (float) $svc->price_amount : null,
            'currencyCode' => trim((string) ($svc->currency_code ?: 'YER')),
            'pricingUnit' => $svc->pricing_unit !== null ? (string) $svc->pricing_unit : null,
            'deliveryType' => $this->resolveDeliveryType($svc),
            'city' => $svc->city !== null ? (string) $svc->city : ($prov['city'] ?? null),
            'categoryNameAr' => $cat['nameAr'] ?? null,
            'categoryNameEn' => $cat['nameEn'] ?? null,
            'providerDisplayName' => $prov['displayName'],
            'providerAvatarUrl' => $prov['avatarUrl'],
            'providerIsVerified' => $prov['verificationStatus'] === 'verified',
            'providerRating' => $prov['rating'],
            'providerReviewCount' => $prov['reviewCount'],
        ];
    }

    /**
     * @param  array<int, array<string, mixed>>  $categories
     * @return array<int, array<string, mixed>>
     */
    public function buildSearchSuggestionChips(array $categories, int $limit = 8): array
    {
        $chips = [];
        foreach ($categories as $cat) {
            if (! ($cat['isActive'] ?? true)) {
                continue;
            }
            $chips[] = [
                'id' => 'cat-'.$cat['slug'],
                'labelAr' => $cat['nameAr'],
                'labelEn' => $cat['nameEn'],
                'query' => $cat['nameAr'],
                'categorySlug' => $cat['slug'],
                'subcategorySlug' => null,
            ];
            if (count($chips) >= $limit) {
                break;
            }
        }

        if (count($chips) < $limit) {
            foreach ($categories as $cat) {
                foreach ($cat['subcategories'] ?? [] as $sub) {
                    if (! ($sub['isActive'] ?? true)) {
                        continue;
                    }
                    $chips[] = [
                        'id' => 'sub-'.$sub['slug'],
                        'labelAr' => $sub['nameAr'],
                        'labelEn' => $sub['nameEn'],
                        'query' => $sub['nameAr'],
                        'categorySlug' => $cat['slug'],
                        'subcategorySlug' => $sub['slug'],
                    ];
                    if (count($chips) >= $limit) {
                        break 2;
                    }
                }
            }
        }

        return $chips;
    }

    /**
     * @param  array<int, string>  $userIds
     * @return array<string, array{full_name: string|null, avatar_url: string|null, city: string|null, area: string|null}>
     */
    public function fetchPublicProfilesMap(ConnectionInterface $conn, array $userIds): array
    {
        if ($userIds === []) {
            return [];
        }

        $rows = $conn->table('public_profiles')
            ->whereIn('id', $userIds)
            ->get(['id', 'full_name', 'avatar_url', 'city', 'area']);

        $map = [];
        foreach ($rows as $row) {
            $map[(string) $row->id] = [
                'full_name' => $row->full_name !== null ? (string) $row->full_name : null,
                'avatar_url' => $row->avatar_url !== null ? (string) $row->avatar_url : null,
                'city' => $row->city !== null ? (string) $row->city : null,
                'area' => $row->area !== null ? (string) $row->area : null,
            ];
        }

        return $map;
    }

    /**
     * @param  array<int, string>  $providerIds
     * @return array<string, array{rating: float|null, reviewCount: int}>
     */
    public function fetchReviewAggregatesMap(ConnectionInterface $conn, array $providerIds): array
    {
        if ($providerIds === []) {
            return [];
        }

        $rows = $conn->table('reviews')
            ->selectRaw('provider_id, round(avg(rating)::numeric, 1) as avg_rating, count(*)::int as review_count')
            ->whereIn('provider_id', $providerIds)
            ->where('is_visible', true)
            ->groupBy('provider_id')
            ->get();

        $map = [];
        foreach ($rows as $row) {
            $cnt = (int) $row->review_count;
            $map[(string) $row->provider_id] = [
                'rating' => $cnt > 0 && $row->avg_rating !== null ? (float) $row->avg_rating : null,
                'reviewCount' => $cnt,
            ];
        }

        return $map;
    }

    /**
     * @param  array<int, string>  $providerIds
     * @return array<string, array<string, mixed>>
     */
    public function fetchTrustMetricsMap(ConnectionInterface $conn, array $providerIds): array
    {
        if ($providerIds === []) {
            return [];
        }

        $pgArray = '{'.implode(',', array_values(array_unique($providerIds))).'}';
        $rows = $conn->select(
            'SELECT * FROM public.get_public_provider_trust_metrics(?::uuid[])',
            [$pgArray],
        );

        $map = [];
        foreach ($rows as $row) {
            $rate = $row->success_rate_percent !== null ? (float) $row->success_rate_percent : null;
            $map[(string) $row->provider_id] = [
                'providerId' => (string) $row->provider_id,
                'successfulCount' => max(0, (int) ($row->successful_count ?? 0)),
                'providerFailureCount' => max(0, (int) ($row->provider_failure_count ?? 0)),
                'eligibleFinalizedCount' => max(0, (int) ($row->eligible_finalized_count ?? 0)),
                'successRatePercent' => $rate,
                'minSampleSize' => max(3, (int) ($row->min_sample_size ?? 10)),
                'hasSufficientSample' => (bool) ($row->has_sufficient_sample ?? false),
                'calculationPeriod' => (string) ($row->calculation_period ?? 'all_time'),
                'identityVerificationStatus' => (string) ($row->identity_verification_status ?? 'not_submitted'),
            ];
        }

        return $map;
    }

    /**
     * @param  array<int, array<string, mixed>>  $categories
     * @return array<string, array{id: string, slug: string, nameAr: string, nameEn: string}>
     */
    public function buildCategoryOptionMap(array $categories): array
    {
        $map = [];
        foreach ($categories as $c) {
            $opt = [
                'id' => $c['id'],
                'slug' => $c['slug'],
                'nameAr' => $c['nameAr'],
                'nameEn' => $c['nameEn'],
            ];
            $map[$c['id']] = $opt;
            $map[$c['slug']] = $opt;
        }

        return $map;
    }

    /**
     * @param  array<int, array<string, mixed>>  $categories
     * @return array{0: array<string, array<string, mixed>>, 1: array<string, array<string, mixed>>}
     */
    public function buildCategoryAndSubMaps(array $categories): array
    {
        $catById = [];
        $subById = [];
        foreach ($categories as $c) {
            $meta = $c;
            unset($meta['subcategories']);
            $catById[$c['id']] = $meta;
            $catById[$c['slug']] = $meta;
            foreach ($c['subcategories'] ?? [] as $sub) {
                $subById[$sub['id']] = $sub;
                $subById[$sub['slug']] = $sub;
            }
        }

        return [$catById, $subById];
    }

    /**
     * @param  array<string, mixed>|null  $pubProfile
     * @param  array<string, array{id: string, slug: string, nameAr: string, nameEn: string}>  $categoryMap
     * @param  array<string, mixed>|null  $trustMetrics
     * @return array<string, mixed>
     */
    public function mapProviderSummaryRow(
        object $provider,
        ?array $pubProfile,
        array $categoryMap,
        ?float $rating,
        int $reviewCount,
        ?array $trustMetrics,
    ): array {
        return [
            'id' => (string) $provider->id,
            'userId' => (string) $provider->user_id,
            'slug' => (string) $provider->slug,
            'displayName' => (string) $provider->display_name,
            'avatarUrl' => $pubProfile['avatar_url'] ?? null,
            'headlineAr' => $provider->headline_ar !== null ? (string) $provider->headline_ar : null,
            'headlineEn' => $provider->headline_en !== null ? (string) $provider->headline_en : null,
            'bioAr' => $provider->bio_ar !== null ? (string) $provider->bio_ar : null,
            'bioEn' => $provider->bio_en !== null ? (string) $provider->bio_en : null,
            'primaryCategory' => $provider->primary_category_id !== null
                ? ($categoryMap[(string) $provider->primary_category_id] ?? null)
                : null,
            'primarySpecialization' => $provider->primary_specialization !== null ? (string) $provider->primary_specialization : null,
            'skills' => $this->parsePgTextArray($provider->skills),
            'yearsOfExperience' => (int) ($provider->years_of_experience ?? 0),
            'experienceSummary' => $provider->experience_summary !== null ? (string) $provider->experience_summary : null,
            'city' => $provider->city !== null ? (string) $provider->city : ($pubProfile['city'] ?? null),
            'area' => $provider->area !== null ? (string) $provider->area : ($pubProfile['area'] ?? null),
            'deliveryPreference' => (string) ($provider->delivery_preference ?? 'both'),
            'verificationStatus' => (string) $provider->verification_status,
            'verifiedAt' => $provider->verified_at !== null ? (string) $provider->verified_at : null,
            'isAvailable' => (bool) $provider->is_available,
            'isPublished' => (bool) $provider->is_published,
            'isOwnerPreview' => false,
            'createdAt' => (string) $provider->created_at,
            'qualifications' => [],
            'services' => [],
            'portfolioItems' => [],
            'reviews' => [],
            'rating' => $rating,
            'reviewCount' => $reviewCount,
            'trustMetrics' => $trustMetrics,
        ];
    }

    /**
     * @param  array<string, mixed>  $providerSummary
     * @param  array<string, mixed>|null  $category
     * @param  array<string, mixed>|null  $subcategory
     * @return array<string, mixed>
     */
    public function mapServiceRowToViewModel(
        object $row,
        array $providerSummary,
        ?array $category,
        ?array $subcategory,
    ): array {
        $resolvedStatus = (string) ($row->status ?? ((bool) $row->is_active ? 'published' : 'inactive'));

        return [
            'id' => (string) $row->id,
            'slug' => (string) $row->slug,
            'providerId' => (string) $row->provider_id,
            'categoryId' => (string) $row->category_id,
            'subcategoryId' => $row->subcategory_id !== null ? (string) $row->subcategory_id : null,
            'titleAr' => (string) $row->title_ar,
            'titleEn' => $row->title_en !== null ? (string) $row->title_en : null,
            'descriptionAr' => (string) $row->description_ar,
            'descriptionEn' => $row->description_en !== null ? (string) $row->description_en : null,
            'pricingModel' => (string) $row->pricing_model,
            'priceAmount' => $row->price_amount !== null ? (float) $row->price_amount : null,
            'currencyCode' => trim((string) ($row->currency_code ?: 'YER')),
            'pricingUnit' => $row->pricing_unit !== null ? (string) $row->pricing_unit : null,
            'deliveryMode' => (string) $row->delivery_mode,
            'deliveryType' => $this->resolveDeliveryType($row),
            'city' => $row->city !== null ? (string) $row->city : ($providerSummary['city'] ?? null),
            'area' => $row->area !== null ? (string) $row->area : ($providerSummary['area'] ?? null),
            'coverImageUrl' => $row->cover_image_url !== null ? (string) $row->cover_image_url : null,
            'status' => $resolvedStatus,
            'createdAt' => (string) $row->created_at,
            'updatedAt' => (string) $row->updated_at,
            'category' => $category,
            'subcategory' => $subcategory,
            'provider' => $providerSummary,
        ];
    }

    public function resolveDeliveryType(object $row): string
    {
        if (isset($row->delivery_type) && is_string($row->delivery_type) && $row->delivery_type !== '') {
            return $row->delivery_type;
        }

        return match ((string) ($row->delivery_mode ?? 'both')) {
            'remote' => 'remote',
            'onsite' => 'in_person',
            default => 'both',
        };
    }

    /**
     * Parses PostgreSQL `text[]` string literal (e.g. `{Laravel,"Next.js"}`) into a PHP string array.
     *
     * @return array<int, string>
     */
    public function parsePgTextArray(mixed $value): array
    {
        if (is_array($value)) {
            return array_values(array_map('strval', $value));
        }
        if (! is_string($value) || $value === '' || $value === '{}') {
            return [];
        }

        $trimmed = trim($value);
        if (str_starts_with($trimmed, '{') && str_ends_with($trimmed, '}')) {
            $trimmed = substr($trimmed, 1, -1);
        }
        if ($trimmed === '') {
            return [];
        }

        $items = [];
        $current = '';
        $inQuotes = false;
        $escaped = false;
        $len = strlen($trimmed);

        for ($i = 0; $i < $len; $i++) {
            $ch = $trimmed[$i];
            if ($escaped) {
                $current .= $ch;
                $escaped = false;
                continue;
            }
            if ($ch === '\\') {
                $escaped = true;
                continue;
            }
            if ($ch === '"') {
                $inQuotes = ! $inQuotes;
                continue;
            }
            if ($ch === ',' && ! $inQuotes) {
                if ($current !== '' && $current !== 'NULL') {
                    $items[] = $current;
                }
                $current = '';
                continue;
            }
            $current .= $ch;
        }
        if ($current !== '' && $current !== 'NULL') {
            $items[] = $current;
        }

        return $items;
    }
}
