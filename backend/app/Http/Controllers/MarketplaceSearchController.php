<?php

namespace App\Http\Controllers;

use App\Services\MarketplaceSearchService;
use App\Support\SearchNormalizer;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class MarketplaceSearchController
{
    public function __construct(
        private readonly MarketplaceSearchService $search,
    ) {}

    /**
     * GET /api/v1/search
     *
     * Supports full search, quick-search, and browse (`allowEmptyCriteria=true`).
     * Strictly distinguishes:
     * - `200` no matches (`error: null`, empty arrays)
     * - `400 INVALID_QUERY` when query exceeds 120 chars
     * - `429 RATE_LIMITED` via `throttle:search` (60/min/IP)
     * - `503 SEARCH_FAILED` on database failure (NEVER masquerades as empty 200!)
     * - Session-dependent authenticated requests strictly return `Cache-Control: no-store`.
     */
    public function index(Request $request): JsonResponse
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
        $rawQuery = is_string($request->query('q'))
            ? (string) $request->query('q')
            : (is_string($request->query('query')) ? (string) $request->query('query') : '');

        if (mb_strlen(trim($rawQuery), 'UTF-8') > SearchNormalizer::MAX_QUERY_LENGTH) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'INVALID_QUERY',
                    'message' => $en
                        ? 'Search query exceeds maximum allowed length.'
                        : 'عبارة البحث تتجاوز الحد الأقصى المسموح به.',
                ],
                'meta' => [
                    'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
                ],
            ], 400)->header('Cache-Control', 'no-store, max-age=0');
        }

        $actorId = $request->attributes->get('optional_actor_id');
        $actorIdStr = is_string($actorId) ? $actorId : null;
        $allowEmpty = filter_var($request->query('allowEmptyCriteria', false), FILTER_VALIDATE_BOOLEAN);

        try {
            $result = $this->search->search([
                'query' => $rawQuery,
                'scope' => $request->query('scope', $request->query('type', 'all')),
                'categorySlug' => $request->query('categorySlug', $request->query('category')),
                'subcategorySlug' => $request->query('subcategorySlug', $request->query('subcategory')),
                'city' => $request->query('city'),
                'area' => $request->query('area'),
                'deliveryType' => $request->query('deliveryType', $request->query('delivery')),
                'minPrice' => $request->query('minPrice'),
                'maxPrice' => $request->query('maxPrice'),
                'minExperience' => $request->query('minExperience'),
                'minRating' => $request->query('minRating'),
                'sort' => $request->query('sort', 'relevance'),
                'page' => $request->query('page', 1),
                'pageSize' => $request->query('pageSize', 12),
                'allowEmptyCriteria' => $allowEmpty,
            ], $actorIdStr);
        } catch (\Throwable) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'SEARCH_FAILED',
                    'message' => $en
                        ? 'Search service is temporarily unavailable. Please try again.'
                        : 'تعذر تنفيذ البحث حاليًا. يرجى المحاولة مرة أخرى.',
                ],
                'meta' => [
                    'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
                ],
            ], 503)->header('Cache-Control', 'no-store, max-age=0');
        }

        // Session-dependent authenticated search results MUST NEVER enter shared CDN cache
        $cacheControl = $actorIdStr !== null
            ? 'no-store, max-age=0'
            : 'public, s-maxage=30, stale-while-revalidate=120';

        return response()->json([
            'success' => true,
            'data' => $result,
            'meta' => [
                'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
            ],
        ], 200)->header('Cache-Control', $cacheControl);
    }
}
