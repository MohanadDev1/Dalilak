<?php

namespace App\Support\Ai;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;

/**
 * Per-feature AI rate-limit guard matching `src/lib/ai/rate-limit.ts`.
 *
 * Authenticated requests are checked against BOTH a per-user bucket AND a secondary
 * 2x IP ceiling bucket to prevent single-account abuse and multi-account IP flooding.
 * Guest requests enforce `guestLimit` (0 = disallowed).
 */
final class AiRateLimiter
{
    /**
     * @return array{
     *   allowed: bool,
     *   limit: int,
     *   remaining: int,
     *   resetSeconds: int,
     *   headers: array<string, string>
     * }
     */
    public function check(string $feature, ?string $userId, Request $request): array
    {
        $policy = AiConfig::RATE_LIMIT_POLICIES[$feature] ?? ['limit' => 20, 'windowSeconds' => 600, 'guestLimit' => 0];
        $clientIp = $this->extractSafeClientIp($request);
        $decay = $policy['windowSeconds'];

        if ($userId !== null && $userId !== '') {
            $userKey = "dalilak:ai:{$feature}:user:{$userId}";
            $userRes = $this->hitBucket($userKey, $policy['limit'], $decay);
            if (! $userRes['allowed']) {
                return $userRes;
            }

            $ipLimit = max($policy['limit'] * 2, 20);
            $ipKey = "dalilak:ai:{$feature}:ip:{$clientIp}";
            $ipRes = $this->hitBucket($ipKey, $ipLimit, $decay);

            return $ipRes['allowed'] ? $userRes : $ipRes;
        }

        if ($policy['guestLimit'] <= 0) {
            return $this->formatResult(false, 0, 0, $decay);
        }

        $guestKey = "dalilak:ai:{$feature}:guest:{$clientIp}";

        return $this->hitBucket($guestKey, $policy['guestLimit'], $decay);
    }

    /**
     * @return array{
     *   allowed: bool,
     *   limit: int,
     *   remaining: int,
     *   resetSeconds: int,
     *   headers: array<string, string>
     * }
     */
    private function hitBucket(string $key, int $limit, int $decaySeconds): array
    {
        if (RateLimiter::tooManyAttempts($key, $limit)) {
            $availableIn = max(1, (int) RateLimiter::availableIn($key));

            return $this->formatResult(false, $limit, 0, $availableIn);
        }

        RateLimiter::hit($key, $decaySeconds);
        $remaining = max(0, (int) RateLimiter::remaining($key, $limit));
        $availableIn = max(1, (int) RateLimiter::availableIn($key));

        return $this->formatResult(true, $limit, $remaining, $availableIn);
    }

    /**
     * @return array{
     *   allowed: bool,
     *   limit: int,
     *   remaining: int,
     *   resetSeconds: int,
     *   headers: array<string, string>
     * }
     */
    private function formatResult(bool $allowed, int $limit, int $remaining, int $resetSeconds): array
    {
        $headers = [
            'X-RateLimit-Limit' => (string) $limit,
            'X-RateLimit-Remaining' => (string) $remaining,
            'X-RateLimit-Reset' => (string) $resetSeconds,
        ];
        if (! $allowed) {
            $headers['Retry-After'] = (string) $resetSeconds;
        }

        return [
            'allowed' => $allowed,
            'limit' => $limit,
            'remaining' => $remaining,
            'resetSeconds' => $resetSeconds,
            'headers' => $headers,
        ];
    }

    private function extractSafeClientIp(Request $request): string
    {
        foreach (['cf-connecting-ip', 'x-real-ip'] as $trustedHeader) {
            $val = trim((string) $request->headers->get($trustedHeader, ''));
            if ($val !== '' && filter_var($val, FILTER_VALIDATE_IP) !== false) {
                return $val;
            }
        }

        $remoteIp = trim((string) $request->ip());
        if ($remoteIp !== '' && filter_var($remoteIp, FILTER_VALIDATE_IP) !== false) {
            return $remoteIp;
        }

        return '127.0.0.1';
    }
}
