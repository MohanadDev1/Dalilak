import { extractMeaningfulSearchTokens } from "@/features/ai/recommendations/scoring";
import type { RecommendationQueryCriteria } from "@/features/ai/recommendations/types";
import type { CustomerSearchSlots } from "./schemas";

/**
 * Pure builder converting active `CustomerSearchSlots` into clean, stopword-free,
 * specificity-ordered `RecommendationQueryCriteria`.
 */
export function buildServiceSearchCriteria(
  slots: CustomerSearchSlots,
  limit = 8,
): RecommendationQueryCriteria {
  const subjectTokens = slots.subjectOrSpecialty
    ? extractMeaningfulSearchTokens(slots.subjectOrSpecialty)
    : [];

  const rawKeywords = Array.from(
    new Set(
      [
        ...(slots.subjectOrSpecialty ? [slots.subjectOrSpecialty] : []),
        ...subjectTokens,
        ...(slots.keywords ?? []),
      ]
        .map((k) => k.trim())
        .filter((k) => extractMeaningfulSearchTokens(k).length > 0),
    ),
  );

  const primaryParts = [
    slots.subjectOrSpecialty,
    slots.needSummary,
    rawKeywords[0],
  ].filter((v): v is string => Boolean(v && extractMeaningfulSearchTokens(v).length > 0));

  const queryText = primaryParts[0] ?? "";

  return {
    queryText,
    categorySlug: slots.categorySlug,
    subcategorySlug: slots.subcategorySlug,
    keywords: rawKeywords.slice(0, 10),
    deliveryType: slots.deliveryType,
    city: slots.deliveryType === "remote" ? null : slots.city,
    area: slots.deliveryType === "remote" ? null : slots.area,
    maxBudget: slots.maxBudget,
    currencyCode: slots.currencyCode,
    limit: Math.max(1, Math.min(limit, 12)),
  };
}
