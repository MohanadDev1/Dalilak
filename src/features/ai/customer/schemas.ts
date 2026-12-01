import { z } from "zod";

import { AI_INPUT_LIMITS } from "@/lib/ai/config";
import type { RecommendationEngineResult } from "@/features/ai/recommendations/types";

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

export type CustomerSlotQuestionKey =
  | "need"
  | "deliveryType"
  | "city"
  | "subjectOrSpecialty";

export const customerChatTurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(1200),
});

export const customerChatRequestSchema = z.object({
  conversationId: z.string().uuid().optional(),
  locale: z.enum(["ar", "en"]).default("ar"),
  message: z
    .string()
    .trim()
    .max(AI_INPUT_LIMITS.maxChatMessageChars)
    .optional()
    .default(""),
  currentSlots: customerSearchSlotsSchema.partial().optional(),
  history: z
    .array(customerChatTurnSchema)
    .max(AI_INPUT_LIMITS.maxConversationHistoryTurns)
    .optional()
    .default([]),
  action: z.enum(["message", "update_slots"]).default("message"),
});

export type CustomerChatRequestInput = z.infer<typeof customerChatRequestSchema>;

export const customerIntentAiOutputSchema = z.object({
  needSummary: z.string().trim().max(240).nullable().default(null),
  categorySlug: z.string().trim().max(120).nullable().default(null),
  subcategorySlug: z.string().trim().max(120).nullable().default(null),
  subjectOrSpecialty: z.string().trim().max(160).nullable().default(null),
  keywords: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
  deliveryType: z.enum(["in_person", "remote", "both"]).nullable().default(null),
  city: z.string().trim().max(80).nullable().default(null),
  area: z.string().trim().max(100).nullable().default(null),
  maxBudget: z.number().min(0).max(999_999_999).nullable().default(null),
  currencyCode: z.enum(["YER", "USD", "SAR"]).nullable().default(null),
  requiresPhysicalLocation: z.boolean().default(false),
  needsSubjectDetail: z.boolean().default(false),
  isAmbiguous: z.boolean().default(false),
  friendlyAck: z.string().trim().max(260).nullable().default(null),
});

export interface CustomerQuickOption {
  label: string;
  value: string;
  slotPatch?: Partial<CustomerSearchSlots>;
}

export interface CustomerChatResponse {
  conversationId: string | null;
  reply: string;
  slots: CustomerSearchSlots;
  nextQuestionSlot: CustomerSlotQuestionKey | null;
  quickOptions: CustomerQuickOption[];
  readyToSearch: boolean;
  recommendations: RecommendationEngineResult | null;
  source: "ai" | "fallback";
}

export interface CustomerConversationSummary {
  id: string;
  title: string | null;
  locale: "ar" | "en";
  extractedCriteria: CustomerSearchSlots;
  updatedAt: string;
}
