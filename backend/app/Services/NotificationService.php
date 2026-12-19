<?php

namespace App\Services;

use App\Support\ActorContext;
use Illuminate\Database\ConnectionInterface;

/**
 * R06 Recipient-Scoped Bilingual Notifications (`F-042`, `T-NTF-01`).
 *
 * Strictly enforces recipient ownership via PostgreSQL RLS (`recipient_id = actor_id()`).
 * Cross-user read or mutation is unconditionally blocked.
 */
final class NotificationService
{
    private const UUID_REGEX = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    /**
     * Lists the authenticated recipient's notifications and exact unread count (`GET /api/v1/notifications`).
     *
     * @return array<string, mixed>
     */
    public function listForUser(string $actorId, int $limit = 25): array
    {
        $safeLimit = max(1, min($limit, 50));

        return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($actorId, $safeLimit): array {
            $rows = $conn->select(
                'SELECT id, recipient_id, type, title, message, related_entity_id, is_read, created_at
                 FROM public.notifications
                 WHERE recipient_id = ?::uuid
                 ORDER BY created_at DESC
                 LIMIT ?',
                [$actorId, $safeLimit],
            );

            $unreadCount = (int) $conn->scalar(
                'SELECT count(*)::integer
                 FROM public.notifications
                 WHERE recipient_id = ?::uuid
                   AND is_read = false',
                [$actorId],
            );

            $notifications = array_map(static fn (object $n): array => [
                'id' => (string) $n->id,
                'recipient_id' => (string) $n->recipient_id,
                'type' => (string) $n->type,
                'title' => (string) $n->title,
                'message' => (string) $n->message,
                'related_entity_id' => $n->related_entity_id !== null ? (string) $n->related_entity_id : null,
                'is_read' => (bool) $n->is_read,
                'created_at' => (string) $n->created_at,
            ], $rows);

            return [
                'ok' => true,
                'status' => 200,
                'notifications' => $notifications,
                'unreadCount' => max(0, $unreadCount),
            ];
        });
    }

    /**
     * Marks a single recipient-owned notification as read (`POST /api/v1/notifications/{id}/read`).
     *
     * @return array<string, mixed>
     */
    public function markAsRead(string $actorId, string $notificationId): array
    {
        if (! $this->isUuid($notificationId)) {
            return ['ok' => false, 'status' => 422, 'errorCode' => 'NOTIFICATION_INVALID_ID'];
        }

        return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($actorId, $notificationId): array {
            $updated = $conn->selectOne(
                'UPDATE public.notifications
                 SET is_read = true
                 WHERE id = ?::uuid
                   AND recipient_id = ?::uuid
                 RETURNING id, recipient_id, type, title, message, related_entity_id, is_read, created_at',
                [$notificationId, $actorId],
            );

            if ($updated === null) {
                return ['ok' => false, 'status' => 404, 'errorCode' => 'NOT_FOUND'];
            }

            $unreadCount = (int) $conn->scalar(
                'SELECT count(*)::integer
                 FROM public.notifications
                 WHERE recipient_id = ?::uuid
                   AND is_read = false',
                [$actorId],
            );

            return [
                'ok' => true,
                'status' => 200,
                'notification' => [
                    'id' => (string) $updated->id,
                    'recipient_id' => (string) $updated->recipient_id,
                    'type' => (string) $updated->type,
                    'title' => (string) $updated->title,
                    'message' => (string) $updated->message,
                    'related_entity_id' => $updated->related_entity_id !== null ? (string) $updated->related_entity_id : null,
                    'is_read' => (bool) $updated->is_read,
                    'created_at' => (string) $updated->created_at,
                ],
                'unreadCount' => max(0, $unreadCount),
            ];
        });
    }

    /**
     * Marks all unread notifications as read for the authenticated recipient (`POST /api/v1/notifications/read-all`).
     *
     * @return array<string, mixed>
     */
    public function markAllAsRead(string $actorId): array
    {
        return ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($actorId): array {
            $updatedCount = $conn->update(
                'UPDATE public.notifications
                 SET is_read = true
                 WHERE recipient_id = ?::uuid
                   AND is_read = false',
                [$actorId],
            );

            return [
                'ok' => true,
                'status' => 200,
                'updatedCount' => max(0, (int) $updatedCount),
                'unreadCount' => 0,
            ];
        });
    }

    private function isUuid(string $value): bool
    {
        return preg_match(self::UUID_REGEX, trim($value)) === 1;
    }
}
