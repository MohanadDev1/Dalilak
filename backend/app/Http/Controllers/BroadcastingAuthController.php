<?php

namespace App\Http\Controllers;

use App\Services\OrderChatService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Private channel authentication for Laravel Reverb / Echo (`F-040`, `T-RT-01`, `T-RT-02`).
 *
 * Accepts `socket_id` + `channel_name` (JSON or form-urlencoded) under `RequireActiveSession`
 * and strictly enforces 2-party open-order membership for `private-order-chat.{requestId}`
 * (ZERO admin access!) and exact self-ownership for `private-user-notifications.{userId}`.
 */
final class BroadcastingAuthController
{
    public function __construct(
        private readonly OrderChatService $chat,
    ) {}

    /**
     * POST /api/v1/broadcasting/auth
     */
    public function authenticate(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $socketId = (string) $request->input('socket_id', $request->input('socketId', ''));
        $channelName = (string) $request->input('channel_name', $request->input('channelName', ''));

        $result = $this->chat->authorizePrivateChannel($actorId, $socketId, $channelName);

        if (! $result['ok']) {
            $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';
            $code = (string) $result['errorCode'];

            return response()->json([
                'success' => false,
                'error' => [
                    'code' => $code,
                    'message' => $code === 'FORBIDDEN'
                        ? ($en ? 'You are not authorized to subscribe to this realtime channel.' : 'ليس لديك الصلاحية للاشتراك في هذه القناة الفورية.')
                        : ($en ? 'Invalid realtime channel authentication payload.' : 'بيانات مصادقة القناة الفورية غير صالحة.'),
                ],
                'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
            ], (int) $result['status'])->header('Cache-Control', 'no-store, max-age=0');
        }

        // Includes top-level `auth` for Pusher/Echo protocol compatibility plus Dalilak `data` envelope
        return response()->json([
            'success' => true,
            'auth' => $result['auth'],
            'data' => [
                'auth' => $result['auth'],
            ],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], 200)->header('Cache-Control', 'no-store, max-age=0');
    }
}
