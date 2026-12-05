import "server-only";

import crypto from "node:crypto";

import { executeAiRecommendations } from "@/features/ai/recommendations/queries";
import { buildRecommendationCriteriaFingerprint } from "@/features/ai/recommendations/scoring";
import type {
  RecommendationEngineResult,
  RecommendationQueryCriteria,
} from "@/features/ai/recommendations/types";
import type { Locale } from "@/types";
import type { CustomerSearchSlots } from "./schemas";
import { buildServiceSearchCriteria } from "./search-criteria";

export { buildServiceSearchCriteria };

export interface IsolatedServiceSearchOutput {
  searchId: string;
  criteriaFingerprint: string;
  criteriaUsed: RecommendationQueryCriteria;
  recommendations: RecommendationEngineResult;
}

/**
 * Service Search Service:
 * Always executes a brand-new, isolated database search with a unique `searchId`
 * and full criteria fingerprint — strictly preventing stale result reuse across
 * turns, topics, or users.
 */
export async function executeIsolatedServiceSearch(params: {
  slots: CustomerSearchSlots;
  locale: Locale;
  limit?: number;
  useAuthenticatedClient?: boolean;
}): Promise<IsolatedServiceSearchOutput> {
  const searchId = crypto.randomUUID();
  const criteriaUsed = buildServiceSearchCriteria(params.slots, params.limit ?? 8);
  const criteriaFingerprint = buildRecommendationCriteriaFingerprint(criteriaUsed);

  const recommendations = await executeAiRecommendations({
    criteria: criteriaUsed,
    locale: params.locale,
    searchId,
    useAuthenticatedClient: params.useAuthenticatedClient,
  });

  return {
    searchId,
    criteriaFingerprint,
    criteriaUsed,
    recommendations,
  };
}
