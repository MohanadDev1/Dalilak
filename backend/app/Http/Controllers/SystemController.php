<?php

namespace App\Http\Controllers;

use App\Services\ReadinessService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class SystemController
{
    public function live(Request $request): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => [
                'status' => 'ok',
            ],
            'meta' => $this->meta($request),
        ])->header('Cache-Control', 'no-store, max-age=0');
    }

    public function time(Request $request): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => [
                'serverNow' => now()->utc()->toISOString(),
            ],
            'meta' => $this->meta($request),
        ])->header('Cache-Control', 'no-store, max-age=0');
    }

    public function ready(Request $request, ReadinessService $readiness): JsonResponse
    {
        $report = $readiness->check();
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';

        if (! $report['healthy']) {
            return response()->json([
                'success' => false,
                'error' => [
                    'code' => 'SERVICE_UNAVAILABLE',
                    'message' => $en ? 'Service dependencies are not ready.' : 'الخدمة غير جاهزة حاليًا.',
                ],
                'data' => [
                    'status' => 'degraded',
                    'checks' => $report['checks'],
                    'checkedAt' => $report['checkedAt'],
                ],
                'meta' => $this->meta($request),
            ], 503)->header('Cache-Control', 'no-store, max-age=0');
        }

        return response()->json([
            'success' => true,
            'data' => [
                'status' => 'ready',
                'checks' => $report['checks'],
                'checkedAt' => $report['checkedAt'],
            ],
            'meta' => $this->meta($request),
        ], 200)->header('Cache-Control', 'no-store, max-age=0');
    }

    /**
     * @return array{requestId: string}
     */
    private function meta(Request $request): array
    {
        return [
            'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
        ];
    }
}
