<?php

namespace App\Support\Ai;

/**
 * Server-only OpenRouter / OpenAI-compatible runtime configuration, capability resolver,
 * input limits, per-feature rate limits, and conservative token USD pricing estimator.
 */
final class AiConfig
{
    public const DEFAULT_BASE_URL = 'https://openrouter.ai/api/v1';

    public const DEFAULT_MODEL = 'openrouter/free';

    public const DEFAULT_TIMEOUT_MS = 25000;

    public const MIN_TIMEOUT_MS = 3000;

    public const MAX_TIMEOUT_MS = 60000;

    public const DEFAULT_MAX_RETRIES = 2;

    public const MAX_RETRIES_LIMIT = 4;

    public const INPUT_LIMITS = [
        'maxServicePromptChars' => 1200,
        'maxServiceTitleChars' => 200,
        'maxServiceDescriptionChars' => 3000,
        'maxProfileBioChars' => 2500,
        'maxCustomerInquiryChars' => 1500,
        'maxChatMessageChars' => 800,
        'maxConversationHistoryTurns' => 12,
    ];

    /**
     * Per-feature rate-limit policies matching `src/lib/ai/config.ts` verbatim.
     *
     * @var array<string, array{limit: int, windowSeconds: int, guestLimit: int}>
     */
    public const RATE_LIMIT_POLICIES = [
        'service_draft' => ['limit' => 20, 'windowSeconds' => 600, 'guestLimit' => 0],
        'category_check' => ['limit' => 40, 'windowSeconds' => 600, 'guestLimit' => 0],
        'description_refine' => ['limit' => 35, 'windowSeconds' => 600, 'guestLimit' => 0],
        'profile_improve' => ['limit' => 20, 'windowSeconds' => 600, 'guestLimit' => 0],
        'reply_suggest' => ['limit' => 30, 'windowSeconds' => 600, 'guestLimit' => 0],
        'customer_chat' => ['limit' => 60, 'windowSeconds' => 600, 'guestLimit' => 40],
        'recommendation_rerank' => ['limit' => 40, 'windowSeconds' => 600, 'guestLimit' => 20],
        'identity_document_screening' => ['limit' => 10, 'windowSeconds' => 3600, 'guestLimit' => 0],
    ];

    private const PLACEHOLDER_VALUES = [
        'your-api-key',
        'your_api_key',
        'changeme',
        'replace_me',
        'placeholder',
        'none',
        'null',
        'false',
        'sk-placeholder',
        'sk-or-v1-placeholder',
    ];

    /** @var array<string, array{inputUsd: float, outputUsd: float}> */
    private const MODEL_PRICING = [
        'openrouter/free' => ['inputUsd' => 0.0, 'outputUsd' => 0.0],
        'openai/gpt-4o-mini' => ['inputUsd' => 0.15, 'outputUsd' => 0.6],
        'gpt-4o-mini' => ['inputUsd' => 0.15, 'outputUsd' => 0.6],
        'openai/gpt-4.1-mini' => ['inputUsd' => 0.4, 'outputUsd' => 1.6],
        'gpt-4.1-mini' => ['inputUsd' => 0.4, 'outputUsd' => 1.6],
        'openai/gpt-4.1-nano' => ['inputUsd' => 0.1, 'outputUsd' => 0.4],
        'google/gemini-2.0-flash-001' => ['inputUsd' => 0.1, 'outputUsd' => 0.4],
        'google/gemini-2.5-flash' => ['inputUsd' => 0.15, 'outputUsd' => 0.6],
        'anthropic/claude-3.5-haiku' => ['inputUsd' => 0.8, 'outputUsd' => 4.0],
        'meta-llama/llama-3.3-70b-instruct' => ['inputUsd' => 0.25, 'outputUsd' => 0.4],
    ];

    public static function isConfigured(): bool
    {
        return self::runtime() !== null;
    }

    /**
     * Returns validated server-only AI runtime configuration or `null` when disabled/unconfigured.
     *
     * @return array{
     *   apiKey: string,
     *   baseUrl: string,
     *   model: string,
     *   providerName: string,
     *   timeoutMs: int,
     *   maxRetries: int,
     *   dailyBudgetUsd: float|null,
     *   appReferer: string,
     *   appTitle: string
     * }|null
     */
    public static function runtime(): ?array
    {
        $apiKey = trim((string) config('ai.api_key', ''));
        if ($apiKey === '' || strlen($apiKey) < 8 || in_array(strtolower($apiKey), self::PLACEHOLDER_VALUES, true)) {
            return null;
        }

        $rawBase = trim((string) config('ai.base_url', self::DEFAULT_BASE_URL));
        $baseUrl = rtrim($rawBase !== '' ? $rawBase : self::DEFAULT_BASE_URL, '/');
        $parsed = parse_url($baseUrl);
        $scheme = strtolower((string) ($parsed['scheme'] ?? ''));
        if (! is_array($parsed) || ! in_array($scheme, ['http', 'https'], true) || empty($parsed['host'])) {
            return null;
        }

        $model = trim((string) config('ai.model', self::DEFAULT_MODEL));
        if ($model === '') {
            $model = self::DEFAULT_MODEL;
        }

        $rawTimeout = (int) config('ai.timeout_ms', self::DEFAULT_TIMEOUT_MS);
        $timeoutMs = max(self::MIN_TIMEOUT_MS, min(self::MAX_TIMEOUT_MS, $rawTimeout > 0 ? $rawTimeout : self::DEFAULT_TIMEOUT_MS));

        $rawRetries = (int) config('ai.max_retries', self::DEFAULT_MAX_RETRIES);
        $maxRetries = max(0, min(self::MAX_RETRIES_LIMIT, $rawRetries));

        $rawBudget = config('ai.daily_budget_usd');
        $dailyBudgetUsd = (is_numeric($rawBudget) && (float) $rawBudget > 0)
            ? (float) $rawBudget
            : null;

        $appReferer = rtrim(trim((string) config('ai.app_referer', 'https://dalilak.app')), '/');
        if ($appReferer === '') {
            $appReferer = 'https://dalilak.app';
        }
        $appTitle = trim((string) config('ai.app_title', 'Dalilak')) ?: 'Dalilak';

        return [
            'apiKey' => $apiKey,
            'baseUrl' => $baseUrl,
            'model' => $model,
            'providerName' => self::inferProviderName($baseUrl),
            'timeoutMs' => $timeoutMs,
            'maxRetries' => $maxRetries,
            'dailyBudgetUsd' => $dailyBudgetUsd,
            'appReferer' => $appReferer,
            'appTitle' => $appTitle,
        ];
    }

    public static function inferProviderName(string $baseUrl): string
    {
        $host = strtolower((string) parse_url($baseUrl, PHP_URL_HOST));
        if (str_contains($host, 'openrouter.ai')) {
            return 'openrouter';
        }
        if (str_contains($host, 'api.openai.com')) {
            return 'openai';
        }
        if (str_contains($host, 'groq.com')) {
            return 'groq';
        }
        if (str_contains($host, 'together.xyz')) {
            return 'together';
        }

        return 'openai-compatible';
    }

    /**
     * Detects real model/provider capabilities honestly.
     *
     * @return array{
     *   providerName: string,
     *   model: string,
     *   instructionRole: string,
     *   supportsJsonObjectFormat: bool,
     *   supportsToolCalling: bool,
     *   supportsToolRole: bool
     * }
     */
    public static function resolveProviderCapabilities(string $providerName, string $model): array
    {
        $p = strtolower(trim($providerName));
        $m = strtolower(trim($model));

        $isOpenAiReasoning = $p === 'openai' && preg_match('/^(?:o1|o3|o4)(?:-|$)/i', $m) === 1;
        $rejectsJsonMode = preg_match('/(?:^o1-mini|^o1-preview|deepseek-r1|gemma-2)/i', $m) === 1;
        $rejectsToolCalling = preg_match('/(?:^o1-mini|^o1-preview|deepseek-r1-distill)/i', $m) === 1;
        $supportsTools = $m !== '' && ! $rejectsToolCalling;

        return [
            'providerName' => $p !== '' ? $p : 'openai-compatible',
            'model' => trim($model) !== '' ? trim($model) : 'unknown',
            'instructionRole' => $isOpenAiReasoning ? 'developer' : 'system',
            'supportsJsonObjectFormat' => ! $rejectsJsonMode,
            'supportsToolCalling' => $supportsTools,
            'supportsToolRole' => $supportsTools,
        ];
    }

    public static function estimateTokenCostUsd(string $model, int $promptTokens, int $completionTokens): float
    {
        $safePrompt = max(0, $promptTokens);
        $safeCompletion = max(0, $completionTokens);
        $normalized = strtolower(trim($model));

        if ($normalized === 'openrouter/free' || str_ends_with($normalized, ':free')) {
            return 0.0;
        }

        $pricing = self::MODEL_PRICING[$normalized] ?? null;
        if ($pricing === null) {
            foreach (self::MODEL_PRICING as $key => $candidate) {
                if (str_contains($normalized, $key)) {
                    $pricing = $candidate;
                    break;
                }
            }
        }
        $pricing ??= ['inputUsd' => 0.25, 'outputUsd' => 1.0];

        $cost = ($safePrompt / 1_000_000) * $pricing['inputUsd']
            + ($safeCompletion / 1_000_000) * $pricing['outputUsd'];

        return round($cost, 6);
    }
}
