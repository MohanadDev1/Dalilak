import "server-only";

import crypto from "node:crypto";

import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import {
  AI_INPUT_LIMITS,
  AiServiceError,
  DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
  detectPromptInjection,
  isAiProviderConfigured,
  sanitizeAiUserInput,
  type AiActorScope,
} from "@/lib/ai";
import { getAiRuntimeEnv } from "@/lib/env";
import type { AuthenticatedAiActor } from "../server/auth-guard";
import { checkDailyAiBudget } from "../server/usage-logger";
import {
  runCustomerLlmAgentTurn,
  type CustomerTurnProgressEvent,
} from "./agent-orchestrator";
import {
  hydrateConversationContext,
  reconcileConversationContext,
} from "./context-manager";
import { decideNextCustomerDialogStep } from "./dialog-engine";
import { buildServiceSearchReply } from "./response-generator";
import {
  EMPTY_CUSTOMER_SLOTS,
  EMPTY_EXTRACTED_ENTITIES,
  type CustomerChatRequestInput,
  type CustomerChatResponse,
  type CustomerConversationSummary,
} from "./schemas";
import {
  createAiToolTurnBudget,
  executeCustomerAiTool,
  type SearchServicesToolOutput,
} from "./tools";

function resolveActorScope(actor: AuthenticatedAiActor | null): AiActorScope {
  if (!actor) return "guest";
  if (actor.isAdmin) return "admin";
  if (actor.providerProfile) return "provider";
  return "customer";
}

/**
 * Customer AI Conversation Service (v3.0.0 — LLM-First Native Tool-Calling Architecture):
 *
 *   User Message
 *     -> Authorization, Input Sanitization & Prompt Injection Guard
 *     -> Explicit UI actions (`new_topic`, `update_slots`) handled deterministically
 *     -> For all conversational messages (`action === "message"`):
 *        1. Verify server LLM configuration (`AI_API_KEY`) & daily USD budget (fail honestly — NEVER mask outages!)
 *        2. Execute `runCustomerLlmAgentTurn` (OpenRouter / OpenAI-compatible LLM with Master System Instructions v3.0.0
 *           and native read-only backend tool calling across Dalilak's 7 validated tools)
 *        3. Enforce strict anti-stale search isolation, zero PII leakage, and zero Postgres transcript storage
 */
export interface ProcessCustomerTurnOptions {
  signal?: AbortSignal;
  onProgress?: (event: CustomerTurnProgressEvent) => void;
  onTokenDelta?: (delta: string) => void;
}

export async function processCustomerAssistantTurn(
  input: CustomerChatRequestInput,
  actor: AuthenticatedAiActor | null,
  options?: ProcessCustomerTurnOptions,
): Promise<CustomerChatResponse> {
  const startedAt = Date.now();
  const requestId = crypto.randomUUID();
  const runtime = getAiRuntimeEnv();
  const cleanMessage = sanitizeAiUserInput(
    input.message ?? "",
    AI_INPUT_LIMITS.maxChatMessageChars,
  );

  if (input.action === "message" && cleanMessage.length === 0) {
    throw new AiServiceError({
      code: "AI_INVALID_INPUT",
      message: "Please write your request before sending.",
    });
  }

  if (cleanMessage && detectPromptInjection(cleanMessage).flagged) {
    throw new AiServiceError({
      code: "AI_PROMPT_INJECTION_BLOCKED",
      message: "Prompt injection attempt blocked in customer assistant.",
    });
  }

  // Screen client-roundtripped history and context fields against prompt injection
  if (Array.isArray(input.history)) {
    for (const turn of input.history) {
      if (turn?.content && detectPromptInjection(turn.content).flagged) {
        throw new AiServiceError({
          code: "AI_PROMPT_INJECTION_BLOCKED",
          message: "Prompt injection attempt blocked in conversation history.",
        });
      }
    }
  }

  if (input.context) {
    const contextStrings: Array<string | null | undefined> = [
      input.context.activeTopic,
      input.context.activeSlots?.needSummary,
      input.context.activeSlots?.subjectOrSpecialty,
      input.context.activeSlots?.city,
      input.context.activeSlots?.area,
      ...(input.context.activeSlots?.keywords ?? []),
      ...(input.context.lastResultSummaries ?? []).flatMap((item) => [
        item.serviceTitle,
        item.providerName,
        item.city,
      ]),
    ];
    for (const field of contextStrings) {
      if (field && detectPromptInjection(field).flagged) {
        throw new AiServiceError({
          code: "AI_PROMPT_INJECTION_BLOCKED",
          message: "Prompt injection attempt blocked in conversation context.",
        });
      }
    }
  }

  const actorScope = resolveActorScope(actor);
  const toolBudget = createAiToolTurnBudget();

  // Hydrate validated session context (zero Postgres chat storage for Supabase Free Plan)
  const previousContext = hydrateConversationContext(input);

  // Explicit "new_topic" action resets context cleanly without calling the LLM
  if (input.action === "new_topic") {
    const resetReply =
      input.locale === "ar"
        ? "تم بدء موضوع جديد! اسألني في أي مجال أو أخبرني بالخدمة التي تبحث عنها."
        : "Started a fresh topic! Ask me anything or tell me what service you're looking for.";

    return {
      conversationId: null,
      sessionId: previousContext.sessionId,
      intent: "NEW_TOPIC",
      topicChanged: true,
      activeTopic: null,
      reply: resetReply,
      slots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
      context: previousContext,
      nextQuestionSlot: null,
      quickOptions: [],
      readyToSearch: false,
      searchId: null,
      searchCriteriaUsed: null,
      clearPreviousResults: true,
      recommendations: null,
      source: "fallback",
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      toolsUsed: [],
      providerResults: null,
      diagnostics: {
        requestId,
        model: runtime?.model ?? "none",
        providerName: runtime?.providerName ?? "none",
        responseSource: "deterministic_ui_action",
        llmStatus: "not_called",
        latencyMs: Math.max(1, Date.now() - startedAt),
        toolsInvoked: [],
        toolStatus: "not_needed",
        candidatesCount: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        failureCategory: null,
      },
    };
  }

  const categories = await getActiveCategoriesWithSubcategories();

  // Direct UI filter-pill edit ("update_slots") refreshes search results cleanly
  if (input.action === "update_slots") {
    options?.onProgress?.({ phase: "searching", toolName: "search_services" });
    const reconciled = reconcileConversationContext({
      previousContext,
      analysis: {
        intent: "SERVICE_DISCOVERY",
        confidence: 1,
        topic: previousContext.activeTopic,
        domain: previousContext.activeDomain,
        extracted_entities: { ...EMPTY_EXTRACTED_ENTITIES, keywords: [] },
        missing_information: [],
        required_action: "search_services",
        should_search_services: true,
        should_use_conversation_context: true,
        helpType: "hire_provider",
        isTopicChange: false,
        continuesPreviousTopic: true,
        needsClarification: false,
        wantsServiceSearch: true,
        comparisonFocus: null,
        needSummary: null,
        categorySlug: null,
        subcategorySlug: null,
        subjectOrSpecialty: null,
        keywords: [],
        deliveryType: null,
        city: null,
        area: null,
        maxBudget: null,
        currencyCode: null,
        requiresPhysicalLocation: false,
        needsSubjectDetail: false,
        friendlyAck: null,
        reasoning: "User edited active search criteria pill.",
      },
      message: cleanMessage,
      categories,
      locale: input.locale,
      action: "update_slots",
      overrideSlots: input.currentSlots,
    });

    if (!reconciled.shouldRouteToServiceSearch) {
      const promptStep = decideNextCustomerDialogStep({
        slots: reconciled.nextContext.activeSlots,
        locale: input.locale,
      });
      return {
        conversationId: null,
        sessionId: reconciled.nextContext.sessionId,
        intent: "CLARIFICATION",
        topicChanged: false,
        activeTopic: null,
        reply: promptStep.questionText,
        slots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
        context: reconciled.nextContext,
        nextQuestionSlot: promptStep.nextQuestionSlot,
        quickOptions: promptStep.quickOptions,
        readyToSearch: false,
        searchId: null,
        searchCriteriaUsed: null,
        clearPreviousResults: true,
        recommendations: null,
        source: "fallback",
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
        toolsUsed: [],
      };
    }

    const activeSlots = reconciled.nextContext.activeSlots;
    const searchRes = await executeCustomerAiTool<SearchServicesToolOutput>({
      toolName: "search_services",
      rawInput: {
        slots: activeSlots,
        locale: input.locale,
        limit: 8,
      },
      actorScope,
      budget: toolBudget,
    });

    if (!searchRes.ok || !searchRes.data) {
      throw new AiServiceError({
        code:
          searchRes.error?.code === "TOOL_DATABASE_ERROR"
            ? "AI_DATABASE_ERROR"
            : "AI_TOOL_EXECUTION_ERROR",
        message: searchRes.error?.message || "Service search tool failed.",
      });
    }

    const searchExecution = searchRes.data;
    const searchReply = buildServiceSearchReply({
      recommendations: searchExecution.recommendations,
      intent: "SERVICE_DISCOVERY",
      comparisonFocus: null,
      locale: input.locale,
    });

    const finalContext = {
      ...reconciled.nextContext,
      activeSearchId: searchExecution.searchId,
      activeSearchFingerprint: searchExecution.criteriaFingerprint,
      lastAskedSlot: null,
      lastResultSummaries: searchExecution.recommendations.items
        .slice(0, 6)
        .map((item) => ({
          serviceId: item.serviceId,
          serviceTitle:
            input.locale === "ar"
              ? item.titleAr
              : item.titleEn || item.titleAr,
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
        })),
    };

    return {
      conversationId: null,
      sessionId: finalContext.sessionId,
      intent: "SERVICE_DISCOVERY",
      topicChanged: false,
      activeTopic: finalContext.activeTopic,
      reply: searchReply,
      slots: activeSlots,
      context: finalContext,
      nextQuestionSlot: null,
      quickOptions: [],
      readyToSearch: true,
      searchId: searchExecution.searchId,
      searchCriteriaUsed: searchExecution.criteriaUsed,
      clearPreviousResults: true,
      recommendations: searchExecution.recommendations,
      source: "fallback",
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      toolsUsed: [...toolBudget.executedTools],
      providerResults: null,
      diagnostics: {
        requestId,
        model: runtime?.model ?? "none",
        providerName: runtime?.providerName ?? "none",
        responseSource: "deterministic_ui_action",
        llmStatus: "not_called",
        latencyMs: Math.max(1, Date.now() - startedAt),
        toolsInvoked: [...toolBudget.executedTools],
        toolStatus:
          searchExecution.recommendations.items.length > 0
            ? "success"
            : "empty_results",
        candidatesCount: searchExecution.recommendations.items.length,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        estimatedCostUsd: 0,
        failureCategory: null,
      },
    };
  }

  // Primary conversational path: strictly LLM-first via OpenRouter + native tool calling.
  // Fail honestly when unconfigured or over budget — NEVER disguise outages as fake replies!
  if (!isAiProviderConfigured()) {
    console.warn(
      "[dalilak-ai] Customer assistant unavailable: server LLM credentials are not configured.",
    );
    throw new AiServiceError({
      code: "AI_NOT_CONFIGURED",
      message: "AI provider is not configured on this server.",
    });
  }

  const budget = await checkDailyAiBudget();
  if (!budget.withinBudget) {
    throw new AiServiceError({
      code: "AI_BUDGET_EXCEEDED",
      message: "Daily AI budget cap reached.",
    });
  }

  return runCustomerLlmAgentTurn({
    message: cleanMessage,
    previousContext,
    history: input.history,
    categories,
    locale: input.locale,
    actor,
    actorScope,
    toolBudget,
    signal: options?.signal,
    onProgress: options?.onProgress,
    onTokenDelta: options?.onTokenDelta,
  });
}

/**
 * Server-side chat transcript persistence is intentionally disabled to preserve
 * Supabase Free Plan database storage. Returns an empty list cleanly.
 */
export async function listUserCustomerConversations(
  _userId: string,
): Promise<CustomerConversationSummary[]> {
  void _userId;
  return [];
}

/**
 * Server-side chat transcript persistence is intentionally disabled.
 */
export async function getOwnedCustomerConversationDetail(
  _userId: string,
  _conversationId: string,
): Promise<{
  conversation: CustomerConversationSummary;
  messages: Array<{
    id: string;
    role: "user" | "assistant";
    content: string;
    createdAt: string;
  }>;
} | null> {
  void _userId;
  void _conversationId;
  return null;
}

/**
 * Server-side chat transcript persistence is intentionally disabled.
 */
export async function deleteOwnedCustomerConversation(
  _userId: string,
  _conversationId: string,
): Promise<boolean> {
  void _userId;
  void _conversationId;
  return false;
}
