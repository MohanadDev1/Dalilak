import "server-only";

import type { CategoryWithSubcategories } from "@/features/categories/types";
import {
  AiServiceError,
  buildDalilakAiRequestMessages,
  callOpenAiCompatibleChat,
  DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
  resolveAiProviderCapabilities,
  sanitizeAiUserInput,
  wrapUntrustedUserContent,
  type AiActorScope,
  type AiChatMessage,
  type AiUsageMetrics,
} from "@/lib/ai";
import { getAiRuntimeEnv } from "@/lib/env";
import type { Locale } from "@/types";
import type { AuthenticatedAiActor } from "../server/auth-guard";
import { recordAiUsageLog } from "../server/usage-logger";
import {
  reconcileConversationContext,
  selectRelevantHistoryForModel,
} from "./context-manager";
import { decideNextCustomerDialogStep } from "./dialog-engine";
import { classifyCustomerIntentDeterministic } from "./intent-detector";
import {
  buildProviderDirectoryReply,
  buildServiceSearchReply,
  sanitizeDalilakRelativeLinks,
} from "./response-generator";
import {
  EMPTY_CUSTOMER_SLOTS,
  type ConversationContextState,
  type CustomerChatRequestInput,
  type CustomerChatResponse,
  type CustomerIntentType,
  type CustomerQuickOption,
  type CustomerSearchSlots,
} from "./schemas";
import {
  DALILAK_AI_TOOL_DEFINITIONS,
  DALILAK_CUSTOMER_TOOL_NAMES,
  executeCustomerAiTool,
  type AiToolTurnBudget,
  type CompareProvidersToolOutput,
  type DalilakCustomerToolName,
  type PlatformHelpOutput,
  type ProviderSummaryToolItem,
  type SearchServicesToolOutput,
} from "./tools";

const MAX_TOOL_ROUNDS = 2;
const VALID_TOOL_NAME_SET = new Set<string>(DALILAK_CUSTOMER_TOOL_NAMES);

export interface RunCustomerLlmAgentTurnParams {
  message: string;
  previousContext: ConversationContextState;
  history: CustomerChatRequestInput["history"];
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
  actor: AuthenticatedAiActor | null;
  actorScope: AiActorScope;
  toolBudget: AiToolTurnBudget;
}

function isDalilakCustomerToolName(
  name: string,
): name is DalilakCustomerToolName {
  return VALID_TOOL_NAME_SET.has(name);
}

function deduplicateTrailingUserMessage(
  history: CustomerChatRequestInput["history"],
  currentMessage: string,
): CustomerChatRequestInput["history"] {
  if (history.length === 0) return [];
  const last = history[history.length - 1];
  if (
    last &&
    last.role === "user" &&
    last.content.trim() === currentMessage.trim()
  ) {
    return history.slice(0, -1);
  }
  return history;
}

function safeParseToolArguments(rawArgs: string): Record<string, unknown> {
  const trimmed = rawArgs.trim();
  if (!trimmed) return {};
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function serializeToolOutputForModel(
  toolName: DalilakCustomerToolName,
  data: unknown,
): string {
  if (toolName === "search_services" && data && typeof data === "object") {
    const out = data as SearchServicesToolOutput;
    return JSON.stringify({
      matchStatus: out.recommendations.matchStatus,
      notice: out.recommendations.notice,
      exactCount: out.recommendations.exactCount,
      nearCount: out.recommendations.nearCount,
      itemsCount: out.recommendations.items.length,
      items: out.recommendations.items.slice(0, 6).map((item) => ({
        serviceId: item.serviceId,
        titleAr: item.titleAr,
        titleEn: item.titleEn,
        providerName: item.provider.displayName,
        providerSlug: item.provider.slug,
        isVerified: item.provider.isVerified,
        yearsOfExperience: item.provider.yearsOfExperience,
        priceAmount: item.priceAmount,
        currencyCode: item.currencyCode,
        pricingModel: item.pricingModel,
        pricingUnit: item.pricingUnit,
        deliveryType: item.deliveryType,
        city: item.city,
        area: item.area,
        averageRating: item.averageRating,
        reviewCount: item.reviewCount,
        matchTier: item.matchTier,
        differences: item.differences,
        matchReasons: item.matchReasons,
      })),
    });
  }

  if (toolName === "compare_providers" && data && typeof data === "object") {
    const out = data as CompareProvidersToolOutput;
    return JSON.stringify({
      focus: out.focus,
      matchStatus: out.matchStatus,
      notice: out.recommendations.notice,
      comparisonRows: out.comparisonRows,
    });
  }

  return JSON.stringify(data ?? null);
}

function mergeUsageMetrics(
  acc: AiUsageMetrics | null,
  next: AiUsageMetrics,
): AiUsageMetrics {
  if (!acc) return { ...next };
  return {
    promptTokens: acc.promptTokens + next.promptTokens,
    completionTokens: acc.completionTokens + next.completionTokens,
    totalTokens: acc.totalTokens + next.totalTokens,
    estimatedCostUsd: Number(
      (acc.estimatedCostUsd + next.estimatedCostUsd).toFixed(6),
    ),
    latencyMs: acc.latencyMs + next.latencyMs,
    model: next.model || acc.model,
    providerName: next.providerName || acc.providerName,
  };
}

function buildCompactCatalogSummary(
  categories: readonly CategoryWithSubcategories[],
): string {
  return JSON.stringify(
    categories
      .filter((c) => c.isActive)
      .map((c) => ({
        slug: c.slug,
        nameAr: c.nameAr,
        nameEn: c.nameEn,
        subcategories: c.subcategories
          .filter((s) => s.isActive)
          .map((s) => ({ slug: s.slug, nameAr: s.nameAr })),
      })),
  );
}

function buildQuickOptionsForClarification(params: {
  intent: CustomerIntentType;
  domain: string | null;
  locale: Locale;
}): CustomerQuickOption[] {
  if (params.intent !== "CLARIFICATION") return [];
  if (params.domain === "programming") {
    return params.locale === "ar"
      ? [
          {
            label: "أريد مساعدة برمجية مباشرة الآن",
            value: "عندي مشكلة في البرمجة أريد حلها الآن",
          },
          {
            label: "أريد مبرمجاً من منصة دليلك",
            value: "أريد مبرمجاً لتطوير موقع إلكتروني",
          },
        ]
      : [
          {
            label: "Direct coding help right now",
            value: "I need help solving a programming question right now",
          },
          {
            label: "Find a programmer on Dalilak",
            value: "I want to hire a web developer",
          },
        ];
  }
  return [];
}

/**
 * LLM-First Native Tool-Calling Customer Agent Orchestrator (v3.0.0).
 *
 * Architectural Guarantees:
 * 1. OpenRouter / configured LLM is ALWAYS the primary engine for understanding,
 *    Yemeni/Arabic/English fluency, reasoning, tool selection, and final answer synthesis.
 * 2. Real Dalilak marketplace data is accessed exclusively through the 7 validated,
 *    read-only backend tools in `DALILAK_AI_TOOL_DEFINITIONS` (zero raw SQL, zero PII leaks).
 * 3. Bounded tool loop (`MAX_TOOL_ROUNDS = 2`, server budget `MAX_TOTAL_TOOL_CALLS_PER_TURN = 4`).
 * 4. Strict anti-stale search isolation: recommendations and `searchId` are emitted ONLY
 *    when `search_services` or `compare_providers` actually executed during THIS turn.
 * 5. Fail-honestly: upstream LLM errors propagate cleanly via `AiServiceError` (logged in
 *    `ai_usage_logs`) instead of masking outages behind fake templates or leaking `AI_API_KEY`.
 */
export async function runCustomerLlmAgentTurn(
  params: RunCustomerLlmAgentTurnParams,
): Promise<CustomerChatResponse> {
  const {
    message,
    previousContext,
    history,
    categories,
    locale,
    actor,
    actorScope,
    toolBudget,
  } = params;

  const runtime = getAiRuntimeEnv();
  if (!runtime) {
    throw new AiServiceError({
      code: "AI_NOT_CONFIGURED",
      message: "AI provider is not configured on this server.",
    });
  }

  const capabilities = resolveAiProviderCapabilities({
    providerName: runtime.providerName,
    model: runtime.model,
  });

  // Non-blocking lightweight context & UI metadata analyzer (NEVER blocks LLM!)
  const detAnalysis = classifyCustomerIntentDeterministic({
    message,
    previousContext,
    locale,
  });

  const reconciled = reconcileConversationContext({
    previousContext,
    analysis: detAnalysis,
    message,
    categories,
    locale,
    action: "message",
  });

  const hadPreviousSearch = Boolean(
    previousContext.activeSearchId ||
      previousContext.activeMode === "service_discovery" ||
      previousContext.activeMode === "provider_discovery" ||
      previousContext.activeMode === "service_comparison",
  );

  const dialogDecision = reconciled.shouldRouteToServiceSearch
    ? decideNextCustomerDialogStep({
        slots: reconciled.nextContext.activeSlots,
        locale,
      })
    : null;

  const isServiceComparisonOrPrice =
    detAnalysis.intent === "SERVICE_COMPARISON" ||
    detAnalysis.comparisonFocus === "price";

  const needsSlotClarificationFirst = Boolean(
    reconciled.shouldRouteToServiceSearch &&
      detAnalysis.intent !== "PROVIDER_DISCOVERY" &&
      !isServiceComparisonOrPrice &&
      dialogDecision &&
      !dialogDecision.readyToSearch &&
      dialogDecision.nextQuestionSlot !== null &&
      dialogDecision.nextQuestionSlot !== "need",
  );

  const dedupedHistory = deduplicateTrailingUserMessage(history, message);
  const relevantHistory = selectRelevantHistoryForModel(
    dedupedHistory,
    reconciled.topicChanged,
    6,
  );

  const useContext =
    !reconciled.topicChanged &&
    (previousContext.activeMode !== "idle" || relevantHistory.length > 0);

  const activeSlotsForPrompt = reconciled.shouldRouteToServiceSearch
    ? reconciled.nextContext.activeSlots
    : previousContext.activeMode === "service_discovery" ||
        previousContext.activeMode === "service_comparison" ||
        previousContext.activeMode === "provider_discovery"
      ? previousContext.activeSlots
      : undefined;

  const contextSummary = useContext
    ? JSON.stringify({
        activeMode: previousContext.activeMode,
        activeTopic: previousContext.activeTopic,
        lastAskedSlot: previousContext.lastAskedSlot,
        conversationSummary: previousContext.conversationSummary,
        ...(activeSlotsForPrompt ? { activeSlots: activeSlotsForPrompt } : {}),
      })
    : null;

  const taskDirectiveParts = [
    `ACTIVE DALILAK CATEGORIES CATALOG (for valid categorySlug/subcategorySlug only):\n${buildCompactCatalogSummary(categories)}`,
  ];

  if (needsSlotClarificationFirst && dialogDecision?.nextQuestionSlot) {
    taskDirectiveParts.push(
      `PROGRESSIVE DISCOVERY STEP: The user wants a Dalilak service (${reconciled.nextContext.activeSlots.needSummary ?? detAnalysis.topic ?? message}) and is still missing '${dialogDecision.nextQuestionSlot}'. Do NOT call search_services yet — ask ONE warm, concise clarifying question in the user's language for '${dialogDecision.nextQuestionSlot}' only (never ask for city if deliveryType is remote).`,
    );
  } else if (
    reconciled.shouldRouteToServiceSearch &&
    (dialogDecision?.readyToSearch ||
      isServiceComparisonOrPrice ||
      detAnalysis.intent === "PROVIDER_DISCOVERY")
  ) {
    taskDirectiveParts.push(
      `SERVICE SEARCH READY: You have enough details to call the appropriate Dalilak backend tool now (${detAnalysis.intent === "SERVICE_COMPARISON" ? "compare_providers" : detAnalysis.intent === "PROVIDER_DISCOVERY" ? "search_providers" : "search_services"}) using locale "${locale}" and the user's criteria. Ground your reply strictly in the returned tool output.`,
    );
  }

  const loopMessages: AiChatMessage[] = buildDalilakAiRequestMessages({
    mode: "agent_orchestration",
    locale,
    userMessage: message,
    contextSummary,
    useContext,
    recentHistory: relevantHistory.map((h) => ({
      role: h.role,
      content: sanitizeAiUserInput(h.content, 600),
    })),
    taskDirective: taskDirectiveParts.join("\n\n"),
    capabilities,
  });

  const allowTools =
    capabilities.supportsToolCalling && !needsSlotClarificationFirst;

  let totalUsage: AiUsageMetrics | null = null;
  let toolRounds = 0;
  let rawFinalReply = "";

  let latestServiceSearch: SearchServicesToolOutput | null = null;
  let latestCompareOutput: CompareProvidersToolOutput | null = null;
  let latestProviderSearch: {
    totalCount: number;
    providers: ProviderSummaryToolItem[];
  } | null = null;
  let latestPlatformHelp: PlatformHelpOutput | null = null;
  let latestCategoriesCalled = false;

  try {
    for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
      const isFinalSynthesisRound = round === MAX_TOOL_ROUNDS;
      const completion = await callOpenAiCompatibleChat({
        feature: "customer_chat",
        messages: loopMessages,
        temperature: 0.35,
        maxTokens: 900,
        jsonMode: false,
        locale,
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
        tools: allowTools ? DALILAK_AI_TOOL_DEFINITIONS : undefined,
        toolChoice: allowTools
          ? isFinalSynthesisRound
            ? "none"
            : "auto"
          : undefined,
      });

      totalUsage = mergeUsageMetrics(totalUsage, completion.usage);
      const toolCalls = completion.toolCalls ?? [];

      if (!allowTools || toolCalls.length === 0 || isFinalSynthesisRound) {
        rawFinalReply = completion.content.trim();
        break;
      }

      toolRounds += 1;
      loopMessages.push({
        role: "assistant",
        content: completion.content || "",
        toolCalls,
      });

      for (const tc of toolCalls) {
        const fnName = tc.function.name;
        if (!isDalilakCustomerToolName(fnName)) {
          loopMessages.push({
            role: "tool",
            name: fnName,
            toolCallId: tc.id,
            content: JSON.stringify({
              ok: false,
              error: `Unknown tool '${fnName}'.`,
            }),
          });
          continue;
        }

        const parsedArgs = safeParseToolArguments(tc.function.arguments);
        // Ensure locale defaults cleanly to user's active locale when model omits it
        if (
          (fnName === "search_services" ||
            fnName === "compare_providers" ||
            fnName === "get_categories" ||
            fnName === "get_platform_help") &&
          parsedArgs.locale !== "ar" &&
          parsedArgs.locale !== "en"
        ) {
          parsedArgs.locale = locale;
        }

        // Preserve already-collected multi-turn slots when continuing the SAME service search
        // (never leaks on topic change because `reconciled.topicChanged` is strictly checked!)
        if (
          (fnName === "search_services" || fnName === "compare_providers") &&
          !("slots" in parsedArgs) &&
          !reconciled.topicChanged &&
          reconciled.shouldRouteToServiceSearch
        ) {
          const active = reconciled.nextContext.activeSlots;
          if (parsedArgs.deliveryType == null && active.deliveryType) {
            parsedArgs.deliveryType = active.deliveryType;
          }
          if (
            parsedArgs.city == null &&
            parsedArgs.deliveryType !== "remote" &&
            active.city
          ) {
            parsedArgs.city = active.city;
          }
          if (parsedArgs.categorySlug == null && active.categorySlug) {
            parsedArgs.categorySlug = active.categorySlug;
          }
          if (parsedArgs.subcategorySlug == null && active.subcategorySlug) {
            parsedArgs.subcategorySlug = active.subcategorySlug;
          }
          if (parsedArgs.maxBudget == null && active.maxBudget !== null) {
            parsedArgs.maxBudget = active.maxBudget;
          }
          if (parsedArgs.currencyCode == null && active.currencyCode) {
            parsedArgs.currencyCode = active.currencyCode;
          }
        }

        const toolRes = await executeCustomerAiTool({
          toolName: fnName,
          rawInput: parsedArgs,
          actorScope,
          budget: toolBudget,
        });

        if (toolRes.ok && toolRes.data !== null) {
          if (fnName === "search_services") {
            latestServiceSearch = toolRes.data as SearchServicesToolOutput;
          } else if (fnName === "compare_providers") {
            latestCompareOutput = toolRes.data as CompareProvidersToolOutput;
          } else if (fnName === "search_providers") {
            latestProviderSearch = toolRes.data as {
              totalCount: number;
              providers: ProviderSummaryToolItem[];
            };
          } else if (fnName === "get_platform_help") {
            latestPlatformHelp = toolRes.data as PlatformHelpOutput;
          } else if (fnName === "get_categories") {
            latestCategoriesCalled = true;
          }

          const serialized = serializeToolOutputForModel(fnName, toolRes.data);
          loopMessages.push({
            role: "tool",
            name: fnName,
            toolCallId: tc.id,
            content: wrapUntrustedUserContent(
              `tool_result_${fnName}`,
              serialized.slice(0, 6000),
            ),
          });
        } else {
          loopMessages.push({
            role: "tool",
            name: fnName,
            toolCallId: tc.id,
            content: JSON.stringify({
              ok: false,
              error: toolRes.error ?? {
                code: "TOOL_EXECUTION_FAILED",
                message: "Tool execution failed.",
              },
            }),
          });
        }
      }
    }

    // Safety net: if the user unambiguously gave complete service-search criteria
    // yet the LLM answered without calling a marketplace tool (rare fluke or non-tool model),
    // invoke the validated DB tool and synthesize a grounded LLM reply so we NEVER hallucinate!
    const shouldInvokeToolSafetyNet =
      !needsSlotClarificationFirst &&
      reconciled.shouldRouteToServiceSearch &&
      !latestServiceSearch &&
      !latestCompareOutput &&
      !latestProviderSearch &&
      detAnalysis.confidence >= 0.85 &&
      !detAnalysis.needsClarification &&
      Boolean(
        dialogDecision?.readyToSearch ||
          isServiceComparisonOrPrice ||
          detAnalysis.intent === "PROVIDER_DISCOVERY",
      );

    if (shouldInvokeToolSafetyNet) {
      const safetyToolName: DalilakCustomerToolName =
        detAnalysis.intent === "PROVIDER_DISCOVERY"
          ? "search_providers"
          : detAnalysis.intent === "SERVICE_COMPARISON"
            ? "compare_providers"
            : "search_services";

      const safetyInput =
        safetyToolName === "search_providers"
          ? {
              query:
                reconciled.nextContext.activeSlots.subjectOrSpecialty ??
                reconciled.nextContext.activeSlots.needSummary ??
                reconciled.nextContext.activeSlots.keywords[0] ??
                "",
              city: reconciled.nextContext.activeSlots.city,
              verifiedOnly: /(موثق|موثقين|verified)/i.test(message),
              limit: 6,
            }
          : safetyToolName === "compare_providers"
            ? {
                slots: reconciled.nextContext.activeSlots,
                focus: detAnalysis.comparisonFocus ?? "overall",
                locale,
                limit: 6,
              }
            : {
                slots: reconciled.nextContext.activeSlots,
                locale,
                limit: 8,
              };

      const safetyRes = await executeCustomerAiTool({
        toolName: safetyToolName,
        rawInput: safetyInput,
        actorScope,
        budget: toolBudget,
      });

      if (safetyRes.ok && safetyRes.data !== null) {
        if (safetyToolName === "search_services") {
          latestServiceSearch = safetyRes.data as SearchServicesToolOutput;
        } else if (safetyToolName === "compare_providers") {
          latestCompareOutput = safetyRes.data as CompareProvidersToolOutput;
        } else if (safetyToolName === "search_providers") {
          latestProviderSearch = safetyRes.data as {
            totalCount: number;
            providers: ProviderSummaryToolItem[];
          };
        }

        const groundedMessages = buildDalilakAiRequestMessages({
          mode: "tool_grounded_response",
          locale,
          userMessage: message,
          contextSummary,
          useContext,
          recentHistory: relevantHistory.map((h) => ({
            role: h.role,
            content: sanitizeAiUserInput(h.content, 600),
          })),
          toolOutputs: [
            {
              toolCallId: `tool_${safetyToolName}_grounded`,
              toolName: safetyToolName,
              output: JSON.parse(
                serializeToolOutputForModel(safetyToolName, safetyRes.data),
              ) as unknown,
            },
          ],
          capabilities,
        });

        const synthesis = await callOpenAiCompatibleChat({
          feature: "customer_chat",
          messages: groundedMessages,
          temperature: 0.3,
          maxTokens: 700,
          jsonMode: false,
          locale,
          instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
        });

        totalUsage = mergeUsageMetrics(totalUsage, synthesis.usage);
        if (synthesis.content.trim()) {
          rawFinalReply = synthesis.content.trim();
        }
      }
    }
  } catch (err) {
    const errorCode =
      err instanceof AiServiceError ? err.code : "AI_UPSTREAM_ERROR";
    await recordAiUsageLog({
      userId: actor?.userId ?? null,
      actorScope,
      feature: "customer_chat",
      status: errorCode === "AI_TIMEOUT" ? "timeout" : "error",
      locale,
      usage:
        (err instanceof AiServiceError ? err.usage : undefined) ??
        totalUsage ??
        undefined,
      metadata: {
        stage: "agent_orchestration",
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
        errorCode,
        toolsUsed: toolBudget.executedTools.join(",") || null,
        toolRounds,
      },
    });

    if (err instanceof AiServiceError) {
      throw err;
    }
    throw new AiServiceError({
      code: "AI_UPSTREAM_ERROR",
      message: "LLM agent orchestration failed.",
    });
  }

  // Fallback text formatter ONLY if model returned empty text after a valid tool output
  if (!rawFinalReply) {
    if (latestCompareOutput) {
      rawFinalReply = buildServiceSearchReply({
        recommendations: latestCompareOutput.recommendations,
        intent: "SERVICE_COMPARISON",
        comparisonFocus: latestCompareOutput.focus,
        locale,
      });
    } else if (latestServiceSearch) {
      rawFinalReply = buildServiceSearchReply({
        recommendations: latestServiceSearch.recommendations,
        intent: detAnalysis.intent,
        comparisonFocus: detAnalysis.comparisonFocus,
        locale,
      });
    } else if (latestProviderSearch) {
      rawFinalReply = buildProviderDirectoryReply({
        providers: latestProviderSearch.providers,
        locale,
      });
    } else if (latestPlatformHelp) {
      rawFinalReply = latestPlatformHelp.answer;
    } else {
      throw new AiServiceError({
        code: "AI_UPSTREAM_ERROR",
        message: "AI provider returned an empty response.",
      });
    }
  }

  const finalReply = sanitizeDalilakRelativeLinks(rawFinalReply);

  // Case 1: Real service search or comparison executed during THIS turn
  const activeSearchOutput = latestCompareOutput ?? latestServiceSearch;
  if (activeSearchOutput) {
    const isComparison = Boolean(latestCompareOutput);
    const resolvedIntent: CustomerIntentType = isComparison
      ? "SERVICE_COMPARISON"
      : !reconciled.topicChanged &&
          (previousContext.activeMode === "service_discovery" ||
            previousContext.activeMode === "service_comparison") &&
          detAnalysis.intent === "FOLLOW_UP"
        ? "FOLLOW_UP"
        : "SERVICE_DISCOVERY";

    const resolvedSlots: CustomerSearchSlots =
      activeSearchOutput.slotsUsed ?? reconciled.nextContext.activeSlots;

    const finalContext: ConversationContextState = {
      ...reconciled.nextContext,
      activeMode: isComparison ? "service_comparison" : "service_discovery",
      activeIntent: resolvedIntent,
      activeTopic:
        resolvedSlots.needSummary ??
        resolvedSlots.subjectOrSpecialty ??
        reconciled.nextContext.activeTopic ??
        message.slice(0, 140),
      activeSearchId: activeSearchOutput.searchId,
      activeSearchFingerprint: activeSearchOutput.criteriaFingerprint,
      activeSlots: resolvedSlots,
      lastAskedSlot: null,
    };

    if (totalUsage) {
      await recordAiUsageLog({
        userId: actor?.userId ?? null,
        actorScope,
        feature: "customer_chat",
        status: "success",
        locale,
        usage: totalUsage,
        metadata: {
          stage: "agent_orchestration",
          intent: resolvedIntent,
          instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
          toolsUsed: toolBudget.executedTools.join(",") || null,
          toolRounds,
        },
      });
    }

    return {
      conversationId: null,
      sessionId: finalContext.sessionId,
      intent: resolvedIntent,
      topicChanged: reconciled.topicChanged || !hadPreviousSearch,
      activeTopic: finalContext.activeTopic,
      reply: finalReply,
      slots: resolvedSlots,
      context: finalContext,
      nextQuestionSlot: null,
      quickOptions: [],
      readyToSearch: true,
      searchId: activeSearchOutput.searchId,
      searchCriteriaUsed: activeSearchOutput.criteriaUsed,
      clearPreviousResults: true,
      recommendations: activeSearchOutput.recommendations,
      source: "ai",
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      toolsUsed: [...toolBudget.executedTools],
    };
  }

  // Case 2: Provider directory lookup executed during THIS turn
  if (latestProviderSearch) {
    const finalContext: ConversationContextState = {
      ...reconciled.nextContext,
      activeMode: "provider_discovery",
      activeIntent: "PROVIDER_DISCOVERY",
      activeSearchId: null,
      activeSearchFingerprint: null,
      lastAskedSlot: null,
    };

    if (totalUsage) {
      await recordAiUsageLog({
        userId: actor?.userId ?? null,
        actorScope,
        feature: "customer_chat",
        status: "success",
        locale,
        usage: totalUsage,
        metadata: {
          stage: "agent_orchestration",
          intent: "PROVIDER_DISCOVERY",
          instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
          toolsUsed: toolBudget.executedTools.join(",") || null,
          toolRounds,
        },
      });
    }

    return {
      conversationId: null,
      sessionId: finalContext.sessionId,
      intent: "PROVIDER_DISCOVERY",
      topicChanged: reconciled.topicChanged,
      activeTopic: finalContext.activeTopic,
      reply: finalReply,
      slots: finalContext.activeSlots,
      context: finalContext,
      nextQuestionSlot: null,
      quickOptions: [],
      readyToSearch: false,
      searchId: null,
      searchCriteriaUsed: null,
      clearPreviousResults: hadPreviousSearch || reconciled.clearPreviousResults,
      recommendations: null,
      source: "ai",
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      toolsUsed: [...toolBudget.executedTools],
    };
  }

  // Case 3: Platform support tool executed (`get_platform_help` or `get_categories`)
  if (latestPlatformHelp || latestCategoriesCalled) {
    const finalContext: ConversationContextState = {
      ...reconciled.nextContext,
      activeMode: "platform_support",
      activeIntent: "PLATFORM_SUPPORT",
      activeSlots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
      activeSearchId: null,
      activeSearchFingerprint: null,
      lastAskedSlot: null,
    };

    if (totalUsage) {
      await recordAiUsageLog({
        userId: actor?.userId ?? null,
        actorScope,
        feature: "customer_chat",
        status: "success",
        locale,
        usage: totalUsage,
        metadata: {
          stage: "agent_orchestration",
          intent: "PLATFORM_SUPPORT",
          instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
          toolsUsed: toolBudget.executedTools.join(",") || null,
          toolRounds,
        },
      });
    }

    return {
      conversationId: null,
      sessionId: finalContext.sessionId,
      intent: "PLATFORM_SUPPORT",
      topicChanged: reconciled.topicChanged || hadPreviousSearch,
      activeTopic: finalContext.activeTopic,
      reply: finalReply,
      slots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
      context: finalContext,
      nextQuestionSlot: null,
      quickOptions: [],
      readyToSearch: false,
      searchId: null,
      searchCriteriaUsed: null,
      clearPreviousResults: hadPreviousSearch || reconciled.clearPreviousResults,
      recommendations: null,
      source: "ai",
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      toolsUsed: [...toolBudget.executedTools],
    };
  }

  // Case 4A: Progressive service-discovery clarifying step (LLM reply + clickable slot chips)
  if (needsSlotClarificationFirst && dialogDecision) {
    const finalContext: ConversationContextState = {
      ...reconciled.nextContext,
      lastAskedSlot: dialogDecision.nextQuestionSlot,
    };

    if (totalUsage) {
      await recordAiUsageLog({
        userId: actor?.userId ?? null,
        actorScope,
        feature: "customer_chat",
        status: "success",
        locale,
        usage: totalUsage,
        metadata: {
          stage: "agent_orchestration",
          intent: detAnalysis.intent,
          instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
          toolsUsed: toolBudget.executedTools.join(",") || null,
          toolRounds,
        },
      });
    }

    return {
      conversationId: null,
      sessionId: finalContext.sessionId,
      intent: detAnalysis.intent,
      topicChanged: reconciled.topicChanged,
      activeTopic: finalContext.activeTopic,
      reply: finalReply,
      slots: finalContext.activeSlots,
      context: finalContext,
      nextQuestionSlot: dialogDecision.nextQuestionSlot,
      quickOptions: dialogDecision.quickOptions,
      readyToSearch: false,
      searchId: null,
      searchCriteriaUsed: null,
      clearPreviousResults: reconciled.clearPreviousResults,
      recommendations: null,
      source: "ai",
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      toolsUsed: [...toolBudget.executedTools],
    };
  }

  // Case 4B: Direct LLM conversation / problem solving / clarification / general Q&A
  const nonServiceIntent: CustomerIntentType = reconciled.shouldRouteToServiceSearch
    ? "CLARIFICATION"
    : detAnalysis.intent;

  const finalContext: ConversationContextState = {
    ...reconciled.nextContext,
    activeMode:
      nonServiceIntent === "PROBLEM_SOLVING"
        ? "problem_solving"
        : nonServiceIntent === "PLATFORM_SUPPORT"
          ? "platform_support"
          : nonServiceIntent === "CLARIFICATION" || nonServiceIntent === "NEW_TOPIC"
            ? "idle"
            : "general",
    activeIntent: nonServiceIntent,
    activeSlots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
    activeSearchId: null,
    activeSearchFingerprint: null,
    lastAskedSlot: null,
  };

  if (totalUsage) {
    await recordAiUsageLog({
      userId: actor?.userId ?? null,
      actorScope,
      feature: "customer_chat",
      status: "success",
      locale,
      usage: totalUsage,
      metadata: {
        stage: "agent_orchestration",
        intent: nonServiceIntent,
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
        toolsUsed: toolBudget.executedTools.join(",") || null,
        toolRounds,
      },
    });
  }

  return {
    conversationId: null,
    sessionId: finalContext.sessionId,
    intent: nonServiceIntent,
    topicChanged: reconciled.topicChanged,
    activeTopic: finalContext.activeTopic,
    reply: finalReply,
    slots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
    context: finalContext,
    nextQuestionSlot: null,
    quickOptions: buildQuickOptionsForClarification({
      intent: nonServiceIntent,
      domain: detAnalysis.domain,
      locale,
    }),
    readyToSearch: false,
    searchId: null,
    searchCriteriaUsed: null,
    clearPreviousResults: hadPreviousSearch || reconciled.clearPreviousResults,
    recommendations: null,
    source: "ai",
    instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
    toolsUsed: [...toolBudget.executedTools],
  };
}
