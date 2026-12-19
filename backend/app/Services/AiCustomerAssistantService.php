<?php

namespace App\Services;

use App\Support\Ai\AiConfig;
use App\Support\Ai\AiSecurity;
use App\Support\Ai\AiServiceException;
use App\Support\Ai\AiTransportInterface;
use App\Support\Ai\AiUsageService;
use Illuminate\Database\QueryException;
use Illuminate\Support\Str;
use PDOException;
use Throwable;

/**
 * Authoritative R09 LLM-First Customer AI Assistant Orchestrator (`F-067`).
 *
 * Preserves:
 * - OpenRouter-compatible server-only LLM orchestration (`DALILAK_MASTER_SYSTEM_INSTRUCTIONS v4.0.0`).
 * - Native OpenAI-compatible function tool calling across all 7 read-only backend tools
 *   (max 3 tool rounds, max 4 tool calls per turn) + automatic structured-JSON tool-selection
 *   fallback ONLY when the model rejects native `tools` (NEVER hardcoded keyword replies!).
 * - Real-time NDJSON progress phases (`thinking` / `searching`), token `delta`s, and `done`/`error`.
 * - Multi-turn conversation history & topic-shift context hygiene (6+ consecutive turns).
 * - Honest `503 AI_NOT_CONFIGURED` when disabled, `503 AI_BUDGET_EXCEEDED` when over daily cap,
 *   and `503 AI_DATABASE_ERROR` / `502 AI_TOOL_EXECUTION_ERROR` on backend outages (never fake empty results!).
 * - Disabled database transcript persistence stubs matching baseline (`[]`, `404`, `{ deleted: false }`).
 */
final class AiCustomerAssistantService
{
    private const MAX_TOOL_ROUNDS = 3;

    private const MAX_TOKENS_STANDARD = 520;

    private const MAX_TOKENS_FREE = 1600;

    private const HISTORY_TURNS = 6;

    private const HISTORY_TURN_CHARS = 450;

    private const TOOL_RESULT_CHARS = 2600;

    public const EMPTY_SLOTS = [
        'needSummary' => null,
        'categorySlug' => null,
        'subcategorySlug' => null,
        'subjectOrSpecialty' => null,
        'keywords' => [],
        'deliveryType' => null,
        'city' => null,
        'area' => null,
        'maxBudget' => null,
        'currencyCode' => null,
        'additionalNotes' => null,
        'requiresPhysicalLocation' => false,
        'needsSubjectDetail' => false,
    ];

    public function __construct(
        private readonly AiCustomerToolsService $tools,
        private readonly PublicCatalogService $catalog,
        private readonly AiTransportInterface $transport,
        private readonly AiUsageService $usage,
    ) {}

    /**
     * Executes a single customer assistant turn (JSON or NDJSON streaming via callbacks).
     *
     * @param  array<string, mixed>  $input
     * @param  array{userId: string, isAdmin: bool, hasProviderProfile: bool}|null  $actor
     * @param  callable(array{phase: string, toolName?: string}): void|null  $onProgress
     * @param  callable(string): void|null  $onTokenDelta
     * @return array<string, mixed>
     */
    public function processTurn(
        array $input,
        ?array $actor,
        ?callable $onProgress = null,
        ?callable $onTokenDelta = null,
    ): array {
        $startedAtMs = (int) round(microtime(true) * 1000);
        $requestId = (string) Str::uuid();
        $locale = ($input['locale'] ?? 'ar') === 'en' ? 'en' : 'ar';
        $action = in_array($input['action'] ?? null, ['message', 'update_slots', 'new_topic'], true)
            ? (string) $input['action']
            : 'message';

        $rawMessage = is_string($input['message'] ?? null) ? $input['message'] : '';
        if (mb_strlen($rawMessage, 'UTF-8') > AiConfig::INPUT_LIMITS['maxChatMessageChars']) {
            throw new AiServiceException('AI_INPUT_TOO_LONG', 'Customer chat message exceeds maximum length.');
        }

        $cleanMessage = AiSecurity::sanitizeUserInput($rawMessage, AiConfig::INPUT_LIMITS['maxChatMessageChars']);
        if ($action === 'message' && $cleanMessage === '') {
            throw new AiServiceException('AI_INVALID_INPUT', 'Please write your request before sending.');
        }

        if ($cleanMessage !== '') {
            AiSecurity::assertSafeUserText($cleanMessage, 'Prompt injection attempt blocked in customer assistant.');
        }

        // Screen client-roundtripped history and context fields against prompt injection
        $history = is_array($input['history'] ?? null) ? $input['history'] : [];
        if (count($history) > AiConfig::INPUT_LIMITS['maxConversationHistoryTurns']) {
            throw new AiServiceException('AI_INPUT_TOO_LONG', 'Conversation history exceeds maximum turns.');
        }
        foreach ($history as $turn) {
            if (is_array($turn) && is_string($turn['content'] ?? null)) {
                AiSecurity::assertSafeUserText($turn['content'], 'Prompt injection attempt blocked in conversation history.');
            }
        }
        $this->screenContextForInjection(is_array($input['context'] ?? null) ? $input['context'] : []);

        $actorScope = $this->resolveActorScope($actor);
        $toolBudget = AiCustomerToolsService::createTurnBudget();
        $previousContext = $this->hydrateContext($input);
        $runtime = AiConfig::runtime();

        // 1. Explicit deterministic UI action: `new_topic`
        if ($action === 'new_topic') {
            $resetContext = $this->emptyContext($previousContext['sessionId']);

            return [
                'conversationId' => null,
                'sessionId' => $resetContext['sessionId'],
                'intent' => 'NEW_TOPIC',
                'topicChanged' => true,
                'activeTopic' => null,
                'reply' => $locale === 'ar'
                    ? 'تم بدء موضوع جديد! اسألني في أي مجال أو أخبرني بالخدمة التي تبحث عنها.'
                    : "Started a fresh topic! Ask me anything or tell me what service you're looking for.",
                'slots' => self::EMPTY_SLOTS,
                'context' => $resetContext,
                'nextQuestionSlot' => null,
                'quickOptions' => [],
                'readyToSearch' => false,
                'searchId' => null,
                'searchCriteriaUsed' => null,
                'clearPreviousResults' => true,
                'recommendations' => null,
                'source' => 'fallback',
                'instructionsVersion' => AiSecurity::SYSTEM_INSTRUCTIONS_VERSION,
                'toolsUsed' => [],
                'providerResults' => null,
                'diagnostics' => [
                    'requestId' => $requestId,
                    'model' => $runtime['model'] ?? 'none',
                    'providerName' => $runtime['providerName'] ?? 'none',
                    'responseSource' => 'deterministic_ui_action',
                    'llmStatus' => 'not_called',
                    'latencyMs' => max(1, (int) round(microtime(true) * 1000) - $startedAtMs),
                    'toolsInvoked' => [],
                    'toolStatus' => 'not_needed',
                    'candidatesCount' => 0,
                    'promptTokens' => 0,
                    'completionTokens' => 0,
                    'totalTokens' => 0,
                    'estimatedCostUsd' => 0.0,
                    'failureCategory' => null,
                ],
            ];
        }

        try {
            $categories = $this->catalog->getActiveCategoriesWithSubcategories();
        } catch (QueryException|PDOException $e) {
            throw new AiServiceException('AI_DATABASE_ERROR', 'Unable to load active catalog categories.');
        }

        // 2. Explicit UI filter-pill edit: `update_slots` (executes real DB `search_services` tool directly)
        if ($action === 'update_slots') {
            if ($onProgress !== null) {
                $onProgress(['phase' => 'searching', 'toolName' => 'search_services']);
            }
            $mergedSlots = array_merge(
                self::EMPTY_SLOTS,
                is_array($previousContext['activeSlots'] ?? null) ? $previousContext['activeSlots'] : [],
                is_array($input['currentSlots'] ?? null) ? $input['currentSlots'] : [],
            );
            $toolRes = $this->tools->execute('search_services', [
                'slots' => $mergedSlots,
                'locale' => $locale,
                'limit' => 8,
            ], $actorScope, $toolBudget);

            if (! $toolRes['ok'] || ! is_array($toolRes['data'])) {
                $errCode = (string) ($toolRes['error']['code'] ?? 'TOOL_EXECUTION_FAILED');
                throw new AiServiceException(
                    $errCode === 'TOOL_DATABASE_ERROR' ? 'AI_DATABASE_ERROR' : 'AI_TOOL_EXECUTION_ERROR',
                    (string) ($toolRes['error']['message'] ?? 'Service search failed.'),
                );
            }

            $searchExec = $toolRes['data'];
            $rec = $searchExec['recommendations'];
            $summaries = $this->summarizeRecommendations($rec, $locale);
            $nextContext = array_merge($previousContext, [
                'activeMode' => 'service_discovery',
                'activeIntent' => 'SERVICE_DISCOVERY',
                'activeSearchId' => $searchExec['searchId'],
                'activeSearchFingerprint' => $searchExec['criteriaFingerprint'],
                'activeSlots' => $mergedSlots,
                'lastAskedSlot' => null,
                'lastResultSummaries' => $summaries,
            ]);

            return [
                'conversationId' => null,
                'sessionId' => $nextContext['sessionId'],
                'intent' => 'SERVICE_DISCOVERY',
                'topicChanged' => false,
                'activeTopic' => $nextContext['activeTopic'],
                'reply' => $this->formatGroundedSearchSummary($rec, $locale),
                'slots' => $mergedSlots,
                'context' => $nextContext,
                'nextQuestionSlot' => null,
                'quickOptions' => [],
                'readyToSearch' => true,
                'searchId' => $searchExec['searchId'],
                'searchCriteriaUsed' => $searchExec['criteriaUsed'],
                'clearPreviousResults' => true,
                'recommendations' => $rec,
                'source' => 'fallback',
                'instructionsVersion' => AiSecurity::SYSTEM_INSTRUCTIONS_VERSION,
                'toolsUsed' => $toolBudget['executedTools'],
                'providerResults' => null,
                'diagnostics' => [
                    'requestId' => $requestId,
                    'model' => $runtime['model'] ?? 'none',
                    'providerName' => $runtime['providerName'] ?? 'none',
                    'responseSource' => 'deterministic_ui_action',
                    'llmStatus' => 'not_called',
                    'latencyMs' => max(1, (int) round(microtime(true) * 1000) - $startedAtMs),
                    'toolsInvoked' => $toolBudget['executedTools'],
                    'toolStatus' => count((array) ($rec['items'] ?? [])) > 0 ? 'success' : 'empty_results',
                    'candidatesCount' => count((array) ($rec['items'] ?? [])),
                    'promptTokens' => 0,
                    'completionTokens' => 0,
                    'totalTokens' => 0,
                    'estimatedCostUsd' => 0.0,
                    'failureCategory' => null,
                ],
            ];
        }

        // 3. Primary Conversational Path: strictly LLM-first (NEVER replace with keyword responses!)
        if ($runtime === null) {
            throw new AiServiceException('AI_NOT_CONFIGURED', 'AI provider is not configured on this server.');
        }

        $budget = $this->usage->checkDailyBudget();
        if (! $budget['withinBudget']) {
            throw new AiServiceException('AI_BUDGET_EXCEEDED', 'Daily AI budget cap reached.');
        }

        return $this->runLlmAgentTurn(
            requestId: $requestId,
            startedAtMs: $startedAtMs,
            runtime: $runtime,
            message: $cleanMessage,
            previousContext: $previousContext,
            history: $history,
            categories: $categories,
            locale: $locale,
            actor: $actor,
            actorScope: $actorScope,
            toolBudget: $toolBudget,
            onProgress: $onProgress,
            onTokenDelta: $onTokenDelta,
        );
    }

    /**
     * Intentionally disabled transcript persistence (`T-AI-04` baseline parity).
     *
     * @return array<int, mixed>
     */
    public function listConversations(string $userId): array
    {
        return [];
    }

    /** @return array<string, mixed>|null */
    public function getConversation(string $userId, string $conversationId): ?array
    {
        return null;
    }

    public function deleteConversation(string $userId, string $conversationId): bool
    {
        return false;
    }

    /**
     * @param  array<string, mixed>  $runtime
     * @param  array<string, mixed>  $previousContext
     * @param  array<int, mixed>  $history
     * @param  array<int, array<string, mixed>>  $categories
     * @param  array{userId: string, isAdmin: bool, hasProviderProfile: bool}|null  $actor
     * @param  array{totalCalls: int, callsByTool: array<string, int>, executedTools: array<int, string>}  $toolBudget
     * @param  callable(array{phase: string, toolName?: string}): void|null  $onProgress
     * @param  callable(string): void|null  $onTokenDelta
     * @return array<string, mixed>
     */
    private function runLlmAgentTurn(
        string $requestId,
        int $startedAtMs,
        array $runtime,
        string $message,
        array $previousContext,
        array $history,
        array $categories,
        string $locale,
        ?array $actor,
        string $actorScope,
        array &$toolBudget,
        ?callable $onProgress,
        ?callable $onTokenDelta,
    ): array {
        $modelLower = strtolower(trim((string) $runtime['model']));
        $isFreeModel = $modelLower === 'openrouter/free' || str_ends_with($modelLower, ':free');
        $effectiveMaxTokens = $isFreeModel ? self::MAX_TOKENS_FREE : self::MAX_TOKENS_STANDARD;
        $capabilities = AiConfig::resolveProviderCapabilities((string) $runtime['providerName'], (string) $runtime['model']);

        if ($onProgress !== null) {
            $onProgress(['phase' => 'thinking']);
        }

        $dedupedHistory = $this->deduplicateTrailingUserMessage($history, $message);
        $recentTurns = array_map(static fn (array $h): array => [
            'role' => ($h['role'] ?? 'user') === 'assistant' ? 'assistant' : 'user',
            'content' => AiSecurity::sanitizeUserInput((string) ($h['content'] ?? ''), self::HISTORY_TURN_CHARS),
        ], array_slice($dedupedHistory, -self::HISTORY_TURNS));

        $contextSummary = $this->buildCompactContextPayload($previousContext);
        $useContext = $recentTurns !== [] || $contextSummary !== null;

        $taskDirective = implode("\n", [
            'CATALOG SLUGS: '.$this->buildCompactCatalogSummary($categories, $locale),
            "LINKS: Use relative paths starting with \"/{$locale}/services/<id>\" or \"/{$locale}/providers/<slug>\".",
        ]);

        $loopMessages = AiSecurity::buildDalilakRequestMessages([
            'mode' => 'agent_orchestration',
            'locale' => $locale,
            'userMessage' => $message,
            'contextSummary' => $contextSummary,
            'useContext' => $useContext,
            'recentHistory' => $recentTurns,
            'taskDirective' => $taskDirective,
            'capabilities' => $capabilities,
        ]);

        $totalUsage = null;
        $toolRounds = 0;
        $rawFinalReply = '';
        $nativeToolsUnavailable = ! $capabilities['supportsToolCalling'];

        $turnState = [
            'latestServiceSearch' => null,
            'latestCompareOutput' => null,
            'latestProviderSearch' => null,
            'latestPlatformHelp' => null,
            'latestCategoriesCalled' => false,
            'partialToolWarning' => false,
        ];

        $executeTool = function (string $fnName, array $rawArgs) use (
            $locale,
            $actorScope,
            &$toolBudget,
            &$turnState,
            &$totalUsage,
            $onProgress
        ): array {
            if ($onProgress !== null) {
                $onProgress(['phase' => 'searching', 'toolName' => $fnName]);
            }

            $args = $rawArgs;
            if (in_array($fnName, ['search_services', 'compare_providers', 'get_categories', 'get_platform_help'], true)) {
                if (! in_array($args['locale'] ?? null, ['ar', 'en'], true)) {
                    $args['locale'] = $locale;
                }
            }

            $toolRes = $this->tools->execute($fnName, $args, $actorScope, $toolBudget);

            if (! $toolRes['ok']) {
                $errCode = (string) ($toolRes['error']['code'] ?? 'TOOL_EXECUTION_FAILED');
                // Never convert DB or backend execution outages into false "no results"!
                if ($errCode === 'TOOL_DATABASE_ERROR' || $errCode === 'TOOL_EXECUTION_FAILED') {
                    throw new AiServiceException(
                        $errCode === 'TOOL_DATABASE_ERROR' ? 'AI_DATABASE_ERROR' : 'AI_TOOL_EXECUTION_ERROR',
                        (string) ($toolRes['error']['message'] ?? "Backend marketplace tool '{$fnName}' failed."),
                        null,
                        null,
                        null,
                        $totalUsage,
                    );
                }
                if ($errCode === 'TOOL_UNAUTHORIZED') {
                    throw new AiServiceException('AI_FORBIDDEN', (string) ($toolRes['error']['message'] ?? 'Unauthorized tool access.'), null, null, null, $totalUsage);
                }
                $turnState['partialToolWarning'] = true;

                return $toolRes;
            }

            if ($toolRes['data'] !== null) {
                match ($fnName) {
                    'search_services' => $turnState['latestServiceSearch'] = $toolRes['data'],
                    'compare_providers' => $turnState['latestCompareOutput'] = $toolRes['data'],
                    'search_providers' => $turnState['latestProviderSearch'] = $toolRes['data'],
                    'get_platform_help' => $turnState['latestPlatformHelp'] = $toolRes['data'],
                    'get_categories' => $turnState['latestCategoriesCalled'] = true,
                    default => null,
                };
            }

            return $toolRes;
        };

        try {
            if (! $nativeToolsUnavailable) {
                for ($round = 0; $round <= self::MAX_TOOL_ROUNDS; $round++) {
                    $isFinalSynthesisRound = $round === self::MAX_TOOL_ROUNDS;

                    $completion = $this->transport->chat([
                        'feature' => 'customer_chat',
                        'messages' => $loopMessages,
                        'temperature' => 0.35,
                        'maxTokens' => $effectiveMaxTokens,
                        'jsonMode' => false,
                        'locale' => $locale,
                        'tools' => AiCustomerToolsService::toolDefinitions(),
                        'toolChoice' => $isFinalSynthesisRound ? 'none' : 'auto',
                        'onTextDelta' => $onTokenDelta,
                    ]);

                    $totalUsage = $this->mergeUsage($totalUsage, $completion['usage']);

                    if ($round === 0 && ! empty($completion['toolsDowngraded'])) {
                        $nativeToolsUnavailable = true;
                        $rawFinalReply = trim((string) $completion['content']);
                        break;
                    }

                    $toolCalls = (array) ($completion['toolCalls'] ?? []);
                    if ($toolCalls === [] || $isFinalSynthesisRound) {
                        $rawFinalReply = trim((string) $completion['content']);
                        break;
                    }

                    $toolRounds++;
                    $loopMessages[] = [
                        'role' => 'assistant',
                        'content' => (string) ($completion['content'] ?? ''),
                        'tool_calls' => $toolCalls,
                    ];

                    foreach ($toolCalls as $tc) {
                        $fnName = (string) ($tc['function']['name'] ?? '');
                        $tcId = (string) ($tc['id'] ?? 'call_'.Str::random(6));
                        if (! in_array($fnName, AiCustomerToolsService::TOOL_NAMES, true)) {
                            $loopMessages[] = [
                                'role' => 'tool',
                                'name' => $fnName,
                                'tool_call_id' => $tcId,
                                'content' => json_encode([
                                    'ok' => false,
                                    'error' => "Unknown tool '{$fnName}'. Only authorized read-only Dalilak tools are supported.",
                                ], JSON_UNESCAPED_UNICODE) ?: '{}',
                            ];

                            continue;
                        }

                        $rawArgs = $this->safeParseJsonArgs((string) ($tc['function']['arguments'] ?? '{}'));
                        $toolRes = $executeTool($fnName, $rawArgs);

                        if ($toolRes['ok'] && $toolRes['data'] !== null) {
                            $serialized = $this->serializeToolOutputForModel($fnName, $toolRes['data'], $locale);
                            $loopMessages[] = [
                                'role' => 'tool',
                                'name' => $fnName,
                                'tool_call_id' => $tcId,
                                'content' => AiSecurity::wrapUntrustedUserContent(
                                    "tool_result_{$fnName}",
                                    mb_substr($serialized, 0, self::TOOL_RESULT_CHARS, 'UTF-8'),
                                ),
                            ];
                        } else {
                            $loopMessages[] = [
                                'role' => 'tool',
                                'name' => $fnName,
                                'tool_call_id' => $tcId,
                                'content' => json_encode([
                                    'ok' => false,
                                    'error' => $toolRes['error'] ?? ['code' => 'TOOL_INVALID_INPUT', 'message' => 'Invalid tool input.'],
                                ], JSON_UNESCAPED_UNICODE) ?: '{}',
                            ];
                        }
                    }

                    if ($onProgress !== null) {
                        $onProgress(['phase' => 'thinking']);
                    }
                }
            }

            // Structured JSON tool-selection fallback ONLY when the configured model rejects native `tools`
            if ($nativeToolsUnavailable) {
                $selectorPrompt = implode("\n\n", [
                    "Decide whether an authorized read-only Dalilak marketplace tool is needed to answer the user's message.",
                    'Available tools: '.(json_encode(AiCustomerToolsService::toolDefinitions(), JSON_UNESCAPED_UNICODE) ?: '[]'),
                    'Return JSON ONLY: { "needsTool": boolean, "toolName": string | null, "arguments": object }.',
                    AiSecurity::JSON_OUTPUT_RULE,
                ]);

                $selectionMessages = AiSecurity::buildDalilakRequestMessages([
                    'mode' => 'intent_routing',
                    'locale' => $locale,
                    'userMessage' => $message,
                    'contextSummary' => $contextSummary,
                    'useContext' => $useContext,
                    'recentHistory' => $recentTurns,
                    'taskDirective' => "{$taskDirective}\n\n{$selectorPrompt}",
                    'capabilities' => array_merge($capabilities, [
                        'supportsToolCalling' => false,
                        'supportsToolRole' => false,
                    ]),
                ]);

                $decisionRaw = $this->transport->chat([
                    'feature' => 'customer_chat',
                    'messages' => $selectionMessages,
                    'temperature' => 0.1,
                    'maxTokens' => 250,
                    'jsonMode' => true,
                    'locale' => $locale,
                ]);
                $totalUsage = $this->mergeUsage($totalUsage, $decisionRaw['usage']);

                $decisionJson = json_decode(AiSecurity::extractJsonFromAiOutput($decisionRaw['content']), true);
                $needsTool = is_array($decisionJson) && ($decisionJson['needsTool'] ?? false) === true;
                $chosenTool = is_array($decisionJson) && is_string($decisionJson['toolName'] ?? null)
                    && in_array($decisionJson['toolName'], AiCustomerToolsService::TOOL_NAMES, true)
                    ? $decisionJson['toolName']
                    : null;
                $chosenArgs = is_array($decisionJson['arguments'] ?? null) ? $decisionJson['arguments'] : [];

                if ($needsTool && $chosenTool !== null) {
                    $toolRounds++;
                    $toolRes = $executeTool($chosenTool, $chosenArgs);
                    $groundedMessages = AiSecurity::buildDalilakRequestMessages([
                        'mode' => 'tool_grounded_response',
                        'locale' => $locale,
                        'userMessage' => $message,
                        'contextSummary' => $contextSummary,
                        'useContext' => $useContext,
                        'recentHistory' => $recentTurns,
                        'taskDirective' => $taskDirective,
                        'toolOutputs' => $toolRes['ok'] && $toolRes['data'] !== null ? [[
                            'toolCallId' => "structured_{$chosenTool}",
                            'toolName' => $chosenTool,
                            'output' => json_decode($this->serializeToolOutputForModel($chosenTool, $toolRes['data'], $locale), true),
                        ]] : [],
                        'capabilities' => array_merge($capabilities, [
                            'supportsToolCalling' => false,
                            'supportsToolRole' => false,
                        ]),
                    ]);

                    if ($onProgress !== null) {
                        $onProgress(['phase' => 'thinking']);
                    }

                    $synthesis = $this->transport->chat([
                        'feature' => 'customer_chat',
                        'messages' => $groundedMessages,
                        'temperature' => 0.35,
                        'maxTokens' => $effectiveMaxTokens,
                        'jsonMode' => false,
                        'locale' => $locale,
                        'onTextDelta' => $onTokenDelta,
                    ]);
                    $totalUsage = $this->mergeUsage($totalUsage, $synthesis['usage']);
                    $rawFinalReply = trim((string) $synthesis['content']);
                } elseif ($rawFinalReply === '') {
                    $directMessages = AiSecurity::buildDalilakRequestMessages([
                        'mode' => 'general_conversation',
                        'locale' => $locale,
                        'userMessage' => $message,
                        'contextSummary' => $contextSummary,
                        'useContext' => $useContext,
                        'recentHistory' => $recentTurns,
                        'taskDirective' => $taskDirective,
                        'capabilities' => array_merge($capabilities, [
                            'supportsToolCalling' => false,
                            'supportsToolRole' => false,
                        ]),
                    ]);

                    $direct = $this->transport->chat([
                        'feature' => 'customer_chat',
                        'messages' => $directMessages,
                        'temperature' => 0.4,
                        'maxTokens' => $effectiveMaxTokens,
                        'jsonMode' => false,
                        'locale' => $locale,
                        'onTextDelta' => $onTokenDelta,
                    ]);
                    $totalUsage = $this->mergeUsage($totalUsage, $direct['usage']);
                    $rawFinalReply = trim((string) $direct['content']);
                }
            }
        } catch (Throwable $err) {
            $errCode = $err instanceof AiServiceException ? $err->errorCode : 'AI_UPSTREAM_ERROR';
            $isToolFailure = in_array($errCode, ['AI_DATABASE_ERROR', 'AI_TOOL_EXECUTION_ERROR'], true);

            $this->usage->recordUsageLog([
                'userId' => $actor['userId'] ?? null,
                'actorScope' => $actorScope,
                'feature' => 'customer_chat',
                'status' => match (true) {
                    $errCode === 'AI_TIMEOUT' => 'timeout',
                    in_array($errCode, ['AI_RATE_LIMITED', 'AI_UPSTREAM_RATE_LIMITED'], true) => 'rate_limited',
                    in_array($errCode, ['AI_INVALID_JSON', 'AI_SCHEMA_VALIDATION_FAILED'], true) => 'invalid_output',
                    default => 'error',
                },
                'locale' => $locale,
                'usage' => ($err instanceof AiServiceException && $err->usage !== null) ? $err->usage : $totalUsage,
                'metadata' => [
                    'requestId' => $requestId,
                    'stage' => 'agent_orchestration',
                    'instructionsVersion' => AiSecurity::SYSTEM_INSTRUCTIONS_VERSION,
                    'failureCategory' => $errCode,
                    'toolStatus' => $isToolFailure ? 'tool_error' : 'not_needed',
                    'toolsUsed' => implode(',', $toolBudget['executedTools']) ?: null,
                    'toolRounds' => $toolRounds,
                ],
            ]);

            if ($err instanceof AiServiceException) {
                throw $err;
            }
            throw new AiServiceException('AI_UPSTREAM_ERROR', 'LLM agent orchestration failed.');
        }

        // If a valid tool ran but the final model turn returned empty content, format real tool records cleanly;
        // if NO tool ran and reply is empty, fail honestly!
        if ($rawFinalReply === '') {
            if ($turnState['latestCompareOutput'] !== null) {
                $rawFinalReply = $this->formatGroundedSearchSummary($turnState['latestCompareOutput']['recommendations'], $locale);
            } elseif ($turnState['latestServiceSearch'] !== null) {
                $rawFinalReply = $this->formatGroundedSearchSummary($turnState['latestServiceSearch']['recommendations'], $locale);
            } elseif ($turnState['latestProviderSearch'] !== null) {
                $rawFinalReply = $this->formatGroundedProvidersSummary($turnState['latestProviderSearch']['providers'], $locale);
            } elseif ($turnState['latestPlatformHelp'] !== null) {
                $rawFinalReply = (string) ($turnState['latestPlatformHelp']['answer'] ?? '');
            } else {
                throw new AiServiceException('AI_UPSTREAM_ERROR', 'AI provider returned an empty conversational reply.');
            }
        }

        $safeReply = $this->sanitizeRelativeLinks($rawFinalReply);
        $usageFinal = $totalUsage ?? [
            'promptTokens' => 0,
            'completionTokens' => 0,
            'totalTokens' => 0,
            'estimatedCostUsd' => 0.0,
            'latencyMs' => max(1, (int) round(microtime(true) * 1000) - $startedAtMs),
            'model' => (string) $runtime['model'],
            'providerName' => (string) $runtime['providerName'],
        ];

        // Resolve final intent, mode, recommendations, and updated multi-turn context cleanly
        $recommendations = null;
        $providerResults = null;
        $searchId = null;
        $searchCriteriaUsed = null;
        $intent = 'GENERAL_QUESTION';
        $activeMode = 'general';
        $nextSlots = self::EMPTY_SLOTS;
        $lastResultSummaries = (array) ($previousContext['lastResultSummaries'] ?? []);
        $clearPreviousResults = false;
        $topicChanged = false;
        $candidatesCount = 0;
        $toolStatus = 'not_needed';

        if ($turnState['latestCompareOutput'] !== null) {
            $recommendations = $turnState['latestCompareOutput']['recommendations'];
            $searchId = $recommendations['searchId'] ?? null;
            $intent = 'SERVICE_COMPARISON';
            $activeMode = 'service_comparison';
            $lastResultSummaries = $this->summarizeRecommendations($recommendations, $locale);
            $candidatesCount = count((array) ($recommendations['items'] ?? []));
            $toolStatus = $candidatesCount > 0 ? 'success' : 'empty_results';
            $clearPreviousResults = true;
        } elseif ($turnState['latestServiceSearch'] !== null) {
            $recommendations = $turnState['latestServiceSearch']['recommendations'];
            $searchId = $turnState['latestServiceSearch']['searchId'] ?? ($recommendations['searchId'] ?? null);
            $searchCriteriaUsed = $turnState['latestServiceSearch']['criteriaUsed'] ?? null;
            $intent = 'SERVICE_DISCOVERY';
            $activeMode = 'service_discovery';
            $nextSlots = $this->criteriaToSlots($searchCriteriaUsed ?? []);
            $lastResultSummaries = $this->summarizeRecommendations($recommendations, $locale);
            $candidatesCount = count((array) ($recommendations['items'] ?? []));
            $toolStatus = $candidatesCount > 0 ? 'success' : 'empty_results';
            $clearPreviousResults = true;
            $prevFp = $previousContext['activeSearchFingerprint'] ?? null;
            $newFp = $turnState['latestServiceSearch']['criteriaFingerprint'] ?? null;
            $topicChanged = $prevFp !== null && $newFp !== null && $prevFp !== $newFp;
        } elseif ($turnState['latestProviderSearch'] !== null) {
            $providerResults = $turnState['latestProviderSearch']['providers'];
            $intent = 'PROVIDER_DISCOVERY';
            $activeMode = 'provider_discovery';
            $candidatesCount = count($providerResults);
            $toolStatus = $candidatesCount > 0 ? 'success' : 'empty_results';
            $clearPreviousResults = true;
        } elseif ($turnState['latestPlatformHelp'] !== null || $turnState['latestCategoriesCalled']) {
            $intent = 'PLATFORM_SUPPORT';
            $activeMode = 'platform_support';
            $toolStatus = 'success';
            $clearPreviousResults = true;
        } else {
            // Non-tool turn: preserve prior summaries only if continuing prior results; otherwise clean general turn
            if ($lastResultSummaries !== [] && $this->mentionsDisplayedCandidate($safeReply, $lastResultSummaries)) {
                $intent = 'FOLLOW_UP';
                $activeMode = (string) ($previousContext['activeMode'] ?? 'service_discovery');
                $nextSlots = is_array($previousContext['activeSlots'] ?? null) ? $previousContext['activeSlots'] : self::EMPTY_SLOTS;
            } else {
                $intent = 'GENERAL_QUESTION';
                $activeMode = 'general';
                $lastResultSummaries = [];
                $clearPreviousResults = ! empty($previousContext['activeSearchId']);
                $topicChanged = $clearPreviousResults;
            }
        }

        if ($turnState['partialToolWarning']) {
            $toolStatus = $candidatesCount > 0 ? 'partial_error' : 'tool_error';
        }

        $nextContext = [
            'sessionId' => $previousContext['sessionId'],
            'activeMode' => $activeMode,
            'activeIntent' => $intent,
            'activeTopic' => mb_substr($message, 0, 180, 'UTF-8'),
            'activeDomain' => $nextSlots['categorySlug'] ?? ($previousContext['activeDomain'] ?? null),
            'conversationSummary' => null,
            'activeSearchId' => $searchId ?? ($intent === 'FOLLOW_UP' ? ($previousContext['activeSearchId'] ?? null) : null),
            'activeSearchFingerprint' => $turnState['latestServiceSearch']['criteriaFingerprint'] ?? ($intent === 'FOLLOW_UP' ? ($previousContext['activeSearchFingerprint'] ?? null) : null),
            'activeSlots' => $nextSlots,
            'lastAskedSlot' => null,
            'lastResultSummaries' => $lastResultSummaries,
        ];

        $this->usage->recordUsageLog([
            'userId' => $actor['userId'] ?? null,
            'actorScope' => $actorScope,
            'feature' => 'customer_chat',
            'status' => 'success',
            'locale' => $locale,
            'usage' => $usageFinal,
            'metadata' => [
                'requestId' => $requestId,
                'instructionsVersion' => AiSecurity::SYSTEM_INSTRUCTIONS_VERSION,
                'intent' => $intent,
                'toolsUsed' => implode(',', $toolBudget['executedTools']) ?: null,
                'toolRounds' => $toolRounds,
                'candidatesCount' => $candidatesCount,
            ],
        ]);

        return [
            'conversationId' => null,
            'sessionId' => $nextContext['sessionId'],
            'intent' => $intent,
            'topicChanged' => $topicChanged,
            'activeTopic' => $nextContext['activeTopic'],
            'reply' => $safeReply,
            'slots' => $nextSlots,
            'context' => $nextContext,
            'nextQuestionSlot' => null,
            'quickOptions' => [],
            'readyToSearch' => $recommendations !== null || $providerResults !== null,
            'searchId' => $searchId,
            'searchCriteriaUsed' => $searchCriteriaUsed,
            'clearPreviousResults' => $clearPreviousResults,
            'recommendations' => $recommendations,
            'source' => 'ai',
            'instructionsVersion' => AiSecurity::SYSTEM_INSTRUCTIONS_VERSION,
            'toolsUsed' => $toolBudget['executedTools'],
            'providerResults' => $providerResults,
            'diagnostics' => [
                'requestId' => $requestId,
                'model' => (string) $usageFinal['model'],
                'providerName' => (string) $usageFinal['providerName'],
                'responseSource' => $usageFinal['providerName'] === 'openrouter' ? 'openrouter_llm' : 'openai_compatible_llm',
                'llmStatus' => 'success',
                'latencyMs' => max(1, (int) round(microtime(true) * 1000) - $startedAtMs),
                'toolsInvoked' => $toolBudget['executedTools'],
                'toolStatus' => $toolStatus,
                'candidatesCount' => $candidatesCount,
                'promptTokens' => (int) $usageFinal['promptTokens'],
                'completionTokens' => (int) $usageFinal['completionTokens'],
                'totalTokens' => (int) $usageFinal['totalTokens'],
                'estimatedCostUsd' => (float) $usageFinal['estimatedCostUsd'],
                'failureCategory' => null,
            ],
        ];
    }

    /** @param  array<string, mixed>  $context */
    private function screenContextForInjection(array $context): void
    {
        $fields = [
            $context['activeTopic'] ?? null,
            $context['activeSlots']['needSummary'] ?? null,
            $context['activeSlots']['subjectOrSpecialty'] ?? null,
            $context['activeSlots']['city'] ?? null,
            $context['activeSlots']['area'] ?? null,
        ];
        foreach ((array) ($context['activeSlots']['keywords'] ?? []) as $kw) {
            $fields[] = $kw;
        }
        foreach ((array) ($context['lastResultSummaries'] ?? []) as $item) {
            if (is_array($item)) {
                $fields[] = $item['serviceTitle'] ?? null;
                $fields[] = $item['providerName'] ?? null;
                $fields[] = $item['city'] ?? null;
            }
        }
        foreach ($fields as $f) {
            if (is_string($f) && $f !== '') {
                AiSecurity::assertSafeUserText($f, 'Prompt injection attempt blocked in conversation context.');
            }
        }
    }

    /**
     * @param  array<string, mixed>  $input
     * @return array<string, mixed>
     */
    private function hydrateContext(array $input): array
    {
        $rawCtx = is_array($input['context'] ?? null) ? $input['context'] : [];
        $sessionId = trim((string) ($rawCtx['sessionId'] ?? $input['sessionId'] ?? ''));
        if ($sessionId === '') {
            $sessionId = (string) Str::uuid();
        }

        return array_merge($this->emptyContext($sessionId), $rawCtx, [
            'sessionId' => $sessionId,
            'activeSlots' => array_merge(
                self::EMPTY_SLOTS,
                is_array($rawCtx['activeSlots'] ?? null) ? $rawCtx['activeSlots'] : [],
                is_array($input['currentSlots'] ?? null) ? $input['currentSlots'] : [],
            ),
            'lastResultSummaries' => is_array($rawCtx['lastResultSummaries'] ?? null)
                ? array_slice($rawCtx['lastResultSummaries'], 0, 6)
                : [],
        ]);
    }

    /** @return array<string, mixed> */
    private function emptyContext(string $sessionId): array
    {
        return [
            'sessionId' => $sessionId,
            'activeMode' => 'idle',
            'activeIntent' => 'CLARIFICATION',
            'activeTopic' => null,
            'activeDomain' => null,
            'conversationSummary' => null,
            'activeSearchId' => null,
            'activeSearchFingerprint' => null,
            'activeSlots' => self::EMPTY_SLOTS,
            'lastAskedSlot' => null,
            'lastResultSummaries' => [],
        ];
    }

    /** @param  array<string, mixed>  $previousContext */
    private function buildCompactContextPayload(array $previousContext): ?string
    {
        $slots = is_array($previousContext['activeSlots'] ?? null) ? $previousContext['activeSlots'] : [];
        $summaries = is_array($previousContext['lastResultSummaries'] ?? null) ? $previousContext['lastResultSummaries'] : [];
        $hasPrior = ! empty($slots['needSummary']) || ! empty($slots['categorySlug']) || ! empty($slots['subjectOrSpecialty']) || $summaries !== [];

        if (! $hasPrior && ($previousContext['activeMode'] ?? 'idle') === 'idle') {
            return null;
        }

        $payload = ['activeMode' => (string) ($previousContext['activeMode'] ?? 'idle')];
        if (! empty($previousContext['activeTopic'])) {
            $payload['activeTopic'] = mb_substr((string) $previousContext['activeTopic'], 0, 100, 'UTF-8');
        }
        $compactSlots = array_filter([
            'needSummary' => $slots['needSummary'] ?? null,
            'categorySlug' => $slots['categorySlug'] ?? null,
            'subcategorySlug' => $slots['subcategorySlug'] ?? null,
            'subjectOrSpecialty' => $slots['subjectOrSpecialty'] ?? null,
            'deliveryType' => $slots['deliveryType'] ?? null,
            'city' => $slots['city'] ?? null,
            'maxBudget' => $slots['maxBudget'] ?? null,
            'currencyCode' => $slots['currencyCode'] ?? null,
        ], static fn ($v): bool => $v !== null && $v !== '');
        if ($compactSlots !== []) {
            $payload['previousSearchSlots'] = $compactSlots;
        }
        if ($summaries !== []) {
            $payload['lastDisplayedCandidates'] = array_map(static fn (array $item): array => array_filter([
                'serviceId' => $item['serviceId'] ?? null,
                'title' => mb_substr((string) ($item['serviceTitle'] ?? ''), 0, 80, 'UTF-8'),
                'provider' => $item['providerName'] ?? null,
                'slug' => $item['providerSlug'] ?? null,
                'price' => $item['priceAmount'] ?? null,
                'cur' => $item['currencyCode'] ?? null,
                'city' => $item['city'] ?? null,
                'rating' => $item['averageRating'] ?? null,
                'reviews' => $item['reviewCount'] ?? null,
                'verified' => $item['isVerified'] ?? false,
            ], static fn ($v): bool => $v !== null), array_slice($summaries, 0, 4));
        }

        return json_encode($payload, JSON_UNESCAPED_UNICODE) ?: null;
    }

    /** @param  array<int, array<string, mixed>>  $categories */
    private function buildCompactCatalogSummary(array $categories, string $locale): string
    {
        $parts = [];
        foreach ($categories as $c) {
            if (! ($c['isActive'] ?? true)) {
                continue;
            }
            $label = $locale === 'ar' ? (string) ($c['nameAr'] ?? '') : (string) ($c['nameEn'] ?? '');
            $subs = [];
            foreach ((array) ($c['subcategories'] ?? []) as $s) {
                if ($s['isActive'] ?? true) {
                    $subs[] = (string) ($s['slug'] ?? '');
                }
            }
            $entry = "{$c['slug']}({$label})";
            if ($subs !== []) {
                $entry .= ':'.implode(',', $subs);
            }
            $parts[] = $entry;
        }

        return implode(' | ', $parts);
    }

    /**
     * @param  array<int, mixed>  $history
     * @return array<int, array<string, mixed>>
     */
    private function deduplicateTrailingUserMessage(array $history, string $currentMessage): array
    {
        $clean = array_values(array_filter($history, static fn ($h): bool => is_array($h) && isset($h['role'], $h['content'])));
        if ($clean === []) {
            return [];
        }
        $last = $clean[count($clean) - 1];
        if (($last['role'] ?? '') === 'user' && trim((string) ($last['content'] ?? '')) === trim($currentMessage)) {
            array_pop($clean);
        }

        return $clean;
    }

    /** @param  array<string, mixed>  $data */
    private function serializeToolOutputForModel(string $toolName, mixed $data, string $locale): string
    {
        if ($toolName === 'search_services' && is_array($data) && is_array($data['recommendations'] ?? null)) {
            $rec = $data['recommendations'];

            return json_encode([
                'matchStatus' => $rec['matchStatus'] ?? 'no_results',
                'notice' => $rec['notice'] ?? null,
                'exactCount' => $rec['exactCount'] ?? 0,
                'nearCount' => $rec['nearCount'] ?? 0,
                'itemsCount' => count((array) ($rec['items'] ?? [])),
                'items' => array_map(static fn (array $item): array => [
                    'serviceId' => $item['serviceId'],
                    'serviceUrl' => "/{$locale}/services/{$item['serviceId']}",
                    'providerUrl' => "/{$locale}/providers/{$item['provider']['slug']}",
                    'title' => $locale === 'ar' ? $item['titleAr'] : ($item['titleEn'] ?: $item['titleAr']),
                    'providerName' => $item['provider']['displayName'],
                    'providerSlug' => $item['provider']['slug'],
                    'specialty' => $item['provider']['primarySpecialization'],
                    'isVerified' => $item['provider']['isVerified'],
                    'isAvailable' => $item['provider']['isAvailable'],
                    'yearsOfExperience' => $item['provider']['yearsOfExperience'],
                    'priceAmount' => $item['priceAmount'],
                    'currencyCode' => $item['currencyCode'],
                    'pricingModel' => $item['pricingModel'],
                    'deliveryType' => $item['deliveryType'],
                    'city' => $item['city'],
                    'averageRating' => $item['averageRating'],
                    'reviewCount' => $item['reviewCount'],
                    'matchTier' => $item['matchTier'],
                    'differences' => $item['differences'],
                ], array_slice((array) ($rec['items'] ?? []), 0, 5)),
            ], JSON_UNESCAPED_UNICODE) ?: '{}';
        }

        if ($toolName === 'compare_providers' && is_array($data)) {
            return json_encode([
                'focus' => $data['focus'] ?? 'overall',
                'matchStatus' => $data['matchStatus'] ?? 'no_results',
                'notice' => $data['recommendations']['notice'] ?? null,
                'comparisonRows' => array_slice((array) ($data['comparisonRows'] ?? []), 0, 5),
            ], JSON_UNESCAPED_UNICODE) ?: '{}';
        }

        return json_encode($data, JSON_UNESCAPED_UNICODE) ?: 'null';
    }

    /**
     * @param  array<string, mixed>  $rec
     * @return array<int, array<string, mixed>>
     */
    private function summarizeRecommendations(array $rec, string $locale): array
    {
        return array_map(static fn (array $item): array => [
            'serviceId' => (string) $item['serviceId'],
            'serviceTitle' => $locale === 'ar' ? (string) $item['titleAr'] : (string) ($item['titleEn'] ?: $item['titleAr']),
            'providerName' => (string) $item['provider']['displayName'],
            'providerSlug' => (string) $item['provider']['slug'],
            'priceAmount' => $item['priceAmount'],
            'currencyCode' => (string) $item['currencyCode'],
            'pricingModel' => (string) $item['pricingModel'],
            'pricingUnit' => $item['pricingUnit'],
            'deliveryType' => (string) $item['deliveryType'],
            'city' => $item['city'],
            'averageRating' => $item['averageRating'],
            'reviewCount' => (int) $item['reviewCount'],
            'isVerified' => (bool) $item['provider']['isVerified'],
            'yearsOfExperience' => (int) $item['provider']['yearsOfExperience'],
        ], array_slice((array) ($rec['items'] ?? []), 0, 6));
    }

    /** @param  array<string, mixed>  $rec */
    private function formatGroundedSearchSummary(array $rec, string $locale): string
    {
        $items = (array) ($rec['items'] ?? []);
        if ($items === []) {
            return $locale === 'ar'
                ? 'لم أجد حالياً خدمات منشورة مطابقة لمعاييرك في منصة دليلك. يمكنك تعديل معايير البحث أو تصفح الخدمات من `/ar/services`.'
                : 'No matching published services were found on Dalilak right now. You can adjust your criteria or browse `/en/services`.';
        }

        $lines = [
            $locale === 'ar'
                ? 'إليك أبرز الخدمات المنشورة المطابقة في منصة دليلك:'
                : 'Here are the matching published services on Dalilak:',
        ];
        foreach (array_slice($items, 0, 5) as $item) {
            $title = $locale === 'ar' ? $item['titleAr'] : ($item['titleEn'] ?: $item['titleAr']);
            $price = $item['priceAmount'] !== null ? "{$item['priceAmount']} {$item['currencyCode']}" : ($locale === 'ar' ? 'حسب الاتفاق' : 'Custom quote');
            $lines[] = "- **{$title}** — {$item['provider']['displayName']} ({$price}) [/{$locale}/services/{$item['serviceId']}]";
        }

        return implode("\n", $lines);
    }

    /** @param  array<int, array<string, mixed>>  $providers */
    private function formatGroundedProvidersSummary(array $providers, string $locale): string
    {
        if ($providers === []) {
            return $locale === 'ar'
                ? 'لم أجد حالياً مقدمي خدمات منشورين مطابقين لبحثك في منصة دليلك.'
                : 'No matching published providers were found on Dalilak right now.';
        }

        $lines = [
            $locale === 'ar'
                ? 'إليك أبرز مقدمي الخدمات المنشورين المطابقين:'
                : 'Here are the matching published providers:',
        ];
        foreach (array_slice($providers, 0, 5) as $p) {
            $lines[] = "- **{$p['displayName']}** [/{$locale}/providers/{$p['slug']}]";
        }

        return implode("\n", $lines);
    }

    /**
     * @param  array<string, mixed>  $criteria
     * @return array<string, mixed>
     */
    private function criteriaToSlots(array $criteria): array
    {
        return array_merge(self::EMPTY_SLOTS, [
            'needSummary' => $criteria['queryText'] ?? null,
            'categorySlug' => $criteria['categorySlug'] ?? null,
            'subcategorySlug' => $criteria['subcategorySlug'] ?? null,
            'keywords' => (array) ($criteria['keywords'] ?? []),
            'deliveryType' => $criteria['deliveryType'] ?? null,
            'city' => $criteria['city'] ?? null,
            'area' => $criteria['area'] ?? null,
            'maxBudget' => $criteria['maxBudget'] ?? null,
            'currencyCode' => $criteria['currencyCode'] ?? null,
        ]);
    }

    /** @param  array<int, array<string, mixed>>  $summaries */
    private function mentionsDisplayedCandidate(string $reply, array $summaries): bool
    {
        $lower = mb_strtolower($reply, 'UTF-8');
        foreach ($summaries as $item) {
            $prov = mb_strtolower((string) ($item['providerName'] ?? ''), 'UTF-8');
            $slug = mb_strtolower((string) ($item['providerSlug'] ?? ''), 'UTF-8');
            $titlePrefix = mb_strtolower(mb_substr((string) ($item['serviceTitle'] ?? ''), 0, 18, 'UTF-8'), 'UTF-8');
            if (($prov !== '' && mb_strpos($lower, $prov) !== false)
                || ($slug !== '' && mb_strpos($lower, $slug) !== false)
                || ($titlePrefix !== '' && mb_strpos($lower, $titlePrefix) !== false)) {
                return true;
            }
        }

        return false;
    }

    /**
     * @param  array<string, mixed>|null  $acc
     * @param  array<string, mixed>  $next
     * @return array<string, mixed>
     */
    private function mergeUsage(?array $acc, array $next): array
    {
        if ($acc === null) {
            return $next;
        }

        return [
            'promptTokens' => (int) $acc['promptTokens'] + (int) ($next['promptTokens'] ?? 0),
            'completionTokens' => (int) $acc['completionTokens'] + (int) ($next['completionTokens'] ?? 0),
            'totalTokens' => (int) $acc['totalTokens'] + (int) ($next['totalTokens'] ?? 0),
            'estimatedCostUsd' => round((float) $acc['estimatedCostUsd'] + (float) ($next['estimatedCostUsd'] ?? 0.0), 6),
            'latencyMs' => (int) $acc['latencyMs'] + (int) ($next['latencyMs'] ?? 0),
            'model' => (string) ($next['model'] ?? $acc['model']),
            'providerName' => (string) ($next['providerName'] ?? $acc['providerName']),
        ];
    }

    /** @return array<string, mixed> */
    private function safeParseJsonArgs(string $raw): array
    {
        $trimmed = trim($raw);
        if ($trimmed === '') {
            return [];
        }
        $decoded = json_decode($trimmed, true);

        return is_array($decoded) ? $decoded : [];
    }

    private function sanitizeRelativeLinks(string $reply): string
    {
        // Strip dangerous schemes inside markdown links while keeping Dalilak relative paths intact
        return preg_replace('/\]\(\s*(?:javascript|data|vbscript):[^)]*\)/i', '](#)', $reply) ?? $reply;
    }

    /** @param  array{userId: string, isAdmin: bool, hasProviderProfile: bool}|null  $actor */
    private function resolveActorScope(?array $actor): string
    {
        if ($actor === null) {
            return 'guest';
        }
        if ($actor['isAdmin']) {
            return 'admin';
        }
        if ($actor['hasProviderProfile']) {
            return 'provider';
        }

        return 'customer';
    }
}
