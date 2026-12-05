import { z } from "zod";

import { AI_INPUT_LIMITS } from "@/lib/ai/config";
import type { AiTurnDiagnostics } from "@/lib/ai/types";
import type {
  RecommendationEngineResult,
  RecommendationQueryCriteria,
} from "@/features/ai/recommendations/types";

export const CUSTOMER_INTENT_TYPES = [
  "GENERAL_QUESTION",
  "PROBLEM_SOLVING",
  "SERVICE_DISCOVERY",
  "PROVIDER_DISCOVERY",
  "SERVICE_COMPARISON",
  "PLATFORM_SUPPORT",
  "FOLLOW_UP",
  "NEW_TOPIC",
  "CLARIFICATION",
  "OTHER",
] as const;

export const customerIntentTypeSchema = z.enum(CUSTOMER_INTENT_TYPES);
export type CustomerIntentType = z.infer<typeof customerIntentTypeSchema>;

export const CONVERSATION_TOPIC_MODES = [
  "idle",
  "general",
  "problem_solving",
  "platform_support",
  "service_discovery",
  "provider_discovery",
  "service_comparison",
] as const;

export const conversationTopicModeSchema = z.enum(CONVERSATION_TOPIC_MODES);
export type ConversationTopicMode = z.infer<typeof conversationTopicModeSchema>;

export const CUSTOMER_REQUIRED_ACTIONS = [
  "answer_directly",
  "troubleshoot_problem",
  "platform_help",
  "ask_clarification",
  "search_services",
  "search_providers",
  "compare_providers",
  "reset_topic",
  "chitchat",
] as const;

export const customerRequiredActionSchema = z.enum(CUSTOMER_REQUIRED_ACTIONS);
export type CustomerRequiredAction = z.infer<typeof customerRequiredActionSchema>;

export const extractedIntentEntitiesSchema = z.object({
  serviceType: z.string().trim().max(160).nullish().transform((v) => v ?? null),
  specialty: z.string().trim().max(160).nullish().transform((v) => v ?? null),
  deliveryType: z
    .enum(["in_person", "remote", "both"])
    .nullish()
    .transform((v) => v ?? null),
  city: z.string().trim().max(80).nullish().transform((v) => v ?? null),
  area: z.string().trim().max(100).nullish().transform((v) => v ?? null),
  maxBudget: z
    .number()
    .min(0)
    .max(999_999_999)
    .nullish()
    .transform((v) => v ?? null),
  currencyCode: z
    .enum(["YER", "USD", "SAR"])
    .nullish()
    .transform((v) => v ?? null),
  providerNameOrSlug: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((v) => v ?? null),
  keywords: z
    .array(z.string().trim().min(1).max(60))
    .max(12)
    .nullish()
    .transform((v) => v ?? []),
});

export type ExtractedIntentEntities = z.infer<
  typeof extractedIntentEntitiesSchema
>;

export const EMPTY_EXTRACTED_ENTITIES: ExtractedIntentEntities = {
  serviceType: null,
  specialty: null,
  deliveryType: null,
  city: null,
  area: null,
  maxBudget: null,
  currencyCode: null,
  providerNameOrSlug: null,
  keywords: [],
};

export const customerSlotQuestionKeySchema = z.enum([
  "need",
  "deliveryType",
  "city",
  "subjectOrSpecialty",
]);

export type CustomerSlotQuestionKey = z.infer<
  typeof customerSlotQuestionKeySchema
>;

export const customerSearchSlotsSchema = z.object({
  needSummary: z.string().trim().max(240).nullable().default(null),
  categorySlug: z.string().trim().max(120).nullable().default(null),
  subcategorySlug: z.string().trim().max(120).nullable().default(null),
  subjectOrSpecialty: z.string().trim().max(160).nullable().default(null),
  keywords: z.array(z.string().trim().min(1).max(60)).max(12).default([]),
  deliveryType: z.enum(["in_person", "remote", "both"]).nullable().default(null),
  city: z.string().trim().max(80).nullable().default(null),
  area: z.string().trim().max(100).nullable().default(null),
  maxBudget: z.number().min(0).max(999_999_999).nullable().default(null),
  currencyCode: z.enum(["YER", "USD", "SAR"]).nullable().default(null),
  additionalNotes: z.string().trim().max(240).nullable().default(null),
  requiresPhysicalLocation: z.boolean().default(false),
  needsSubjectDetail: z.boolean().default(false),
});

export type CustomerSearchSlots = z.infer<typeof customerSearchSlotsSchema>;

export const EMPTY_CUSTOMER_SLOTS: CustomerSearchSlots = {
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
  additionalNotes: null,
  requiresPhysicalLocation: false,
  needsSubjectDetail: false,
};

export const lastShownResultSummarySchema = z.object({
  serviceId: z.string().trim().min(1).max(120),
  serviceTitle: z.string().trim().min(1).max(200),
  providerName: z.string().trim().min(1).max(140),
  providerSlug: z.string().trim().min(1).max(140),
  priceAmount: z.number().min(0).max(999_999_999).nullable().default(null),
  currencyCode: z.string().trim().max(12).default("YER"),
  pricingModel: z.string().trim().max(40).default("fixed"),
  pricingUnit: z.string().trim().max(60).nullable().default(null),
  deliveryType: z.string().trim().max(24).default("both"),
  city: z.string().trim().max(80).nullable().default(null),
  averageRating: z.number().min(0).max(5).nullable().default(null),
  reviewCount: z.number().int().min(0).default(0),
  isVerified: z.boolean().default(false),
  yearsOfExperience: z.number().int().min(0).default(0),
});

export type LastShownResultSummary = z.infer<typeof lastShownResultSummarySchema>;

export const conversationContextStateSchema = z.object({
  sessionId: z.string().trim().min(1).max(120),
  activeMode: conversationTopicModeSchema.default("idle"),
  activeIntent: customerIntentTypeSchema.default("CLARIFICATION"),
  activeTopic: z.string().trim().max(200).nullable().default(null),
  activeDomain: z.string().trim().max(80).nullable().default(null),
  conversationSummary: z.string().trim().max(400).nullable().default(null),
  activeSearchId: z.string().trim().max(120).nullable().default(null),
  activeSearchFingerprint: z.string().trim().max(200).nullable().default(null),
  activeSlots: customerSearchSlotsSchema.default(EMPTY_CUSTOMER_SLOTS),
  lastAskedSlot: customerSlotQuestionKeySchema.nullable().default(null),
  lastResultSummaries: z
    .array(lastShownResultSummarySchema)
    .max(6)
    .optional()
    .default([]),
});

export type ConversationContextState = z.infer<
  typeof conversationContextStateSchema
>;

export const customerChatTurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(1800),
});

export const customerChatRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  sessionId: z.string().trim().min(1).max(120).optional(),
  locale: z.enum(["ar", "en"]).default("ar"),
  message: z
    .string()
    .trim()
    .max(AI_INPUT_LIMITS.maxChatMessageChars)
    .optional()
    .default(""),
  currentSlots: customerSearchSlotsSchema.partial().optional(),
  context: conversationContextStateSchema.partial().optional(),
  history: z
    .array(customerChatTurnSchema)
    .max(AI_INPUT_LIMITS.maxConversationHistoryTurns)
    .optional()
    .default([]),
  action: z.enum(["message", "update_slots", "new_topic"]).default("message"),
  stream: z.boolean().optional().default(false),
});

export type CustomerChatRequestInput = z.infer<typeof customerChatRequestSchema>;

function coerceNullableString(maxLen: number) {
  return z.preprocess(
    (v) => (typeof v === "string" ? v.trim().slice(0, maxLen) || null : null),
    z.string().max(maxLen).nullable(),
  );
}

function coerceEnumOrDefault<T extends readonly [string, ...string[]]>(
  values: T,
  fallback: T[number],
) {
  const allowed = new Set<string>(values);
  return z.preprocess(
    (v) => (typeof v === "string" && allowed.has(v.trim()) ? v.trim() : fallback),
    z.enum(values),
  );
}

function coerceNullableEnum<T extends readonly [string, ...string[]]>(values: T) {
  const allowed = new Set<string>(values);
  return z.preprocess(
    (v) => (typeof v === "string" && allowed.has(v.trim()) ? v.trim() : null),
    z.enum(values).nullable(),
  );
}

function coerceStringArray(maxItems: number, maxItemLen: number) {
  return z.preprocess((v) => {
    if (!Array.isArray(v)) return [];
    return v
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim().slice(0, maxItemLen))
      .filter(Boolean)
      .slice(0, maxItems);
  }, z.array(z.string().min(1).max(maxItemLen)).max(maxItems));
}

export const intentAnalysisAiOutputSchema = z.object({
  intent: coerceEnumOrDefault(CUSTOMER_INTENT_TYPES, "CLARIFICATION"),
  confidence: z.preprocess(
    (v) => (typeof v === "number" && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.75),
    z.number().min(0).max(1),
  ),
  topic: coerceNullableString(180),
  domain: coerceNullableString(64),
  extracted_entities: z
    .preprocess(
      (v) => (v && typeof v === "object" && !Array.isArray(v) ? v : {}),
      z.object({
        serviceType: coerceNullableString(160),
        specialty: coerceNullableString(160),
        deliveryType: coerceNullableEnum(["in_person", "remote", "both"] as const),
        city: coerceNullableString(80),
        area: coerceNullableString(100),
        maxBudget: z.preprocess(
          (v) =>
            typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 999_999_999
              ? v
              : null,
          z.number().min(0).max(999_999_999).nullable(),
        ),
        currencyCode: coerceNullableEnum(["YER", "USD", "SAR"] as const),
        providerNameOrSlug: coerceNullableString(120),
        keywords: coerceStringArray(12, 60),
      }),
    )
    .default(EMPTY_EXTRACTED_ENTITIES),
  missing_information: coerceStringArray(8, 60),
  required_action: coerceEnumOrDefault(CUSTOMER_REQUIRED_ACTIONS, "answer_directly"),
  should_search_services: z.preprocess((v) => v === true, z.boolean()),
  should_use_conversation_context: z.preprocess((v) => v === true, z.boolean()),
  helpType: coerceEnumOrDefault(
    [
      "explanation",
      "troubleshooting",
      "hire_provider",
      "compare_providers",
      "platform_support",
      "clarify",
      "conversation",
    ] as const,
    "conversation",
  ),
  isTopicChange: z.preprocess((v) => v === true, z.boolean()),
  continuesPreviousTopic: z.preprocess((v) => v === true, z.boolean()),
  needsClarification: z.preprocess((v) => v === true, z.boolean()),
  wantsServiceSearch: z.preprocess((v) => v === true, z.boolean()),
  comparisonFocus: coerceNullableEnum(["price", "rating", "verified", "overall"] as const),
  needSummary: coerceNullableString(240),
  categorySlug: coerceNullableString(120),
  subcategorySlug: coerceNullableString(120),
  subjectOrSpecialty: coerceNullableString(160),
  keywords: coerceStringArray(10, 60),
  deliveryType: coerceNullableEnum(["in_person", "remote", "both"] as const),
  city: coerceNullableString(80),
  area: coerceNullableString(100),
  maxBudget: z.preprocess(
    (v) =>
      typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 999_999_999
        ? v
        : null,
    z.number().min(0).max(999_999_999).nullable(),
  ),
  currencyCode: coerceNullableEnum(["YER", "USD", "SAR"] as const),
  requiresPhysicalLocation: z.preprocess((v) => v === true, z.boolean()),
  needsSubjectDetail: z.preprocess((v) => v === true, z.boolean()),
  friendlyAck: coerceNullableString(260),
  reasoning: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().slice(0, 260) : ""),
    z.string().max(260),
  ),
});

export type IntentAnalysisResult = z.infer<typeof intentAnalysisAiOutputSchema>;

/** Legacy alias preserved for internal compatibility. */
export const customerIntentAiOutputSchema = intentAnalysisAiOutputSchema;

export interface CustomerQuickOption {
  label: string;
  value: string;
  slotPatch?: Partial<CustomerSearchSlots>;
}

export interface CustomerChatResponse {
  conversationId: string | null;
  sessionId: string;
  intent: CustomerIntentType;
  topicChanged: boolean;
  activeTopic: string | null;
  reply: string;
  slots: CustomerSearchSlots;
  context: ConversationContextState;
  nextQuestionSlot: CustomerSlotQuestionKey | null;
  quickOptions: CustomerQuickOption[];
  readyToSearch: boolean;
  searchId: string | null;
  searchCriteriaUsed: RecommendationQueryCriteria | null;
  clearPreviousResults: boolean;
  recommendations: RecommendationEngineResult | null;
  source: "ai" | "fallback";
  /** Version of Master System Instructions active during this turn. */
  instructionsVersion?: string;
  /** Backend tools executed by the server orchestrator during this turn (never raw SQL). */
  toolsUsed?: string[];
  /** Sanitized public provider cards when `search_providers` executed. */
  providerResults?: Array<{
    id: string;
    slug: string;
    displayName: string;
    headlineAr: string | null;
    headlineEn: string | null;
    primarySpecialization: string | null;
    city: string | null;
    area: string | null;
    deliveryPreference: string;
    isVerified: boolean;
    isAvailable: boolean;
    rating: number | null;
    reviewCount: number;
    publishedServicesCount: number;
  }> | null;
  /** Privacy-preserving operational diagnostics proving genuine LLM execution. */
  diagnostics?: AiTurnDiagnostics;
}

export interface CustomerConversationSummary {
  id: string;
  title: string | null;
  locale: "ar" | "en";
  extractedCriteria: CustomerSearchSlots;
  updatedAt: string;
}
