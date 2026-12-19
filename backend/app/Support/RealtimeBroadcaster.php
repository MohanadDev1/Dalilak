<?php

namespace App\Support;

use App\Events\OrderChatClosed;
use App\Events\OrderChatReadUpdated;
use App\Events\OrderMessageSent;
use App\Events\UserNotificationCreated;
use Illuminate\Broadcasting\BroadcastException;
use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Post-commit real-time event broadcaster (`F-040`, `F-042`).
 *
 * All helpers MUST be invoked strictly AFTER the PostgreSQL transaction has committed
 * so rolled-back writes NEVER emit phantom events. Broadcast transport failures (e.g.,
 * transient WebSocket server restart) are logged cleanly without failing committed API calls.
 */
final class RealtimeBroadcaster
{
    /**
     * @param  array{id: string, requestId: string, senderId: string, body: string, clientMessageId: string|null, createdAt: string}  $message
     */
    public function orderMessageSent(string $requestId, array $message, int $totalMessagesCount): void
    {
        $this->safeDispatch(new OrderMessageSent($requestId, $message, $totalMessagesCount));
    }

    /**
     * @param  array{requestId: string, userId: string, lastReadMessageId: string|null, lastReadAt: string}  $readState
     */
    public function orderChatReadUpdated(string $requestId, array $readState): void
    {
        $this->safeDispatch(new OrderChatReadUpdated($requestId, $readState));
    }

    public function orderChatClosed(string $requestId, string $status, bool $purged): void
    {
        $this->safeDispatch(new OrderChatClosed(
            requestId: $requestId,
            status: $status,
            purged: $purged,
            closedAt: gmdate('Y-m-d\TH:i:s\Z'),
        ));
    }

    /**
     * Emits a lightweight recipient-scoped notification update AFTER DB commit.
     * Queries the recipient's own unread count & latest notification row strictly via
     * `ActorContext::runAs($recipientId)` (never exposes chat message contents).
     */
    public function notifyRecipientAfterCommit(string $recipientId): void
    {
        if (trim($recipientId) === '') {
            return;
        }

        try {
            $payload = ActorContext::runAs($recipientId, static function (ConnectionInterface $conn) use ($recipientId): array {
                $unread = (int) $conn->scalar(
                    'SELECT count(*)::integer FROM public.notifications WHERE recipient_id = ?::uuid AND is_read = false',
                    [$recipientId],
                );
                $latest = $conn->selectOne(
                    'SELECT id, recipient_id, type, title, message, related_entity_id, is_read, created_at
                     FROM public.notifications
                     WHERE recipient_id = ?::uuid
                     ORDER BY created_at DESC
                     LIMIT 1',
                    [$recipientId],
                );

                return [
                    'unreadCount' => max(0, $unread),
                    'notification' => $latest !== null ? [
                        'id' => (string) $latest->id,
                        'recipient_id' => (string) $latest->recipient_id,
                        'type' => (string) $latest->type,
                        'title' => (string) $latest->title,
                        'message' => (string) $latest->message,
                        'related_entity_id' => $latest->related_entity_id !== null ? (string) $latest->related_entity_id : null,
                        'is_read' => (bool) $latest->is_read,
                        'created_at' => (string) $latest->created_at,
                    ] : null,
                ];
            });

            $this->safeDispatch(new UserNotificationCreated(
                recipientId: $recipientId,
                unreadCount: $payload['unreadCount'],
                notification: $payload['notification'],
            ));
        } catch (Throwable $e) {
            Log::warning('dalilak.realtime.notification_broadcast_skipped', [
                'recipient_id' => $recipientId,
                'reason' => $e->getMessage(),
            ]);
        }
    }

    private function safeDispatch(object $event): void
    {
        try {
            event($event);
        } catch (BroadcastException $e) {
            Log::warning('dalilak.realtime.broadcast_transport_error', [
                'event' => $event::class,
                'reason' => $e->getMessage(),
            ]);
        }
    }
}
