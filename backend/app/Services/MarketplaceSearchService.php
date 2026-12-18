<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\SearchNormalizer;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\DB;

/**
 * Authoritative R03 Indexed Marketplace Search Service powered by PostgreSQL
 * `public.search_marketplace` (pg_trgm + bilingual normalization + SEC-02 bounds).
 *
 * Security invariants:
 * - Guest requests run strictly as `dalilak_reader` (`dalilak_guest` RLS).
 * - Authenticated requests run strictly inside `ActorContext::runAs($actorId)`
 *   on `dalilak_app` (`dalilak_member` RLS) and are NEVER placed in shared cache.
 * - Database failures propagate as exceptions (controllers return explicit `503`),
 *   NEVER silently masked as zero search results.
 */
final class MarketplaceSearchService
{
    private const VALID_SCOPES = ['all', 'services', 'providers'];

    private const VALID_SORTS = ['relevance', 'price_asc', 'price_desc', 'experience', 'rating', 'newest'];

    private const VALID_DELIVERY = ['remote', 'in_person', 'both'];

    private const VALID_REASONS = ['serviceName', 'providerName', 'specialty', 'subcategory', 'category', 'keyword'];

    public function __construct(
        private readonly PublicCatalogService $catalog,
    ) {}

    /**
     * Executes full marketplace search or browse query and returns exact `MarketplaceSearchViewModel`.
     *
     * @param  array<string, mixed>  $params
     * @return array<string, mixed>
     */
    public function search(array $params, ?string $actorId = null): array
    {
        $rawQuery = is_string($params['query'] ?? null)
            ? (string) $params['query']
            : (is_string($params['q'] ?? null) ? (string) $params['q'] : '');

        $tokenized = SearchNormalizer::tokenize($rawQuery);
        $rawScope = $params['scope'] ?? $params['type'] ?? 'all';
        $scope = in_array($rawScope, self::VALID_SCOPES, true)
            ? (string) $rawScope
            : 'all';
        $rawSort = $params['sort'] ?? 'relevance';
        $sort = in_array($rawSort, self::VALID_SORTS, true)
            ? (string) $rawSort
            : 'relevance';
        $rawDelivery = $params['deliveryType'] ?? $params['delivery'] ?? null;
        $deliveryType = in_array($rawDelivery, self::VALID_DELIVERY, true)
            ? (string) $rawDelivery
            : null;

        $categorySlug = $this->sanitizeSlug($params['categorySlug'] ?? $params['category'] ?? null);
        $subcategorySlug = $this->sanitizeSlug($params['subcategorySlug'] ?? $params['subcategory'] ?? null);
        $city = $this->sanitizeFilterText($params['city'] ?? null);
        $area = $this->sanitizeFilterText($params['area'] ?? null);

        $minPrice = $this->toPositiveFloat($params['minPrice'] ?? null);
        $maxPrice = $this->toPositiveFloat($params['maxPrice'] ?? null);
        $minExperience = $this->toPositiveInt($params['minExperience'] ?? null);
        $minRating = $this->toPositiveFloat($params['minRating'] ?? null);

        $page = max(1, min(500, (int) ($params['page'] ?? 1)));
        $pageSize = max(1, min(50, (int) ($params['pageSize'] ?? 12)));
        $allowEmptyCriteria = (bool) ($params['allowEmptyCriteria'] ?? false);

        $hasActiveSearch = $tokenized['normalizedQuery'] !== ''
            || $categorySlug !== null
            || $subcategorySlug !== null
            || $city !== null
            || $area !== null
            || $deliveryType !== null
            || $minPrice !== null
            || $maxPrice !== null
            || $minExperience !== null
            || $minRating !== null;

        $criteria = [
            'rawQuery' => $rawQuery,
            'sanitizedQuery' => $tokenized['sanitizedQuery'],
            'normalizedQuery' => $tokenized['normalizedQuery'],
            'tokens' => $tokenized['tokens'],
            'coreTokens' => $tokenized['coreTokens'],
            'scope' => $scope,
            'categorySlug' => $categorySlug,
            'subcategorySlug' => $subcategorySlug,
            'city' => $city,
            'area' => $area,
            'deliveryType' => $deliveryType,
            'minExperience' => $minExperience,
            'minPrice' => $minPrice,
            'maxPrice' => $maxPrice,
            'minRating' => $minRating,
            'sort' => $sort,
            'page' => $page,
            'pageSize' => $pageSize,
            'hasActiveSearch' => $hasActiveSearch,
        ];

        $runner = function (ConnectionInterface $conn) use ($criteria, $allowEmptyCriteria): array {
            $categories = $this->catalog->getActiveCategoriesWithSubcategories();
            $suggestions = $this->catalog->buildSearchSuggestionChips($categories, 8);
            [$matchedCategories, $matchedSubcategories] = $this->matchCategoriesAndSubcategories($categories, $criteria);

            if (! $criteria['hasActiveSearch'] && ! $allowEmptyCriteria) {
                return [
                    'criteria' => $criteria,
                    'services' => [],
                    'providers' => [],
                    'totalServicesCount' => 0,
                    'totalProvidersCount' => 0,
                    'totalResultsCount' => 0,
                    'page' => $criteria['page'],
                    'pageSize' => $criteria['pageSize'],
                    'totalPages' => 1,
                    'matchedCategories' => $matchedCategories,
                    'matchedSubcategories' => $matchedSubcategories,
                    'categories' => $categories,
                    'suggestions' => $suggestions,
                    'metadata' => [
                        'hasRatings' => false,
                        'minPriceInCatalog' => null,
                        'maxPriceInCatalog' => null,
                        'availableCities' => [],
                        'availableAreas' => [],
                        'maxExperienceInCatalog' => 15,
                    ],
                    'error' => null,
                ];
            }

            $cityAliases = $criteria['city'] !== null
                ? SearchNormalizer::resolveLocationAliases($criteria['city'], 'city', $conn)
                : null;
            $areaAliases = $criteria['area'] !== null
                ? SearchNormalizer::resolveLocationAliases($criteria['area'], 'area', $conn)
                : null;

            $rpcPayload = $this->invokeSearchRpc($conn, $criteria, $cityAliases, $areaAliases, $criteria['page']);

            $totalServices = (int) ($rpcPayload['services']['total'] ?? 0);
            $totalProviders = (int) ($rpcPayload['providers']['total'] ?? 0);
            $activeTotal = match ($criteria['scope']) {
                'services' => $totalServices,
                'providers' => $totalProviders,
                default => max($totalServices, $totalProviders),
            };
            $totalPages = max(1, (int) ceil($activeTotal / $criteria['pageSize']));

            $effectivePage = $criteria['page'];
            if ($criteria['page'] > $totalPages && $activeTotal > 0) {
                $effectivePage = $totalPages;
                $rpcPayload = $this->invokeSearchRpc($conn, $criteria, $cityAliases, $areaAliases, $effectivePage);
            }

            $metaRaw = is_array($rpcPayload['metadata'] ?? null) ? $rpcPayload['metadata'] : [];
            $cityCounts = is_array($metaRaw['city_counts'] ?? null) ? $metaRaw['city_counts'] : [];
            $availableCities = array_values(array_map(
                static fn (array $c): array => ['value' => (string) ($c['city'] ?? ''), 'count' => (int) ($c['count'] ?? 0)],
                array_filter($cityCounts, static fn (mixed $c): bool => is_array($c) && ! empty($c['city'])),
            ));

            $metadata = [
                'hasRatings' => (bool) ($metaRaw['has_ratings'] ?? false),
                'minPriceInCatalog' => isset($metaRaw['min_price']) && $metaRaw['min_price'] !== null ? (float) $metaRaw['min_price'] : null,
                'maxPriceInCatalog' => isset($metaRaw['max_price']) && $metaRaw['max_price'] !== null ? (float) $metaRaw['max_price'] : null,
                'availableCities' => $availableCities,
                'availableAreas' => [],
                'maxExperienceInCatalog' => max(0, (int) ($metaRaw['max_experience'] ?? 0)),
            ];

            $rpcServiceItems = is_array($rpcPayload['services']['items'] ?? null) ? $rpcPayload['services']['items'] : [];
            $rpcProviderItems = is_array($rpcPayload['providers']['items'] ?? null) ? $rpcPayload['providers']['items'] : [];

            $serviceIds = array_map(static fn (array $i): string => (string) $i['id'], $rpcServiceItems);
            $providerIds = array_map(static fn (array $i): string => (string) $i['id'], $rpcProviderItems);

            // Hydrate ONLY current page rows (under caller's RLS connection)
            $serviceRows = $serviceIds !== []
                ? $conn->table('services')->whereIn('id', $serviceIds)->get([
                    'id', 'provider_id', 'category_id', 'subcategory_id', 'slug',
                    'title_ar', 'title_en', 'description_ar', 'description_en',
                    'pricing_model', 'price_amount', 'currency_code', 'pricing_unit',
                    'delivery_mode', 'delivery_type', 'city', 'area', 'cover_image_url',
                    'status', 'is_active', 'created_at', 'updated_at',
                ])->keyBy('id')
                : collect();

            $providerServiceRows = $providerIds !== []
                ? $conn->table('services')
                    ->whereIn('provider_id', $providerIds)
                    ->where('status', 'published')
                    ->where('is_active', true)
                    ->orderByDesc('created_at')
                    ->get([
                        'id', 'provider_id', 'category_id', 'subcategory_id', 'slug',
                        'title_ar', 'title_en', 'description_ar', 'description_en',
                        'pricing_model', 'price_amount', 'currency_code', 'pricing_unit',
                        'delivery_mode', 'delivery_type', 'city', 'area', 'cover_image_url',
                        'status', 'is_active', 'created_at', 'updated_at',
                    ])
                : collect();

            $neededProviderIds = array_values(array_unique(array_merge(
                $providerIds,
                $serviceRows->pluck('provider_id')->all(),
            )));

            $providerRows = $neededProviderIds !== []
                ? $conn->table('provider_profiles')
                    ->whereIn('id', $neededProviderIds)
                    ->where('is_published', true)
                    ->get([
                        'id', 'user_id', 'slug', 'display_name', 'headline_ar', 'headline_en',
                        'bio_ar', 'bio_en', 'primary_category_id', 'primary_specialization',
                        'skills', 'years_of_experience', 'experience_summary', 'city', 'area',
                        'delivery_preference', 'verification_status', 'verified_at',
                        'is_available', 'is_published', 'created_at',
                    ])->keyBy('id')
                : collect();

            $userIds = $providerRows->pluck('user_id')->unique()->values()->all();
            $profilesMap = $this->catalog->fetchPublicProfilesMap($conn, $userIds);
            $trustMap = $this->catalog->fetchTrustMetricsMap($conn, $providerIds);
            [$catById, $subById] = $this->catalog->buildCategoryAndSubMaps($categories);
            $catOptMap = $this->catalog->buildCategoryOptionMap($categories);

            // Hydrate services in exact RPC ranked order
            $hydratedServices = [];
            foreach ($rpcServiceItems as $entry) {
                $row = $serviceRows->get((string) $entry['id']);
                if ($row === null) {
                    continue;
                }
                $prov = $providerRows->get((string) $row->provider_id);
                if ($prov === null) {
                    continue;
                }
                $pub = $profilesMap[(string) $prov->user_id] ?? null;
                $providerSummary = [
                    'id' => (string) $prov->id,
                    'userId' => (string) $prov->user_id,
                    'slug' => (string) $prov->slug,
                    'displayName' => (string) $prov->display_name,
                    'avatarUrl' => $pub['avatar_url'] ?? null,
                    'headlineAr' => $prov->headline_ar !== null ? (string) $prov->headline_ar : null,
                    'headlineEn' => $prov->headline_en !== null ? (string) $prov->headline_en : null,
                    'primarySpecialization' => $prov->primary_specialization !== null ? (string) $prov->primary_specialization : null,
                    'city' => $prov->city !== null ? (string) $prov->city : ($pub['city'] ?? null),
                    'area' => $prov->area !== null ? (string) $prov->area : ($pub['area'] ?? null),
                    'yearsOfExperience' => (int) ($prov->years_of_experience ?? 0),
                    'isAvailable' => (bool) $prov->is_available,
                    'isVerified' => ((string) $prov->verification_status) === 'verified',
                ];

                $serviceVm = $this->catalog->mapServiceRowToViewModel(
                    $row,
                    $providerSummary,
                    $catById[(string) $row->category_id] ?? null,
                    $row->subcategory_id !== null ? ($subById[(string) $row->subcategory_id] ?? null) : null,
                );

                $hydratedServices[] = [
                    'service' => $serviceVm,
                    'relevanceScore' => (float) ($entry['score'] ?? 0),
                    'matchedReasons' => $this->normalizeReasons($entry['reasons'] ?? null),
                    'averageRating' => isset($entry['avg_rating']) && $entry['avg_rating'] !== null ? round((float) $entry['avg_rating'], 1) : null,
                    'reviewCount' => max(0, (int) ($entry['review_count'] ?? 0)),
                ];
            }

            // Group published services by provider for provider result cards
            $servicesByProvider = $providerServiceRows->groupBy('provider_id');
            $hydratedProviders = [];
            foreach ($rpcProviderItems as $entry) {
                $prov = $providerRows->get((string) $entry['id']);
                if ($prov === null) {
                    continue;
                }
                $pub = $profilesMap[(string) $prov->user_id] ?? null;
                $ownServices = $servicesByProvider->get((string) $prov->id, collect());
                $prices = $ownServices->pluck('price_amount')->filter(static fn ($v): bool => $v !== null)->map(static fn ($v): float => (float) $v)->values()->all();

                $topTitles = $ownServices->take(3)->map(static fn (object $s): array => [
                    'id' => (string) $s->id,
                    'titleAr' => (string) $s->title_ar,
                    'titleEn' => $s->title_en !== null ? (string) $s->title_en : null,
                ])->all();

                $hydratedProviders[] = [
                    'id' => (string) $prov->id,
                    'userId' => (string) $prov->user_id,
                    'slug' => (string) $prov->slug,
                    'displayName' => (string) $prov->display_name,
                    'avatarUrl' => $pub['avatar_url'] ?? null,
                    'headlineAr' => $prov->headline_ar !== null ? (string) $prov->headline_ar : null,
                    'headlineEn' => $prov->headline_en !== null ? (string) $prov->headline_en : null,
                    'primarySpecialization' => $prov->primary_specialization !== null ? (string) $prov->primary_specialization : null,
                    'primaryCategory' => $prov->primary_category_id !== null ? ($catOptMap[(string) $prov->primary_category_id] ?? null) : null,
                    'skills' => $this->catalog->parsePgTextArray($prov->skills),
                    'city' => $prov->city !== null ? (string) $prov->city : ($pub['city'] ?? null),
                    'area' => $prov->area !== null ? (string) $prov->area : ($pub['area'] ?? null),
                    'deliveryPreference' => (string) ($prov->delivery_preference ?? 'both'),
                    'yearsOfExperience' => (int) ($prov->years_of_experience ?? 0),
                    'isAvailable' => (bool) $prov->is_available,
                    'isVerified' => ((string) $prov->verification_status) === 'verified',
                    'publishedServicesCount' => $ownServices->count(),
                    'minServicePrice' => $prices !== [] ? min($prices) : null,
                    'topServiceTitles' => $topTitles,
                    'relevanceScore' => (float) ($entry['score'] ?? 0),
                    'matchedReasons' => $this->normalizeReasons($entry['reasons'] ?? null),
                    'averageRating' => isset($entry['avg_rating']) && $entry['avg_rating'] !== null ? round((float) $entry['avg_rating'], 1) : null,
                    'reviewCount' => max(0, (int) ($entry['review_count'] ?? 0)),
                    'trustMetrics' => $trustMap[(string) $prov->id] ?? null,
                ];
            }

            return [
                'criteria' => $criteria,
                'services' => $hydratedServices,
                'providers' => $hydratedProviders,
                'totalServicesCount' => (int) ($rpcPayload['services']['total'] ?? 0),
                'totalProvidersCount' => (int) ($rpcPayload['providers']['total'] ?? 0),
                'totalResultsCount' => (int) ($rpcPayload['services']['total'] ?? 0) + (int) ($rpcPayload['providers']['total'] ?? 0),
                'page' => $effectivePage,
                'pageSize' => $criteria['pageSize'],
                'totalPages' => $totalPages,
                'matchedCategories' => $matchedCategories,
                'matchedSubcategories' => $matchedSubcategories,
                'categories' => $categories,
                'suggestions' => $suggestions,
                'metadata' => $metadata,
                'error' => null,
            ];
        };

        if ($actorId !== null) {
            return ActorContext::runAs($actorId, $runner);
        }

        return $runner(DB::connection('pgsql'));
    }

    /**
     * @param  array<string, mixed>  $criteria
     * @param  array<int, string>|null  $cityAliases
     * @param  array<int, string>|null  $areaAliases
     * @return array<string, mixed>
     */
    private function invokeSearchRpc(
        ConnectionInterface $conn,
        array $criteria,
        ?array $cityAliases,
        ?array $areaAliases,
        int $page,
    ): array {
        $row = $conn->selectOne(
            <<<'SQL'
            SELECT public.search_marketplace(
                p_scope => ?,
                p_tokens => ?::text[],
                p_core_tokens => ?::text[],
                p_normalized_query => ?,
                p_category_slug => ?,
                p_subcategory_slug => ?,
                p_city_aliases => ?::text[],
                p_area_aliases => ?::text[],
                p_delivery_type => ?,
                p_min_price => ?::numeric,
                p_max_price => ?::numeric,
                p_min_experience => ?::integer,
                p_min_rating => ?::numeric,
                p_sort => ?,
                p_page => ?::integer,
                p_page_size => ?::integer
            ) AS payload
            SQL,
            [
                $criteria['scope'],
                SearchNormalizer::toPgTextArray($criteria['tokens']),
                SearchNormalizer::toPgTextArray($criteria['coreTokens']),
                $criteria['normalizedQuery'],
                $criteria['categorySlug'],
                $criteria['subcategorySlug'],
                $cityAliases !== null && $cityAliases !== [] ? SearchNormalizer::toPgTextArray($cityAliases) : null,
                $areaAliases !== null && $areaAliases !== [] ? SearchNormalizer::toPgTextArray($areaAliases) : null,
                $criteria['deliveryType'],
                $criteria['minPrice'],
                $criteria['maxPrice'],
                $criteria['minExperience'],
                $criteria['minRating'],
                $criteria['sort'],
                $page,
                $criteria['pageSize'],
            ],
        );

        $decoded = is_string($row?->payload ?? null) ? json_decode((string) $row->payload, true) : null;
        if (! is_array($decoded)) {
            throw new \RuntimeException('search_marketplace returned invalid payload.');
        }

        return $decoded;
    }

    /**
     * @param  array<int, array<string, mixed>>  $categories
     * @param  array<string, mixed>  $criteria
     * @return array{0: array<int, array<string, mixed>>, 1: array<int, array<string, mixed>>}
     */
    private function matchCategoriesAndSubcategories(array $categories, array $criteria): array
    {
        $matchedCats = [];
        $matchedSubs = [];
        $tokens = $criteria['coreTokens'] !== [] ? $criteria['coreTokens'] : $criteria['tokens'];

        foreach ($categories as $cat) {
            if (! ($cat['isActive'] ?? true)) {
                continue;
            }
            $catMeta = $cat;
            unset($catMeta['subcategories']);

            $catHaystack = SearchNormalizer::normalize(($cat['nameAr'] ?? '').' '.($cat['nameEn'] ?? '').' '.($cat['slug'] ?? ''));
            $catHit = ($criteria['categorySlug'] !== null && $cat['slug'] === $criteria['categorySlug']);
            if (! $catHit && $tokens !== []) {
                foreach ($tokens as $tok) {
                    if (str_contains($catHaystack, $tok)) {
                        $catHit = true;
                        break;
                    }
                }
            }
            if ($catHit) {
                $matchedCats[] = $catMeta;
            }

            foreach ($cat['subcategories'] ?? [] as $sub) {
                if (! ($sub['isActive'] ?? true)) {
                    continue;
                }
                $subHaystack = SearchNormalizer::normalize(($sub['nameAr'] ?? '').' '.($sub['nameEn'] ?? '').' '.($sub['slug'] ?? ''));
                $subHit = ($criteria['subcategorySlug'] !== null && $sub['slug'] === $criteria['subcategorySlug']);
                if (! $subHit && $tokens !== []) {
                    foreach ($tokens as $tok) {
                        if (str_contains($subHaystack, $tok)) {
                            $subHit = true;
                            break;
                        }
                    }
                }
                if ($subHit) {
                    $matchedSubs[] = $sub;
                }
            }
        }

        return [$matchedCats, $matchedSubs];
    }

    /**
     * @param  mixed  $rawReasons
     * @return array<int, string>
     */
    private function normalizeReasons(mixed $rawReasons): array
    {
        if (! is_array($rawReasons)) {
            return ['category'];
        }
        $filtered = array_values(array_filter(
            $rawReasons,
            static fn (mixed $r): bool => is_string($r) && in_array($r, self::VALID_REASONS, true),
        ));

        return $filtered !== [] ? $filtered : ['category'];
    }

    private function sanitizeSlug(mixed $raw): ?string
    {
        if (! is_string($raw)) {
            return null;
        }
        $trimmed = strtolower(trim($raw));
        if ($trimmed === '' || preg_match('/^[a-z0-9-]{1,120}$/', $trimmed) !== 1) {
            return null;
        }

        return $trimmed;
    }

    private function sanitizeFilterText(mixed $raw): ?string
    {
        if (! is_string($raw)) {
            return null;
        }
        $trimmed = mb_substr(trim($raw), 0, 80, 'UTF-8');

        return $trimmed !== '' ? $trimmed : null;
    }

    private function toPositiveFloat(mixed $raw): ?float
    {
        if ($raw === null || $raw === '') {
            return null;
        }
        $val = (float) $raw;

        return is_finite($val) && $val > 0 ? $val : null;
    }

    private function toPositiveInt(mixed $raw): ?int
    {
        if ($raw === null || $raw === '') {
            return null;
        }
        $val = (int) $raw;

        return $val > 0 ? $val : null;
    }
}
