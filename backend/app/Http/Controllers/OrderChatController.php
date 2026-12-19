<?php

namespace App\Http\Controllers;

use App\Services\OrderChatService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

final class OrderChatController
{
    public function __construct(
        private readonly OrderChatService $chat,
    ) {}

    /**
     * GET /api/v1/requests/{id}/chat/messages
     */
    public function messages(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $limit = (int) $request->query('limit', (string) OrderChatService::DEFAULT_PAGE_SIZE);
        $beforeCreatedAt = $request->query('beforeCreatedAt', $request->query('before_created_at'));
        $beforeId = $request->query('beforeId', $request->query('before_id'));

        $result = $this->chat->getMessagesPage(
            $actorId,
            $id,
            $limit,
            is_string($beforeCreatedAt) ? $beforeCreatedAt : null,
            is_string($beforeId) ? $beforeId : null,
        );

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, $result['page'], 200);
    }

    /**
     * POST /api/v1/requests/{id}/chat/messages
     */
    public function send(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $body = (string) $request->input('body', '');
        $clientMessageId = $request->input('clientMessageId', $request->input('client_message_id'));

        $result = $this->chat->sendMessage(
            $actorId,
            $id,
            $body,
            is_string($clientMessageId) ? $clientMessageId : null,
        );

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'message' => $result['message'],
            'totalMessagesCount' => $result['totalMessagesCount'],
            'deduplicated' => $result['deduplicated'],
        ], (int) $result['status']);
    }

    /**
     * POST /api/v1/requests/{id}/chat/read
     */
    public function markRead(Request $request, string $id): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $lastReadMessageId = $request->input('lastReadMessageId', $request->input('last_read_message_id'));

        $result = $this->chat->markRead(
            $actorId,
            $id,
            is_string($lastReadMessageId) ? $lastReadMessageId : null,
        );

        if (! $result['ok']) {
            return $this->errorResponse($request, (int) $result['status'], (string) $result['errorCode']);
        }

        return $this->successResponse($request, [
            'readState' => $result['readState'],
            'closed' => $result['closed'],
        ], 200);
    }

    /**
     * POST /api/v1/chat/unread-counts
     */
    public function unreadCounts(Request $request): JsonResponse
    {
        $actorId = (string) $request->user()->getAuthIdentifier();
        $requestIds = $request->input('requestIds', $request->input('request_ids', []));
        if (! is_array($requestIds)) {
            return $this->errorResponse($request, 422, 'VALIDATION_ERROR');
        }

        $result = $this->chat->batchUnreadCounts($actorId, $requestIds);

        return $this->successResponse($request, [
            'counts' => $result['counts'],
        ], 200);
    }

    /**
     * @param  array<string, mixed>  $data
     */
    private function successResponse(Request $request, array $data, int $status): JsonResponse
    {
        return response()->json([
            'success' => true,
            'data' => $data,
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }

    private function errorResponse(Request $request, int $status, string $code): JsonResponse
    {
        $en = $request->getPreferredLanguage(['ar', 'en']) === 'en';

        $message = match ($code) {
            'FORBIDDEN' => $en
                ? 'Order chat is strictly private to the customer and assigned provider.'
                : 'محادثة الطلب خاصة حصريًا بالعميل ومقدّم الخدمة المعني.',
            'ORDER_CHAT_CLOSED' => $en
                ? 'This order chat is closed because the order has reached a final state.'
                : 'أُغلقت محادثة هذا الطلب لانتقاله إلى حالة نهائية.',
            'ORDER_CHAT_LIMIT_REACHED' => $en
                ? 'The maximum message limit for this order conversation has been reached.'
                : 'تم الوصول إلى الحد الأقصى لعدد الرسائل في محادثة هذا الطلب.',
            'EMPTY_MESSAGE' => $en
                ? 'Message cannot be empty.'
                : 'لا يمكن إرسال رسالة فارغة.',
            'MESSAGE_TOO_LONG' => $en
                ? 'Message exceeds the 2,000-character limit.'
                : 'تتجاوز الرسالة الحد الأقصى البالغ 2000 حرف.',
            'ACCOUNT_SUSPENDED' => $en
                ? 'Your account is not active and cannot send order messages.'
                : 'حسابك غير نشط حاليًا ولا يمكنه إرسال رسائل.',
            'RATE_LIMITED' => $en
                ? 'You are sending messages too quickly. Please wait a moment.'
                : 'أنت ترسل الرسائل بسرعة كبيرة. يرجى الانتظار قليلًا.',
            default => $en
                ? 'Unable to process the chat request.'
                : 'تعذر معالجة طلب المحادثة.',
        };

        return response()->json([
            'success' => false,
            'error' => [
                'code' => $code,
                'message' => $message,
            ],
            'meta' => ['requestId' => (string) ($request->attributes->get('request_id') ?? '')],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
