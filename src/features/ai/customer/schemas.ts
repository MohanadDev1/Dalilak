import { z } from "zod";

import { AI_INPUT_LIMITS } from "@/lib/ai/config";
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
});

export type CustomerChatRequestInput = z.infer<typeof customerChatRequestSchema>;

export const intentAnalysisAiOutputSchema = z.object({
  intent: customerIntentTypeSchema.nullish().transform((v) => v ?? "CLARIFICATION"),
  confidence: z.number().min(0).max(1).nullish().transform((v) => v ?? 0.75),
  topic: z.string().trim().max(180).nullish().transform((v) => v ?? null),
  domain: z.string().trim().max(64).nullish().transform((v) => v ?? null),
  extracted_entities: extractedIntentEntitiesSchema
    .nullish()
    .transform((v) => v ?? { ...EMPTY_EXTRACTED_ENTITIES, keywords: [] }),
  missing_information: z
    .array(z.string().trim().min(1).max(60))
    .max(8)
    .nullish()
    .transform((v) => v ?? []),
  required_action: customerRequiredActionSchema
    .nullish()
    .transform((v) => v ?? "answer_directly"),
  should_search_services: z.boolean().nullish().transform((v) => v ?? false),
  should_use_conversation_context: z
    .boolean()
    .nullish()
    .transform((v) => v ?? false),
  helpType: z
    .enum([
      "explanation",
      "troubleshooting",
      "hire_provider",
      "compare_providers",
      "platform_support",
      "clarify",
      "conversation",
    ])
    .nullish()
    .transform((v) => v ?? "conversation"),
  isTopicChange: z.boolean().nullish().transform((v) => v ?? false),
  continuesPreviousTopic: z.boolean().nullish().transform((v) => v ?? false),
  needsClarification: z.boolean().nullish().transform((v) => v ?? false),
  wantsServiceSearch: z.boolean().nullish().transform((v) => v ?? false),
  comparisonFocus: z
    .enum(["price", "rating", "verified", "overall"])
    .nullish()
    .transform((v) => v ?? null),
  needSummary: z.string().trim().max(240).nullish().transform((v) => v ?? null),
  categorySlug: z.string().trim().max(120).nullish().transform((v) => v ?? null),
  subcategorySlug: z
    .string()
    .trim()
    .max(120)
    .nullish()
    .transform((v) => v ?? null),
  subjectOrSpecialty: z
    .string()
    .trim()
    .max(160)
    .nullish()
    .transform((v) => v ?? null),
  keywords: z
    .array(z.string().trim().min(1).max(60))
    .max(10)
    .nullish()
    .transform((v) => v ?? []),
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
  requiresPhysicalLocation: z.boolean().nullish().transform((v) => v ?? false),
  needsSubjectDetail: z.boolean().nullish().transform((v) => v ?? false),
  friendlyAck: z.string().trim().max(260).nullish().transform((v) => v ?? null),
  reasoning: z.string().trim().max(260).nullish().transform((v) => v ?? ""),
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
}

export interface CustomerConversationSummary {
  id: string;
  title: string | null;
  locale: "ar" | "en";
  extractedCriteria: CustomerSearchSlots;
  updatedAt: string;
}
