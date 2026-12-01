import "server-only";

import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { executeAiRecommendations } from "@/features/ai/recommendations/queries";
import {
  AI_CORE_SECURITY_SYSTEM_PREAMBLE,
  AI_INPUT_LIMITS,
  AiServiceError,
  callStructuredAi,
  detectPromptInjection,
  isAiProviderConfigured,
  sanitizeAiUserInput,
  wrapUntrustedUserContent,
} from "@/lib/ai";
import type { AuthenticatedAiActor } from "../server/auth-guard";
import { checkDailyAiBudget, recordAiUsageLog } from "../server/usage-logger";
import {
  decideNextCustomerDialogStep,
  extractAndMergeCustomerSlots,
} from "./dialog-engine";
import {
  customerIntentAiOutputSchema,
  customerSearchSlotsSchema,
  EMPTY_CUSTOMER_SLOTS,
  type CustomerChatRequestInput,
  type CustomerChatResponse,
  type CustomerConversationSummary,
  type CustomerSearchSlots,
  type CustomerSlotQuestionKey,
} from "./schemas";

function parseStoredSlots(raw: unknown): CustomerSearchSlots {
  const parsed = customerSearchSlotsSchema.safeParse(raw);
  return parsed.success ? parsed.data : { ...EMPTY_CUSTOMER_SLOTS };
}

/**
 * Infers the most recent slot question from client-supplied assistant history
 * without persisting chat transcripts to PostgreSQL (saves Supabase Free Plan storage).
 */
function inferLastAskedSlotFromHistory(
  history: CustomerChatRequestInput["history"],
): CustomerSlotQuestionKey | null {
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
      text.includes("subject") ||
      text.includes("grade")
    ) {
      return "subjectOrSpecialty";
    }
    break;
  }
  return null;
}

/**
 * Executes a single Customer Assistant conversation turn:
 * 1. Validates & sanitizes message + checks prompt injection.
 * 2. Keeps conversation state stateless on the server (zero Postgres chat storage).
 * 3. Extracts intent & slots (LLM + deterministic grounding verifier).
 * 4. Runs strict 1-question-at-a-time progressive slot filling.
 * 5. When ready, queries REAL Supabase services/providers through the AI Recommendation Engine.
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

  const categories = await getActiveCategoriesWithSubcategories();

  const baseSlots: CustomerSearchSlots = parseStoredSlots(input.currentSlots ?? {});
  const lastAskedSlot = inferLastAskedSlotFromHistory(input.history);

  // Optional LLM structured intent extraction for rich compound understanding
  let aiPatch: Partial<CustomerSearchSlots> | null = null;
  let friendlyAck: string | null = null;
  let source: "ai" | "fallback" = "fallback";

  if (
    input.action === "message" &&
    cleanMessage.length > 0 &&
    isAiProviderConfigured()
  ) {
    const budget = await checkDailyAiBudget();
    if (budget.withinBudget) {
      const taxonomyJson = JSON.stringify(
        categories
          .filter((c) => c.isActive)
          .map((c) => ({
            slug: c.slug,
            nameAr: c.nameAr,
            nameEn: c.nameEn,
            subcategories: c.subcategories
              .filter((s) => s.isActive)
              .map((s) => ({ slug: s.slug, nameAr: s.nameAr, nameEn: s.nameEn })),
          })),
      );

      const systemPrompt = [
        "You are the Dalilak AI Customer Intent Extractor for a Yemeni services marketplace.",
        AI_CORE_SECURITY_SYSTEM_PREAMBLE,
        "AVAILABLE PLATFORM CATEGORIES & SUBCATEGORIES (ONLY return slugs from this JSON list or null):",
        taxonomyJson,
        "TASK:",
        "- Extract structured search slots from the customer's latest message given their existing conversation context.",
        "- Translate natural compound requests into useful Arabic & English `keywords` (e.g., 'شخص يرسم مخطط بيت' -> ['مهندس معماري', 'تصميم معماري', 'مخطط منزل', 'architecture']; 'يصلح الكهرباء في المنزل' -> ['كهربائي', 'صيانة كهربائية', 'electrician'], requiresPhysicalLocation: true, deliveryType: 'in_person').",
        "- Set `deliveryType` to 'in_person', 'remote', or 'both' ONLY if the user mentioned it or the job strictly requires physical home presence.",
        "- Set `city` ONLY if the user mentioned a Yemeni governorate/city. NEVER invent a city.",
        "- Set `needsSubjectDetail: true` if the user asked broadly for a private tutor without specifying the subject/grade.",
        "- Provide a very brief 1-sentence `friendlyAck` in the user's locale acknowledging what they asked.",
        "Return JSON: { needSummary, categorySlug, subcategorySlug, subjectOrSpecialty, keywords, deliveryType, city, area, maxBudget, currencyCode, requiresPhysicalLocation, needsSubjectDetail, isAmbiguous, friendlyAck }.",
      ].join("\n\n");

      const recentHistory = input.history
        .slice(-6)
        .map((h) => `${h.role}: ${sanitizeAiUserInput(h.content, 240)}`)
        .join("\n");

      const userPrompt = [
        `Locale: ${input.locale}`,
        `Current known slots: ${JSON.stringify(baseSlots)}`,
        lastAskedSlot ? `Assistant previously asked for: ${lastAskedSlot}` : "",
        recentHistory
          ? wrapUntrustedUserContent("conversation_history", recentHistory)
          : "",
        wrapUntrustedUserContent("customer_message", cleanMessage),
      ]
        .filter(Boolean)
        .join("\n");

      try {
        const completion = await callStructuredAi(
          {
            feature: "customer_chat",
            messages: [
              { role: "system", content: systemPrompt },
              { role: "user", content: userPrompt },
            ],
            temperature: 0.15,
            maxTokens: 650,
            locale: input.locale,
          },
          customerIntentAiOutputSchema,
        );

        aiPatch = {
          needSummary: completion.data.needSummary,
          categorySlug: completion.data.categorySlug,
          subcategorySlug: completion.data.subcategorySlug,
          subjectOrSpecialty: completion.data.subjectOrSpecialty,
          keywords: completion.data.keywords,
          deliveryType: completion.data.deliveryType,
          city: completion.data.city,
          area: completion.data.area,
          maxBudget: completion.data.maxBudget,
          currencyCode: completion.data.currencyCode,
          requiresPhysicalLocation: completion.data.requiresPhysicalLocation,
          needsSubjectDetail: completion.data.needsSubjectDetail,
        };
        friendlyAck = completion.data.friendlyAck;
        source = "ai";

        await recordAiUsageLog({
          userId: actor?.userId ?? null,
          actorScope: actor ? "customer" : "guest",
          feature: "customer_chat",
          status: "success",
          locale: input.locale,
          usage: completion.usage,
          metadata: { hasCategory: Boolean(completion.data.categorySlug) },
        });
      } catch (err) {
        // Graceful resilience: log the failure cleanly and continue with deterministic
        // Arabic/English intent parser so customers can ALWAYS search Dalilak!
        await recordAiUsageLog({
          userId: actor?.userId ?? null,
          actorScope: actor ? "customer" : "guest",
          feature: "customer_chat",
          status:
            err instanceof AiServiceError && err.code === "AI_TIMEOUT"
              ? "timeout"
              : "fallback",
          locale: input.locale,
          usage: err instanceof AiServiceError ? err.usage : undefined,
          metadata: {
            fallbackReason:
              err instanceof AiServiceError ? err.code : "UPSTREAM_ERROR",
          },
        });
      }
    }
  }

  const mergedSlots =
    input.action === "update_slots"
      ? baseSlots
      : extractAndMergeCustomerSlots({
          message: cleanMessage,
          previousSlots: baseSlots,
          categories,
          locale: input.locale,
          lastAskedSlot,
          aiPatch,
        });

  const decision = decideNextCustomerDialogStep({
    slots: mergedSlots,
    locale: input.locale,
    friendlyAck,
  });

  let recommendations = null;
  let finalReply = decision.questionText;

  if (decision.readyToSearch) {
    const queryParts = [
      mergedSlots.subjectOrSpecialty,
      mergedSlots.needSummary,
      ...mergedSlots.keywords.slice(0, 4),
    ].filter((v): v is string => Boolean(v && v.trim()));

    recommendations = await executeAiRecommendations({
      criteria: {
        queryText: queryParts[0] ?? "",
        categorySlug: mergedSlots.categorySlug,
        subcategorySlug: mergedSlots.subcategorySlug,
        keywords: mergedSlots.keywords,
        deliveryType: mergedSlots.deliveryType,
        city: mergedSlots.deliveryType === "remote" ? null : mergedSlots.city,
        area: mergedSlots.deliveryType === "remote" ? null : mergedSlots.area,
        maxBudget: mergedSlots.maxBudget,
        currencyCode: mergedSlots.currencyCode,
        limit: 8,
      },
      locale: input.locale,
    });

    if (recommendations.matchStatus === "exact") {
      finalReply =
        input.locale === "ar"
          ? `عثرت على ${recommendations.items.length} نتيجة مطابقة لاحتياجك في منصة دليلك، مرتبة حسب التوافق والتقييمات والتوثيق والبيانات الفعلية:`
          : `I found ${recommendations.items.length} matching results on Dalilak, ranked by relevance, verified status, ratings, and real platform data:`;
    } else if (recommendations.matchStatus === "near") {
      finalReply =
        recommendations.notice ??
        (input.locale === "ar"
          ? "إليك أقرب الخيارات المتاحة حالياً في دليلك مع توضيح الاختلافات:"
          : "Here are the closest available options on Dalilak with differences noted:");
    } else {
      finalReply =
        recommendations.notice ??
        (input.locale === "ar"
          ? "لم نجد حالياً خدمات أو مقدمي خدمات مطابقين لهذا الطلب في منصة دليلك."
          : "No matching services or providers are currently listed on Dalilak for this request.");
    }
  }

  // Zero-DB chat persistence: conversations remain strictly in browser session
  // memory to avoid consuming Supabase Free Plan database storage.
  return {
    conversationId: null,
    reply: finalReply,
    slots: mergedSlots,
    nextQuestionSlot: decision.nextQuestionSlot,
    quickOptions: decision.quickOptions,
    readyToSearch: decision.readyToSearch,
    recommendations,
    source,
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
  messages: Array<{ id: string; role: "user" | "assistant"; content: string; createdAt: string }>;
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
