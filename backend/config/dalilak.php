<?php

return [
    /*
    |--------------------------------------------------------------------------
    | Internal Health Probe Access
    |--------------------------------------------------------------------------
    |
    | When configured (>= 16 non-placeholder chars), /api/v1/health/ready
    | requires a constant-time match on X-Internal-Token or Bearer token.
    | When unset, only direct loopback requests in local/testing are permitted.
    |
    */
    'internal_health_token' => env('INTERNAL_HEALTH_TOKEN'),

    /*
    |--------------------------------------------------------------------------
    | Trusted Reverse Proxies
    |--------------------------------------------------------------------------
    |
    | Comma-separated list of IP addresses or CIDRs (e.g. 127.0.0.1,::1) that
    | are permitted to supply forwarded client IP headers. Forwarded headers
    | from untrusted peers are always ignored to prevent IP spoofing.
    |
    */
    'trusted_proxies' => array_values(array_filter(array_map(
        'trim',
        explode(',', (string) env('DALILAK_TRUSTED_PROXIES', '')),
    ))),

    /*
    |--------------------------------------------------------------------------
    | Allowed Same-Origin Browser Origins
    |--------------------------------------------------------------------------
    */
    'allowed_origins' => array_values(array_filter(array_map(
        static fn (string $origin): string => rtrim(strtolower(trim($origin)), '/'),
        explode(',', (string) env('DALILAK_ALLOWED_ORIGINS', 'http://localhost:3000,http://127.0.0.1:3000')),
    ))),

    /*
    |--------------------------------------------------------------------------
    | Request Payload Limits
    |--------------------------------------------------------------------------
    */
    'max_json_body_bytes' => max(1024, (int) env('DALILAK_MAX_JSON_BODY_BYTES', 1048576)),

    /*
    |--------------------------------------------------------------------------
    | Readiness Probe Configuration
    |--------------------------------------------------------------------------
    */
    'readiness' => [
        'check_redis' => filter_var(env('HEALTH_CHECK_REDIS', false), FILTER_VALIDATE_BOOLEAN),
        'redis_timeout_seconds' => max(0.2, min(5.0, (float) env('HEALTH_REDIS_TIMEOUT_SECONDS', 1.5))),
        'storage_disks' => ['local', 'public'],
    ],

    /*
    |--------------------------------------------------------------------------
    | Optional Sentry Telemetry (Dormant when DSN is unset/placeholder)
    |--------------------------------------------------------------------------
    */
    'sentry' => [
        'dsn' => env('SENTRY_DSN'),
    ],

    /*
    |--------------------------------------------------------------------------
    | Authentication, OTP & Legal Consent Policy (R02)
    |--------------------------------------------------------------------------
    */
    'auth' => [
        'otp_hash_secret' => env('OTP_HASH_SECRET'),
        'otp_length' => 4,
        'otp_ttl_minutes' => 5,
        'otp_max_attempts' => 5,
        'otp_resend_cooldown_seconds' => 60,
        'otp_hourly_send_limit' => 5,
        'session_token_ttl_minutes' => max(15, (int) env('DALILAK_SESSION_TOKEN_TTL_MINUTES', 10080)),
        'recovery_token_ttl_minutes' => 15,
        'callback_token_ttl_minutes' => 15,
        'terms_version' => '2026-12-v1',
        'service_policy_version' => '2026-12-v1',
        'local_mailbox_enabled' => filter_var(env('DALILAK_LOCAL_MAILBOX', false), FILTER_VALIDATE_BOOLEAN),
        'local_mailbox_path' => env('DALILAK_LOCAL_MAILBOX_PATH', storage_path('app/private/local-mailbox.jsonl')),
    ],
];
