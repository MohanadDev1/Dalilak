<?php

namespace App\Events;

use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;

/**
 * Post-commit ephemeral order chat close / wipe signal (`F-039`, `F-040`).
 *
 * Instructs connected clients on `private-order-chat.{requestId}` to immediately
 * wipe in-memory chat messages from browser RAM when an order reaches a terminal status.
 */
final class OrderChatClosed implements ShouldBroadcastNow
{
    use Dispatchable;
    use InteractsWithSockets;

    public function __construct(
        public readonly string $requestId,
        public readonly string $status,
        public readonly bool $purged,
        public readonly string $closedAt,
    ) {}

    /**
     * @return array<int, PrivateChannel>
     */
    public function broadcastOn(): array
    {
        return [
            new PrivateChannel("order-chat.{$this->requestId}"),
        ];
    }

    public function broadcastAs(): string
    {
        return 'OrderChatClosed';
    }

    /**
     * @return array<string, mixed>
     */
    public function broadcastWith(): array
    {
        return [
            'requestId' => $this->requestId,
            'status' => $this->status,
            'purged' => $this->purged,
            'closedAt' => $this->closedAt,
        ];
    }
}
