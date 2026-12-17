<?php

namespace App\Support;

use Illuminate\Http\Request;

final class TrustedClientIp
{
    /**
     * Resolves the authoritative client IP address without trusting
     * client-spoofable leftmost X-Forwarded-For hops or untrusted peers.
     */
    public static function resolve(Request $request): string
    {
        $remoteAddr = self::sanitizeIp((string) ($request->server('REMOTE_ADDR') ?? $request->ip() ?? ''));

        if ($remoteAddr === null || ! self::isTrustedProxy($remoteAddr)) {
            return $remoteAddr ?? 'unknown';
        }

        // Priority mirrors src/lib/security/rate-limit.ts (platform-controlled headers first)
        $vercelForwarded = self::extractRightmostIp($request->header('X-Vercel-Forwarded-For'));
        if ($vercelForwarded !== null) {
            return $vercelForwarded;
        }

        $cfConnecting = self::sanitizeIp($request->header('CF-Connecting-IP'));
        if ($cfConnecting !== null) {
            return $cfConnecting;
        }

        $realIp = self::sanitizeIp($request->header('X-Real-IP'));
        if ($realIp !== null) {
            return $realIp;
        }

        // Select the rightmost valid hop appended by the trusted reverse proxy,
        // ignoring client-spoofed leftmost entries.
        $rightmostForwarded = self::extractRightmostIp($request->header('X-Forwarded-For'));
        if ($rightmostForwarded !== null) {
            return $rightmostForwarded;
        }

        return $remoteAddr;
    }

    public static function isLoopback(?string $ip): bool
    {
        $clean = self::sanitizeIp($ip);
        if ($clean === null) {
            return false;
        }

        return $clean === '127.0.0.1' || $clean === '::1' || str_starts_with($clean, '127.');
    }

    public static function isTrustedProxy(string $ip): bool
    {
        $configured = config('dalilak.trusted_proxies', []);
        if (! is_array($configured) || $configured === []) {
            return false;
        }

        foreach ($configured as $entry) {
            if (! is_string($entry) || trim($entry) === '') {
                continue;
            }
            $candidate = trim($entry);
            if ($candidate === $ip) {
                return true;
            }
            if (str_contains($candidate, '/') && self::ipMatchesCidr($ip, $candidate)) {
                return true;
            }
        }

        return false;
    }

    private static function extractRightmostIp(?string $headerValue): ?string
    {
        if ($headerValue === null || trim($headerValue) === '') {
            return null;
        }

        $parts = array_values(array_filter(array_map('trim', explode(',', $headerValue)), static fn (string $p): bool => $p !== ''));
        for ($i = count($parts) - 1; $i >= 0; $i--) {
            $valid = self::sanitizeIp($parts[$i]);
            if ($valid !== null) {
                return $valid;
            }
        }

        return null;
    }

    private static function sanitizeIp(?string $candidate): ?string
    {
        if ($candidate === null) {
            return null;
        }

        $trimmed = trim($candidate);
        if ($trimmed === '' || strlen($trimmed) > 64) {
            return null;
        }

        // Handle bracketed IPv6 or IPv4:port format conservatively
        if (str_starts_with($trimmed, '[') && str_contains($trimmed, ']')) {
            $end = strpos($trimmed, ']');
            if ($end !== false) {
                $trimmed = substr($trimmed, 1, $end - 1);
            }
        } elseif (substr_count($trimmed, ':') === 1 && str_contains($trimmed, '.')) {
            $trimmed = explode(':', $trimmed, 2)[0];
        }

        return filter_var($trimmed, FILTER_VALIDATE_IP) !== false ? $trimmed : null;
    }

    private static function ipMatchesCidr(string $ip, string $cidr): bool
    {
        [$subnet, $prefixLengthRaw] = array_pad(explode('/', $cidr, 2), 2, '');
        if (! ctype_digit($prefixLengthRaw)) {
            return false;
        }

        $ipBin = @inet_pton($ip);
        $subnetBin = @inet_pton(trim($subnet));
        if ($ipBin === false || $subnetBin === false || strlen($ipBin) !== strlen($subnetBin)) {
            return false;
        }

        $prefixLength = (int) $prefixLengthRaw;
        $maxBits = strlen($ipBin) * 8;
        if ($prefixLength < 0 || $prefixLength > $maxBits) {
            return false;
        }

        $fullBytes = intdiv($prefixLength, 8);
        $remainingBits = $prefixLength % 8;

        if ($fullBytes > 0 && substr($ipBin, 0, $fullBytes) !== substr($subnetBin, 0, $fullBytes)) {
            return false;
        }

        if ($remainingBits === 0) {
            return true;
        }

        $mask = (0xFF << (8 - $remainingBits)) & 0xFF;

        return (ord($ipBin[$fullBytes]) & $mask) === (ord($subnetBin[$fullBytes]) & $mask);
    }
}
