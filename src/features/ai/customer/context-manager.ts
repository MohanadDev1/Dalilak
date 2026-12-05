import crypto from "node:crypto";

import type { CategoryWithSubcategories } from "@/features/categories/types";
import type { Locale } from "@/types";
import { extractAndMergeCustomerSlots } from "./dialog-engine";
import {
  conversationContextStateSchema,
  customerSearchSlotsSchema,
  EMPTY_CUSTOMER_SLOTS,
  type ConversationContextState,
  type ConversationTopicMode,
  type CustomerChatRequestInput,
  type CustomerSearchSlots,
  type IntentAnalysisResult,
} from "./schemas";

/**
 * Creates a clean initial conversation context with a unique session ID.
 */
export function createInitialConversationContext(
  sessionId?: string,
): ConversationContextState {
  return {
    sessionId: sessionId?.trim() || crypto.randomUUID(),
    activeMode: "idle",
    activeIntent: "CLARIFICATION",
    activeTopic: null,
    activeDomain: null,
    conversationSummary: null,
    activeSearchId: null,
    activeSearchFingerprint: null,
    activeSlots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
    lastAskedSlot: null,
    lastResultSummaries: [],
  };
}

/**
 * Hydrates and validates the incoming client context safely, preserving backward
 * compatibility with callers that only pass `currentSlots` + `history`.
 */
export function hydrateConversationContext(
  input: Pick<
    CustomerChatRequestInput,
    "sessionId" | "context" | "currentSlots" | "history" | "action"
  >,
): ConversationContextState {
  const sessionId =
    input.context?.sessionId?.trim() ||
    input.sessionId?.trim() ||
    crypto.randomUUID();

  if (input.action === "new_topic") {
    return createInitialConversationContext(sessionId);
  }

  if (input.context) {
    const parsed = conversationContextStateSchema.safeParse({
      ...createInitialConversationContext(sessionId),
      ...input.context,
      sessionId,
      activeSlots: input.context.activeSlots ?? input.currentSlots ?? EMPTY_CUSTOMER_SLOTS,
    });
    if (parsed.success) {
      return parsed.data;
    }
  }

  const parsedSlots = customerSearchSlotsSchema.safeParse(
    input.currentSlots ?? {},
  );
  const slots: CustomerSearchSlots = parsedSlots.success
    ? parsedSlots.data
    : { ...EMPTY_CUSTOMER_SLOTS, keywords: [] };

  const hasLegacySlots = Boolean(
    slots.needSummary ||
      slots.categorySlug ||
      slots.subjectOrSpecialty ||
      slots.keywords.length > 0,
  );

  let inferredLastAskedSlot = inferLastAskedSlotFromHistory(input.history ?? []);
  if (!hasLegacySlots) {
    inferredLastAskedSlot = null;
  }

  return {
    sessionId,
    activeMode: hasLegacySlots ? "service_discovery" : "idle",
    activeIntent: hasLegacySlots ? "SERVICE_DISCOVERY" : "CLARIFICATION",
    activeTopic: slots.needSummary ?? slots.subjectOrSpecialty ?? null,
    activeDomain: inferDomainFromSlots(slots),
    conversationSummary: null,
    activeSearchId: null,
    activeSearchFingerprint: null,
    activeSlots: slots,
    lastAskedSlot: inferredLastAskedSlot,
    lastResultSummaries: [],
  };
}

function inferDomainFromSlots(slots: CustomerSearchSlots): string | null {
  if (slots.categorySlug === "technical-services") return "programming";
  if (slots.categorySlug === "educational-services") {
    if (slots.subjectOrSpecialty?.includes("رياضيات")) return "education_math";
    return "education_general";
  }
  if (slots.categorySlug === "creative-services") return "design";
  if (slots.categorySlug === "academic-services") return "academic";
  if (slots.categorySlug === "professional-services") {
    if (slots.keywords.some((k) => k.includes("كهرب"))) return "home_electrical";
    return "professional";
  }
  return null;
}

function inferLastAskedSlotFromHistory(
  history: CustomerChatRequestInput["history"],
): ConversationContextState["lastAskedSlot"] {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const turn = history[i];
    if (!turn || turn.role !== "assistant") continue;
    const text = turn.content.toLowerCase();
    if (
      text.includes("عن بُعد") ||
      text.includes("حضورياً") ||
      text.includes("remote") ||
      text.includes("in-person")
    ) {
      return "deliveryType";
    }
    if (
      text.includes("محافظة") ||
      text.includes("مدينة") ||
      text.includes("governorate") ||
      text.includes("city")
    ) {
      return "city";
    }
    if (
      text.includes("المادة") ||
      text.includes("المرحلة") ||
      text.includes("نوع المشروع") ||
      text.includes("المشكلة البرمجية") ||
      text.includes("subject") ||
      text.includes("tech stack")
    ) {
      return "subjectOrSpecialty";
    }
    break;
  }
  return null;
}

export interface ReconciledContextResult {
  nextContext: ConversationContextState;
  topicChanged: boolean;
  clearPreviousResults: boolean;
  shouldRouteToServiceSearch: boolean;
}

/**
 * Context Management Service:
 * Reconciles previous session memory with the new turn's `IntentAnalysisResult`.
 *
 * Strict Anti-Contamination Guarantees:
 * 1. Switching to `GENERAL_QUESTION`, `PROBLEM_SOLVING`, `OTHER`, or `CLARIFICATION`
 *    IMMEDIATELY clears `activeSlots`, `activeSearchId`, and signals `clearPreviousResults = true`
 *    when previous search results existed.
 * 2. Switching to a DIFFERENT service domain/request (`isTopicChange = true`)
 *    COMPLETELY WIPES previous search slots before extracting the new request's slots!
 * 3. Continuing the SAME topic (`FOLLOW_UP`) preserves ONLY the relevant active context.
 */
export function reconcileConversationContext(params: {
  previousContext: ConversationContextState;
  analysis: IntentAnalysisResult;
  message: string;
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
  action: CustomerChatRequestInput["action"];
  overrideSlots?: Partial<CustomerSearchSlots>;
}): ReconciledContextResult {
  const {
    previousContext,
    analysis,
    message,
    categories,
    locale,
    action,
    overrideSlots,
  } = params;

  // Explicit slot-edit pill removal ("update_slots") stays inside active service search
  if (action === "update_slots") {
    const parsedOverride = customerSearchSlotsSchema.safeParse(
      overrideSlots ?? previousContext.activeSlots,
    );
    const updatedSlots = parsedOverride.success
      ? parsedOverride.data
      : { ...EMPTY_CUSTOMER_SLOTS, keywords: [] };

    const hasRemainingNeed = Boolean(
      updatedSlots.needSummary ||
        updatedSlots.categorySlug ||
        updatedSlots.subjectOrSpecialty ||
        updatedSlots.keywords.length > 0,
    );

    return {
      nextContext: {
        ...previousContext,
        activeMode: hasRemainingNeed ? "service_discovery" : "idle",
        activeIntent: hasRemainingNeed ? "SERVICE_DISCOVERY" : "CLARIFICATION",
        activeSlots: updatedSlots,
        activeSearchId: null,
        activeSearchFingerprint: null,
        lastAskedSlot: null,
      },
      topicChanged: false,
      clearPreviousResults: true,
      shouldRouteToServiceSearch: hasRemainingNeed,
    };
  }

  const hadPreviousSearch = Boolean(
    previousContext.activeSearchId ||
      previousContext.activeMode === "service_discovery" ||
      previousContext.activeMode === "provider_discovery" ||
      previousContext.activeMode === "service_comparison",
  );

  // Path A: Non-service intent (GENERAL_QUESTION, PROBLEM_SOLVING, PLATFORM_SUPPORT, NEW_TOPIC, OTHER, CLARIFICATION)
  if (!analysis.wantsServiceSearch) {
    let nextMode: ConversationTopicMode = previousContext.activeMode;
    if (analysis.intent === "GENERAL_QUESTION") {
      nextMode = "general";
    } else if (analysis.intent === "PROBLEM_SOLVING") {
      nextMode = "problem_solving";
    } else if (analysis.intent === "PLATFORM_SUPPORT") {
      nextMode = "platform_support";
    } else if (analysis.intent === "NEW_TOPIC" || analysis.intent === "CLARIFICATION") {
      nextMode = "idle";
    } else if (analysis.intent === "FOLLOW_UP") {
      nextMode =
        previousContext.activeMode === "problem_solving"
          ? "problem_solving"
          : previousContext.activeMode === "platform_support"
            ? "platform_support"
            : "general";
    } else if (analysis.intent === "OTHER") {
      nextMode =
        previousContext.activeMode === "problem_solving" ||
        previousContext.activeMode === "general" ||
        previousContext.activeMode === "platform_support"
          ? previousContext.activeMode
          : "general";
    }

    const topicChanged =
      analysis.isTopicChange || hadPreviousSearch;

    const nextTopic =
      analysis.topic ??
      (topicChanged ? message.slice(0, 140) : previousContext.activeTopic);

    const nextSummary = updateRollingSummary({
      previousSummary: previousContext.conversationSummary,
      topicChanged,
      intent: analysis.intent,
      topic: nextTopic,
      message,
    });

    return {
      nextContext: {
        sessionId: previousContext.sessionId,
        activeMode: nextMode,
        activeIntent: analysis.intent,
        activeTopic: nextTopic,
        activeDomain: analysis.domain ?? (topicChanged ? "general" : previousContext.activeDomain),
        conversationSummary: nextSummary,
        // Wipe ALL service search state so old search criteria NEVER bleed back!
        activeSearchId: null,
        activeSearchFingerprint: null,
        activeSlots: { ...EMPTY_CUSTOMER_SLOTS, keywords: [] },
        lastAskedSlot: null,
        lastResultSummaries: [],
      },
      topicChanged,
      clearPreviousResults: hadPreviousSearch,
      shouldRouteToServiceSearch: false,
    };
  }

  // Path B: Service discovery / provider discovery / comparison (or active service follow-up)
  const isNewServiceSearch =
    analysis.isTopicChange ||
    (previousContext.activeMode !== "service_discovery" &&
      previousContext.activeMode !== "provider_discovery" &&
      previousContext.activeMode !== "service_comparison");

  const aiSlotPatch: Partial<CustomerSearchSlots> = {
    needSummary: analysis.needSummary ?? undefined,
    categorySlug: analysis.categorySlug ?? undefined,
    subcategorySlug: analysis.subcategorySlug ?? undefined,
    subjectOrSpecialty: analysis.subjectOrSpecialty ?? undefined,
    keywords: analysis.keywords.length > 0 ? analysis.keywords : undefined,
    deliveryType: analysis.deliveryType ?? undefined,
    city: analysis.city ?? undefined,
    area: analysis.area ?? undefined,
    maxBudget: analysis.maxBudget ?? undefined,
    currencyCode: analysis.currencyCode ?? undefined,
    requiresPhysicalLocation: analysis.requiresPhysicalLocation || undefined,
    needsSubjectDetail: analysis.needsSubjectDetail || undefined,
  };

  const mergedSlots = extractAndMergeCustomerSlots({
    message,
    previousSlots: isNewServiceSearch
      ? { ...EMPTY_CUSTOMER_SLOTS, keywords: [] }
      : previousContext.activeSlots,
    categories,
    locale,
    lastAskedSlot: isNewServiceSearch ? null : previousContext.lastAskedSlot,
    aiPatch: aiSlotPatch,
    resetOnTopicChange: isNewServiceSearch,
  });

  const nextMode: ConversationTopicMode =
    analysis.intent === "SERVICE_COMPARISON"
      ? "service_comparison"
      : analysis.intent === "PROVIDER_DISCOVERY"
        ? "provider_discovery"
        : "service_discovery";

  const nextTopic =
    mergedSlots.needSummary ??
    mergedSlots.subjectOrSpecialty ??
    analysis.topic ??
    message.slice(0, 140);

  const nextSummary = updateRollingSummary({
    previousSummary: previousContext.conversationSummary,
    topicChanged: isNewServiceSearch,
    intent: analysis.intent,
    topic: nextTopic,
    message,
  });

  return {
    nextContext: {
      sessionId: previousContext.sessionId,
      activeMode: nextMode,
      activeIntent: analysis.intent,
      activeTopic: nextTopic,
      activeDomain:
        analysis.domain ??
        (isNewServiceSearch ? inferDomainFromSlots(mergedSlots) : previousContext.activeDomain),
      conversationSummary: nextSummary,
      // Always clear previous searchId so any search triggered in this turn gets a fresh ID
      activeSearchId: null,
      activeSearchFingerprint: null,
      activeSlots: mergedSlots,
      lastAskedSlot: isNewServiceSearch ? null : previousContext.lastAskedSlot,
      lastResultSummaries: isNewServiceSearch
        ? []
        : (previousContext.lastResultSummaries ?? []),
    },
    topicChanged: isNewServiceSearch,
    clearPreviousResults: isNewServiceSearch || hadPreviousSearch,
    shouldRouteToServiceSearch: true,
  };
}

/**
 * Selects only the bounded, topic-relevant recent history turns so prior unrelated
 * subjects never confuse the model or bloat prompt tokens.
 */
export function selectRelevantHistoryForModel(
  history: CustomerChatRequestInput["history"],
  topicChanged: boolean,
  maxTurns = 6,
): CustomerChatRequestInput["history"] {
  if (topicChanged || history.length === 0) {
    return [];
  }
  return history.slice(-maxTurns);
}

function updateRollingSummary(params: {
  previousSummary: string | null;
  topicChanged: boolean;
  intent: string;
  topic: string | null;
  message: string;
}): string {
  const snippet = (params.topic || params.message).trim().slice(0, 120);
  const entry = `[${params.intent}] ${snippet}`;
  if (params.topicChanged || !params.previousSummary) {
    return entry.slice(0, 380);
  }
  const combined = `${params.previousSummary} -> ${snippet}`;
  return combined.length <= 380 ? combined : combined.slice(-380);
}
