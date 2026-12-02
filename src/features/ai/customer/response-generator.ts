import "server-only";

import type { RecommendationEngineResult } from "@/features/ai/recommendations/types";
import { normalizeSearchText } from "@/features/search/utils";
import {
  AiServiceError,
  buildDalilakAiRequestMessages,
  callOpenAiCompatibleChat,
  DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
  isAiProviderConfigured,
  resolveAiProviderCapabilities,
  sanitizeAiUserInput,
  type ToolOutputMessageInput,
} from "@/lib/ai";
import { getAiRuntimeEnv } from "@/lib/env";
import type { Locale } from "@/types";
import type { AuthenticatedAiActor } from "../server/auth-guard";
import { checkDailyAiBudget, recordAiUsageLog } from "../server/usage-logger";
import { selectRelevantHistoryForModel } from "./context-manager";
import type {
  ConversationContextState,
  CustomerChatRequestInput,
  CustomerQuickOption,
  IntentAnalysisResult,
} from "./schemas";
import type { PlatformHelpTopic, ProviderSummaryToolItem } from "./tools";

interface GeneratedReplyResult {
  reply: string;
  quickOptions: CustomerQuickOption[];
  source: "ai";
}

/**
 * Strips hallucinated external Dalilak hostnames (e.g. `https://www.dalilak.com/ar/services`
 * or `https://dalilak.ye/en/providers`) back into exact internal relative routes (`/ar/services`).
 */
export function sanitizeDalilakRelativeLinks(text: string): string {
  return text.replace(
    /https?:\/\/(?:www\.)?dalilak(?:-ye\.vercel\.app|\.(?:com|ye|app|net|org|io))(\/(?:ar|en)(?:\/[a-z0-9/_-]*)?)/gi,
    "$1",
  );
}

/**
 * Safe, localized notice returned when the cloud LLM cannot be reached.
 * STRICT SECURITY RULE: Never exposes environment variables, API keys,
 * stack traces, or developer setup hints to end users.
 */
export function buildUnavailableAssistantReply(locale: Locale): string {
  return locale === "ar"
    ? "عذراً، تعذر الاتصال بمحرك المساعد الذكي حالياً. يرجى المحاولة مرة أخرى بعد قليل."
    : "Sorry, the AI assistant engine is temporarily unavailable. Please try again in a moment.";
}

/**
 * Infers the most relevant Dalilak platform help topic for `get_platform_help`.
 */
export function inferPlatformHelpTopic(message: string): PlatformHelpTopic {
  const norm = normalizeSearchText(message);
  if (
    /(اطلب\s+خدمه|احجز\s+خدمه|request\s+a?\s*service|book\s+a?\s*service)/i.test(
      norm,
    )
  ) {
    return "how_to_request_service";
  }
  if (
    /(اسجل\s+كمقدم|اصبح\s+مقدم|مقدم\s+خدمه|اضيف\s+خدمت|become\s+a?\s*provider|register\s+as\s+a?\s*provider)/i.test(
      norm,
    )
  ) {
    return "become_provider";
  }
  if (/(التوثيق|موثق|verification|verified)/i.test(norm)) {
    return "verification";
  }
  if (/(التقييم|التقييمات|مراجعات|review|rating)/i.test(norm)) {
    return "reviews_ratings";
  }
  if (
    /(تسجيل\s+الدخول|حساب|كلمه\s+المرور|login|sign\s*in|account)/i.test(norm)
  ) {
    return "account_login";
  }
  if (/(الدفع|طرق\s+الدفع|الاسعار|payment|pricing)/i.test(norm)) {
    return "pricing_payment";
  }
  if (/(الخصوصيه|البيانات|privacy)/i.test(norm)) {
    return "privacy_ai";
  }
  return "general";
}

/**
 * LLM-First Response Generation Helper:
 * Always calls the configured real cloud LLM (OpenRouter / OpenAI-compatible)
 * and fails honestly via `AiServiceError` instead of silently substituting
 * canned templates or leaking server configuration details.
 */
export async function generateGeneralConversationReply(params: {
  message: string;
  analysis: IntentAnalysisResult;
  context: ConversationContextState;
  history: CustomerChatRequestInput["history"];
  topicChanged: boolean;
  locale: Locale;
  actor: AuthenticatedAiActor | null;
  toolOutputs?: readonly ToolOutputMessageInput[];
}): Promise<GeneratedReplyResult> {
  const {
    message,
    analysis,
    context,
    history,
    topicChanged,
    locale,
    actor,
    toolOutputs,
  } = params;

  if (!isAiProviderConfigured()) {
    throw new AiServiceError({
      code: "AI_NOT_CONFIGURED",
      message: "AI provider is not configured on the server.",
    });
  }

  const budget = await checkDailyAiBudget();
  if (!budget.withinBudget) {
    throw new AiServiceError({
      code: "AI_BUDGET_EXCEEDED",
      message: "Daily AI budget exceeded.",
    });
  }

  const relevantHistory = selectRelevantHistoryForModel(
    history,
    topicChanged,
    6,
  );
  const runtime = getAiRuntimeEnv();
  const capabilities = runtime
    ? resolveAiProviderCapabilities({
        providerName: runtime.providerName,
        model: runtime.model,
      })
    : undefined;

  const messagesForModel = buildDalilakAiRequestMessages({
    mode:
      toolOutputs && toolOutputs.length > 0
        ? "tool_grounded_response"
        : "general_conversation",
    locale,
    userMessage: message,
    contextSummary: context.conversationSummary,
    useContext: !topicChanged && analysis.should_use_conversation_context,
    recentHistory: relevantHistory.map((h) => ({
      role: h.role,
      content: sanitizeAiUserInput(h.content, 600),
    })),
    toolOutputs,
    capabilities,
  });

  try {
    const completion = await callOpenAiCompatibleChat({
      feature: "customer_chat",
      messages: messagesForModel,
      temperature: 0.4,
      maxTokens: 900,
      jsonMode: false,
      locale,
      instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
    });

    await recordAiUsageLog({
      userId: actor?.userId ?? null,
      actorScope: actor ? "customer" : "guest",
      feature: "customer_chat",
      status: "success",
      locale,
      usage: completion.usage,
      metadata: {
        stage: "response_generation",
        intent: analysis.intent,
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
      },
    });

    return {
      reply: sanitizeDalilakRelativeLinks(completion.content.trim()),
      quickOptions: [],
      source: "ai",
    };
  } catch (err) {
    const errorCode =
      err instanceof AiServiceError ? err.code : "AI_UPSTREAM_ERROR";
    await recordAiUsageLog({
      userId: actor?.userId ?? null,
      actorScope: actor ? "customer" : "guest",
      feature: "customer_chat",
      status: errorCode === "AI_TIMEOUT" ? "timeout" : "error",
      locale,
      usage: err instanceof AiServiceError ? err.usage : undefined,
      metadata: {
        stage: "response_generation",
        instructionsVersion: DALILAK_SYSTEM_INSTRUCTIONS_VERSION,
        errorCode,
      },
    });

    if (err instanceof AiServiceError) {
      throw err;
    }
    throw new AiServiceError({
      code: "AI_UPSTREAM_ERROR",
      message: "AI response generation failed.",
    });
  }
}

/**
 * Formats strictly grounded public provider directory results (`search_providers` tool).
 * Used as a compact formatter for deterministic slot-filter refreshes or empty-text safety nets.
 */
export function buildProviderDirectoryReply(params: {
  providers: readonly ProviderSummaryToolItem[];
  locale: Locale;
}): string {
  const { providers, locale } = params;
  const isAr = locale === "ar";

  if (providers.length === 0) {
    return isAr
      ? "لا يوجد حالياً مقدمو خدمات منشورون يطابقون معايير هذا البحث في منصة دليلك. يمكنك توسيع البحث أو تصفح دليل مقدمي الخدمات (`/ar/providers`)."
      : "No published service providers currently match this search on Dalilak. Try broadening your query or browsing `/en/providers`.";
  }

  const lines = providers.slice(0, 6).map((p, idx) => {
    const headline = isAr
      ? p.headlineAr || p.primarySpecialization || ""
      : p.headlineEn || p.primarySpecialization || p.headlineAr || "";
    const verified = p.isVerified
      ? isAr
        ? "موثّق"
        : "Verified"
      : isAr
        ? "غير موثّق"
        : "Unverified";
    const ratingStr =
      p.rating !== null && p.reviewCount > 0
        ? `${p.rating.toFixed(1)} (${p.reviewCount})`
        : isAr
          ? "بدون تقييمات بعد"
          : "No reviews yet";
    const cityStr = p.city ? ` | ${p.city}` : "";
    return `${idx + 1}. **${p.displayName}** (${verified})${headline ? ` — ${headline}` : ""}\n   • ${isAr ? "التقييم" : "Rating"}: ${ratingStr}${cityStr} | ${isAr ? "الخدمات المنشورة" : "Services"}: ${p.publishedServicesCount}`;
  });

  return isAr
    ? `إليك مقدمي الخدمات المنشورين المطابقين من قاعدة بيانات دليلك:\n\n${lines.join("\n")}`
    : `Here are the matching published providers from Dalilak:\n\n${lines.join("\n")}`;
}

/**
 * Formats strictly DB-grounded summary or comparison from real `RecommendationEngineResult`
 * items (used for instant `update_slots` filter-pill edits and empty-synthesis safety nets).
 */
export function buildServiceSearchReply(params: {
  recommendations: RecommendationEngineResult;
  intent: IntentAnalysisResult["intent"];
  comparisonFocus: IntentAnalysisResult["comparisonFocus"];
  locale: Locale;
}): string {
  const { recommendations, intent, comparisonFocus, locale } = params;
  const isAr = locale === "ar";
  const items = recommendations.items;

  if (recommendations.matchStatus === "no_results" || items.length === 0) {
    return (
      recommendations.notice ??
      (isAr
        ? "لا توجد حالياً خدمات أو مقدمو خدمات مطابقون لهذا الطلب في منصة دليلك. يمكنك توسيع معايير البحث (مثل تغيير المحافظة أو طريقة التقديم أو الميزانية) أو استعراض التصنيفات المتاحة."
        : "No matching services or providers are currently listed on Dalilak for this request. Try broadening your search criteria (city, delivery mode, or budget) or browsing available categories.")
    );
  }

  if (
    (intent === "SERVICE_COMPARISON" && items.length >= 2) ||
    (comparisonFocus === "price" && items.length >= 1)
  ) {
    const compared = items.slice(0, 4).map((item, idx) => {
      const title = isAr ? item.titleAr : item.titleEn || item.titleAr;
      const unitSuffix = item.pricingUnit ? ` / ${item.pricingUnit}` : "";
      const priceStr =
        item.priceAmount !== null
          ? `${item.priceAmount.toLocaleString(isAr ? "ar-YE" : "en-US")} ${item.currencyCode}${unitSuffix}`
          : isAr
            ? "حسب الاتفاق"
            : "Custom quote";
      const ratingStr =
        item.averageRating !== null && item.reviewCount > 0
          ? `${item.averageRating.toFixed(1)} (${item.reviewCount})`
          : isAr
            ? "بدون تقييمات بعد"
            : "No reviews yet";
      const verifiedStr = item.provider.isVerified
        ? isAr
          ? "موثق"
          : "Verified"
        : isAr
          ? "غير موثق"
          : "Unverified";

      return `${idx + 1}. **${item.provider.displayName}** (${verifiedStr}) — ${title}\n   • ${isAr ? "السعر" : "Price"}: ${priceStr} | ${isAr ? "التقييم" : "Rating"}: ${ratingStr}${item.city ? ` | ${item.city}` : ""}`;
    });

    const focusNote =
      comparisonFocus === "price"
        ? isAr
          ? "بناءً على بيانات دليلك الفعلية مع التركيز على الأسعار:"
          : "Based on real Dalilak data with a focus on pricing:"
        : comparisonFocus === "rating"
          ? isAr
            ? "بناءً على بيانات دليلك الفعلية مع التركيز على التقييمات:"
            : "Based on real Dalilak data with a focus on ratings:"
          : isAr
            ? "إليك مقارنة سريعة بين الخيارات الفعلية المتاحة في منصة دليلك:"
            : "Here is a quick comparison of the matching real providers on Dalilak:";

    return `${focusNote}\n\n${compared.join("\n")}`;
  }

  if (recommendations.matchStatus === "near") {
    return (
      recommendations.notice ??
      (isAr
        ? "لم نجد مطابقة كاملة لجميع الشروط، وإليك أقرب الخيارات المتاحة حالياً في دليلك مع توضيح الاختلافات:"
        : "No exact match met every constraint — here are the closest real options on Dalilak with differences clearly noted:")
    );
  }

  return isAr
    ? `عثرت على ${items.length} ${items.length === 1 ? "نتيجة مطابقة" : "نتائج مطابقة"} لاحتياجك في منصة دليلك، مرتبة حسب التوافق والتقييمات والتوثيق والبيانات الفعلية:`
    : `I found ${items.length} matching ${items.length === 1 ? "result" : "results"} on Dalilak, ranked by relevance, verified status, ratings, and real platform data:`;
}
