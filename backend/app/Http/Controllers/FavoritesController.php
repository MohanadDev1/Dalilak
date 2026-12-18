<?php

namespace App\Http\Controllers;

use App\Models\User;
use App\Services\FavoritesService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class FavoritesController
{
    public function __construct(
        private readonly FavoritesService $favorites,
    ) {}

    /**
     * GET /api/v1/favorites/providers
     *
     * Supports BOTH:
     * - `?providerIds=uuid1,uuid2,...` batch membership check (`{ favoriteIds, ownProviderId, currentUserId, isAuthenticated }`)
     * - Standard paginated list (`?page=1&pageSize=12`) returning `UserFavoritesPageData`.
     */
    public function index(Request $request): JsonResponse
    {
        /** @var User $user */
        $user = $request->user();
        /** @var array<string, mixed> $state */
        $state = $request->attributes->get('auth_account_state', []);
        $ownProviderId = isset($state['provider_profile']['id']) ? (string) $state['provider_profile']['id'] : null;

        $rawIds = $request->query('providerIds');
        if (is_string($rawIds) && trim($rawIds) !== '') {
            $ids = array_values(array_filter(array_map('trim', explode(',', $rawIds))));
            $favoriteIds = $this->favorites->getFavoriteMembershipIds($user->id, $ids);

            return $this->ok($request, [
                'isAuthenticated' => true,
                'currentUserId' => $user->id,
                'ownProviderId' => $ownProviderId,
                'favoriteIds' => $favoriteIds,
            ]);
        }

        $page = max(1, (int) $request->query('page', 1));
        $pageSize = max(1, min(36, (int) $request->query('pageSize', 12)));

        $data = $this->favorites->listUserFavorites($user->id, $page, $pageSize);

        return $this->ok($request, $data);
    }

    /**
     * PUT /api/v1/favorites/providers/{providerId}
     */
    public function store(Request $request, string $providerId): JsonResponse
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
        /** @var User $user */
        $user = $request->user();

        $result = $this->favorites->addFavorite($user->id, $providerId);
        if (! $result['ok']) {
            $message = match ($result['code']) {
                'SELF_FAVORITE_NOT_ALLOWED' => $en ? 'You cannot add your own provider profile to favorites.' : 'لا يمكنك إضافة ملفك المهني إلى المفضلة.',
                'PROVIDER_UNAVAILABLE' => $en ? 'This provider is unavailable.' : 'مقدم الخدمة غير متاح حاليًا.',
                'FAVORITES_LIMIT_REACHED' => $en ? 'You have reached the maximum number of saved providers.' : 'لقد بلغت الحد الأقصى لعدد مقدمي الخدمات المحفوظين.',
                'VALIDATION_ERROR' => $en ? 'Invalid provider identifier.' : 'معرّف مقدم الخدمة غير صالح.',
                default => $en ? 'Could not save provider to favorites.' : 'تعذر حفظ مقدم الخدمة في المفضلة.',
            };

            return response()->json([
                'success' => false,
                'error' => [
                    'code' => $result['code'],
                    'message' => $message,
                ],
                'meta' => [
                    'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
                ],
            ], $result['status'])->header('Cache-Control', 'no-store, max-age=0');
        }

        return $this->ok($request, [
            'providerId' => $result['providerId'],
            'isFavorited' => true,
        ]);
    }

    /**
     * DELETE /api/v1/favorites/providers/{providerId}
     */
    public function destroy(Request $request, string $providerId): JsonResponse
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
        /** @var User $user */
        $user = $request->user();

        $result = $this->favorites->removeFavorite($user->id, $providerId);
        if (! $result['ok']) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => $result['code'],
                    'message' => $en ? 'Invalid provider identifier.' : 'معرّف مقدم الخدمة غير صالح.',
                ],
                'meta' => [
                    'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
                ],
            ], $result['status'])->header('Cache-Control', 'no-store, max-age=0');
        }

        return $this->ok($request, [
            'providerId' => $result['providerId'],
            'isFavorited' => false,
        ]);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function ok(Request $request, array $data): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => $data,
            'meta' => [
                'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
            ],
        ], 200)->header('Cache-Control', 'no-store, max-age=0');
    }
}
