<?php

/**
 * Server-only OpenRouter / OpenAI-compatible AI configuration for Dalilak R09.
 *
 * SECURITY INVARIANTS:
 * - Never expose `AI_API_KEY` or `IDENTITY_AI_API_KEY` to Next.js client bundles or Flutter.
 * - Live AI calls remain disabled by default during local recovery (`AI_API_KEY` empty).
 * - External identity KYC AI remains strictly isolated and disabled (`IDENTITY_AI_EXTERNAL_ENABLED=false`).
 */
return [
    'api_key' => env('AI_API_KEY', ''),
    'base_url' => env('AI_BASE_URL', 'https://openrouter.ai/api/v1'),
    'model' => env('AI_MODEL', 'openrouter/free'),
    'timeout_ms' => (int) env('AI_TIMEOUT_MS', 25000),
    'max_retries' => (int) env('AI_MAX_RETRIES', 2),
    'daily_budget_usd' => env('AI_DAILY_BUDGET_USD'),
    'app_referer' => env('AI_APP_REFERER', env('APP_URL', 'https://dalilak.app')),
    'app_title' => env('AI_APP_TITLE', 'Dalilak'),
    'identity_api_key' => env('IDENTITY_AI_API_KEY', ''),
];
