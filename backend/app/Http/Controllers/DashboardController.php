<?php

namespace App\Http\Controllers;

use App\Services\DashboardService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class DashboardController
{
    public function __construct(
        private readonly DashboardService $dashboards,
    ) {}

    /**
     * GET /api/v1/customer/dashboard
     */
    public function customer(Request $request): JsonResponse
    {
        $user = $request->user();
        $actorId = (string) $user->getAuthIdentifier();
        $email = isset($user->email) && is_string($user->email) ? $user->email : null;
        $locale = $request->query('locale', $request->getPreferredLanguage(['ar', 'en']) ?? 'ar');

        $result = $this->dashboards->getCustomerDashboard($actorId, $email, (string) $locale);

        return response()->json([
            'success' => true,
            'data' => $result['dashboard'],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], 200)->header('Cache-Control', 'no-store, max-age=0');
    }

    /**
     * GET /api/v1/provider/dashboard
     */
    public function provider(Request $request): JsonResponse
    {
        $user = $request->user();
        $actorId = (string) $user->getAuthIdentifier();
        $email = isset($user->email) && is_string($user->email) ? $user->email : null;
        $locale = $request->query('locale', $request->getPreferredLanguage(['ar', 'en']) ?? 'ar');

        $result = $this->dashboards->getProviderDashboard($actorId, $email, (string) $locale);

        return response()->json([
            'success' => true,
            'data' => $result['dashboard'],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], 200)->header('Cache-Control', 'no-store, max-age=0');
    }
}
