<?php

namespace App\Support;

use Illuminate\Database\ConnectionInterface;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Durable actor-scoped API idempotency helper backed by `app_private.api_idempotency_keys`
 * (via narrow actor-bound SECURITY DEFINER helpers granted strictly to `dalilak_member`).
 *
 * Semantics:
 * - If `Idempotency-Key` header is omitted, executes `$execute()` normally.
 * - If `Idempotency-Key` is provided but invalid (outside 8..128 safe printable ASCII chars),
 *   returns `422 INVALID_IDEMPOTENCY_KEY`.
 * - If an unexpired record exists for `(actor_id, scope, key)`:
 *   - Same canonical payload SHA-256 -> replays stored status & body with `X-Idempotency-Replayed: true`.
 *   - Different canonical payload SHA-256 -> returns `409 IDEMPOTENCY_CONFLICT`.
 * - Only caches 2xx responses so transient failures/validations can be safely retried.
 */
final class ScopedIdempotency
{
    private const KEY_REGEX = '/^[A-Za-z0-9._:-]{8,128}$/';

    /**
     * @param  array<string, mixed>  $canonicalPayload
     * @param  callable(): JsonResponse  $execute
     */
    public static function handle(
        Request $request,
        string $actorId,
        string $scope,
        array $canonicalPayload,
        callable $execute,
        int $ttlHours = 24,
    ): JsonResponse {
        $rawKey = trim((string) $request->header('Idempotency-Key', ''));
        if ($rawKey === '') {
            return $execute();
        }

        if (preg_match(self::KEY_REGEX, $rawKey) !== 1) {
            return self::errorResponse(
                $request,
                422,
                'INVALID_IDEMPOTENCY_KEY',
                $request->getPreferredLanguage(['ar', 'en']) === 'en'
                    ? 'Idempotency-Key header must be 8 to 128 safe ASCII characters.'
                    : 'يجب أن يتكون ترويسة Idempotency-Key من 8 إلى 128 حرفًا صالحًا.',
            );
        }

        $requestHash = self::hashPayload($canonicalPayload);

        $existing = ActorContext::runAs($actorId, static function (ConnectionInterface $conn) use ($scope, $rawKey): ?array {
            $raw = $conn->scalar('SELECT app_private.idempotency_lookup(?, ?)', [$scope, $rawKey]);
            if (! is_string($raw) || $raw === '') {
                return null;
            }
            $decoded = json_decode($raw, true);

            return is_array($decoded) ? $decoded : null;
        });

        if ($existing !== null) {
            if (($existing['request_hash'] ?? '') !== $requestHash) {
                return self::errorResponse(
                    $request,
                    409,
                    'IDEMPOTENCY_CONFLICT',
                    $request->getPreferredLanguage(['ar', 'en']) === 'en'
                        ? 'This Idempotency-Key was already used with a different request payload.'
                        : 'تم استخدام مفتاح منع التكرار هذا مسبقًا مع بيانات طلب مختلفة.',
                );
            }

            $body = is_array($existing['response_body'] ?? null) ? $existing['response_body'] : [];
            $status = (int) ($existing['response_status'] ?? 200);

            return response()->json($body, $status)
                ->header('Cache-Control', 'no-store, max-age=0')
                ->header('X-Idempotency-Replayed', 'true');
        }

        $response = $execute();
        $status = $response->getStatusCode();

        if ($status >= 200 && $status < 300) {
            $body = $response->getData(true);
            if (is_array($body)) {
                try {
                    $stored = ActorContext::runAs(
                        $actorId,
                        static function (ConnectionInterface $conn) use ($scope, $rawKey, $requestHash, $status, $body, $ttlHours): ?array {
                            $raw = $conn->scalar(
                                'SELECT app_private.idempotency_store(?, ?, ?, ?::smallint, ?::jsonb, ?)',
                                [
                                    $scope,
                                    $rawKey,
                                    $requestHash,
                                    $status,
                                    json_encode($body, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE),
                                    $ttlHours,
                                ],
                            );
                            $decoded = is_string($raw) ? json_decode($raw, true) : null;

                            return is_array($decoded) ? $decoded : null;
                        },
                    );

                    if (is_array($stored) && ($stored['replayed'] ?? false) === true) {
                        $replayBody = is_array($stored['response_body'] ?? null) ? $stored['response_body'] : $body;
                        $replayStatus = (int) ($stored['response_status'] ?? $status);

                        return response()->json($replayBody, $replayStatus)
                            ->header('Cache-Control', 'no-store, max-age=0')
                            ->header('X-Idempotency-Replayed', 'true');
                    }
                } catch (\Throwable $e) {
                    if (str_contains($e->getMessage(), 'IDEMPOTENCY_CONFLICT')) {
                        return self::errorResponse(
                            $request,
                            409,
                            'IDEMPOTENCY_CONFLICT',
                            $request->getPreferredLanguage(['ar', 'en']) === 'en'
                                ? 'This Idempotency-Key was already used with a different request payload.'
                                : 'تم استخدام مفتاح منع التكرار هذا مسبقًا مع بيانات طلب مختلفة.',
                        );
                    }
                }
            }
        }

        return $response;
    }

    /**
     * @param  array<string, mixed>  $payload
     */
    private static function hashPayload(array $payload): string
    {
        $normalized = self::sortRecursive($payload);

        return hash('sha256', json_encode($normalized, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
    }

    private static function sortRecursive(mixed $value): mixed
    {
        if (! is_array($value)) {
            return $value;
        }
        if (array_is_list($value)) {
            return array_map(static fn (mixed $item): mixed => self::sortRecursive($item), $value);
        }
        ksort($value);
        foreach ($value as $k => $v) {
            $value[$k] = self::sortRecursive($v);
        }

        return $value;
    }

    private static function errorResponse(Request $request, int $status, string $code, string $message): JsonResponse
    {
        return response()->json([
            'success' => false,
            'error' => [
                'code' => $code,
                'message' => $message,
            ],
            'meta' => [
                'requestId' => (string) ($request->attributes->get('request_id') ?? ''),
            ],
        ], $status)->header('Cache-Control', 'no-store, max-age=0');
    }
}
