<?php

namespace App\Http\Controllers;

use App\Services\MarketplaceSearchService;
use App\Services\PublicCatalogService;
use App\Support\SearchNormalizer;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

final class CatalogController
{
    private const LABELS = ['id', 'slug', 'name_ar', 'name_en', 'sort_order'];

    private const CATEGORY = [...self::LABELS, 'description_ar', 'description_en', 'icon_name'];

    public function __construct(
        private readonly PublicCatalogService $catalog,
        private readonly MarketplaceSearchService $search,
    ) {}

    /**
     * GET /api/v1/public/categories
     */
    public function categories(Request $request): JsonResponse
    {
        $parents = DB::table('categories')->where('is_active', true)
            ->orderBy('sort_order')->orderBy('name_en')->orderBy('id')->get(self::CATEGORY);

        $children = DB::table('subcategories')->where('is_active', true)
            ->whereIn('category_id', $parents->pluck('id'))
            ->orderBy('sort_order')->orderBy('name_en')->orderBy('id')
            ->get([...self::CATEGORY, 'category_id'])->groupBy('category_id');

        $items = $parents->map(fn ($row) => [
            ...(array) $row,
            'subcategories' => $children->get($row->id, collect())->values(),
        ]);

        return $this->ok($request, ['categories' => $items], cacheControl: 'public, s-maxage=300, stale-while-revalidate=600');
    }

    /**
     * GET /api/v1/public/categories/{slug}
     */
    public function categoryDetail(Request $request, string $slug): JsonResponse
    {
        $en = $this->prefersEnglish($request);
        $servicesPage = max(1, (int) $request->query('servicesPage', $request->query('page', 1)));
        $providersPage = max(1, (int) $request->query('providersPage', 1));
        $pageSize = max(1, min(48, (int) $request->query('pageSize', 12)));

        $detail = $this->catalog->getCategoryDetailBySlug($slug, $servicesPage, $providersPage, $pageSize);
        if ($detail === null) {
            return $this->error(
                $request,
                404,
                'NOT_FOUND',
                $en ? 'Category not found.' : 'التصنيف غير موجود أو غير نشط.',
            );
        }

        return $this->ok($request, $detail, cacheControl: 'public, s-maxage=60, stale-while-revalidate=120');
    }

    /**
     * GET /api/v1/public/locations
     * Preserves exact `{ locations }` shape and adds optional `?city=` resolution parity.
     */
    public function locations(Request $request): JsonResponse
    {
        $items = DB::table('locations')->where('is_active', true)
            ->where(function ($query) {
                $query->whereNull('parent_id')->orWhereIn(
                    'parent_id',
                    DB::table('locations')->where('level', 'city')->where('is_active', true)->select('id'),
                );
            })
            ->orderBy('sort_order')->orderBy('name_en')->orderBy('id')
            ->get([...self::LABELS, 'level', 'country_code', 'parent_id']);

        $data = ['locations' => $items];

        $cityQuery = $request->query('city');
        if (is_string($cityQuery) && trim($cityQuery) !== '') {
            $aliases = SearchNormalizer::resolveLocationAliases($cityQuery, 'city', DB::connection('pgsql'));
            $matched = null;
            foreach ($items as $loc) {
                if ((string) $loc->level !== 'city') {
                    continue;
                }
                $candidates = array_filter([
                    SearchNormalizer::normalize((string) $loc->slug),
                    SearchNormalizer::normalize((string) $loc->name_ar),
                    SearchNormalizer::normalize((string) $loc->name_en),
                ]);
                if (array_intersect($aliases, $candidates) !== []) {
                    $matched = [
                        'id' => (string) $loc->id,
                        'slug' => (string) $loc->slug,
                        'nameAr' => (string) $loc->name_ar,
                        'nameEn' => (string) $loc->name_en,
                    ];
                    break;
                }
            }
            $data['matchedCity'] = $matched;
        }

        return $this->ok($request, $data, cacheControl: 'public, s-maxage=300, stale-while-revalidate=600');
    }

    /**
     * GET /api/v1/public/home
     */
    public function home(Request $request): JsonResponse
    {
        try {
            $data = $this->catalog->getHomeLandingData();

            return $this->ok($request, $data, cacheControl: 'public, s-maxage=60, stale-while-revalidate=120');
        } catch (\Throwable) {
            $en = $this->prefersEnglish($request);

            return $this->error(
                $request,
                503,
                'CATALOG_UNAVAILABLE',
                $en ? 'Marketplace catalog is temporarily unavailable.' : 'بيانات السوق غير متاحة مؤقتًا.',
            );
        }
    }

    /**
     * GET /api/v1/public/operations-policy
     */
    public function operationsPolicy(Request $request): JsonResponse
    {
        try {
            $policy = $this->catalog->getOperationsPolicy();

            return $this->ok($request, ['policy' => $policy], cacheControl: 'public, s-maxage=60, stale-while-revalidate=120');
        } catch (\Throwable) {
            $en = $this->prefersEnglish($request);

            return $this->error(
                $request,
                503,
                'OPERATIONS_POLICY_UNAVAILABLE',
                $en ? 'Operations policy is temporarily unavailable.' : 'سياسة التشغيل غير متاحة مؤقتًا.',
            );
        }
    }

    /**
     * GET /api/v1/public/providers
     */
    public function providers(Request $request): JsonResponse
    {
        $query = is_string($request->query('q'))
            ? (string) $request->query('q')
            : (is_string($request->query('query')) ? (string) $request->query('query') : '');
        $page = max(1, (int) $request->query('page', 1));
        $pageSize = max(1, min(36, (int) $request->query('pageSize', 12)));

        try {
            $data = $this->catalog->listPublishedProviders($query, $page, $pageSize);

            return $this->ok($request, $data, cacheControl: 'public, s-maxage=60, stale-while-revalidate=120');
        } catch (\Throwable) {
            $en = $this->prefersEnglish($request);

            return $this->error(
                $request,
                503,
                'CATALOG_UNAVAILABLE',
                $en ? 'Providers directory is temporarily unavailable.' : 'دليل مقدمي الخدمات غير متاح مؤقتًا.',
            );
        }
    }

    /**
     * GET /api/v1/public/providers/{slug}
     */
    public function providerDetail(Request $request, string $slug): JsonResponse
    {
        $en = $this->prefersEnglish($request);
        $actorId = $request->attributes->get('optional_actor_id');
        $actorIdStr = is_string($actorId) ? $actorId : null;

        try {
            $detail = $this->catalog->getProviderDetailBySlug($slug, $actorIdStr);
        } catch (\Throwable) {
            return $this->error(
                $request,
                503,
                'CATALOG_UNAVAILABLE',
                $en ? 'Provider profile is temporarily unavailable.' : 'ملف مقدم الخدمة غير متاح مؤقتًا.',
            );
        }

        if ($detail === null) {
            return $this->error(
                $request,
                404,
                'NOT_FOUND',
                $en ? 'Provider profile not found.' : 'ملف مقدم الخدمة غير موجود.',
            );
        }

        // Session-dependent owner responses MUST NEVER enter shared caches
        $cacheControl = ($actorIdStr !== null || (bool) ($detail['isOwner'] ?? false))
            ? 'no-store, max-age=0'
            : 'public, s-maxage=60, stale-while-revalidate=120';

        return $this->ok($request, ['provider' => $detail], cacheControl: $cacheControl);
    }

    /**
     * GET /api/v1/public/providers/{id}/contact
     */
    public function providerContact(Request $request, string $id): JsonResponse
    {
        $en = $this->prefersEnglish($request);

        try {
            $contact = $this->catalog->getProviderPublicContact($id);
        } catch (\Throwable) {
            return $this->error(
                $request,
                503,
                'CATALOG_UNAVAILABLE',
                $en ? 'Contact information is temporarily unavailable.' : 'معلومات التواصل غير متاحة مؤقتًا.',
            );
        }

        if ($contact === null) {
            return $this->error(
                $request,
                404,
                'NOT_FOUND',
                $en ? 'Provider not found.' : 'مقدم الخدمة غير موجود.',
            );
        }

        return $this->ok($request, ['contact' => $contact], cacheControl: 'public, s-maxage=60, stale-while-revalidate=120');
    }

    /**
     * GET /api/v1/public/services
     */
    public function services(Request $request): JsonResponse
    {
        $en = $this->prefersEnglish($request);
        $rawQuery = is_string($request->query('q'))
            ? (string) $request->query('q')
            : (is_string($request->query('query')) ? (string) $request->query('query') : '');

        if (mb_strlen(trim($rawQuery), 'UTF-8') > SearchNormalizer::MAX_QUERY_LENGTH) {
            return $this->error(
                $request,
                400,
                'INVALID_QUERY',
                $en ? 'Search query exceeds maximum allowed length.' : 'عبارة البحث تتجاوز الحد الأقصى المسموح به.',
            );
        }

        try {
            $result = $this->search->search([
                'query' => $rawQuery,
                'scope' => 'services',
                'categorySlug' => $request->query('category', $request->query('categorySlug')),
                'subcategorySlug' => $request->query('subcategory', $request->query('subcategorySlug')),
                'city' => $request->query('city'),
                'area' => $request->query('area'),
                'deliveryType' => $request->query('deliveryType', $request->query('delivery')),
                'minPrice' => $request->query('minPrice'),
                'maxPrice' => $request->query('maxPrice'),
                'minExperience' => $request->query('minExperience'),
                'minRating' => $request->query('minRating'),
                'sort' => $request->query('sort', trim($rawQuery) !== '' ? 'relevance' : 'newest'),
                'page' => $request->query('page', 1),
                'pageSize' => $request->query('pageSize', 12),
                'allowEmptyCriteria' => true,
            ], null);

            return $this->ok($request, [
                'services' => array_map(static fn (array $item): array => $item['service'], $result['services']),
                'totalCount' => $result['totalServicesCount'],
                'page' => $result['page'],
                'pageSize' => $result['pageSize'],
                'totalPages' => $result['totalPages'],
                'query' => $result['criteria']['sanitizedQuery'],
                'categorySlug' => $result['criteria']['categorySlug'],
                'subcategorySlug' => $result['criteria']['subcategorySlug'],
            ], cacheControl: 'public, s-maxage=60, stale-while-revalidate=120');
        } catch (\Throwable) {
            return $this->error(
                $request,
                503,
                'SEARCH_FAILED',
                $en ? 'Services catalog is temporarily unavailable.' : 'دليل الخدمات غير متاح مؤقتًا.',
            );
        }
    }

    /**
     * GET /api/v1/public/services/{id}
     */
    public function serviceDetail(Request $request, string $id): JsonResponse
    {
        $en = $this->prefersEnglish($request);
        $actorId = $request->attributes->get('optional_actor_id');
        $actorIdStr = is_string($actorId) ? $actorId : null;
        $isAdmin = (bool) $request->attributes->get('optional_is_admin', false);

        try {
            $detail = $this->catalog->getServiceDetail($id, $actorIdStr, $isAdmin);
        } catch (\Throwable) {
            return $this->error(
                $request,
                503,
                'CATALOG_UNAVAILABLE',
                $en ? 'Service details are temporarily unavailable.' : 'تفاصيل الخدمة غير متاحة مؤقتًا.',
            );
        }

        if ($detail === null) {
            return $this->error(
                $request,
                404,
                'NOT_FOUND',
                $en ? 'Service not found.' : 'الخدمة غير موجودة.',
            );
        }

        $cacheControl = ($actorIdStr !== null || (bool) ($detail['isOwner'] ?? false))
            ? 'no-store, max-age=0'
            : 'public, s-maxage=60, stale-while-revalidate=120';

        return $this->ok($request, $detail, cacheControl: $cacheControl);
    }

    private function prefersEnglish(Request $request): bool
    {
        return $request->getPreferredLanguage(['ar', 'en']) === 'en';
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function ok(Request $request, array $data, string $cacheControl = 'no-store, max-age=0'): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => $data,
            'meta' => [
                'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
            ],
        ], 200)->header('Cache-Control', $cacheControl);
    }

    private function error(Request $request, int $status, string $code, string $message): JsonResponse
    {
        return response()->json([
            'success' => false,
            'error' => [
                'code' => $code,
                'message' => $message,
            ],
            'meta' => [
                'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
            ],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
