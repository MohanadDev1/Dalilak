<?php

namespace App\Events;

use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;

/**
 * Post-commit real-time order chat read-cursor broadcast (`F-040`, `T-RT-01`).
 */
final class OrderChatReadUpdated implements ShouldBroadcastNow
{
    use Dispatchable;
    use InteractsWithSockets;

    /**
     * @param  array{requestId: string, userId: string, lastReadMessageId: string|null, lastReadAt: string}  $readState
     */
    public function __construct(
        public readonly string $requestId,
        public readonly array $readState,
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
        return 'OrderChatReadUpdated';
    }

    /**
     * @return array<string, mixed>
     */
    public function broadcastWith(): array
    {
        return [
            'requestId' => $this->requestId,
            'readState' => $this->readState,
        ];
    }
}
