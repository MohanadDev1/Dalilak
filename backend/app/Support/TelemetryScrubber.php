<?php

namespace App\Support;

final class TelemetryScrubber
{
    private const PLACEHOLDER_DSNS = [
        'your-sentry-dsn-here',
        'https://examplepublickey@o0.ingest.sentry.io/0',
        'changeme',
    ];

    public const SENSITIVE_KEY_PATTERN = '/(pass(word|phrase)?|otp|pin|token|secret|key|auth(orization)?|cookie|session|receipt|iban|account[_-]?num|card|cvv|email|phone|mobile|whatsapp|supabase|signed[_-]?url|storage[_-]?path|delivery[_-]?file|message[_-]?body|chat[_-]?body|chat[_-]?message|p_body|identity[_-]?doc|national[_-]?id|passport[_-]?num|document[_-]?num|id[_-]?number|screening[_-]?report|image[_-]?base64|data[_-]?url)/i';

    public const SENSITIVE_HEADER_PATTERN = '/^(authorization|cookie|set-cookie|x-forwarded-for|x-real-ip|cf-connecting-ip|apikey|x-api-key|x-supabase-auth|x-internal-token)$/i';

    private const IGNORED_NOISE_PATTERNS = [
        '/ResizeObserver loop/i',
        '/^AbortError\b/i',
    ];

    /**
     * Validates that a Sentry DSN is well-formed and not a template placeholder.
     * Telemetry stays completely dormant when this returns false.
     */
    public static function isSentryEnabled(?string $dsn): bool
    {
        $value = trim((string) $dsn);
        if ($value === '' || in_array(strtolower($value), self::PLACEHOLDER_DSNS, true)) {
            return false;
        }

        $parts = parse_url($value);
        if (! is_array($parts)) {
            return false;
        }

        $scheme = strtolower((string) ($parts['scheme'] ?? ''));
        $user = (string) ($parts['user'] ?? '');
        $host = (string) ($parts['host'] ?? '');
        $path = (string) ($parts['path'] ?? '');

        return in_array($scheme, ['http', 'https'], true)
            && strlen($user) >= 6
            && $host !== ''
            && preg_match('/\/\d+\/?$/', $path) === 1;
    }

    /**
     * Scrubs credentials, JWTs, Bearer tokens, cookies, OTPs, signed URLs,
     * private vault/identity document paths, AI keys, and emails from free text.
     */
    public static function scrubText(string $input, int $maxLength = 500): string
    {
        $patterns = [
            // JWT tokens
            '/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/' => '[REDACTED_JWT]',
            // Bearer headers / tokens
            '/Bearer\s+[A-Za-z0-9._~+\/=-]+/i' => 'Bearer [REDACTED]',
            // Cookie / Set-Cookie inline values
            '/\b((?:set-)?cookie\s*[:=]\s*)[^;\r\n]+/i' => '$1[REDACTED]',
            // OTP codes in prose/key-value strings
            '/\b((?:otp|verification[_-]?code|reset[_-]?code)\s*[:=]\s*["\']?)\d{4,8}(["\']?)/i' => '$1[REDACTED_OTP]$2',
            // Supabase & Laravel private signed URLs and private vault paths
            '/\/storage\/v1\/object\/sign\/(?:payment-receipts|request-deliveries|provider-identity-documents|provider-documents|dispute-evidence)\/[^\s"\'&]+/i' => '/storage/v1/object/sign/[REDACTED_PRIVATE_OBJECT]',
            '/\b(?:provider-identity-documents|payment-receipts|request-deliveries|provider-documents|dispute-evidence)\/[^\s"\'&?]+/i' => '[REDACTED_PRIVATE_STORAGE_PATH]',
            '/\/api\/v1\/admin\/identity\/submissions\/[^\/\s]+\/documents\/[^\s"\'&?]+/i' => '/api/v1/admin/identity/submissions/[REDACTED]/documents/[REDACTED]',
            // Base64 image data URLs
            '/data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+\/=]{16,}/i' => '[REDACTED_IMAGE_DATA_URL]',
            // Email addresses
            '/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/' => '[REDACTED_EMAIL]',
            // AI / cloud / Sanctum API keys (sk-..., sk-or-v1-..., sb_..., sbp_..., pk_...)
            '/\b(sb[a-z]?|sk|pk)[_-][A-Za-z0-9_-]{12,}\b/' => '[REDACTED_KEY]',
            // Sensitive query params (tokens, signatures, OTPs, API keys)
            '/([?&](?:token|code|otp|access_token|refresh_token|apikey|key|secret|signature|expires)=)[^&#\s]+/i' => '$1[REDACTED]',
        ];

        $clean = $input;
        foreach ($patterns as $pattern => $replacement) {
            $replaced = preg_replace($pattern, $replacement, $clean);
            if ($replaced !== null) {
                $clean = $replaced;
            }
        }

        if (mb_strlen($clean) > $maxLength) {
            return mb_substr($clean, 0, $maxLength).'…';
        }

        return $clean;
    }

    /**
     * Recursively sanitizes structured context/extra arrays with bounded depth.
     *
     * @param  array<string|int, mixed>  $data
     * @return array<string|int, mixed>
     */
    public static function sanitizeArray(array $data, int $depth = 0): array
    {
        if ($depth > 3) {
            return ['_truncated' => true];
        }

        $sanitized = [];
        foreach ($data as $key => $value) {
            $keyStr = (string) $key;
            if (preg_match(self::SENSITIVE_KEY_PATTERN, $keyStr) === 1
                || preg_match(self::SENSITIVE_HEADER_PATTERN, $keyStr) === 1) {
                $sanitized[$key] = '[REDACTED]';
                continue;
            }

            if (is_string($value)) {
                $sanitized[$key] = self::scrubText($value, 240);
            } elseif (is_int($value) || is_float($value) || is_bool($value) || $value === null) {
                $sanitized[$key] = $value;
            } elseif (is_array($value)) {
                $sanitized[$key] = self::sanitizeArray($value, $depth + 1);
            } elseif ($value instanceof \Throwable) {
                $sanitized[$key] = [
                    'class' => $value::class,
                    'message' => self::scrubText($value->getMessage(), 300),
                ];
            } else {
                $sanitized[$key] = '['.get_debug_type($value).']';
            }
        }

        return $sanitized;
    }

    /**
     * Privacy-first Sentry beforeSend event scrubber mirroring src/lib/errors/sentry-config.ts.
     *
     * @param  array<string, mixed>  $event
     * @return array<string, mixed>|null
     */
    public static function scrubSentryEvent(array $event): ?array
    {
        if (self::isIgnoredNoise($event)) {
            return null;
        }

        $clone = $event;

        if (isset($clone['message']) && is_string($clone['message'])) {
            $clone['message'] = self::scrubText($clone['message'], 500);
        }

        if (isset($clone['exception']['values']) && is_array($clone['exception']['values'])) {
            foreach ($clone['exception']['values'] as $index => $item) {
                if (is_array($item) && isset($item['value']) && is_string($item['value'])) {
                    $clone['exception']['values'][$index]['value'] = self::scrubText($item['value'], 500);
                }
            }
        }

        if (isset($clone['user']) && is_array($clone['user'])) {
            unset(
                $clone['user']['email'],
                $clone['user']['ip_address'],
                $clone['user']['username'],
                $clone['user']['name'],
                $clone['user']['geo'],
                $clone['user']['phone'],
            );
            if ($clone['user'] === []) {
                unset($clone['user']);
            }
        }

        if (isset($clone['request']) && is_array($clone['request'])) {
            if (isset($clone['request']['url']) && is_string($clone['request']['url'])) {
                $clone['request']['url'] = self::stripUrlQueryAndHash($clone['request']['url']);
            }
            unset(
                $clone['request']['cookies'],
                $clone['request']['query_string'],
                $clone['request']['data'],
            );
            if (isset($clone['request']['headers']) && is_array($clone['request']['headers'])) {
                $safeHeaders = [];
                foreach ($clone['request']['headers'] as $headerName => $headerVal) {
                    $name = (string) $headerName;
                    if (preg_match(self::SENSITIVE_HEADER_PATTERN, $name) === 1
                        || preg_match(self::SENSITIVE_KEY_PATTERN, $name) === 1) {
                        $safeHeaders[$name] = '[REDACTED]';
                    } elseif (is_string($headerVal)) {
                        $safeHeaders[$name] = self::scrubText($headerVal, 200);
                    }
                }
                $clone['request']['headers'] = $safeHeaders;
            }
        }

        if (isset($clone['extra']) && is_array($clone['extra'])) {
            $clone['extra'] = self::sanitizeArray($clone['extra']);
        }

        if (isset($clone['tags']) && is_array($clone['tags'])) {
            $safeTags = [];
            foreach ($clone['tags'] as $tagKey => $tagValue) {
                if (preg_match(self::SENSITIVE_KEY_PATTERN, (string) $tagKey) === 1) {
                    continue;
                }
                if (is_string($tagValue)) {
                    $safeTags[$tagKey] = self::scrubText($tagValue, 180);
                } elseif (is_int($tagValue) || is_float($tagValue) || is_bool($tagValue)) {
                    $safeTags[$tagKey] = $tagValue;
                }
            }
            $clone['tags'] = $safeTags;
        }

        if (isset($clone['breadcrumbs']) && is_array($clone['breadcrumbs'])) {
            foreach ($clone['breadcrumbs'] as $index => $crumb) {
                if (! is_array($crumb)) {
                    continue;
                }
                if (isset($crumb['message']) && is_string($crumb['message'])) {
                    $crumb['message'] = self::scrubText($crumb['message'], 300);
                }
                if (isset($crumb['data']) && is_array($crumb['data'])) {
                    $safeData = [];
                    foreach ($crumb['data'] as $k => $v) {
                        $kStr = (string) $k;
                        if (preg_match(self::SENSITIVE_KEY_PATTERN, $kStr) === 1) {
                            $safeData[$k] = '[REDACTED]';
                        } elseif (in_array(strtolower($kStr), ['url', 'from', 'to'], true) && is_string($v)) {
                            $safeData[$k] = self::stripUrlQueryAndHash($v);
                        } elseif (is_string($v)) {
                            $safeData[$k] = self::scrubText($v, 200);
                        } elseif (is_int($v) || is_float($v) || is_bool($v)) {
                            $safeData[$k] = $v;
                        }
                    }
                    $crumb['data'] = $safeData;
                }
                $clone['breadcrumbs'][$index] = $crumb;
            }
        }

        return $clone;
    }

    private static function stripUrlQueryAndHash(string $url): string
    {
        $clean = explode('#', explode('?', $url, 2)[0], 2)[0];

        return self::scrubText($clean, 240);
    }

    /**
     * @param  array<string, mixed>  $event
     */
    private static function isIgnoredNoise(array $event): bool
    {
        $topMessage = is_string($event['message'] ?? null) ? $event['message'] : '';
        foreach (self::IGNORED_NOISE_PATTERNS as $pattern) {
            if ($topMessage !== '' && preg_match($pattern, $topMessage) === 1) {
                return true;
            }
        }

        $values = $event['exception']['values'] ?? null;
        if (is_array($values)) {
            foreach ($values as $item) {
                if (! is_array($item)) {
                    continue;
                }
                $combined = trim(((string) ($item['type'] ?? '')).' '.((string) ($item['value'] ?? '')));
                foreach (self::IGNORED_NOISE_PATTERNS as $pattern) {
                    if ($combined !== '' && preg_match($pattern, $combined) === 1) {
                        return true;
                    }
                }
            }
        }

        return false;
    }
}
