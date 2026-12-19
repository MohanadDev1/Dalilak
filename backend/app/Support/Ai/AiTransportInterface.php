<?php

namespace App\Support\Ai;

/**
 * Contract for server-only OpenRouter / OpenAI-compatible Chat Completions transport.
 * Bound to `OpenRouterHttpTransport` in production/runtime; tests may inject isolated doubles.
 */
interface AiTransportInterface
{
    /**
     * Executes a Chat Completions request (non-streaming or SSE streaming when `$onTextDelta` is given).
     *
     * @param  array{
     *   feature: string,
     *   messages: array<int, array<string, mixed>>,
     *   temperature?: float,
     *   maxTokens?: int,
     *   jsonMode?: bool,
     *   locale?: string,
     *   tools?: array<int, array<string, mixed>>,
     *   toolChoice?: string,
     *   onTextDelta?: callable(string): void
     * }  $options
     * @return array{
     *   content: string,
     *   toolCalls: array<int, array{id: string, type: string, function: array{name: string, arguments: string}}>,
     *   finishReason: string|null,
     *   toolsDowngraded: bool,
     *   jsonModeDowngraded: bool,
     *   developerRoleDowngraded: bool,
     *   usage: array{
     *     promptTokens: int,
     *     completionTokens: int,
     *     totalTokens: int,
     *     estimatedCostUsd: float,
     *     latencyMs: int,
     *     model: string,
     *     providerName: string
     *   }
     * }
     */
    public function chat(array $options): array;
}
