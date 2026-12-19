<?php

namespace App\Services;

use App\Support\ActorContext;
use App\Support\RealtimeBroadcaster;
use Illuminate\Database\ConnectionInterface;
use Throwable;

/**
 * R06 Ephemeral Order Chat Messaging, Keyset Pagination, Read Cursors, Batch Unread Counts,
 * and Strictly 2-Party Private Channel Authorization (`F-039`, `F-040`, `T-CHT-01`, `T-CHT-02`, `T-SEC-21`).
 *
 * Security Invariants:
 * - Strictly 2-party (`customer_id` or assigned provider `user_id`) — ZERO admin access (`403 FORBIDDEN`).
 * - Open on `pending`, `accepted`, `in_progress`, `delivered`, `revision_requested`.
 * - NOT purged on `delivered`; automatically purged by PostgreSQL trigger on terminal states
 *   (`completed`, `rejected`, `cancelled`) unless dispute/appeal/evidence-preservation holds exist.
 * - Max 2000 chars per message, max 500 messages per order, idempotent `client_message_id`.
 * - Broadcasts `OrderMessageSent` and `OrderChatReadUpdated` strictly AFTER PostgreSQL commits.
 */
final class OrderChatService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    public const MAX_MESSAGE_LENGTH = 2000;

    public const MAX_MESSAGES_PER_ORDER = 500;

    public const DEFAULT_PAGE_SIZE = 50;

    public const MAX_PAGE_SIZE = 100;

    public function __construct(
        private readonly RealtimeBroadcaster $realtime,
    ) {}

    /**
     * Reusable builder on an open `ActorContext::runAs` connection for `GET /api/v1/requests/{id}`.
     * Returns `null` for admins or non-participants (ZERO admin chat access!).
     *
     * @return array<string, mixed>|null
     */
    public function buildInitialDataForOpenConnection(
        ConnectionInterface $conn,
        string $actorId,
        string $requestId,
        int $limit = self::DEFAULT_PAGE_SIZE,
    ): ?array {
        $req = $this->resolveStrictParticipantRequest($conn, $actorId, $requestId);
        if ($req === null) {
            return null;
        }

        $safeLimit = max(1, min($limit, self::MAX_PAGE_SIZE));
        $status = $this->normalizeStatus((string) $req->status);
        $isOpen = (bool) $conn->scalar('SELECT public.is_open_order_chat_status(?)', [$status]);

        if (! $isOpen) {
            return [
                'requestId' => $requestId,
                'requestStatus' => $status,
                'currentUserId' => $actorId,
                'isOpen' => false,
                'isAvailable' => true,
                'messages' => [],
                'totalCount' => 0,
                'maxMessages' => self::MAX_MESSAGES_PER_ORDER,
                'hasMore' => false,
                'oldestCursor' => null,
                'ownReadState' => null,
                'counterpartyReadState' => null,
                'unreadCount' => 0,
            ];
        }

        $page = $this->queryMessagesPageOnConnection($conn, $actorId, $requestId, $status, $safeLimit, null, null);
        $unreadCount = (int) $conn->scalar(
            'SELECT COALESCE((SELECT unread_count FROM public.get_order_chat_unread_counts(ARRAY[?::uuid]) LIMIT 1), 0)::integer',
            [$requestId],
        );

        return [
            'requestId' => $requestId,
            'requestStatus' => $status,
            'currentUserId' => $actorId,
            'isOpen' => true,
            'isAvailable' => true,
            'messages' => $page['messages'],
            'totalCount' => $page['totalCount'],
            'maxMessages' => self::MAX_MESSAGES_PER_ORDER,
            'hasMore' => $page['hasMore'],
            'oldestCursor' => $page['oldestCursor'],
            'ownReadState' => $page['ownReadState'],
            'counterpartyReadState' => $page['counterpartyReadState'],
            'unreadCount' => max(0, $unreadCount),
        ];
    }

    /**
     * Fetches keyset-paginated chat messages (`GET /api/v1/requests/{id}/chat/messages`).
     * Strictly rejects non-participants and admins with `403 FORBIDDEN`.
     *
     * @return array<string, mixed>
     */
    public function getMessagesPage(
        string $actorId,
        string $requestId,
        int $limit = self::DEFAULT_PAGE_SIZE,
        ?string $beforeCreatedAt = null,
        ?string $beforeId = null,
    ): array {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        if ($beforeId !== null && $beforeId !== '' && ! $this->isUuid($beforeId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $safeLimit = max(1, min($limit, self::MAX_PAGE_SIZE));

        return ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
            $actorId,
            $requestId,
            $safeLimit,
            $beforeCreatedAt,
            $beforeId,
        ): array {
            $req = $this->resolveStrictParticipantRequest($conn, $actorId, $requestId);
            if ($req === null) {
                return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
            }

            $status = $this->normalizeStatus((string) $req->status);
            $isOpen = (bool) $conn->scalar('SELECT public.is_open_order_chat_status(?)', [$status]);

            if (! $isOpen) {
                return [
                    'ok' => true,
                    'status' => 200,
                    'page' => [
                        'requestId' => $requestId,
                        'requestStatus' => $status,
                        'isOpen' => false,
                        'messages' => [],
                        'totalCount' => 0,
                        'hasMore' => false,
                        'oldestCursor' => null,
                        'ownReadState' => null,
                        'counterpartyReadState' => null,
                    ],
                ];
            }

            $page = $this->queryMessagesPageOnConnection(
                $conn,
                $actorId,
                $requestId,
                $status,
                $safeLimit,
                $beforeCreatedAt,
                $beforeId,
            );

            return [
                'ok' => true,
                'status' => 200,
                'page' => $page,
            ];
        });
    }

    /**
     * Sends an ephemeral text chat message idempotently (`POST /api/v1/requests/{id}/chat/messages`).
     * Broadcasts `OrderMessageSent` and `UserNotificationCreated` strictly AFTER commit.
     *
     * @return array<string, mixed>
     */
    public function sendMessage(
        string $actorId,
        string $requestId,
        string $body,
        ?string $clientMessageId = null,
    ): array {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $normalizedBody = $this->normalizeMessageBody($body);
        $len = mb_strlen($normalizedBody, 'UTF-8');
        if ($len === 0) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'EMPTY_MESSAGE'];
        }
        if ($len > self::MAX_MESSAGE_LENGTH) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'MESSAGE_TOO_LONG'];
        }

        $cleanClientId = is_string($clientMessageId) && trim($clientMessageId) !== ''
            ? trim($clientMessageId)
            : null;
        if ($cleanClientId !== null && ! $this->isUuid($cleanClientId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $actorId,
                $requestId,
                $normalizedBody,
                $cleanClientId,
            ): array {
                // Explicit 2-party check before calling RPC (guarantees clean 403 for admins & outsiders)
                $req = $this->resolveStrictParticipantRequest($conn, $actorId, $requestId);
                if ($req === null) {
                    return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
                }

                $status = $this->normalizeStatus((string) $req->status);
                $isOpen = (bool) $conn->scalar('SELECT public.is_open_order_chat_status(?)', [$status]);
                if (! $isOpen) {
                    return ['ok' => false, 'status' => 409, 'errorCode' => 'ORDER_CHAT_CLOSED'];
                }

                // Server-side R07 trust capability guard (`send_message`: blocks restrict_messaging / temporary_suspension / elevated_review_hold;
                // preserves ongoing-order chat under restrict_new_transactions!)
                $trust = TrustEngineService::evaluateCapabilityOnConnection($conn, 'send_message');
                if (! $trust['allowed']) {
                    return [
                        'ok' => false,
                        'status' => 403,
                        'errorCode' => 'TRUST_RESTRICTION_BLOCKED',
                        'details' => [
                            'restrictionType' => $trust['restrictionType'] ?? 'restrict_messaging',
                            'reasonVisible' => $trust['reasonVisible'] ?? null,
                        ],
                    ];
                }

                $rpcRaw = $conn->scalar(
                    'SELECT public.send_order_chat_message(?::uuid, ?, ?::uuid)',
                    [$requestId, $normalizedBody, $cleanClientId],
                );
                $decoded = is_string($rpcRaw) ? json_decode($rpcRaw, true) : null;
                if (! is_array($decoded) || ! isset($decoded['id'])) {
                    return ['ok' => false, 'status' => 500, 'errorCode' => 'SEND_FAILED'];
                }

                $message = [
                    'id' => (string) $decoded['id'],
                    'requestId' => (string) ($decoded['request_id'] ?? $requestId),
                    'senderId' => (string) ($decoded['sender_id'] ?? $actorId),
                    'body' => (string) ($decoded['body'] ?? $normalizedBody),
                    'clientMessageId' => isset($decoded['client_message_id']) && is_string($decoded['client_message_id'])
                        ? $decoded['client_message_id']
                        : $cleanClientId,
                    'createdAt' => (string) ($decoded['created_at'] ?? gmdate('Y-m-d\TH:i:s\Z')),
                ];

                $deduplicated = (bool) ($decoded['deduplicated'] ?? false);
                $totalCount = max(1, (int) ($decoded['total_messages_count'] ?? 1));
                $counterpartyId = (string) $req->customer_id === $actorId
                    ? (string) $req->provider_user_id
                    : (string) $req->customer_id;

                return [
                    'ok' => true,
                    'status' => $deduplicated ? 200 : 201,
                    'message' => $message,
                    'totalMessagesCount' => $totalCount,
                    'deduplicated' => $deduplicated,
                    '_counterpartyId' => $counterpartyId,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapChatException($e);
        }

        if (! $result['ok']) {
            return $result;
        }

        $counterpartyId = $result['_counterpartyId'] ?? null;
        unset($result['_counterpartyId']);

        // Broadcast strictly AFTER commit and ONLY when not deduplicated
        if (! $result['deduplicated']) {
            $this->realtime->orderMessageSent(
                $requestId,
                $result['message'],
                (int) $result['totalMessagesCount'],
            );
            if (is_string($counterpartyId)) {
                $this->realtime->notifyRecipientAfterCommit($counterpartyId);
            }
        }

        return $result;
    }

    /**
     * Marks order chat read up to `lastReadMessageId` (`POST /api/v1/requests/{id}/chat/read`).
     * Broadcasts `OrderChatReadUpdated` post-commit.
     *
     * @return array<string, mixed>
     */
    public function markRead(
        string $actorId,
        string $requestId,
        ?string $lastReadMessageId = null,
    ): array {
        if (! $this->isUuid($requestId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }
        $cleanMsgId = is_string($lastReadMessageId) && trim($lastReadMessageId) !== ''
            ? trim($lastReadMessageId)
            : null;
        if ($cleanMsgId !== null && ! $this->isUuid($cleanMsgId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        try {
            $result = ActorContext::runAs($actorId, function (ConnectionInterface $conn) use (
                $actorId,
                $requestId,
                $cleanMsgId,
            ): array {
                $req = $this->resolveStrictParticipantRequest($conn, $actorId, $requestId);
                if ($req === null) {
                    return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
                }

                $rpcRaw = $conn->scalar(
                    'SELECT public.mark_order_chat_read(?::uuid, ?::uuid)',
                    [$requestId, $cleanMsgId],
                );
                $decoded = is_string($rpcRaw) ? json_decode($rpcRaw, true) : null;
                if (! is_array($decoded)) {
                    return ['ok' => true, 'status' => 200, 'readState' => null, 'closed' => false];
                }

                if (($decoded['closed'] ?? false) === true) {
                    return [
                        'ok' => true,
                        'status' => 200,
                        'readState' => null,
                        'closed' => true,
                    ];
                }

                $readState = [
                    'requestId' => (string) ($decoded['request_id'] ?? $requestId),
                    'userId' => (string) ($decoded['user_id'] ?? $actorId),
                    'lastReadMessageId' => isset($decoded['last_read_message_id']) && is_string($decoded['last_read_message_id'])
                        ? $decoded['last_read_message_id']
                        : null,
                    'lastReadAt' => (string) ($decoded['last_read_at'] ?? gmdate('Y-m-d\TH:i:s\Z')),
                ];

                return [
                    'ok' => true,
                    'status' => 200,
                    'readState' => $readState,
                    'closed' => false,
                ];
            });
        } catch (Throwable $e) {
            return $this->mapChatException($e);
        }

        if ($result['ok'] && is_array($result['readState'])) {
            $this->realtime->orderChatReadUpdated($requestId, $result['readState']);
        }

        return $result;
    }

    /**
     * Batch unread order chat counts (`POST /api/v1/chat/unread-counts`).
     *
     * @param  array<int, mixed>  $rawRequestIds
     * @return array<string, mixed>
     */
    public function batchUnreadCounts(string $actorId, array $rawRequestIds): array
    {
        $validIds = [];
        foreach ($rawRequestIds as $id) {
            if (is_string($id) && $this->isUuid($id)) {
                $validIds[strtolower(trim($id))] = true;
                if (count($validIds) >= 100) {
                    break;
                }
            }
        }

        $ids = array_keys($validIds);
        if ($ids === []) {
            return ['ok' => true, 'status' => 200, 'counts' => (object) []];
        }

        return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($ids): array {
            $pgArray = '{'.implode(',', $ids).'}';
            $rows = $conn->select(
                'SELECT request_id, unread_count FROM public.get_order_chat_unread_counts(?::uuid[])',
                [$pgArray],
            );

            $counts = [];
            foreach ($ids as $id) {
                $counts[$id] = 0;
            }
            foreach ($rows as $row) {
                $counts[(string) $row->request_id] = max(0, (int) $row->unread_count);
            }

            return [
                'ok' => true,
                'status' => 200,
                'counts' => $counts,
            ];
        });
    }

    /**
     * Authorizes a private Reverb/Pusher channel subscription (`POST /api/v1/broadcasting/auth`).
     *
     * Strictly allows ONLY:
     * - `private-order-chat.{requestId}`: active user + strict 2-party participant + open order (`403` for admin/outsider/closed order!).
     * - `private-user-notifications.{userId}`: active user matching exact `userId`.
     *
     * @return array<string, mixed>
     */
    public function authorizePrivateChannel(
        string $actorId,
        string $socketId,
        string $channelName,
    ): array {
        $cleanSocketId = trim($socketId);
        $cleanChannel = trim($channelName);

        if (
            $cleanSocketId === ''
            || preg_match('/^\d+\.\d+$/', $cleanSocketId) !== 1
            || $cleanChannel === ''
            || strlen($cleanChannel) > 160
        ) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'VALIDATION_ERROR'];
        }

        $authorized = false;
        if (preg_match('/^private-order-chat\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i', $cleanChannel, $m) === 1) {
            $requestId = strtolower($m[1]);
            $authorized = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($actorId, $requestId): bool {
                $active = (bool) $conn->scalar('SELECT app_private.is_account_active(?::uuid)', [$actorId]);
                if (! $active) {
                    return false;
                }

                // Uses PostgreSQL strict 2-party check (NO admin override!) + open chat status check
                $isParticipant = (bool) $conn->scalar(
                    'SELECT public.is_active_request_chat_participant(?::uuid)',
                    [$requestId],
                );
                if (! $isParticipant) {
                    return false;
                }

                $status = $conn->scalar(
                    'SELECT status FROM public.service_requests WHERE id = ?::uuid',
                    [$requestId],
                );

                return is_string($status) && (bool) $conn->scalar('SELECT public.is_open_order_chat_status(?)', [$status]);
            });
        } elseif (preg_match('/^private-user-notifications\.([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i', $cleanChannel, $m) === 1) {
            $targetUserId = strtolower($m[1]);
            if (strtolower($actorId) === $targetUserId) {
                $authorized = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($actorId): bool {
                    return (bool) $conn->scalar('SELECT app_private.is_account_active(?::uuid)', [$actorId]);
                });
            }
        }

        if (! $authorized) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }

        $appKey = (string) config('reverb.apps.apps.0.key', env('REVERB_APP_KEY', 'dalilak-local-reverb-key'));
        $appSecret = (string) config('reverb.apps.apps.0.secret', env('REVERB_APP_SECRET', 'dalilak-local-reverb-secret'));
        $signature = hash_hmac('sha256', "{$cleanSocketId}:{$cleanChannel}", $appSecret);

        return [
            'ok' => true,
            'status' => 200,
            'auth' => "{$appKey}:{$signature}",
        ];
    }

    /**
     * Resolves a `service_requests` row ONLY if the actor is strictly its customer or assigned provider.
     * Admins and unrelated users receive `null` (`403 FORBIDDEN`).
     */
    private function resolveStrictParticipantRequest(
        ConnectionInterface $conn,
        string $actorId,
        string $requestId,
    ): ?object {
        $row = $conn->selectOne(
            'SELECT sr.id, sr.customer_id, sr.provider_id, sr.status, pp.user_id AS provider_user_id
             FROM public.service_requests sr
             JOIN public.provider_profiles pp ON pp.id = sr.provider_id
             WHERE sr.id = ?::uuid',
            [$requestId],
        );

        if ($row === null) {
            return null;
        }

        $isCustomer = (string) $row->customer_id === $actorId;
        $isProvider = (string) $row->provider_user_id === $actorId;

        if (! $isCustomer && ! $isProvider) {
            return null;
        }

        return $row;
    }

    /**
     * @return array<string, mixed>
     */
    private function queryMessagesPageOnConnection(
        ConnectionInterface $conn,
        string $actorId,
        string $requestId,
        string $status,
        int $safeLimit,
        ?string $beforeCreatedAt,
        ?string $beforeId,
    ): array {
        $totalCount = (int) $conn->scalar(
            'SELECT count(*)::integer FROM public.request_messages WHERE request_id = ?::uuid',
            [$requestId],
        );

        $where = ['request_id = ?::uuid'];
        $bindings = [$requestId];
        if (is_string($beforeCreatedAt) && trim($beforeCreatedAt) !== '' && is_string($beforeId) && trim($beforeId) !== '') {
            $where[] = '(created_at < ?::timestamptz OR (created_at = ?::timestamptz AND id < ?::uuid))';
            $bindings[] = trim($beforeCreatedAt);
            $bindings[] = trim($beforeCreatedAt);
            $bindings[] = trim($beforeId);
        }

        $whereSql = implode(' AND ', $where);
        $rawRows = $conn->select(
            "SELECT id, request_id, sender_id, body, client_message_id, created_at
             FROM public.request_messages
             WHERE {$whereSql}
             ORDER BY created_at DESC, id DESC
             LIMIT ?",
            [...$bindings, $safeLimit + 1],
        );

        $hasMore = count($rawRows) > $safeLimit;
        $sliced = array_slice($rawRows, 0, $safeLimit);
        $chronological = array_reverse($sliced);

        $messages = array_map(static fn (object $m): array => [
            'id' => (string) $m->id,
            'requestId' => (string) $m->request_id,
            'senderId' => (string) $m->sender_id,
            'body' => (string) $m->body,
            'clientMessageId' => $m->client_message_id !== null ? (string) $m->client_message_id : null,
            'createdAt' => (string) $m->created_at,
        ], $chronological);

        $oldestCursor = $messages !== [] ? [
            'createdAt' => $messages[0]['createdAt'],
            'id' => $messages[0]['id'],
        ] : null;

        $readRows = $conn->select(
            'SELECT request_id, user_id, last_read_message_id, last_read_at
             FROM public.request_chat_read_states
             WHERE request_id = ?::uuid',
            [$requestId],
        );

        $ownReadState = null;
        $counterpartyReadState = null;
        foreach ($readRows as $r) {
            $item = [
                'requestId' => (string) $r->request_id,
                'userId' => (string) $r->user_id,
                'lastReadMessageId' => $r->last_read_message_id !== null ? (string) $r->last_read_message_id : null,
                'lastReadAt' => (string) $r->last_read_at,
            ];
            if ((string) $r->user_id === $actorId) {
                $ownReadState = $item;
            } else {
                $counterpartyReadState = $item;
            }
        }

        return [
            'requestId' => $requestId,
            'requestStatus' => $status,
            'isOpen' => true,
            'messages' => $messages,
            'totalCount' => $totalCount,
            'hasMore' => $hasMore,
            'oldestCursor' => $oldestCursor,
            'ownReadState' => $ownReadState,
            'counterpartyReadState' => $counterpartyReadState,
        ];
    }

    private function normalizeMessageBody(string $raw): string
    {
        $clean = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', $raw) ?? $raw;
        $clean = str_replace(["\r\n", "\r"], "\n", $clean);
        $clean = preg_replace("/\n{4,}/", "\n\n\n", $clean) ?? $clean;

        return trim($clean);
    }

    /**
     * @return array<string, mixed>
     */
    private function mapChatException(Throwable $e): array
    {
        $msg = $e->getMessage();

        if (str_contains($msg, 'ORDER_CHAT_CLOSED')) {
            return ['ok' => false, 'status' => 409, 'errorCode' => 'ORDER_CHAT_CLOSED'];
        }
        if (str_contains($msg, 'ORDER_CHAT_LIMIT_REACHED')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'ORDER_CHAT_LIMIT_REACHED'];
        }
        if (str_contains($msg, 'ORDER_CHAT_RATE_LIMITED')) {
            return ['ok' => false, 'status' => 429, 'errorCode' => 'RATE_LIMITED'];
        }
        if (str_contains($msg, 'ORDER_CHAT_MESSAGE_TOO_LONG')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'MESSAGE_TOO_LONG'];
        }
        if (str_contains($msg, 'ORDER_CHAT_EMPTY_MESSAGE')) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'EMPTY_MESSAGE'];
        }
        if (str_contains($msg, 'ACCOUNT_SUSPENDED') || str_contains($msg, 'Suspended')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'ACCOUNT_SUSPENDED'];
        }
        if (str_contains($msg, 'FORBIDDEN') || str_contains($msg, 'NOT_PARTICIPANT')) {
            return ['ok' => false, 'status' => 403, 'errorCode' => 'FORBIDDEN'];
        }

        return ['ok' => false, 'status' => 422, 'errorCode' => 'SEND_FAILED'];
    }

    private function normalizeStatus(string $status): string
    {
        return $status === 'declined' ? 'rejected' : $status;
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }
}
