<?php

namespace App\Events;

use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;

/**
 * Post-commit recipient-scoped real-time notification update (`F-042`, `T-NTF-01`).
 *
 * Broadcast strictly on `private-user-notifications.{recipientId}` AFTER DB commit.
 * Never includes private chat message contents.
 */
final class UserNotificationCreated implements ShouldBroadcastNow
{
    use Dispatchable;
    use InteractsWithSockets;

    /**
     * @param  array<string, mixed>|null  $notification
     */
    public function __construct(
        public readonly string $recipientId,
        public readonly int $unreadCount,
        public readonly ?array $notification = null,
    ) {}

    /**
     * @return array<int, PrivateChannel>
     */
    public function broadcastOn(): array
    {
        return [
            new PrivateChannel("user-notifications.{$this->recipientId}"),
        ];
    }

    public function broadcastAs(): string
    {
        return 'UserNotificationCreated';
    }

    /**
     * @return array<string, mixed>
     */
    public function broadcastWith(): array
    {
        return [
            'recipientId' => $this->recipientId,
            'unreadCount' => $this->unreadCount,
            'notification' => $this->notification,
        ];
    }
}
