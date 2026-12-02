import "server-only";

import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { normalizeSearchText } from "@/features/search/utils";
import {
  AI_INPUT_LIMITS,
  AiServiceError,
  DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
  detectPromptInjection,
  sanitizeAiUserInput,
  type AiActorScope,
  type ToolOutputMessageInput,
} from "@/lib/ai";
import type { AuthenticatedAiActor } from "../server/auth-guard";
import {
  hydrateConversationContext,
  reconcileConversationContext,
} from "./context-manager";
import { decideNextCustomerDialogStep } from "./dialog-engine";
import { detectCustomerIntent } from "./intent-detector";
import {
  buildProviderDirectoryReply,
  buildServiceSearchReply,
  generateGeneralConversationReply,
  inferPlatformHelpTopic,
} from "./response-generator";
import {
  EMPTY_CUSTOMER_SLOTS,
  EMPTY_EXTRACTED_ENTITIES,
  type CustomerChatRequestInput,
  type CustomerChatResponse,
  type CustomerConversationSummary,
} from "./schemas";
import type { IsolatedServiceSearchOutput } from "./service-search";
import {
  createAiToolTurnBudget,
  executeCustomerAiTool,
  type CompareProvidersToolOutput,
  type PlatformHelpOutput,
  type ProviderSummaryToolItem,
} from "./tools";

function resolveActorScope(actor: AuthenticatedAiActor | null): AiActorScope {
  if (!actor) return "guest";
  if (actor.isAdmin) return "admin";
  if (actor.providerProfile) return "provider";
  return "customer";
}

/**
 * AI Conversation Service (Master Orchestrator — Separated Architecture):
 *
 *   User Message
 *     -> Authorization, Input Sanitization & Prompt Injection Guard
 *     -> 1. Master System Instructions (v2.0.0) + Intent Router (`detectCustomerIntent`)
 *     -> 2. Context Management Service (`reconcileConversationContext`)
 *     -> 3. Server-Controlled Routing & Tool Registry (`executeCustomerAiTool`):
 *          • Path A (`GENERAL_QUESTION`, `PLATFORM_SUPPORT`, `NEW_TOPIC`, `CLARIFICATION`, `OTHER`):
 *              - For `PLATFORM_SUPPORT`: executes `get_categories` or `get_platform_help` tool cleanly
 *              - ZERO marketplace service search queries, ZERO unrelated provider cards!
 *          • Path B (`PROBLEM_SOLVING` & follow-ups):
 *              - Practical step-by-step troubleshooting, ZERO unsolicited provider cards!
 *          • Path C (`SERVICE_DISCOVERY`, `PROVIDER_DISCOVERY`, or active search `FOLLOW_UP`):
 *              - Progressive 1-question slot controller (`decideNextCustomerDialogStep`)
 *              - When ready: invokes `search_services` or `search_providers` through Backend Tool Registry
 *                with Recommendation Engine ranking and unique `searchId`
 *          • Path D (`SERVICE_COMPARISON`):
 *              - Invokes `compare_providers` tool against real DB records, strictly separating
 *                ratings/review counts from verification status!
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

  const actorScope = resolveActorScope(actor);
  const toolBudget = createAiToolTurnBudget();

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
    };
  }

  const categories = await getActiveCategoriesWithSubcategories();

  // Stage 1: Intent Router & Structured NLU (skipped only on direct slot-pill removal)
  const intentOutcome =
    input.action === "update_slots"
      ? {
          analysis: {
            intent: "SERVICE_DISCOVERY" as const,
            confidence: 1,
            topic: previousContext.activeTopic,
            domain: previousContext.activeDomain,
            extracted_entities: { ...EMPTY_EXTRACTED_ENTITIES, keywords: [] },
            missing_information: [],
            required_action: "search_services" as const,
            should_search_services: true,
            should_use_conversation_context: true,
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

  // Stage 2: Context Reconciliation & Anti-Contamination Isolation
  const reconciled = reconcileConversationContext({
    previousContext,
    analysis: intentOutcome.analysis,
    message: cleanMessage,
    categories,
    locale: input.locale,
    action: input.action,
    overrideSlots: input.currentSlots,
  });

  // ROUTE A & B: Non-service conversation (`GENERAL_QUESTION`, `PROBLEM_SOLVING`,
  // `PLATFORM_SUPPORT`, `NEW_TOPIC`, `CLARIFICATION`, `OTHER`)
  // STRICT RULE: NEVER run marketplace service search and NEVER emit unrelated provider cards!
  if (!reconciled.shouldRouteToServiceSearch) {
    const toolOutputs: ToolOutputMessageInput[] = [];
    let deterministicPlatformReply: string | null = null;

    if (intentOutcome.analysis.intent === "PLATFORM_SUPPORT") {
      const norm = normalizeSearchText(cleanMessage);
      if (/(تصنيفات|اقسام|categories)/i.test(norm)) {
        const catRes = await executeCustomerAiTool<
          Array<{
            slug: string;
            nameAr: string;
            nameEn: string;
            subcategories: Array<{ slug: string; nameAr: string; nameEn: string }>;
          }>
        >({
          toolName: "get_categories",
          rawInput: { locale: input.locale },
          actorScope,
          budget: toolBudget,
        });

        if (catRes.ok && catRes.data) {
          toolOutputs.push({
            toolCallId: "tool_get_categories_1",
            toolName: "get_categories",
            output: catRes.data,
          });
          const isAr = input.locale === "ar";
          const catList = catRes.data
            .map((c) => {
              const label = isAr ? c.nameAr : c.nameEn;
              const subs = c.subcategories
                .slice(0, 4)
                .map((s) => (isAr ? s.nameAr : s.nameEn))
                .join(isAr ? "، " : ", ");
              return `• **${label}**${subs ? `: ${subs}` : ""}`;
            })
            .join("\n");
          deterministicPlatformReply = isAr
            ? `**التصنيفات النشطة حالياً في منصة دليلك:**\n\n${catList}\n\nأخبرني بأي تخصص منها تريد البحث عنه وسأرشّح لك أفضل الخيارات الحقيقية.`
            : `**Active categories currently available on Dalilak:**\n\n${catList}\n\nTell me which specialty you need and I'll find real matching providers.`;
        }
      } else {
        const helpTopic = inferPlatformHelpTopic(norm);
        const helpRes = await executeCustomerAiTool<PlatformHelpOutput>({
          toolName: "get_platform_help",
          rawInput: { topic: helpTopic, locale: input.locale },
          actorScope,
          budget: toolBudget,
        });
        if (helpRes.ok && helpRes.data) {
          toolOutputs.push({
            toolCallId: "tool_get_platform_help_1",
            toolName: "get_platform_help",
            output: helpRes.data,
          });
          deterministicPlatformReply = helpRes.data.answer;
        }
      }
    }

    const generated = await generateGeneralConversationReply({
      message: cleanMessage,
      analysis: intentOutcome.analysis,
      context: reconciled.nextContext,
      history: input.history,
      topicChanged: reconciled.topicChanged,
      locale: input.locale,
      actor,
      toolOutputs,
    });

    const finalReply =
      generated.source === "ai"
        ? generated.reply
        : (deterministicPlatformReply ?? generated.reply);

    return {
      conversationId: null,
      sessionId: reconciled.nextContext.sessionId,
      intent: intentOutcome.analysis.intent,
      topicChanged: reconciled.topicChanged,
      activeTopic: reconciled.nextContext.activeTopic,
      reply: finalReply,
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
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      toolsUsed: [...toolBudget.executedTools],
    };
  }

  // ROUTE C2: Direct Provider Directory Discovery (`PROVIDER_DISCOVERY` -> `search_providers`)
  const activeSlots = reconciled.nextContext.activeSlots;
  if (intentOutcome.analysis.intent === "PROVIDER_DISCOVERY") {
    const providerQuery =
      activeSlots.subjectOrSpecialty ??
      activeSlots.needSummary ??
      activeSlots.keywords[0] ??
      "";
    const provRes = await executeCustomerAiTool<{
      totalCount: number;
      providers: ProviderSummaryToolItem[];
    }>({
      toolName: "search_providers",
      rawInput: {
        query: providerQuery,
        city: activeSlots.city,
        verifiedOnly: /(موثق|موثقين|verified)/i.test(cleanMessage),
        limit: 6,
      },
      actorScope,
      budget: toolBudget,
    });

    const replyText =
      provRes.ok && provRes.data
        ? buildProviderDirectoryReply({
            providers: provRes.data.providers,
            locale: input.locale,
          })
        : input.locale === "ar"
          ? "تعذر جلب دليل مقدمي الخدمات حالياً. يرجى المحاولة مرة أخرى."
          : "Could not load the provider directory right now. Please try again.";

    return {
      conversationId: null,
      sessionId: reconciled.nextContext.sessionId,
      intent: intentOutcome.analysis.intent,
      topicChanged: reconciled.topicChanged,
      activeTopic: reconciled.nextContext.activeTopic,
      reply: replyText,
      slots: activeSlots,
      context: {
        ...reconciled.nextContext,
        lastAskedSlot: null,
      },
      nextQuestionSlot: null,
      quickOptions: [],
      readyToSearch: false,
      searchId: null,
      searchCriteriaUsed: null,
      clearPreviousResults: reconciled.clearPreviousResults,
      recommendations: null,
      source: intentOutcome.source,
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      toolsUsed: [...toolBudget.executedTools],
    };
  }

  // ROUTE C & D: Service Discovery or Service Comparison
  const dialogDecision = decideNextCustomerDialogStep({
    slots: activeSlots,
    locale: input.locale,
    friendlyAck: intentOutcome.analysis.friendlyAck,
  });

  // If comparing providers (or asking pricing follow-up) and user already gave a core need/category, search immediately
  const shouldExecuteSearchNow =
    dialogDecision.readyToSearch ||
    ((intentOutcome.analysis.intent === "SERVICE_COMPARISON" ||
      intentOutcome.analysis.comparisonFocus === "price") &&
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
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      toolsUsed: [...toolBudget.executedTools],
    };
  }

  // Execute fresh, isolated real-DB tool call (`compare_providers` vs `search_services`)
  if (intentOutcome.analysis.intent === "SERVICE_COMPARISON") {
    const compareRes = await executeCustomerAiTool<CompareProvidersToolOutput>({
      toolName: "compare_providers",
      rawInput: {
        slots: activeSlots,
        focus: intentOutcome.analysis.comparisonFocus ?? "overall",
        locale: input.locale,
        limit: 6,
      },
      actorScope,
      budget: toolBudget,
    });

    if (compareRes.ok && compareRes.data) {
      const compareReply = buildServiceSearchReply({
        recommendations: compareRes.data.recommendations,
        intent: "SERVICE_COMPARISON",
        comparisonFocus: intentOutcome.analysis.comparisonFocus,
        locale: input.locale,
      });

      const finalContext = {
        ...reconciled.nextContext,
        activeSearchId: compareRes.data.searchId,
        activeSearchFingerprint: compareRes.data.criteriaFingerprint,
        lastAskedSlot: null,
      };

      return {
        conversationId: null,
        sessionId: finalContext.sessionId,
        intent: intentOutcome.analysis.intent,
        topicChanged: reconciled.topicChanged,
        activeTopic: finalContext.activeTopic,
        reply: compareReply,
        slots: activeSlots,
        context: finalContext,
        nextQuestionSlot: null,
        quickOptions: [],
        readyToSearch: true,
        searchId: compareRes.data.searchId,
        searchCriteriaUsed: compareRes.data.criteriaUsed,
        clearPreviousResults: true,
        recommendations: compareRes.data.recommendations,
        source: intentOutcome.source,
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
        toolsUsed: [...toolBudget.executedTools],
      };
    }
  }

  const searchRes = await executeCustomerAiTool<IsolatedServiceSearchOutput>({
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
      code: "AI_UPSTREAM_ERROR",
      message: searchRes.error?.message || "Service search tool failed.",
    });
  }

  const searchExecution = searchRes.data;
  const effectiveIntentForReply =
    intentOutcome.analysis.comparisonFocus === "price" &&
    searchExecution.recommendations.items.length >= 2
      ? "SERVICE_COMPARISON"
      : intentOutcome.analysis.intent;

  const searchReply = buildServiceSearchReply({
    recommendations: searchExecution.recommendations,
    intent: effectiveIntentForReply,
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
    instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
    toolsUsed: [...toolBudget.executedTools],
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
