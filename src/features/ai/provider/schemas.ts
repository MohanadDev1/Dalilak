import { z } from "zod";

import { AI_INPUT_LIMITS } from "@/lib/ai/config";

export const aiLocaleSchema = z.enum(["ar", "en"]).default("ar");

export const serviceDraftRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(5)
    .max(AI_INPUT_LIMITS.maxServicePromptChars),
  locale: aiLocaleSchema,
  currentCategoryId: z.string().trim().max(80).optional(),
  providerCity: z.string().trim().max(80).optional(),
  providerArea: z.string().trim().max(100).optional(),
  providerDeliveryPreference: z
    .enum(["in_person", "remote", "both"])
    .optional(),
});

export type ServiceDraftRequestInput = z.infer<typeof serviceDraftRequestSchema>;

export const serviceDraftAiOutputSchema = z.object({
  titleAr: z.string().trim().min(3).max(160),
  titleEn: z.string().trim().max(160).default(""),
  descriptionAr: z.string().trim().min(15).max(3000),
  descriptionEn: z.string().trim().max(3000).default(""),
  categorySlug: z.string().trim().max(120).nullable().default(null),
  subcategorySlug: z.string().trim().max(120).nullable().default(null),
  pricingModel: z
    .enum(["fixed", "starting_at", "hourly", "custom_quote"])
    .nullable()
    .default(null),
  priceAmount: z.number().min(0).max(999_999_999).nullable().default(null),
  currencyCode: z.enum(["YER", "USD", "SAR"]).nullable().default(null),
  pricingUnit: z.string().trim().max(60).nullable().default(null),
  deliveryType: z
    .enum(["in_person", "remote", "both"])
    .nullable()
    .default(null),
  city: z.string().trim().max(80).nullable().default(null),
  area: z.string().trim().max(100).nullable().default(null),
  specialization: z.string().trim().max(120).nullable().default(null),
  keywords: z.array(z.string().trim().min(1).max(60)).max(10).default([]),
  missingInfoHints: z.array(z.string().trim().min(1).max(200)).max(8).default([]),
  confidence: z.number().min(0).max(1).default(0.75),
  needsClarification: z.boolean().default(false),
  clarificationQuestion: z.string().trim().max(260).nullable().default(null),
});

export interface ServiceDraftSuggestion {
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  categoryId: string | null;
  categoryNameAr: string | null;
  categoryNameEn: string | null;
  subcategoryId: string | null;
  subcategoryNameAr: string | null;
  subcategoryNameEn: string | null;
  pricingModel: "fixed" | "starting_at" | "hourly" | "custom_quote" | null;
  priceAmount: number | null;
  currencyCode: "YER" | "USD" | "SAR" | null;
  pricingUnit: string | null;
  deliveryType: "in_person" | "remote" | "both" | null;
  city: string | null;
  area: string | null;
  specialization: string | null;
  keywords: string[];
  missingInfoHints: string[];
  confidence: number;
  needsClarification: boolean;
  clarificationQuestion: string | null;
  source: "ai" | "fallback";
}

export const categoryCheckRequestSchema = z.object({
  titleAr: z.string().trim().max(AI_INPUT_LIMITS.maxServiceTitleChars).default(""),
  titleEn: z.string().trim().max(AI_INPUT_LIMITS.maxServiceTitleChars).default(""),
  descriptionAr: z
    .string()
    .trim()
    .max(AI_INPUT_LIMITS.maxServiceDescriptionChars)
    .default(""),
  descriptionEn: z
    .string()
    .trim()
    .max(AI_INPUT_LIMITS.maxServiceDescriptionChars)
    .default(""),
  selectedCategoryId: z.string().trim().min(1).max(80),
  selectedSubcategoryId: z.string().trim().max(80).optional().default(""),
  locale: aiLocaleSchema,
});

export type CategoryCheckRequestInput = z.infer<typeof categoryCheckRequestSchema>;

export const categoryCheckAiOutputSchema = z.object({
  isMismatch: z.boolean(),
  suggestedCategorySlug: z.string().trim().max(120).nullable().default(null),
  suggestedSubcategorySlug: z.string().trim().max(120).nullable().default(null),
  confidence: z.number().min(0).max(1),
  reasonAr: z.string().trim().max(400).default(""),
  reasonEn: z.string().trim().max(400).default(""),
  needsClarification: z.boolean().default(false),
  clarificationQuestionAr: z.string().trim().max(260).nullable().default(null),
  clarificationQuestionEn: z.string().trim().max(260).nullable().default(null),
});

export interface CategoryCheckResult {
  isMismatch: boolean;
  confidence: number;
  selectedCategoryId: string;
  selectedCategoryNameAr: string | null;
  selectedCategoryNameEn: string | null;
  suggestedCategoryId: string | null;
  suggestedCategoryNameAr: string | null;
  suggestedCategoryNameEn: string | null;
  suggestedSubcategoryId: string | null;
  suggestedSubcategoryNameAr: string | null;
  suggestedSubcategoryNameEn: string | null;
  reason: string;
  needsClarification: boolean;
  clarificationQuestion: string | null;
  source: "ai" | "fallback";
}

export const WRITING_ASSISTANT_FIELD_TYPES = [
  "service_description",
  "profile_bio",
  "experience_summary",
  "portfolio_description",
] as const;

export type WritingAssistantFieldType =
  (typeof WRITING_ASSISTANT_FIELD_TYPES)[number];

export const WRITING_FIELD_MAX_CHARS: Readonly<
  Record<WritingAssistantFieldType, number>
> = {
  service_description: 3000,
  profile_bio: 2000,
  experience_summary: 2000,
  portfolio_description: 2000,
} as const;

export const CONTEXTUAL_WRITING_CORE_ACTIONS = [
  "generate",
  "improve",
  "shorten",
  "expand",
  "fix_grammar",
  "translate",
] as const;

export type ContextualWritingCoreAction =
  (typeof CONTEXTUAL_WRITING_CORE_ACTIONS)[number];

export const DESCRIPTION_REFINE_ACTIONS = [
  "generate",
  "improve",
  "rewrite_professional",
  "fix_grammar",
  "fix_spelling",
  "shorten",
  "expand",
  "translate",
  "clarify",
  "extract_highlights",
  "suggest_title",
] as const;

export type DescriptionRefineAction = (typeof DESCRIPTION_REFINE_ACTIONS)[number];

export const descriptionRefineRequestSchema = z.object({
  action: z.enum(DESCRIPTION_REFINE_ACTIONS),
  fieldType: z
    .enum(WRITING_ASSISTANT_FIELD_TYPES)
    .default("service_description"),
  targetLanguage: z.enum(["ar", "en"]).default("ar"),
  locale: aiLocaleSchema,
  currentTitle: z
    .string()
    .trim()
    .max(AI_INPUT_LIMITS.maxServiceTitleChars)
    .default(""),
  currentDescription: z
    .string()
    .trim()
    .max(AI_INPUT_LIMITS.maxServiceDescriptionChars)
    .default(""),
  counterpartText: z
    .string()
    .trim()
    .max(AI_INPUT_LIMITS.maxServiceDescriptionChars)
    .optional()
    .default(""),
  userPrompt: z.string().trim().max(600).optional().default(""),
  categoryName: z.string().trim().max(120).optional(),
  subcategoryName: z.string().trim().max(120).optional(),
  specialization: z.string().trim().max(120).optional(),
  skills: z
    .array(z.string().trim().min(1).max(60))
    .max(25)
    .optional()
    .default([]),
  yearsOfExperience: z.number().int().min(0).max(70).optional(),
  deliveryType: z.enum(["in_person", "remote", "both"]).optional(),
  city: z.string().trim().max(80).optional(),
  pricingSummary: z.string().trim().max(120).optional(),
  maxChars: z.number().int().min(80).max(3000).optional(),
});

export type DescriptionRefineRequestInput = z.infer<
  typeof descriptionRefineRequestSchema
>;

/**
 * Evaluates whether the caller supplied sufficient existing text or form context
 * for the requested AI writing action (shared between UI and server validation).
 */
export function hasSufficientWritingContext(params: {
  action: DescriptionRefineAction;
  currentDescription?: string;
  counterpartText?: string;
  userPrompt?: string;
  currentTitle?: string;
  categoryName?: string;
  subcategoryName?: string;
  specialization?: string;
  skills?: readonly string[];
}): boolean {
  const desc = (params.currentDescription ?? "").trim();
  const counterpart = (params.counterpartText ?? "").trim();
  const prompt = (params.userPrompt ?? "").trim();
  const title = (params.currentTitle ?? "").trim();
  const spec = (params.specialization ?? "").trim();
  const cat = (params.categoryName ?? "").trim();
  const sub = (params.subcategoryName ?? "").trim();
  const skillsCount = (params.skills ?? []).filter((s) => s.trim().length > 0).length;

  if (params.action === "translate") {
    return desc.length >= 3 || counterpart.length >= 3;
  }

  if (params.action === "generate") {
    return (
      prompt.length >= 5 ||
      desc.length >= 8 ||
      counterpart.length >= 10 ||
      title.length >= 3 ||
      spec.length >= 2 ||
      (skillsCount >= 1 && Boolean(cat || sub)) ||
      skillsCount >= 2
    );
  }

  return desc.length >= 5;
}

/**
 * Clamps AI-generated text strictly within the target field's character limit
 * at a clean sentence or word boundary without mid-word truncation.
 */
export function clampWritingTextToLimit(text: string, maxChars: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxChars) {
    return trimmed;
  }
  const sliced = trimmed.slice(0, maxChars);
  const lastSentenceBreak = Math.max(
    sliced.lastIndexOf("."),
    sliced.lastIndexOf("؟"),
    sliced.lastIndexOf("!"),
    sliced.lastIndexOf("\n"),
  );
  if (lastSentenceBreak >= Math.floor(maxChars * 0.7)) {
    return sliced.slice(0, lastSentenceBreak + 1).trim();
  }
  const lastSpace = sliced.lastIndexOf(" ");
  if (lastSpace >= Math.floor(maxChars * 0.7)) {
    return sliced.slice(0, lastSpace).trim();
  }
  return sliced.trim();
}

export const descriptionRefineAiOutputSchema = z.object({
  refinedText: z.string().trim().max(3000).default(""),
  highlights: z.array(z.string().trim().min(1).max(180)).max(8).default([]),
  suggestedTitles: z.array(z.string().trim().min(3).max(160)).max(5).default([]),
  summaryOfChanges: z.string().trim().max(300).default(""),
});

export interface DescriptionRefineResult {
  action: DescriptionRefineAction;
  fieldType?: WritingAssistantFieldType;
  targetLanguage: "ar" | "en";
  originalText: string;
  refinedText: string;
  highlights: string[];
  suggestedTitles: string[];
  summaryOfChanges: string;
  source: "ai" | "fallback";
}

export const profileImproveRequestSchema = z.object({
  locale: aiLocaleSchema,
  displayName: z.string().trim().max(120).default(""),
  primaryCategoryName: z.string().trim().max(120).default(""),
  primarySpecialization: z.string().trim().max(120).default(""),
  headlineAr: z.string().trim().max(200).default(""),
  headlineEn: z.string().trim().max(200).default(""),
  bioAr: z.string().trim().max(AI_INPUT_LIMITS.maxProfileBioChars).default(""),
  bioEn: z.string().trim().max(AI_INPUT_LIMITS.maxProfileBioChars).default(""),
  experienceSummary: z.string().trim().max(1500).default(""),
  yearsOfExperience: z.number().int().min(0).max(70).default(0),
  skills: z.array(z.string().trim().max(60)).max(20).default([]),
  city: z.string().trim().max(80).default(""),
  area: z.string().trim().max(100).default(""),
  qualificationsCount: z.number().int().min(0).max(100).default(0),
});

export type ProfileImproveRequestInput = z.infer<typeof profileImproveRequestSchema>;

export const profileImproveAiOutputSchema = z.object({
  headlineAr: z.string().trim().max(140).nullable().default(null),
  headlineEn: z.string().trim().max(140).nullable().default(null),
  bioAr: z.string().trim().max(2000).nullable().default(null),
  bioEn: z.string().trim().max(2000).nullable().default(null),
  experienceSummary: z.string().trim().max(1000).nullable().default(null),
  organizedSkills: z.array(z.string().trim().min(1).max(60)).max(15).default([]),
  missingFields: z.array(z.string().trim().min(1).max(180)).max(8).default([]),
  clarityTips: z.array(z.string().trim().min(1).max(220)).max(6).default([]),
});

export interface ProfileImproveResult {
  headlineAr: string | null;
  headlineEn: string | null;
  bioAr: string | null;
  bioEn: string | null;
  experienceSummary: string | null;
  organizedSkills: string[];
  missingFields: string[];
  clarityTips: string[];
  source: "ai" | "fallback";
}

export const replySuggestRequestSchema = z.object({
  locale: aiLocaleSchema,
  serviceId: z.string().uuid().optional(),
  requestId: z.string().uuid().optional(),
  customerMessage: z
    .string()
    .trim()
    .min(3)
    .max(AI_INPUT_LIMITS.maxCustomerInquiryChars),
  tone: z.enum(["professional", "friendly", "concise"]).default("professional"),
});

export type ReplySuggestRequestInput = z.infer<typeof replySuggestRequestSchema>;

export const replySuggestAiOutputSchema = z.object({
  suggestedReply: z.string().trim().min(5).max(1500),
  usedFacts: z.array(z.string().trim().min(1).max(180)).max(8).default([]),
  missingDetailsNote: z.string().trim().max(260).nullable().default(null),
});

export interface ReplySuggestResult {
  suggestedReply: string;
  usedFacts: string[];
  missingDetailsNote: string | null;
  serviceTitle: string | null;
  source: "ai" | "fallback";
}
