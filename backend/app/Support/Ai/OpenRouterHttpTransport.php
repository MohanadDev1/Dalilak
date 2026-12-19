<?php

namespace App\Support\Ai;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use Throwable;

/**
 * Server-only OpenRouter / OpenAI-compatible Chat Completions HTTP client (`F-066`).
 *
 * Resilience & Error Discipline:
 * - Non-retryable HTTP errors (`401`, `402`, `403`, `404`, unrecoverable `400`) fail fast
 *   with exact typed `AiServiceException` codes and ZERO wasted retries.
 * - Automatic capability downgrades on HTTP `400` (`response_format`, `developer` role, `tools`)
 *   execute independently of `AI_MAX_RETRIES` (up to 3 downgrades).
 * - Transient failures (`429`, `500`, `502`, `503`, `504`, transient network errors) execute
 *   bounded retries strictly within the overall request deadline.
 * - Supports real OpenAI-compatible SSE streaming (`stream: true`) forwarding text deltas live
 *   and reassembling incremental streamed `tool_calls`.
 */
final class OpenRouterHttpTransport implements AiTransportInterface
{
    private const RETRYABLE_STATUSES = [429, 500, 502, 503, 504];

    private const MAX_CAPABILITY_DOWNGRADES = 3;

    private const MAX_BACKOFF_MS = 2500;

    public function chat(array $options): array
    {
        $runtime = AiConfig::runtime();
        if ($runtime === null) {
            throw new AiServiceException('AI_NOT_CONFIGURED', 'AI provider is not configured on this server.');
        }

        $feature = (string) ($options['feature'] ?? 'customer_chat');
        $messages = (array) ($options['messages'] ?? []);
        $temperature = isset($options['temperature']) ? (float) $options['temperature'] : 0.3;
        $maxTokens = isset($options['maxTokens']) ? max(16, (int) $options['maxTokens']) : 800;
        $jsonMode = (bool) ($options['jsonMode'] ?? false);
        $tools = is_array($options['tools'] ?? null) ? $options['tools'] : [];
        $toolChoice = isset($options['toolChoice']) && is_string($options['toolChoice']) ? $options['toolChoice'] : 'auto';
        $onTextDelta = isset($options['onTextDelta']) && is_callable($options['onTextDelta']) ? $options['onTextDelta'] : null;

        $capabilities = AiConfig::resolveProviderCapabilities($runtime['providerName'], $runtime['model']);
        $useJsonMode = $jsonMode && $capabilities['supportsJsonObjectFormat'];
        $useTools = $tools !== [] && $capabilities['supportsToolCalling'];
        $downgradeDeveloperRole = $capabilities['instructionRole'] !== 'developer';

        $toolsDowngraded = $tools !== [] && ! $useTools;
        $jsonModeDowngraded = $jsonMode && ! $useJsonMode;
        $developerRoleDowngraded = false;

        $url = $runtime['baseUrl'].'/chat/completions';
        $headers = [
            'Authorization' => 'Bearer '.$runtime['apiKey'],
            'Content-Type' => 'application/json',
            'Accept' => $onTextDelta !== null ? 'text/event-stream, application/json' : 'application/json',
        ];
        if ($runtime['providerName'] === 'openrouter') {
            $headers['HTTP-Referer'] = $runtime['appReferer'];
            $headers['X-Title'] = $runtime['appTitle'];
        }

        $deadlineMs = (int) round(microtime(true) * 1000) + $runtime['timeoutMs'];
        $startedAtMs = (int) round(microtime(true) * 1000);
        $downgrades = 0;
        $transientAttempt = 0;

        while (true) {
            $remainingMs = $deadlineMs - (int) round(microtime(true) * 1000);
            if ($remainingMs <= 100) {
                throw new AiServiceException('AI_TIMEOUT', 'AI upstream request exceeded deadline.');
            }

            $serializedMessages = array_map(
                static fn (array $m): array => self::serializeMessage($m, $downgradeDeveloperRole),
                $messages,
            );

            $payload = [
                'model' => $runtime['model'],
                'messages' => $serializedMessages,
                'temperature' => $temperature,
                'max_tokens' => $maxTokens,
            ];
            if ($useJsonMode) {
                $payload['response_format'] = ['type' => 'json_object'];
            }
            if ($useTools) {
                $payload['tools'] = $tools;
                $payload['tool_choice'] = $toolChoice;
            }
            if ($onTextDelta !== null) {
                $payload['stream'] = true;
                $payload['stream_options'] = ['include_usage' => true];
            }

            $timeoutSec = max(1.0, $remainingMs / 1000.0);

            try {
                $pending = Http::withHeaders($headers)
                    ->timeout($timeoutSec)
                    ->connectTimeout(min(10.0, $timeoutSec));

                if ($onTextDelta !== null) {
                    $pending = $pending->withOptions(['stream' => true]);
                }

                $response = $pending->post($url, $payload);
            } catch (ConnectionException $e) {
                $msg = strtolower($e->getMessage());
                $isTimeout = str_contains($msg, 'timed out') || str_contains($msg, 'timeout') || str_contains($msg, 'operation timed out');

                if ($isTimeout) {
                    $this->logDiagnostic('warn', $feature, $runtime, 'AI_TIMEOUT', null, $transientAttempt, $e->getMessage());
                    if ($transientAttempt < $runtime['maxRetries'] && ($deadlineMs - (int) round(microtime(true) * 1000)) > 2500) {
                        $transientAttempt++;
                        $this->backoffSleep($transientAttempt);

                        continue;
                    }
                    throw new AiServiceException('AI_TIMEOUT', 'AI upstream request timed out.');
                }

                $this->logDiagnostic('warn', $feature, $runtime, 'AI_NETWORK_ERROR', null, $transientAttempt, $e->getMessage());
                if ($transientAttempt < $runtime['maxRetries'] && ($deadlineMs - (int) round(microtime(true) * 1000)) > 2500) {
                    $transientAttempt++;
                    $this->backoffSleep($transientAttempt);

                    continue;
                }
                throw new AiServiceException('AI_NETWORK_ERROR', 'Network error connecting to AI provider.');
            } catch (Throwable $e) {
                $this->logDiagnostic('error', $feature, $runtime, 'AI_NETWORK_ERROR', null, $transientAttempt, $e->getMessage());
                throw new AiServiceException('AI_NETWORK_ERROR', 'Unexpected transport failure calling AI provider.');
            }

            $status = $response->status();

            if ($status === 400 && $downgrades < self::MAX_CAPABILITY_DOWNGRADES) {
                $detail = $this->readSafeErrorDetail($response->body());
                $lowerDetail = strtolower($detail);

                if ($useTools && (str_contains($lowerDetail, 'tool') || str_contains($lowerDetail, 'function'))) {
                    $useTools = false;
                    $toolsDowngraded = true;
                    $downgrades++;
                    $this->logDiagnostic('warn', $feature, $runtime, 'AI_BAD_REQUEST', 400, $downgrades, 'Downgrading native tools support');

                    continue;
                }
                if ($useJsonMode && (str_contains($lowerDetail, 'response_format') || str_contains($lowerDetail, 'json_object') || str_contains($lowerDetail, 'json'))) {
                    $useJsonMode = false;
                    $jsonModeDowngraded = true;
                    $downgrades++;
                    $this->logDiagnostic('warn', $feature, $runtime, 'AI_BAD_REQUEST', 400, $downgrades, 'Downgrading json_object response_format');

                    continue;
                }
                if (! $downgradeDeveloperRole && (str_contains($lowerDetail, 'developer') || str_contains($lowerDetail, 'role'))) {
                    $downgradeDeveloperRole = true;
                    $developerRoleDowngraded = true;
                    $downgrades++;
                    $this->logDiagnostic('warn', $feature, $runtime, 'AI_BAD_REQUEST', 400, $downgrades, 'Downgrading developer role to system');

                    continue;
                }

                // Generic capability fallback if response_format or tools are active on a strict provider
                if ($useJsonMode) {
                    $useJsonMode = false;
                    $jsonModeDowngraded = true;
                    $downgrades++;

                    continue;
                }
                if ($useTools) {
                    $useTools = false;
                    $toolsDowngraded = true;
                    $downgrades++;

                    continue;
                }
            }

            if ($status < 200 || $status >= 300) {
                $detail = $this->readSafeErrorDetail($response->body());
                $retryAfterRaw = $response->header('Retry-After');
                $retryAfter = is_numeric($retryAfterRaw) ? max(1, (int) ceil((float) $retryAfterRaw)) : null;

                $exception = $this->classifyHttpError($status, $detail, $retryAfter);
                $this->logDiagnostic('warn', $feature, $runtime, $exception->errorCode, $status, $transientAttempt, $detail);

                if (
                    in_array($status, self::RETRYABLE_STATUSES, true)
                    && $transientAttempt < $runtime['maxRetries']
                    && ($deadlineMs - (int) round(microtime(true) * 1000)) > 2500
                ) {
                    $transientAttempt++;
                    $this->backoffSleep($transientAttempt, $retryAfter);

                    continue;
                }

                throw $exception;
            }

            $contentType = strtolower((string) $response->header('Content-Type'));
            $latencyMs = max(1, (int) round(microtime(true) * 1000) - $startedAtMs);

            if ($onTextDelta !== null && str_contains($contentType, 'text/event-stream')) {
                $parsedStream = $this->consumeSseStream($response, $onTextDelta, $runtime, $latencyMs);

                return [
                    'content' => $parsedStream['content'],
                    'toolCalls' => $parsedStream['toolCalls'],
                    'finishReason' => $parsedStream['finishReason'],
                    'toolsDowngraded' => $toolsDowngraded,
                    'jsonModeDowngraded' => $jsonModeDowngraded,
                    'developerRoleDowngraded' => $developerRoleDowngraded,
                    'usage' => $parsedStream['usage'],
                ];
            }

            $decoded = json_decode($response->body(), true);
            if (! is_array($decoded)) {
                throw new AiServiceException('AI_INVALID_JSON', 'Upstream AI provider returned non-JSON payload.');
            }

            if (isset($decoded['error']) && is_array($decoded['error'])) {
                $errMsg = AiSecurity::redactSecrets((string) ($decoded['error']['message'] ?? 'Provider error'), 180);
                throw new AiServiceException('AI_UPSTREAM_ERROR', $errMsg);
            }

            $choice = is_array($decoded['choices'][0] ?? null) ? $decoded['choices'][0] : [];
            $message = is_array($choice['message'] ?? null) ? $choice['message'] : [];
            $content = $this->extractMessageContent($message['content'] ?? '');
            $toolCalls = $this->normalizeToolCalls(is_array($message['tool_calls'] ?? null) ? $message['tool_calls'] : []);

            if ($onTextDelta !== null && $content !== '' && $toolCalls === []) {
                $onTextDelta($content);
            }

            $usageRaw = is_array($decoded['usage'] ?? null) ? $decoded['usage'] : [];
            $resolvedModel = is_string($decoded['model'] ?? null) && trim($decoded['model']) !== ''
                ? trim($decoded['model'])
                : $runtime['model'];

            return [
                'content' => $content,
                'toolCalls' => $toolCalls,
                'finishReason' => isset($choice['finish_reason']) ? (string) $choice['finish_reason'] : null,
                'toolsDowngraded' => $toolsDowngraded,
                'jsonModeDowngraded' => $jsonModeDowngraded,
                'developerRoleDowngraded' => $developerRoleDowngraded,
                'usage' => $this->buildUsageMetrics($usageRaw, $resolvedModel, $runtime['providerName'], $latencyMs),
            ];
        }
    }

    /**
     * @param  array<string, mixed>  $msg
     * @return array<string, mixed>
     */
    private static function serializeMessage(array $msg, bool $downgradeDeveloperRole): array
    {
        $role = (string) ($msg['role'] ?? 'user');
        if ($downgradeDeveloperRole && $role === 'developer') {
            $role = 'system';
        }

        $out = [
            'role' => $role,
            'content' => $msg['content'] ?? '',
        ];

        if ($role === 'tool') {
            if (! empty($msg['tool_call_id'])) {
                $out['tool_call_id'] = (string) $msg['tool_call_id'];
            } elseif (! empty($msg['toolCallId'])) {
                $out['tool_call_id'] = (string) $msg['toolCallId'];
            }
            if (! empty($msg['name'])) {
                $out['name'] = (string) $msg['name'];
            }
        } elseif ($role === 'assistant' && ! empty($msg['tool_calls']) && is_array($msg['tool_calls'])) {
            $out['tool_calls'] = $msg['tool_calls'];
            if ($out['content'] === '') {
                $out['content'] = null;
            }
        }

        return $out;
    }

    /**
     * Parses OpenAI-compatible Server-Sent Events (`data: {...}`) incrementally.
     *
     * @param  \Illuminate\Http\Client\Response  $response
     * @param  callable(string): void  $onTextDelta
     * @param  array<string, mixed>  $runtime
     * @return array<string, mixed>
     */
    private function consumeSseStream($response, callable $onTextDelta, array $runtime, int $initialLatencyMs): array
    {
        $startedAtMs = (int) round(microtime(true) * 1000) - $initialLatencyMs;
        $body = $response->toPsrResponse()->getBody();
        $buffer = '';
        $fullContent = '';
        $finishReason = null;
        $resolvedModel = (string) $runtime['model'];
        $usageRaw = [];
        /** @var array<int, array{id: string, type: string, function: array{name: string, arguments: string}}> $toolCallAccumulator */
        $toolCallAccumulator = [];

        $processLine = function (string $line) use (
            &$fullContent,
            &$finishReason,
            &$resolvedModel,
            &$usageRaw,
            &$toolCallAccumulator,
            $onTextDelta
        ): void {
            $trimmed = trim($line);
            if ($trimmed === '' || str_starts_with($trimmed, ':')) {
                return;
            }
            if (! str_starts_with($trimmed, 'data:')) {
                return;
            }
            $dataStr = trim(substr($trimmed, 5));
            if ($dataStr === '' || $dataStr === '[DONE]') {
                return;
            }

            $chunk = json_decode($dataStr, true);
            if (! is_array($chunk)) {
                return;
            }
            if (is_string($chunk['model'] ?? null) && trim($chunk['model']) !== '') {
                $resolvedModel = trim($chunk['model']);
            }
            if (is_array($chunk['usage'] ?? null)) {
                $usageRaw = $chunk['usage'];
            }
            $choice = is_array($chunk['choices'][0] ?? null) ? $chunk['choices'][0] : null;
            if ($choice === null) {
                return;
            }
            if (isset($choice['finish_reason']) && $choice['finish_reason'] !== null) {
                $finishReason = (string) $choice['finish_reason'];
            }

            $delta = is_array($choice['delta'] ?? null) ? $choice['delta'] : [];
            if (isset($delta['content']) && is_string($delta['content']) && $delta['content'] !== '') {
                $fullContent .= $delta['content'];
                $onTextDelta($delta['content']);
            }
            if (is_array($delta['tool_calls'] ?? null)) {
                foreach ($delta['tool_calls'] as $tcDelta) {
                    if (! is_array($tcDelta)) {
                        continue;
                    }
                    $idx = (int) ($tcDelta['index'] ?? count($toolCallAccumulator));
                    if (! isset($toolCallAccumulator[$idx])) {
                        $toolCallAccumulator[$idx] = [
                            'id' => (string) ($tcDelta['id'] ?? "call_{$idx}"),
                            'type' => 'function',
                            'function' => ['name' => '', 'arguments' => ''],
                        ];
                    }
                    if (! empty($tcDelta['id'])) {
                        $toolCallAccumulator[$idx]['id'] = (string) $tcDelta['id'];
                    }
                    if (is_array($tcDelta['function'] ?? null)) {
                        if (isset($tcDelta['function']['name']) && is_string($tcDelta['function']['name'])) {
                            $toolCallAccumulator[$idx]['function']['name'] .= $tcDelta['function']['name'];
                        }
                        if (isset($tcDelta['function']['arguments']) && is_string($tcDelta['function']['arguments'])) {
                            $toolCallAccumulator[$idx]['function']['arguments'] .= $tcDelta['function']['arguments'];
                        }
                    }
                }
            }
        };

        if ($body->isReadable()) {
            while (! $body->eof()) {
                $piece = $body->read(4096);
                if ($piece === '') {
                    break;
                }
                $buffer .= $piece;
                while (($newlinePos = strpos($buffer, "\n")) !== false) {
                    $line = substr($buffer, 0, $newlinePos);
                    $buffer = substr($buffer, $newlinePos + 1);
                    $processLine($line);
                }
            }
            if (trim($buffer) !== '') {
                $processLine($buffer);
            }
        }

        ksort($toolCallAccumulator);
        $toolCalls = array_values(array_filter(
            $toolCallAccumulator,
            static fn (array $tc): bool => trim($tc['function']['name']) !== '',
        ));

        $latencyMs = max(1, (int) round(microtime(true) * 1000) - $startedAtMs);

        return [
            'content' => $fullContent,
            'toolCalls' => $toolCalls,
            'finishReason' => $finishReason,
            'usage' => $this->buildUsageMetrics($usageRaw, $resolvedModel, (string) $runtime['providerName'], $latencyMs),
        ];
    }

    /** @param  mixed  $rawContent */
    private function extractMessageContent(mixed $rawContent): string
    {
        if (is_string($rawContent)) {
            return $rawContent;
        }
        if (is_array($rawContent)) {
            $parts = [];
            foreach ($rawContent as $part) {
                if (is_array($part) && is_string($part['text'] ?? null)) {
                    $parts[] = $part['text'];
                }
            }

            return trim(implode('', $parts));
        }

        return '';
    }

    /**
     * @param  array<int, mixed>  $rawCalls
     * @return array<int, array{id: string, type: string, function: array{name: string, arguments: string}}>
     */
    private function normalizeToolCalls(array $rawCalls): array
    {
        $out = [];
        foreach ($rawCalls as $idx => $tc) {
            if (! is_array($tc)) {
                continue;
            }
            $fn = is_array($tc['function'] ?? null) ? $tc['function'] : [];
            $name = trim((string) ($fn['name'] ?? ''));
            if ($name === '') {
                continue;
            }
            $args = is_string($fn['arguments'] ?? null)
                ? $fn['arguments']
                : (json_encode($fn['arguments'] ?? [], JSON_UNESCAPED_UNICODE) ?: '{}');

            $out[] = [
                'id' => trim((string) ($tc['id'] ?? "call_{$idx}")),
                'type' => 'function',
                'function' => [
                    'name' => $name,
                    'arguments' => $args,
                ],
            ];
        }

        return $out;
    }

    /**
     * @param  array<string, mixed>  $usageRaw
     * @return array{promptTokens: int, completionTokens: int, totalTokens: int, estimatedCostUsd: float, latencyMs: int, model: string, providerName: string}
     */
    private function buildUsageMetrics(array $usageRaw, string $model, string $providerName, int $latencyMs): array
    {
        $prompt = max(0, (int) ($usageRaw['prompt_tokens'] ?? 0));
        $completion = max(0, (int) ($usageRaw['completion_tokens'] ?? 0));
        $total = max($prompt + $completion, (int) ($usageRaw['total_tokens'] ?? 0));
        $cost = isset($usageRaw['cost']) && is_numeric($usageRaw['cost']) && (float) $usageRaw['cost'] >= 0
            ? round((float) $usageRaw['cost'], 6)
            : AiConfig::estimateTokenCostUsd($model, $prompt, $completion);

        return [
            'promptTokens' => $prompt,
            'completionTokens' => $completion,
            'totalTokens' => $total,
            'estimatedCostUsd' => $cost,
            'latencyMs' => $latencyMs,
            'model' => $model,
            'providerName' => $providerName,
        ];
    }

    private function readSafeErrorDetail(string $body): string
    {
        if (trim($body) === '') {
            return '';
        }
        $decoded = json_decode($body, true);
        if (is_array($decoded)) {
            $detail = (string) ($decoded['error']['message'] ?? $decoded['message'] ?? '');

            return $detail !== '' ? AiSecurity::redactSecrets($detail, 180) : '';
        }

        return AiSecurity::redactSecrets($body, 160);
    }

    private function classifyHttpError(int $status, string $detail, ?int $retryAfter): AiServiceException
    {
        $suffix = $detail !== '' ? " ({$detail})" : '';

        return match ($status) {
            401 => new AiServiceException('AI_AUTH_ERROR', "AI provider authentication failed (HTTP 401){$suffix}", null, 401),
            402 => new AiServiceException('AI_INSUFFICIENT_CREDITS', "AI provider credits exhausted (HTTP 402){$suffix}", null, 402),
            403 => new AiServiceException('AI_PROVIDER_FORBIDDEN', "AI provider denied model access (HTTP 403){$suffix}", null, 403),
            404 => new AiServiceException('AI_MODEL_NOT_FOUND', "Configured AI model not found (HTTP 404){$suffix}", null, 404),
            400 => new AiServiceException('AI_BAD_REQUEST', "AI provider rejected payload (HTTP 400){$suffix}", null, 400),
            429 => new AiServiceException('AI_UPSTREAM_RATE_LIMITED', "AI upstream rate limit exceeded (HTTP 429){$suffix}", null, 429, $retryAfter),
            default => new AiServiceException('AI_UPSTREAM_ERROR', "AI upstream returned HTTP {$status}{$suffix}", null, $status),
        };
    }

    private function backoffSleep(int $attempt, ?int $retryAfterSec = null): void
    {
        if (app()->runningUnitTests()) {
            return;
        }
        $ms = $retryAfterSec !== null
            ? min(self::MAX_BACKOFF_MS, $retryAfterSec * 1000)
            : min(self::MAX_BACKOFF_MS, 400 * (2 ** max(0, $attempt - 1)));
        usleep($ms * 1000);
    }

    /** @param  array<string, mixed>  $runtime */
    private function logDiagnostic(
        string $level,
        string $feature,
        array $runtime,
        string $code,
        ?int $httpStatus,
        int $attempt,
        string $detail,
    ): void {
        if (app()->runningUnitTests()) {
            return;
        }
        $safe = AiSecurity::redactSecrets($detail, 180);
        Log::log($level, '[Dalilak AI] '.$code, [
            'feature' => $feature,
            'provider' => $runtime['providerName'] ?? 'unknown',
            'model' => $runtime['model'] ?? 'unknown',
            'http' => $httpStatus,
            'attempt' => $attempt,
            'detail' => $safe,
        ]);
    }
}
