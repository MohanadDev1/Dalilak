import "server-only";

import crypto from "node:crypto";
import { z } from "zod";

import type { CategoryWithSubcategories } from "@/features/categories/types";
import {
  AI_JSON_OUTPUT_SECURITY_RULE,
  AiServiceError,
  buildDalilakAiRequestMessages,
  callOpenAiCompatibleChat,
  callStructuredAi,
  DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
  resolveAiProviderCapabilities,
  sanitizeAiUserInput,
  streamOpenAiCompatibleChat,
  wrapUntrustedUserContent,
  type AiActorScope,
  type AiChatMessage,
  type AiTurnDiagnostics,
  type AiUsageMetrics,
} from "@/lib/ai";
import { getAiRuntimeEnv } from "@/lib/env";
import type { Locale } from "@/types";
import type { AuthenticatedAiActor } from "../server/auth-guard";
import { recordAiUsageLog } from "../server/usage-logger";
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
  type LastShownResultSummary,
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

const MAX_TOOL_ROUNDS = 3;
const CUSTOMER_CHAT_MAX_TOKENS = 520;
const CUSTOMER_CHAT_FREE_MODEL_MAX_TOKENS = 1600;
const CUSTOMER_CHAT_HISTORY_TURNS = 6;
const CUSTOMER_CHAT_HISTORY_CHARS = 450;
const CUSTOMER_CHAT_TOOL_RESULT_CHARS = 2600;
const VALID_TOOL_NAME_SET = new Set<string>(DALILAK_CUSTOMER_TOOL_NAMES);

export interface CustomerTurnProgressEvent {
  phase: "thinking" | "searching";
  toolName?: DalilakCustomerToolName;
}

export interface RunCustomerLlmAgentTurnParams {
  message: string;
  previousContext: ConversationContextState;
  history: CustomerChatRequestInput["history"];
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
  actor: AuthenticatedAiActor | null;
  actorScope: AiActorScope;
  toolBudget: AiToolTurnBudget;
  signal?: AbortSignal;
  onProgress?: (event: CustomerTurnProgressEvent) => void;
  onTokenDelta?: (delta: string) => void;
}

const structuredFallbackToolSelectionSchema = z.object({
  needsTool: z.preprocess((v) => v === true, z.boolean()),
  toolName: z
    .preprocess(
      (v) =>
        typeof v === "string" && VALID_TOOL_NAME_SET.has(v.trim())
          ? v.trim()
          : null,
      z.enum(DALILAK_CUSTOMER_TOOL_NAMES).nullable(),
    )
    .default(null),
  arguments: z
    .preprocess(
      (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}),
      z.record(z.unknown()),
    )
    .default({}),
});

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

function summarizeRecommendedItems(
  output: SearchServicesToolOutput | CompareProvidersToolOutput,
  locale: Locale,
): LastShownResultSummary[] {
  return output.recommendations.items.slice(0, 6).map((item) => ({
    serviceId: item.serviceId,
    serviceTitle:
      locale === "ar" ? item.titleAr : item.titleEn || item.titleAr,
    providerName: item.provider.displayName,
    providerSlug: item.provider.slug,
    priceAmount: item.priceAmount,
    currencyCode: item.currencyCode,
    pricingModel: item.pricingModel,
    pricingUnit: item.pricingUnit,
    deliveryType: item.deliveryType,
    city: item.city,
    averageRating: item.averageRating,
    reviewCount: item.reviewCount,
    isVerified: item.provider.isVerified,
    yearsOfExperience: item.provider.yearsOfExperience,
  }));
}

function serializeToolOutputForModel(
  toolName: DalilakCustomerToolName,
  data: unknown,
  locale: Locale,
): string {
  if (toolName === "search_services" && data && typeof data === "object") {
    const out = data as SearchServicesToolOutput;
    return JSON.stringify({
      matchStatus: out.recommendations.matchStatus,
      notice: out.recommendations.notice,
      exactCount: out.recommendations.exactCount,
      nearCount: out.recommendations.nearCount,
      itemsCount: out.recommendations.items.length,
      items: out.recommendations.items.slice(0, 5).map((item) => ({
        serviceId: item.serviceId,
        serviceUrl: `/${locale}/services/${item.serviceId}`,
        providerUrl: `/${locale}/providers/${item.provider.slug}`,
        title: locale === "ar" ? item.titleAr : item.titleEn || item.titleAr,
        providerName: item.provider.displayName,
        providerSlug: item.provider.slug,
        ...(item.provider.primarySpecialization
          ? { specialty: item.provider.primarySpecialization }
          : {}),
        isVerified: item.provider.isVerified,
        isAvailable: item.provider.isAvailable,
        yearsOfExperience: item.provider.yearsOfExperience,
        priceAmount: item.priceAmount,
        currencyCode: item.currencyCode,
        pricingModel: item.pricingModel,
        ...(item.pricingUnit ? { pricingUnit: item.pricingUnit } : {}),
        deliveryType: item.deliveryType,
        ...(item.city ? { city: item.city } : {}),
        averageRating: item.averageRating,
        reviewCount: item.reviewCount,
        matchTier: item.matchTier,
        ...(item.differences.length > 0 ? { differences: item.differences } : {}),
      })),
    });
  }

  if (toolName === "compare_providers" && data && typeof data === "object") {
    const out = data as CompareProvidersToolOutput;
    return JSON.stringify({
      focus: out.focus,
      matchStatus: out.matchStatus,
      notice: out.recommendations.notice,
      comparisonRows: out.comparisonRows.slice(0, 5),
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
  locale: Locale,
): string {
  return categories
    .filter((c) => c.isActive)
    .map((c) => {
      const catLabel = locale === "ar" ? c.nameAr : c.nameEn;
      const subs = c.subcategories
        .filter((s) => s.isActive)
        .map((s) => s.slug)
        .join(",");
      return subs ? `${c.slug}(${catLabel}):${subs}` : `${c.slug}(${catLabel})`;
    })
    .join(" | ");
}

function buildQuickOptionsForClarification(params: {
  intent: CustomerIntentType;
  message: string;
  reply: string;
  locale: Locale;
}): CustomerQuickOption[] {
  if (params.intent !== "CLARIFICATION") return [];
  const combined = `${params.message} ${params.reply}`;
  if (/(برمج|مبرمج|كود|programming|developer|code)/i.test(combined)) {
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
            value: "Find me a software developer",
          },
        ];
  }
  return [];
}

/**
 * Post-LLM non-intrusive telemetry classifier used ONLY when zero marketplace tools
 * were invoked in the current turn. Never gates, alters, or overrides the LLM reply!
 */
function inferPostLlmNonToolIntent(params: {
  userMessage: string;
  assistantReply: string;
  previousContext: ConversationContextState;
}): {
  intent: CustomerIntentType;
  referencesDisplayedResults: boolean;
} {
  const { userMessage, assistantReply, previousContext } = params;
  const lastSummaries = previousContext.lastResultSummaries ?? [];

  // Check whether the LLM's answer is directly discussing the already-displayed marketplace results
  const explicitTopicReset =
    /(غير\s+الموضوع|اترك\s+هذا\s+الموضوع|موضوع\s+جديد|انس\s+الطلب|change\s+topic|new\s+topic|forget\s+that)/i.test(
      userMessage,
    );

  if (!explicitTopicReset && lastSummaries.length > 0) {
    const replyLower = assistantReply.toLowerCase();
    const mentionsDisplayedProviderOrService = lastSummaries.some(
      (item) =>
        replyLower.includes(item.providerName.toLowerCase()) ||
        replyLower.includes(item.providerSlug.toLowerCase()) ||
        replyLower.includes(item.serviceTitle.slice(0, 18).toLowerCase()),
    );
    if (mentionsDisplayedProviderOrService) {
      return {
        intent: "FOLLOW_UP",
        referencesDisplayedResults: true,
      };
    }
  }

  // Ambiguous direct-help vs hire-on-Dalilak clarification generated by the LLM itself
  const hasQuestionMark = /[?؟]/.test(assistantReply);
  const asksHelpVsMarketplace =
    hasQuestionMark &&
    /(دليلك|dalilak|مقدم\s*خدم|مبرمج\s*محترف)/i.test(assistantReply) &&
    /(أم|او|أو|\bor\b)/i.test(assistantReply);
  if (asksHelpVsMarketplace) {
    return {
      intent: "CLARIFICATION",
      referencesDisplayedResults: false,
    };
  }

  // Technical troubleshooting / problem-solving conversation
  if (
    /(مشكلة|مشكله|خطأ|خطا|بطء|بطيء|تعطل|لا\s*يعمل|إصلاح|اصلاح|أصلح|اصلح|bug|error|issue|slow|fix|troubleshoot|debug)/i.test(
      userMessage,
    )
  ) {
    return {
      intent: "PROBLEM_SOLVING",
      referencesDisplayedResults: false,
    };
  }

  return {
    intent: "GENERAL_QUESTION",
    referencesDisplayedResults: false,
  };
}

function buildDiagnostics(params: {
  requestId: string;
  usage: AiUsageMetrics;
  turnStartedAt: number;
  toolsInvoked: readonly string[];
  toolStatus: AiTurnDiagnostics["toolStatus"];
  candidatesCount: number;
  llmStatus?: AiTurnDiagnostics["llmStatus"];
  failureCategory?: string | null;
}): AiTurnDiagnostics {
  const {
    requestId,
    usage,
    turnStartedAt,
    toolsInvoked,
    toolStatus,
    candidatesCount,
  } = params;
  return {
    requestId,
    model: usage.model,
    providerName: usage.providerName,
    responseSource:
      usage.providerName === "openrouter"
        ? "openrouter_llm"
        : "openai_compatible_llm",
    llmStatus: params.llmStatus ?? "success",
    latencyMs: Math.max(1, Date.now() - turnStartedAt),
    toolsInvoked: [...toolsInvoked],
    toolStatus,
    candidatesCount,
    promptTokens: usage.promptTokens,
    completionTokens: usage.completionTokens,
    totalTokens: usage.totalTokens,
    estimatedCostUsd: usage.estimatedCostUsd,
    failureCategory: params.failureCategory ?? null,
  };
}

/**
 * Genuine LLM-First Customer Agent Orchestrator (v4.0.0).
 *
 * Architecture:
 *   User Message -> Auth & Security Validation -> Multi-Turn Conversation Context
 *   -> OpenRouter LLM -> Optional Authorized Read-Only Tool Calls -> Real DB Results
 *   -> Grounded LLM Final Response -> Safe UI Rendering & Diagnostics.
 *
 * Strictly zero pre-LLM regex gatekeepers, zero forced clarification loops,
 * zero history wiping, and zero technical-error-to-empty-results masking.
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
    signal,
    onProgress,
    onTokenDelta,
  } = params;

  const requestId = crypto.randomUUID();
  const turnStartedAt = Date.now();

  const runtime = getAiRuntimeEnv();
  if (!runtime) {
    throw new AiServiceError({
      code: "AI_NOT_CONFIGURED",
      message: "AI provider is not configured on this server.",
    });
  }

  const isFreeModel =
    runtime.model.trim().toLowerCase() === "openrouter/free" ||
    runtime.model.trim().toLowerCase().endsWith(":free");
  const effectiveMaxTokens = isFreeModel
    ? CUSTOMER_CHAT_FREE_MODEL_MAX_TOKENS
    : CUSTOMER_CHAT_MAX_TOKENS;

  const capabilities = resolveAiProviderCapabilities({
    providerName: runtime.providerName,
    model: runtime.model,
  });

  onProgress?.({ phase: "thinking" });

  const hadPreviousSearch = Boolean(
    previousContext.activeSearchId ||
      (previousContext.lastResultSummaries &&
        previousContext.lastResultSummaries.length > 0) ||
      previousContext.activeMode === "service_discovery" ||
      previousContext.activeMode === "provider_discovery" ||
      previousContext.activeMode === "service_comparison",
  );

  // Preserve bounded multi-turn conversation history so prompts stay within API credit/cost ceilings
  const dedupedHistory = deduplicateTrailingUserMessage(history, message);
  const recentTurns = dedupedHistory
    .slice(-CUSTOMER_CHAT_HISTORY_TURNS)
    .map((h) => ({
      role: h.role,
      content: sanitizeAiUserInput(h.content, CUSTOMER_CHAT_HISTORY_CHARS),
    }));

  const hasPriorSearchContext = Boolean(
    previousContext.activeSlots.needSummary ||
      previousContext.activeSlots.categorySlug ||
      previousContext.activeSlots.subjectOrSpecialty ||
      (previousContext.lastResultSummaries &&
        previousContext.lastResultSummaries.length > 0),
  );

  const contextPayload: Record<string, unknown> = {
    activeMode: previousContext.activeMode,
  };
  if (previousContext.activeTopic) {
    contextPayload.activeTopic = previousContext.activeTopic.slice(0, 100);
  }
  if (hasPriorSearchContext) {
    const compactSlots: Record<string, unknown> = {};
    if (previousContext.activeSlots.needSummary) {
      compactSlots.needSummary = previousContext.activeSlots.needSummary;
    }
    if (previousContext.activeSlots.categorySlug) {
      compactSlots.categorySlug = previousContext.activeSlots.categorySlug;
    }
    if (previousContext.activeSlots.subcategorySlug) {
      compactSlots.subcategorySlug = previousContext.activeSlots.subcategorySlug;
    }
    if (previousContext.activeSlots.subjectOrSpecialty) {
      compactSlots.subjectOrSpecialty =
        previousContext.activeSlots.subjectOrSpecialty;
    }
    if (previousContext.activeSlots.deliveryType) {
      compactSlots.deliveryType = previousContext.activeSlots.deliveryType;
    }
    if (previousContext.activeSlots.city) {
      compactSlots.city = previousContext.activeSlots.city;
    }
    if (previousContext.activeSlots.maxBudget !== null) {
      compactSlots.maxBudget = previousContext.activeSlots.maxBudget;
      compactSlots.currencyCode = previousContext.activeSlots.currencyCode;
    }
    if (Object.keys(compactSlots).length > 0) {
      contextPayload.previousSearchSlots = compactSlots;
    }
  }
  if (
    previousContext.lastResultSummaries &&
    previousContext.lastResultSummaries.length > 0
  ) {
    contextPayload.lastDisplayedCandidates = previousContext.lastResultSummaries
      .slice(0, 4)
      .map((item) => ({
        serviceId: item.serviceId,
        title: item.serviceTitle.slice(0, 80),
        provider: item.providerName,
        slug: item.providerSlug,
        ...(item.priceAmount !== null
          ? { price: item.priceAmount, cur: item.currencyCode }
          : {}),
        ...(item.city ? { city: item.city } : {}),
        ...(item.averageRating !== null
          ? { rating: item.averageRating, reviews: item.reviewCount }
          : {}),
        verified: item.isVerified,
      }));
  }

  const useContext =
    recentTurns.length > 0 ||
    previousContext.activeMode !== "idle" ||
    hasPriorSearchContext;

  const contextSummary = useContext ? JSON.stringify(contextPayload) : null;

  const taskDirective = [
    `CATALOG SLUGS: ${buildCompactCatalogSummary(categories, locale)}`,
    `LINKS: Use relative paths starting with "/${locale}/services/<id>" or "/${locale}/providers/<slug>".`,
  ].join("\n");

  const loopMessages: AiChatMessage[] = buildDalilakAiRequestMessages({
    mode: "agent_orchestration",
    locale,
    userMessage: message,
    contextSummary,
    useContext,
    recentHistory: recentTurns,
    taskDirective,
    capabilities,
  });

  let totalUsage: AiUsageMetrics | null = null;
  let toolRounds = 0;
  let rawFinalReply = "";
  let nativeToolsUnavailable = !capabilities.supportsToolCalling;

  const turnState: {
    latestServiceSearch: SearchServicesToolOutput | null;
    latestCompareOutput: CompareProvidersToolOutput | null;
    latestProviderSearch: {
      totalCount: number;
      providers: ProviderSummaryToolItem[];
    } | null;
    latestPlatformHelp: PlatformHelpOutput | null;
    latestCategoriesCalled: boolean;
  } = {
    latestServiceSearch: null,
    latestCompareOutput: null,
    latestProviderSearch: null,
    latestPlatformHelp: null,
    latestCategoriesCalled: false,
  };

  const executeValidatedToolCall = async (
    fnName: DalilakCustomerToolName,
    rawArgsObj: Record<string, unknown>,
  ) => {
    onProgress?.({ phase: "searching", toolName: fnName });

    const parsedArgs: Record<string, unknown> = { ...rawArgsObj };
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

    const toolRes = await executeCustomerAiTool({
      toolName: fnName,
      rawInput: parsedArgs,
      actorScope,
      budget: toolBudget,
    });

    if (!toolRes.ok) {
      const errCode = toolRes.error?.code;
      // Never convert database or backend execution failures into false "no results"!
      if (
        errCode === "TOOL_DATABASE_ERROR" ||
        errCode === "TOOL_EXECUTION_FAILED"
      ) {
        throw new AiServiceError({
          code:
            errCode === "TOOL_DATABASE_ERROR"
              ? "AI_DATABASE_ERROR"
              : "AI_TOOL_EXECUTION_ERROR",
          message:
            toolRes.error?.message ||
            `Backend marketplace tool '${fnName}' failed.`,
          usage: totalUsage ?? undefined,
        });
      }
      if (errCode === "TOOL_UNAUTHORIZED") {
        throw new AiServiceError({
          code: "AI_FORBIDDEN",
          message:
            toolRes.error?.message ||
            `Unauthorized access to tool '${fnName}'.`,
          usage: totalUsage ?? undefined,
        });
      }
      return toolRes;
    }

    if (toolRes.data !== null) {
      if (fnName === "search_services") {
        turnState.latestServiceSearch =
          toolRes.data as SearchServicesToolOutput;
      } else if (fnName === "compare_providers") {
        turnState.latestCompareOutput =
          toolRes.data as CompareProvidersToolOutput;
      } else if (fnName === "search_providers") {
        turnState.latestProviderSearch = toolRes.data as {
          totalCount: number;
          providers: ProviderSummaryToolItem[];
        };
      } else if (fnName === "get_platform_help") {
        turnState.latestPlatformHelp = toolRes.data as PlatformHelpOutput;
      } else if (fnName === "get_categories") {
        turnState.latestCategoriesCalled = true;
      }
    }

    return toolRes;
  };

  try {
    if (!nativeToolsUnavailable) {
      for (let round = 0; round <= MAX_TOOL_ROUNDS; round += 1) {
        const isFinalSynthesisRound = round === MAX_TOOL_ROUNDS;
        const completionOpts = {
          feature: "customer_chat" as const,
          messages: loopMessages,
          temperature: 0.35,
          maxTokens: effectiveMaxTokens,
          jsonMode: false,
          locale,
          instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
          tools: DALILAK_AI_TOOL_DEFINITIONS,
          toolChoice: isFinalSynthesisRound
            ? ("none" as const)
            : ("auto" as const),
          signal,
        };
        const completion = onTokenDelta
          ? await streamOpenAiCompatibleChat({
              ...completionOpts,
              onTextDelta: onTokenDelta,
            })
          : await callOpenAiCompatibleChat(completionOpts);

        totalUsage = mergeUsageMetrics(totalUsage, completion.usage);

        if (round === 0 && completion.toolsDowngraded) {
          nativeToolsUnavailable = true;
          rawFinalReply = completion.content.trim();
          break;
        }

        const toolCalls = completion.toolCalls ?? [];
        if (toolCalls.length === 0 || isFinalSynthesisRound) {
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
                error: `Unknown tool '${fnName}'. Only authorized read-only Dalilak tools are supported.`,
              }),
            });
            continue;
          }

          const rawArgsObj = safeParseToolArguments(tc.function.arguments);
          const toolRes = await executeValidatedToolCall(fnName, rawArgsObj);

          if (toolRes.ok && toolRes.data !== null) {
            const serialized = serializeToolOutputForModel(
              fnName,
              toolRes.data,
              locale,
            );
            loopMessages.push({
              role: "tool",
              name: fnName,
              toolCallId: tc.id,
              content: wrapUntrustedUserContent(
                `tool_result_${fnName}`,
                serialized.slice(0, CUSTOMER_CHAT_TOOL_RESULT_CHARS),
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
                  code: "TOOL_INVALID_INPUT",
                  message: "Invalid tool input.",
                },
              }),
            });
          }
        }

        onProgress?.({ phase: "thinking" });
      }
    }

    // Section 9 Fallback: If the configured model does not support native OpenAI `tools`,
    // use LLM-generated structured JSON tool selection (never keyword matching!).
    if (nativeToolsUnavailable) {
      const selectorPrompt = [
        "Decide whether an authorized read-only Dalilak marketplace tool is needed to answer the user's message.",
        `Available tools: ${JSON.stringify(
          DALILAK_AI_TOOL_DEFINITIONS.map((d) => ({
            name: d.function.name,
            description: d.function.description,
            parameters: d.function.parameters,
          })),
        )}`,
        "Return JSON ONLY: { \"needsTool\": boolean, \"toolName\": string | null, \"arguments\": object }.",
        AI_JSON_OUTPUT_SECURITY_RULE,
      ].join("\n\n");

      const selectionMessages = buildDalilakAiRequestMessages({
        mode: "intent_routing",
        locale,
        userMessage: message,
        contextSummary,
        useContext,
        recentHistory: recentTurns,
        taskDirective: `${taskDirective}\n\n${selectorPrompt}`,
        capabilities: {
          ...capabilities,
          supportsToolCalling: false,
          supportsToolRole: false,
        },
      });

      const structuredDecision = await callStructuredAi(
        {
          feature: "customer_chat",
          messages: selectionMessages,
          temperature: 0.1,
          maxTokens: 250,
          locale,
          instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
          signal,
        },
        structuredFallbackToolSelectionSchema,
      );
      totalUsage = mergeUsageMetrics(totalUsage, structuredDecision.usage);

      if (
        structuredDecision.data.needsTool &&
        structuredDecision.data.toolName
      ) {
        toolRounds += 1;
        const chosenTool = structuredDecision.data.toolName;
        const toolRes = await executeValidatedToolCall(
          chosenTool,
          structuredDecision.data.arguments,
        );

        const groundedMessages = buildDalilakAiRequestMessages({
          mode: "tool_grounded_response",
          locale,
          userMessage: message,
          contextSummary,
          useContext,
          recentHistory: recentTurns,
          taskDirective,
          toolOutputs:
            toolRes.ok && toolRes.data !== null
              ? [
                  {
                    toolCallId: `structured_${chosenTool}`,
                    toolName: chosenTool,
                    output: JSON.parse(
                      serializeToolOutputForModel(
                        chosenTool,
                        toolRes.data,
                        locale,
                      ),
                    ) as unknown,
                  },
                ]
              : undefined,
          capabilities: {
            ...capabilities,
            supportsToolCalling: false,
            supportsToolRole: false,
          },
        });

        onProgress?.({ phase: "thinking" });
        const synthesisOpts = {
          feature: "customer_chat" as const,
          messages: groundedMessages,
          temperature: 0.35,
          maxTokens: effectiveMaxTokens,
          jsonMode: false,
          locale,
          instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
          signal,
        };
        const synthesis = onTokenDelta
          ? await streamOpenAiCompatibleChat({
              ...synthesisOpts,
              onTextDelta: onTokenDelta,
            })
          : await callOpenAiCompatibleChat(synthesisOpts);
        totalUsage = mergeUsageMetrics(totalUsage, synthesis.usage);
        rawFinalReply = synthesis.content.trim();
      } else if (!rawFinalReply) {
        const directMessages = buildDalilakAiRequestMessages({
          mode: "general_conversation",
          locale,
          userMessage: message,
          contextSummary,
          useContext,
          recentHistory: recentTurns,
          taskDirective,
          capabilities: {
            ...capabilities,
            supportsToolCalling: false,
            supportsToolRole: false,
          },
        });
        const directOpts = {
          feature: "customer_chat" as const,
          messages: directMessages,
          temperature: 0.4,
          maxTokens: effectiveMaxTokens,
          jsonMode: false,
          locale,
          instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
          signal,
        };
        const directCompletion = onTokenDelta
          ? await streamOpenAiCompatibleChat({
              ...directOpts,
              onTextDelta: onTokenDelta,
            })
          : await callOpenAiCompatibleChat(directOpts);
        totalUsage = mergeUsageMetrics(totalUsage, directCompletion.usage);
        rawFinalReply = directCompletion.content.trim();
      }
    }
  } catch (err) {
    const errorCode =
      err instanceof AiServiceError ? err.code : "AI_UPSTREAM_ERROR";
    const isToolFailure =
      errorCode === "AI_DATABASE_ERROR" ||
      errorCode === "AI_TOOL_EXECUTION_ERROR";

    await recordAiUsageLog({
      userId: actor?.userId ?? null,
      actorScope,
      feature: "customer_chat",
      status:
        errorCode === "AI_TIMEOUT"
          ? "timeout"
          : errorCode === "AI_RATE_LIMITED" ||
              errorCode === "AI_UPSTREAM_RATE_LIMITED"
            ? "rate_limited"
            : errorCode === "AI_INVALID_JSON" ||
                errorCode === "AI_SCHEMA_VALIDATION_FAILED"
              ? "invalid_output"
              : "error",
      locale,
      usage:
        (err instanceof AiServiceError ? err.usage : undefined) ??
        totalUsage ??
        undefined,
      metadata: {
        requestId,
        stage: "agent_orchestration",
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
        responseSource:
          runtime.providerName === "openrouter"
            ? "openrouter_llm"
            : "openai_compatible_llm",
        llmStatus: errorCode === "AI_TIMEOUT" ? "timeout" : "error",
        toolStatus: isToolFailure ? "tool_error" : "not_needed",
        failureCategory: errorCode,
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

  const {
    latestServiceSearch,
    latestCompareOutput,
    latestProviderSearch,
    latestPlatformHelp,
    latestCategoriesCalled,
  } = turnState;

  // If the model executed a valid tool but emitted empty text in the final synthesis round,
  // format the real tool records cleanly; if NO tool ran and reply is empty, fail honestly!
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
        intent: "SERVICE_DISCOVERY",
        comparisonFocus: null,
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
        code: "AI_INVALID_JSON",
        message: "AI provider returned an empty conversational response.",
        usage: totalUsage ?? undefined,
      });
    }
  }

  if (!totalUsage) {
    throw new AiServiceError({
      code: "AI_UPSTREAM_ERROR",
      message: "Missing LLM usage telemetry.",
    });
  }

  const finalReply = sanitizeDalilakRelativeLinks(rawFinalReply);

  // Case 1: Service discovery or provider comparison tool executed during THIS turn
  const activeSearchOutput:
    | SearchServicesToolOutput
    | CompareProvidersToolOutput
    | null = latestCompareOutput ?? latestServiceSearch;

  if (activeSearchOutput) {
    const isComparison = Boolean(latestCompareOutput);
    const resolvedSlots: CustomerSearchSlots = activeSearchOutput.slotsUsed;
    const prevCategory = previousContext.activeSlots.categorySlug;
    const nextCategory = resolvedSlots.categorySlug;
    const sameCategoryContinuation =
      hadPreviousSearch &&
      Boolean(
        (prevCategory && nextCategory && prevCategory === nextCategory) ||
          (!prevCategory && !nextCategory),
      );

    const resolvedIntent: CustomerIntentType = isComparison
      ? "SERVICE_COMPARISON"
      : sameCategoryContinuation &&
          previousContext.activeSearchFingerprint &&
          previousContext.activeSearchFingerprint !==
            activeSearchOutput.criteriaFingerprint &&
          previousContext.activeMode === "service_discovery"
        ? "SERVICE_DISCOVERY"
        : "SERVICE_DISCOVERY";

    const summaries = summarizeRecommendedItems(activeSearchOutput, locale);
    const candidatesCount = activeSearchOutput.recommendations.items.length;
    const toolStatus: AiTurnDiagnostics["toolStatus"] =
      candidatesCount > 0 ? "success" : "empty_results";

    const finalContext: ConversationContextState = {
      sessionId: previousContext.sessionId,
      activeMode: isComparison ? "service_comparison" : "service_discovery",
      activeIntent: resolvedIntent,
      activeTopic:
        resolvedSlots.needSummary ??
        resolvedSlots.subjectOrSpecialty ??
        message.slice(0, 140),
      activeDomain: resolvedSlots.categorySlug ?? "marketplace",
      conversationSummary:
        `[${resolvedIntent}] ${resolvedSlots.needSummary ?? message}`.slice(
          0,
          380,
        ),
      activeSearchId: activeSearchOutput.searchId,
      activeSearchFingerprint: activeSearchOutput.criteriaFingerprint,
      activeSlots: resolvedSlots,
      lastAskedSlot: null,
      lastResultSummaries: summaries,
    };

    const diagnostics = buildDiagnostics({
      requestId,
      usage: totalUsage,
      turnStartedAt,
      toolsInvoked: toolBudget.executedTools,
      toolStatus,
      candidatesCount,
    });

    await recordAiUsageLog({
      userId: actor?.userId ?? null,
      actorScope,
      feature: "customer_chat",
      status: "success",
      locale,
      usage: totalUsage,
      metadata: {
        requestId,
        stage: "agent_orchestration",
        intent: resolvedIntent,
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
        responseSource: diagnostics.responseSource,
        llmStatus: diagnostics.llmStatus,
        toolStatus: diagnostics.toolStatus,
        candidatesCount,
        toolsUsed: toolBudget.executedTools.join(",") || null,
        toolRounds,
      },
    });

    return {
      conversationId: null,
      sessionId: finalContext.sessionId,
      intent: resolvedIntent,
      topicChanged: !sameCategoryContinuation,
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
      providerResults: null,
      diagnostics,
    };
  }

  // Case 2: Provider directory search tool executed during THIS turn
  const providerSearchSnapshot = latestProviderSearch as {
    totalCount: number;
    providers: ProviderSummaryToolItem[];
  } | null;
  if (providerSearchSnapshot) {
    const candidatesCount = providerSearchSnapshot.providers.length;
    const toolStatus: AiTurnDiagnostics["toolStatus"] =
      candidatesCount > 0 ? "success" : "empty_results";

    const finalContext: ConversationContextState = {
      sessionId: previousContext.sessionId,
      activeMode: "provider_discovery",
      activeIntent: "PROVIDER_DISCOVERY",
      activeTopic: message.slice(0, 140),
      activeDomain: "marketplace",
      conversationSummary: `[PROVIDER_DISCOVERY] ${message}`.slice(0, 380),
      activeSearchId: null,
      activeSearchFingerprint: null,
      activeSlots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
      lastAskedSlot: null,
      lastResultSummaries: providerSearchSnapshot.providers
        .slice(0, 6)
        .map((p) => ({
          serviceId: p.id,
          serviceTitle:
            (locale === "ar" ? p.headlineAr : p.headlineEn) ||
            p.primarySpecialization ||
            p.displayName,
          providerName: p.displayName,
          providerSlug: p.slug,
          priceAmount: null,
          currencyCode: "YER",
          pricingModel: "custom_quote",
          pricingUnit: null,
          deliveryType: p.deliveryPreference,
          city: p.city,
          averageRating: p.rating,
          reviewCount: p.reviewCount,
          isVerified: p.isVerified,
          yearsOfExperience: p.yearsOfExperience,
        })),
    };

    const diagnostics = buildDiagnostics({
      requestId,
      usage: totalUsage,
      turnStartedAt,
      toolsInvoked: toolBudget.executedTools,
      toolStatus,
      candidatesCount,
    });

    await recordAiUsageLog({
      userId: actor?.userId ?? null,
      actorScope,
      feature: "customer_chat",
      status: "success",
      locale,
      usage: totalUsage,
      metadata: {
        requestId,
        stage: "agent_orchestration",
        intent: "PROVIDER_DISCOVERY",
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
        responseSource: diagnostics.responseSource,
        llmStatus: diagnostics.llmStatus,
        toolStatus: diagnostics.toolStatus,
        candidatesCount,
        toolsUsed: toolBudget.executedTools.join(",") || null,
        toolRounds,
      },
    });

    return {
      conversationId: null,
      sessionId: finalContext.sessionId,
      intent: "PROVIDER_DISCOVERY",
      topicChanged: true,
      activeTopic: finalContext.activeTopic,
      reply: finalReply,
      slots: finalContext.activeSlots,
      context: finalContext,
      nextQuestionSlot: null,
      quickOptions: [],
      readyToSearch: false,
      searchId: null,
      searchCriteriaUsed: null,
      clearPreviousResults: hadPreviousSearch,
      recommendations: null,
      source: "ai",
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      toolsUsed: [...toolBudget.executedTools],
      providerResults: providerSearchSnapshot.providers,
      diagnostics,
    };
  }

  // Case 3: Platform support or categories tool executed (`get_platform_help` / `get_categories`)
  if (latestPlatformHelp || latestCategoriesCalled) {
    const finalContext: ConversationContextState = {
      sessionId: previousContext.sessionId,
      activeMode: "platform_support",
      activeIntent: "PLATFORM_SUPPORT",
      activeTopic: message.slice(0, 140),
      activeDomain: "platform",
      conversationSummary: `[PLATFORM_SUPPORT] ${message}`.slice(0, 380),
      activeSearchId: null,
      activeSearchFingerprint: null,
      activeSlots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
      lastAskedSlot: null,
      lastResultSummaries: [],
    };

    const diagnostics = buildDiagnostics({
      requestId,
      usage: totalUsage,
      turnStartedAt,
      toolsInvoked: toolBudget.executedTools,
      toolStatus: "success",
      candidatesCount: 0,
    });

    await recordAiUsageLog({
      userId: actor?.userId ?? null,
      actorScope,
      feature: "customer_chat",
      status: "success",
      locale,
      usage: totalUsage,
      metadata: {
        requestId,
        stage: "agent_orchestration",
        intent: "PLATFORM_SUPPORT",
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
        responseSource: diagnostics.responseSource,
        llmStatus: diagnostics.llmStatus,
        toolStatus: diagnostics.toolStatus,
        candidatesCount: 0,
        toolsUsed: toolBudget.executedTools.join(",") || null,
        toolRounds,
      },
    });

    return {
      conversationId: null,
      sessionId: finalContext.sessionId,
      intent: "PLATFORM_SUPPORT",
      topicChanged: hadPreviousSearch,
      activeTopic: finalContext.activeTopic,
      reply: finalReply,
      slots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
      context: finalContext,
      nextQuestionSlot: null,
      quickOptions: [],
      readyToSearch: false,
      searchId: null,
      searchCriteriaUsed: null,
      clearPreviousResults: hadPreviousSearch,
      recommendations: null,
      source: "ai",
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      toolsUsed: [...toolBudget.executedTools],
      providerResults: null,
      diagnostics,
    };
  }

  // Case 4: Direct conversational turn (general Q&A, coding, math, stories, troubleshooting,
  // LLM-decided clarification, or follow-up question discussing already-displayed providers)
  const postEval = inferPostLlmNonToolIntent({
    userMessage: message,
    assistantReply: finalReply,
    previousContext,
  });

  const keepDisplayedContext =
    postEval.referencesDisplayedResults ||
    toolBudget.executedTools.includes("get_service_details") ||
    toolBudget.executedTools.includes("get_provider_profile");

  const finalContext: ConversationContextState = keepDisplayedContext
    ? {
        ...previousContext,
        activeIntent: "FOLLOW_UP",
      }
    : {
        sessionId: previousContext.sessionId,
        activeMode:
          postEval.intent === "PROBLEM_SOLVING"
            ? "problem_solving"
            : postEval.intent === "CLARIFICATION"
              ? "idle"
              : "general",
        activeIntent: postEval.intent,
        activeTopic: message.slice(0, 140),
        activeDomain: "general",
        conversationSummary: `[${postEval.intent}] ${message}`.slice(0, 380),
        activeSearchId: null,
        activeSearchFingerprint: null,
        activeSlots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
        lastAskedSlot: null,
        lastResultSummaries: [],
      };

  const diagnostics = buildDiagnostics({
    requestId,
    usage: totalUsage,
    turnStartedAt,
    toolsInvoked: toolBudget.executedTools,
    toolStatus:
      toolBudget.executedTools.length > 0 ? "success" : "not_needed",
    candidatesCount: keepDisplayedContext
      ? (previousContext.lastResultSummaries?.length ?? 0)
      : 0,
  });

  await recordAiUsageLog({
    userId: actor?.userId ?? null,
    actorScope,
    feature: "customer_chat",
    status: "success",
    locale,
    usage: totalUsage,
    metadata: {
      requestId,
      stage: "agent_orchestration",
      intent: keepDisplayedContext ? "FOLLOW_UP" : postEval.intent,
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      responseSource: diagnostics.responseSource,
      llmStatus: diagnostics.llmStatus,
      toolStatus: diagnostics.toolStatus,
      candidatesCount: diagnostics.candidatesCount,
      toolsUsed: toolBudget.executedTools.join(",") || null,
      toolRounds,
    },
  });

  return {
    conversationId: null,
    sessionId: finalContext.sessionId,
    intent: keepDisplayedContext ? "FOLLOW_UP" : postEval.intent,
    topicChanged: !keepDisplayedContext && hadPreviousSearch,
    activeTopic: finalContext.activeTopic,
    reply: finalReply,
    slots: keepDisplayedContext
      ? finalContext.activeSlots
      : { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
    context: finalContext,
    nextQuestionSlot: null,
    quickOptions: buildQuickOptionsForClarification({
      intent: postEval.intent,
      message,
      reply: finalReply,
      locale,
    }),
    readyToSearch: false,
    searchId: keepDisplayedContext ? previousContext.activeSearchId : null,
    searchCriteriaUsed: null,
    clearPreviousResults: !keepDisplayedContext && hadPreviousSearch,
    recommendations: null,
    source: "ai",
    instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
    toolsUsed: [...toolBudget.executedTools],
    providerResults: null,
    diagnostics,
  };
}
