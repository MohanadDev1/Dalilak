<?php

namespace App\Support;

use Illuminate\Database\ConnectionInterface;
use Illuminate\Support\Facades\DB;
use InvalidArgumentException;

final class ActorContext
{
    private const UUID_PATTERN = '/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i';

    /**
     * Executes a callback on the dedicated RLS-enforced `pgsql_member` connection (`dalilak_app`)
     * inside a transaction with a validated, transaction-local `dalilak.actor_id`.
     *
     * Because `set_config(..., is_local := true)` is strictly transaction-scoped,
     * PostgreSQL automatically clears `dalilak.actor_id` when the transaction ends,
     * guaranteeing zero cross-user leakage across pooled connections.
     *
     * @template T
     *
     * @param  callable(ConnectionInterface): T  $callback
     * @return T
     */
    public static function runAs(string $userId, callable $callback): mixed
    {
        $normalized = strtolower(trim($userId));
        if (preg_match(self::UUID_PATTERN, $normalized) !== 1) {
            throw new InvalidArgumentException('A validated user UUID is required for member actor context.');
        }

        $connection = DB::connection('pgsql_member');

        return $connection->transaction(static function (ConnectionInterface $conn) use ($normalized, $callback) {
            $conn->select("SELECT set_config('dalilak.actor_id', ?, true)", [$normalized]);

            return $callback($conn);
        });
    }
}
