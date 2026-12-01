import "server-only";

import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import {
  AI_INPUT_LIMITS,
  AiServiceError,
  detectPromptInjection,
  sanitizeAiUserInput,
} from "@/lib/ai";
import type { AuthenticatedAiActor } from "../server/auth-guard";
import {
  hydrateConversationContext,
  reconcileConversationContext,
} from "./context-manager";
import { decideNextCustomerDialogStep } from "./dialog-engine";
import { detectCustomerIntent } from "./intent-detector";
import {
  buildServiceSearchReply,
  generateGeneralConversationReply,
} from "./response-generator";
import {
  EMPTY_CUSTOMER_SLOTS,
  type CustomerChatRequestInput,
  type CustomerChatResponse,
  type CustomerConversationSummary,
} from "./schemas";
import { executeIsolatedServiceSearch } from "./service-search";

/**
 * AI Conversation Service (6-Layer Clean Architecture Orchestrator):
 *
 *   User Message
 *     -> Input Sanitization & Prompt Injection Guard
 *     -> 1. Intent Detection Service (`detectCustomerIntent`)
 *     -> 2. Context Management Service (`reconcileConversationContext`)
 *     -> 3. Path Routing:
 *          • Non-service (`GENERAL_QUESTION`, `PROBLEM_SOLVING`, `CLARIFICATION`, `OTHER`):
 *              -> Response Generation Service (`generateGeneralConversationReply`)
 *              -> ZERO service queries, ZERO unrelated provider cards!
 *          • Service (`SERVICE_DISCOVERY`, `SERVICE_COMPARISON`, or active service `FOLLOW_UP`):
 *              -> Progressive 1-question slot controller (`decideNextCustomerDialogStep`)
 *              -> When ready: Service Search Service (`executeIsolatedServiceSearch`)
 *                 + Recommendation Service (real Supabase DB, unique `searchId`)
 *              -> Response Generation Service (`buildServiceSearchReply`)
 */
export async function processCustomerAssistantTurn(
  input: CustomerChatRequestInput,
  actor: AuthenticatedAiActor | null,
): Promise<CustomerChatResponse> {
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

  // Hydrate validated session context (zero Postgres chat storage for Supabase Free Plan)
  const previousContext = hydrateConversationContext(input);

  // Explicit "new_topic" action resets context cleanly without searching
  if (input.action === "new_topic") {
    const resetReply =
      input.locale === "ar"
        ? "تم بدء موضوع جديد! اسألني في أي مجال أو أخبرني بالخدمة التي تبحث عنها."
        : "Started a fresh topic! Ask me anything or tell me what service you're looking for.";

    return {
      conversationId: null,
      sessionId: previousContext.sessionId,
      intent: "CLARIFICATION",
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
    };
  }

  const categories = await getActiveCategoriesWithSubcategories();

  // Stage 1 & 2: Intent Detection (skipped only on direct slot-pill removal)
  const intentOutcome =
    input.action === "update_slots"
      ? {
          analysis: {
            intent: "SERVICE_DISCOVERY" as const,
            confidence: 1,
            topic: previousContext.activeTopic,
            domain: previousContext.activeDomain,
            helpType: "hire_provider" as const,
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
          source: "fallback" as const,
        }
      : await detectCustomerIntent({
          message: cleanMessage,
          previousContext,
          history: input.history,
          categories,
          locale: input.locale,
          actor,
        });

  // Stage 3: Context Reconciliation & Anti-Contamination Isolation
  const reconciled = reconcileConversationContext({
    previousContext,
    analysis: intentOutcome.analysis,
    message: cleanMessage,
    categories,
    locale: input.locale,
    action: input.action,
    overrideSlots: input.currentSlots,
  });

  // ROUTE A: Non-service conversation (GENERAL_QUESTION / PROBLEM_SOLVING / CLARIFICATION / OTHER)
  // STRICT RULE: NEVER query marketplace DB and NEVER emit provider cards!
  if (!reconciled.shouldRouteToServiceSearch) {
    const generated = await generateGeneralConversationReply({
      message: cleanMessage,
      analysis: intentOutcome.analysis,
      context: reconciled.nextContext,
      history: input.history,
      topicChanged: reconciled.topicChanged,
      locale: input.locale,
      actor,
    });

    return {
      conversationId: null,
      sessionId: reconciled.nextContext.sessionId,
      intent: intentOutcome.analysis.intent,
      topicChanged: reconciled.topicChanged,
      activeTopic: reconciled.nextContext.activeTopic,
      reply: generated.reply,
      slots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
      context: reconciled.nextContext,
      nextQuestionSlot: null,
      quickOptions: generated.quickOptions,
      readyToSearch: false,
      searchId: null,
      searchCriteriaUsed: null,
      clearPreviousResults: reconciled.clearPreviousResults,
      recommendations: null,
      source:
        generated.source === "ai" || intentOutcome.source === "ai"
          ? "ai"
          : "fallback",
    };
  }

  // ROUTE B: Service Discovery or Service Comparison
  const activeSlots = reconciled.nextContext.activeSlots;
  const dialogDecision = decideNextCustomerDialogStep({
    slots: activeSlots,
    locale: input.locale,
    friendlyAck: intentOutcome.analysis.friendlyAck,
  });

  // If comparing providers and user already gave a core need/category, search immediately
  const shouldExecuteSearchNow =
    dialogDecision.readyToSearch ||
    (intentOutcome.analysis.intent === "SERVICE_COMPARISON" &&
      Boolean(
        activeSlots.needSummary ||
          activeSlots.categorySlug ||
          activeSlots.keywords.length > 0,
      ));

  if (!shouldExecuteSearchNow) {
    const updatedContext = {
      ...reconciled.nextContext,
      lastAskedSlot: dialogDecision.nextQuestionSlot,
    };

    return {
      conversationId: null,
      sessionId: updatedContext.sessionId,
      intent: intentOutcome.analysis.intent,
      topicChanged: reconciled.topicChanged,
      activeTopic: updatedContext.activeTopic,
      reply: dialogDecision.questionText,
      slots: activeSlots,
      context: updatedContext,
      nextQuestionSlot: dialogDecision.nextQuestionSlot,
      quickOptions: dialogDecision.quickOptions,
      readyToSearch: false,
      searchId: null,
      searchCriteriaUsed: null,
      clearPreviousResults: reconciled.clearPreviousResults,
      recommendations: null,
      source: intentOutcome.source,
    };
  }

  // Execute fresh, isolated real-DB service search with unique `searchId`
  const searchExecution = await executeIsolatedServiceSearch({
    slots: activeSlots,
    locale: input.locale,
    limit: 8,
  });

  const searchReply = buildServiceSearchReply({
    recommendations: searchExecution.recommendations,
    intent: intentOutcome.analysis.intent,
    comparisonFocus: intentOutcome.analysis.comparisonFocus,
    locale: input.locale,
  });

  const finalContext = {
    ...reconciled.nextContext,
    activeSearchId: searchExecution.searchId,
    activeSearchFingerprint: searchExecution.criteriaFingerprint,
    lastAskedSlot: null,
  };

  return {
    conversationId: null,
    sessionId: finalContext.sessionId,
    intent: intentOutcome.analysis.intent,
    topicChanged: reconciled.topicChanged,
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
    source: intentOutcome.source,
  };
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
