<?php

namespace App\Http\Controllers;

use App\Services\NotificationService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class NotificationController
{
    public function __construct(
        private readonly NotificationService $notifications,
    ) {}

    /**
     * GET /api/v1/notifications
     */
    public function index(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $limit = (int) $request->query('limit', '25');
        $result = $this->notifications->listForUser($actorId, $limit);

        return response()->json([
            'success' => true,
            'data' => [
                'notifications' => $result['notifications'],
                'unreadCount' => $result['unreadCount'],
            ],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], 200)->header('Cache-Control', 'no-store, max-age=0');
    }

    /**
     * POST /api/v1/notifications/{id}/read
     */
    public function markRead(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $result = $this->notifications->markAsRead($actorId, $id);

        if (! $result['ok']) {
            $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';

            return response()->json([
                'success' => false,
                'error' => [
                    'code' => (string) $result['errorCode'],
                    'message' => $en
                        ? 'Notification not found.'
                        : 'لم يتم العثور على الإشعار المطلوب.',
                ],
                'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
            ], (int) $result['status'])->header('Cache-Control', 'no-store, max-age=0');
        }

        return response()->json([
            'success' => true,
            'data' => [
                'notification' => $result['notification'],
                'unreadCount' => $result['unreadCount'],
            ],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], 200)->header('Cache-Control', 'no-store, max-age=0');
    }

    /**
     * POST /api/v1/notifications/read-all
     */
    public function markAllRead(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $result = $this->notifications->markAllAsRead($actorId);

        return response()->json([
            'success' => true,
            'data' => [
                'updatedCount' => $result['updatedCount'],
                'unreadCount' => $result['unreadCount'],
            ],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], 200)->header('Cache-Control', 'no-store, max-age=0');
    }
}
