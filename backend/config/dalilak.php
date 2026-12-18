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
    'max_multipart_body_bytes' => max(3 * 1024 * 1024, (int) env('DALILAK_MAX_MULTIPART_BODY_BYTES', 12 * 1024 * 1024)),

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

    /*
    |--------------------------------------------------------------------------
    | Provider Identity Verification & Screening Policy (R04)
    |--------------------------------------------------------------------------
    | External Vision AI processing is strictly DISABLED and fails closed by default
    | (`external_ai_enabled = false`, `privacy_approved = false`, `zdr_required = true`).
    | Real identity documents are NEVER transmitted externally without explicit authorization.
    */
    'cron_secret' => env('CRON_SECRET'),

    'identity_screening' => [
        'external_ai_enabled' => filter_var(env('IDENTITY_AI_EXTERNAL_ENABLED', false), FILTER_VALIDATE_BOOLEAN),
        'privacy_approved' => filter_var(env('IDENTITY_AI_PRIVACY_APPROVED', false), FILTER_VALIDATE_BOOLEAN),
        'zdr_required' => filter_var(env('IDENTITY_AI_ZDR_REQUIRED', true), FILTER_VALIDATE_BOOLEAN),
        'provider_name' => (string) env('IDENTITY_AI_PROVIDER_NAME', 'openrouter'),
        'vision_model' => (string) env('IDENTITY_AI_MODEL', 'openai/gpt-4o-mini'),
        'api_key' => env('IDENTITY_AI_API_KEY'),
        'daily_limit' => max(1, min(10000, (int) env('IDENTITY_SCREENING_DAILY_LIMIT', 200))),
        'daily_budget_usd' => max(0.0, (float) env('IDENTITY_SCREENING_DAILY_BUDGET_USD', 2.0)),
        'batch_size' => max(1, min(20, (int) env('IDENTITY_SCREENING_BATCH_SIZE', 5))),
        'approved_retention_days' => max(7, min(730, (int) env('IDENTITY_RETENTION_APPROVED_DAYS', 90))),
        'rejected_retention_days' => max(7, min(730, (int) env('IDENTITY_RETENTION_REJECTED_DAYS', 180))),
    ],
];
