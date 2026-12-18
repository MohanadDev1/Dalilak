<?php

namespace App\Services;

use App\Support\ActorContext;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\DB;

/**
 * Strictly user-private Customer Provider Favorites service (`F-028`, `T-FAV-01`, `T-SEC-15`).
 *
 * Security invariants:
 * - Reads & writes `public.provider_favorites` ONLY via `ActorContext::runAs($userId)`
 *   on `dalilak_app` (`dalilak_member` RLS), where policies enforce `user_id = actor_id()`
 *   with ZERO admin override.
 * - Hydrates provider details STRICTLY via public `dalilak_reader` (`dalilak_guest` RLS)
 *   so unpublished or suspended providers NEVER leak private details (even to admins)
 *   and cleanly surface as removable unavailable items.
 */
final class FavoritesService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    public function __construct(
        private readonly PublicCatalogService $catalog,
    ) {}

    /**
     * Batch membership lookup for a page of provider IDs (zero N+1, never cached).
     *
     * @param  array<int, string>  $providerIds
     * @return array<int, string>
     */
    public function getFavoriteMembershipIds(string $userId, array $providerIds): array
    {
        $validIds = array_values(array_unique(array_filter(
            $providerIds,
            static fn (mixed $id): bool => is_string($id) && preg_match(self::UUID_REGEX, $id) === 1,
        )));

        if ($validIds === []) {
            return [];
        }

        $validIds = array_slice($validIds, 0, 50);

        return ActorContext::runAs($userId, static function (ConnectionInterface $conn) use ($userId, $validIds): array {
            return $conn->table('provider_favorites')
                ->where('user_id', $userId)
                ->whereIn('provider_id', $validIds)
                ->pluck('provider_id')
                ->map(static fn ($v): string => (string) $v)
                ->all();
        });
    }

    /**
     * Paginated list of authenticated user's own favorite providers (`created_at DESC`).
     *
     * @return array<string, mixed>
     */
    public function listUserFavorites(string $userId, int $page = 1, int $pageSize = 12): array
    {
        $page = max(1, $page);
        $pageSize = max(1, min(36, $pageSize));
        $offset = ($page - 1) * $pageSize;

        // 1. Read user's own favorite rows strictly under RLS (`dalilak_app`)
        [$rows, $totalCount] = ActorContext::runAs($userId, static function (ConnectionInterface $conn) use ($userId, $offset, $pageSize): array {
            $base = $conn->table('provider_favorites')->where('user_id', $userId);
            $count = (int) (clone $base)->count();
            $pageRows = $base
                ->orderByDesc('created_at')
                ->orderBy('provider_id')
                ->offset($offset)
                ->limit($pageSize)
                ->get(['provider_id', 'created_at'])
                ->all();

            return [$pageRows, $count];
        });

        $totalPages = $totalCount > 0 ? (int) ceil($totalCount / $pageSize) : 0;

        if ($rows === []) {
            return [
                'items' => [],
                'totalCount' => $totalCount,
                'page' => $page,
                'pageSize' => $pageSize,
                'totalPages' => $totalPages,
                'hasNextPage' => false,
                'hasPreviousPage' => $page > 1,
                'isSchemaUnavailable' => false,
            ];
        }

        $pageProviderIds = array_map(static fn (object $r): string => (string) $r->provider_id, $rows);

        // 2. Hydrate provider cards STRICTLY via public `dalilak_reader` (`dalilak_guest` RLS)
        //    so unpublished or suspended providers NEVER leak private details even to an admin!
        $publicConn = DB::connection('pgsql');
        $publishedProviders = $publicConn->table('provider_profiles')
            ->whereIn('id', $pageProviderIds)
            ->where('is_published', true)
            ->get([
                'id', 'user_id', 'slug', 'display_name', 'headline_ar', 'headline_en',
                'bio_ar', 'bio_en', 'primary_category_id', 'primary_specialization',
                'skills', 'years_of_experience', 'experience_summary', 'city', 'area',
                'delivery_preference', 'verification_status', 'verified_at',
                'is_available', 'is_published', 'created_at',
            ]);

        $categories = $this->catalog->getActiveCategoriesWithSubcategories();
        $categoryMap = $this->catalog->buildCategoryOptionMap($categories);
        $userIds = $publishedProviders->pluck('user_id')->unique()->values()->all();
        $profilesMap = $this->catalog->fetchPublicProfilesMap($publicConn, $userIds);
        $reviewsMap = $this->catalog->fetchReviewAggregatesMap($publicConn, $pageProviderIds);
        $trustMap = $this->catalog->fetchTrustMetricsMap($publicConn, $pageProviderIds);

        $publicById = [];
        foreach ($publishedProviders as $prov) {
            if (! isset($profilesMap[(string) $prov->user_id])) {
                continue;
            }
            $rev = $reviewsMap[(string) $prov->id] ?? null;
            $publicById[(string) $prov->id] = $this->catalog->mapProviderSummaryRow(
                $prov,
                $profilesMap[(string) $prov->user_id],
                $categoryMap,
                $rev['rating'] ?? null,
                $rev['reviewCount'] ?? 0,
                $trustMap[(string) $prov->id] ?? null,
            );
        }

        $items = [];
        foreach ($rows as $row) {
            $pid = (string) $row->provider_id;
            $providerVm = $publicById[$pid] ?? null;
            $items[] = [
                'providerId' => $pid,
                'savedAt' => (string) $row->created_at,
                'isAvailable' => $providerVm !== null,
                'provider' => $providerVm,
            ];
        }

        return [
            'items' => $items,
            'totalCount' => $totalCount,
            'page' => $page,
            'pageSize' => $pageSize,
            'totalPages' => $totalPages,
            'hasNextPage' => $page < $totalPages,
            'hasPreviousPage' => $page > 1,
            'isSchemaUnavailable' => false,
        ];
    }

    /**
     * Idempotently adds a published active provider to the caller's personal favorites.
     *
     * @return array{ok: true, providerId: string, isFavorited: true}|array{ok: false, status: int, code: string}
     */
    public function addFavorite(string $userId, string $providerId): array
    {
        if (preg_match(self::UUID_REGEX, $providerId) !== 1) {
            return ['ok' => false, 'status' => 422, 'code' => 'VALIDATION_ERROR'];
        }

        // Verify public eligibility strictly via `dalilak_reader` (`dalilak_guest` RLS)
        $target = DB::connection('pgsql')
            ->table('provider_profiles')
            ->where('id', $providerId)
            ->where('is_published', true)
            ->first(['id', 'user_id', 'is_published']);

        if ($target === null) {
            return ['ok' => false, 'status' => 404, 'code' => 'PROVIDER_UNAVAILABLE'];
        }

        if ((string) $target->user_id === $userId) {
            return ['ok' => false, 'status' => 422, 'code' => 'SELF_FAVORITE_NOT_ALLOWED'];
        }

        try {
            ActorContext::runAs($userId, static function (ConnectionInterface $conn) use ($userId, $providerId): void {
                $conn->statement(
                    'INSERT INTO public.provider_favorites (user_id, provider_id) VALUES (?::uuid, ?::uuid) ON CONFLICT (user_id, provider_id) DO NOTHING',
                    [$userId, $providerId],
                );
            });
        } catch (\Throwable $e) {
            $msg = $e->getMessage();
            if (str_contains($msg, 'FAVORITES_LIMIT_REACHED')) {
                return ['ok' => false, 'status' => 422, 'code' => 'FAVORITES_LIMIT_REACHED'];
            }
            if (str_contains($msg, '42501')) {
                return ['ok' => false, 'status' => 404, 'code' => 'PROVIDER_UNAVAILABLE'];
            }

            return ['ok' => false, 'status' => 500, 'code' => 'INTERNAL_ERROR'];
        }

        return [
            'ok' => true,
            'providerId' => $providerId,
            'isFavorited' => true,
        ];
    }

    /**
     * Idempotently removes a provider from the caller's personal favorites (even if
     * the provider later became unpublished/suspended or was already removed).
     *
     * @return array{ok: true, providerId: string, isFavorited: false}|array{ok: false, status: int, code: string}
     */
    public function removeFavorite(string $userId, string $providerId): array
    {
        if (preg_match(self::UUID_REGEX, $providerId) !== 1) {
            return ['ok' => false, 'status' => 422, 'code' => 'VALIDATION_ERROR'];
        }

        ActorContext::runAs($userId, static function (ConnectionInterface $conn) use ($userId, $providerId): void {
            $conn->table('provider_favorites')
                ->where('user_id', $userId)
                ->where('provider_id', $providerId)
                ->delete();
        });

        return [
            'ok' => true,
            'providerId' => $providerId,
            'isFavorited' => false,
        ];
    }
}
