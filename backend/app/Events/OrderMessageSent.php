<?php

namespace App\Events;

use Illuminate\Broadcasting\InteractsWithSockets;
use Illuminate\Broadcasting\PrivateChannel;
use Illuminate\Contracts\Broadcasting\ShouldBroadcastNow;
use Illuminate\Foundation\Events\Dispatchable;

/**
 * Post-commit real-time order chat message broadcast (`F-040`, `T-RT-01`).
 *
 * Scoped strictly to `private-order-chat.{requestId}` (2-party open-order private channel).
 * Dispatched ONLY after `public.send_order_chat_message` commits in PostgreSQL.
 */
final class OrderMessageSent implements ShouldBroadcastNow
{
    use Dispatchable;
    use InteractsWithSockets;

    /**
     * @param  array{id: string, requestId: string, senderId: string, body: string, clientMessageId: string|null, createdAt: string}  $message
     */
    public function __construct(
        public readonly string $requestId,
        public readonly array $message,
        public readonly int $totalMessagesCount,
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
        return 'OrderMessageSent';
    }

    /**
     * @return array<string, mixed>
     */
    public function broadcastWith(): array
    {
        return [
            'requestId' => $this->requestId,
            'message' => $this->message,
            'totalMessagesCount' => $this->totalMessagesCount,
        ];
    }
}
