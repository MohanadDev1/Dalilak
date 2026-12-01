import { calculateProviderProfileCompletion } from "@/features/providers/utils";
import {
  getTokenMatchVariants,
  matchArea,
  matchLocation,
  normalizeSearchText,
  tokenizeSearchQuery,
} from "@/features/search/utils";
import type { Locale, ProviderDeliveryPreference } from "@/types";
import type {
  RankedRecommendationItem,
  RecommendationCandidate,
  RecommendationDifferenceCode,
  RecommendationEngineResult,
  RecommendationQueryCriteria,
  RecommendationReasonCode,
  RecommendationScoreBreakdown,
  RecommendationWeights,
} from "./types";

/**
 * Default configurable ranking weights (sum = 1.00).
 * Every factor is grounded strictly in real Dalilak PostgreSQL data.
 */
export const DEFAULT_RECOMMENDATION_WEIGHTS: Readonly<RecommendationWeights> = {
  serviceRelevance: 0.26,
  specializationSkills: 0.16,
  locationFit: 0.14,
  deliveryFit: 0.1,
  ratingBayesian: 0.1,
  verificationStatus: 0.06,
  profileCompleteness: 0.05,
  realDemand: 0.05,
  budgetFit: 0.05,
  availability: 0.03,
} as const;

/**
 * Bayesian rating smoothing constants:
 * Prevents a provider with a single 5-star review from automatically outranking
 * a provider with many high ratings (e.g. 15 reviews at 4.8 stars).
 */
export const BAYESIAN_PRIOR_MEAN = 3.5;
export const BAYESIAN_PRIOR_WEIGHT = 5;

/**
 * Minimum real database `service_requests` thresholds required before
 * granting a "High Demand / الأكثر طلباً" badge. Zero fabricated badges.
 */
export const HIGH_DEMAND_THRESHOLDS = {
  minTotalRequests: 3,
  minCompletedRequests: 1,
  minRecentRequests30d: 2,
} as const;

/**
 * Computes Bayesian-smoothed rating normalized to [0, 1].
 * Unrated providers (0 reviews) receive a neutral 0.50 baseline.
 */
export function computeBayesianRatingNormalized(
  averageRating: number | null,
  reviewCount: number,
): number {
  if (
    averageRating === null ||
    !Number.isFinite(averageRating) ||
    !Number.isFinite(reviewCount) ||
    reviewCount <= 0
  ) {
    return 0.5;
  }

  const clampedAvg = Math.min(5, Math.max(1, averageRating));
  const bayesian =
    (BAYESIAN_PRIOR_WEIGHT * BAYESIAN_PRIOR_MEAN + reviewCount * clampedAvg) /
    (BAYESIAN_PRIOR_WEIGHT + reviewCount);

  return Math.min(1, Math.max(0, (bayesian - 1) / 4));
}

/**
 * Determines whether a service/provider qualifies for the real-data High Demand badge.
 */
export function qualifiesForHighDemandBadge(demand: {
  serviceTotalRequests: number;
  serviceCompletedRequests: number;
  serviceRecentRequests30d: number;
  providerTotalRequests: number;
  providerCompletedRequests: number;
  providerRecentRequests30d: number;
}): boolean {
  const effectiveTotal = Math.max(
    demand.serviceTotalRequests,
    demand.providerTotalRequests,
  );
  const effectiveCompleted = Math.max(
    demand.serviceCompletedRequests,
    demand.providerCompletedRequests,
  );
  const effectiveRecent = Math.max(
    demand.serviceRecentRequests30d,
    demand.providerRecentRequests30d,
  );

  return (
    effectiveTotal >= HIGH_DEMAND_THRESHOLDS.minTotalRequests &&
    (effectiveCompleted >= HIGH_DEMAND_THRESHOLDS.minCompletedRequests ||
      effectiveRecent >= HIGH_DEMAND_THRESHOLDS.minRecentRequests30d)
  );
}

/**
 * Normalizes custom weights and dynamically redistributes irrelevant factor weights
 * (for example, redistributing `locationFit` when customer requested a `remote` service,
 * or `budgetFit` when customer did not specify a budget).
 */
export function resolveEffectiveWeights(
  criteria: RecommendationQueryCriteria,
  overrides?: Partial<RecommendationWeights>,
): RecommendationWeights {
  const merged: RecommendationWeights = {
    ...DEFAULT_RECOMMENDATION_WEIGHTS,
    ...overrides,
  };

  // Location does not constrain remote services
  if (criteria.deliveryType === "remote" || !criteria.city) {
    merged.locationFit = 0;
  }

  // Budget weight applies only when customer provided a maxBudget
  if (criteria.maxBudget === null || criteria.maxBudget === undefined || criteria.maxBudget <= 0) {
    merged.budgetFit = 0;
  }

  // Delivery weight applies when deliveryType preference was stated
  if (!criteria.deliveryType) {
    merged.deliveryFit = 0;
  }

  const total = Object.values(merged).reduce(
    (sum, v) => sum + (Number.isFinite(v) && v > 0 ? v : 0),
    0,
  );

  if (total <= 0) {
    return { ...DEFAULT_RECOMMENDATION_WEIGHTS };
  }

  return {
    serviceRelevance: merged.serviceRelevance / total,
    specializationSkills: merged.specializationSkills / total,
    locationFit: merged.locationFit / total,
    deliveryFit: merged.deliveryFit / total,
    ratingBayesian: merged.ratingBayesian / total,
    verificationStatus: merged.verificationStatus / total,
    profileCompleteness: merged.profileCompleteness / total,
    realDemand: merged.realDemand / total,
    budgetFit: merged.budgetFit / total,
    availability: merged.availability / total,
  };
}

function tokenMatchRatio(tokens: readonly string[], targetText: string): number {
  if (tokens.length === 0) return 0;
  const normalizedTarget = normalizeSearchText(targetText);
  if (!normalizedTarget) return 0;

  let matchedCount = 0;
  for (const token of tokens) {
    const variants = getTokenMatchVariants(token);
    if (variants.some((v) => v.length >= 2 && normalizedTarget.includes(v))) {
      matchedCount += 1;
    }
  }
  return matchedCount / tokens.length;
}

function isDeliveryCompatible(
  serviceDelivery: ProviderDeliveryPreference,
  requestedDelivery: ProviderDeliveryPreference,
): boolean {
  if (requestedDelivery === "both") {
    return true;
  }
  return serviceDelivery === requestedDelivery || serviceDelivery === "both";
}

function computeBudgetScore(
  priceAmount: number | null,
  pricingModel: string,
  maxBudget: number | null | undefined,
): { score: number; exceedsBudget: boolean; withinBudget: boolean } {
  if (!maxBudget || maxBudget <= 0) {
    return { score: 0.5, exceedsBudget: false, withinBudget: false };
  }

  if (priceAmount === null || pricingModel === "custom_quote") {
    // Unknown/custom price is neutral, not flagged as exceeding budget
    return { score: 0.55, exceedsBudget: false, withinBudget: false };
  }

  if (priceAmount <= maxBudget) {
    // Reward prices comfortably inside budget
    const utilization = priceAmount / maxBudget;
    const score = utilization >= 0.35 ? 1.0 : 0.9;
    return { score, exceedsBudget: false, withinBudget: true };
  }

  // Above budget: decay smoothly, mark as exceeding budget
  const overrunRatio = (priceAmount - maxBudget) / maxBudget;
  const score = Math.max(0.05, 0.45 - overrunRatio * 0.4);
  return { score, exceedsBudget: true, withinBudget: false };
}

/**
 * Pure, auditable, 10-factor Recommendation Ranking Engine.
 * Operates strictly on real database candidates and separates exact matches from
 * near matches with explicit difference codes.
 */
export function rankRecommendationCandidates(params: {
  candidates: readonly RecommendationCandidate[];
  criteria: RecommendationQueryCriteria;
  locale: Locale;
  weightsOverride?: Partial<RecommendationWeights>;
}): RecommendationEngineResult {
  const { candidates, criteria, locale, weightsOverride } = params;
  const weights = resolveEffectiveWeights(criteria, weightsOverride);
  const limit = Math.max(1, Math.min(criteria.limit ?? 8, 24));

  const combinedQuery = [criteria.queryText, ...(criteria.keywords ?? [])]
    .filter(Boolean)
    .join(" ");
  const queryTokens = tokenizeSearchQuery(combinedQuery);

  const rankedItems: RankedRecommendationItem[] = [];

  for (const candidate of candidates) {
    const differences: RecommendationDifferenceCode[] = [];
    const matchReasons: RecommendationReasonCode[] = [];

    // 1. Service Relevance (title, description, category, subcategory)
    const serviceDoc = [
      candidate.titleAr,
      candidate.titleEn,
      candidate.descriptionAr,
      candidate.descriptionEn,
      candidate.categoryNameAr,
      candidate.categoryNameEn,
      candidate.subcategoryNameAr,
      candidate.subcategoryNameEn,
    ]
      .filter(Boolean)
      .join(" ");

    const titleDoc = [candidate.titleAr, candidate.titleEn]
      .filter(Boolean)
      .join(" ");

    const titleRatio = tokenMatchRatio(queryTokens, titleDoc);
    const serviceDocRatio = tokenMatchRatio(queryTokens, serviceDoc);
    const categoryExact =
      Boolean(criteria.categorySlug) &&
      candidate.categorySlug === criteria.categorySlug;
    const subcategoryExact =
      Boolean(criteria.subcategorySlug) &&
      candidate.subcategorySlug === criteria.subcategorySlug;

    let serviceRelevance = 0;
    if (queryTokens.length > 0) {
      serviceRelevance = Math.min(
        1,
        titleRatio * 0.55 +
          serviceDocRatio * 0.35 +
          (categoryExact ? 0.2 : 0) +
          (subcategoryExact ? 0.2 : 0),
      );
    } else if (subcategoryExact) {
      serviceRelevance = 1.0;
    } else if (categoryExact) {
      serviceRelevance = 0.85;
    } else {
      serviceRelevance = 0.5;
    }

    if (
      criteria.categorySlug &&
      candidate.categorySlug &&
      candidate.categorySlug !== criteria.categorySlug
    ) {
      differences.push("broader_category");
    }

    if (serviceRelevance >= 0.45) {
      matchReasons.push("service_match");
    }

    // 2. Provider Specialization & Skills Match
    const skillsDoc = [
      candidate.provider.primarySpecialization,
      candidate.provider.headlineAr,
      candidate.provider.headlineEn,
      ...candidate.provider.skills,
    ]
      .filter(Boolean)
      .join(" ");

    const skillsRatio =
      queryTokens.length > 0
        ? tokenMatchRatio(queryTokens, skillsDoc)
        : candidate.provider.skills.length > 0
          ? 0.65
          : 0.35;

    const specializationSkills = Math.min(
      1,
      skillsRatio * 0.85 + (candidate.provider.yearsOfExperience > 0 ? 0.15 : 0),
    );

    if (skillsRatio >= 0.35) {
      matchReasons.push("specialty_match");
    }

    // 3. Geographic Location Fit (enforced for in_person/unspecified when city is given; ignored for remote!)
    let locationFit = 0.5;
    const effectiveCity = candidate.city ?? candidate.provider.city;
    const effectiveArea = candidate.area ?? candidate.provider.area;

    if (criteria.deliveryType !== "remote" && criteria.city) {
      const cityMatched = matchLocation(effectiveCity, criteria.city);
      const areaMatched = criteria.area
        ? matchArea(effectiveArea, criteria.area)
        : false;

      if (cityMatched && areaMatched) {
        locationFit = 1.0;
        matchReasons.push("location_match");
      } else if (cityMatched) {
        locationFit = 0.88;
        matchReasons.push("location_match");
      } else {
        locationFit = 0.0;
        differences.push("different_city");
      }
    }

    // 4. Delivery Mode Fit
    let deliveryFit = 0.7;
    if (criteria.deliveryType) {
      if (isDeliveryCompatible(candidate.deliveryType, criteria.deliveryType)) {
        deliveryFit =
          candidate.deliveryType === criteria.deliveryType ? 1.0 : 0.9;
        matchReasons.push("delivery_match");
      } else {
        deliveryFit = 0.0;
        differences.push("different_delivery_mode");
      }
    }

    // 5. Bayesian Real Rating (strictly separated from verification!)
    const ratingBayesian = computeBayesianRatingNormalized(
      candidate.averageRating,
      candidate.reviewCount,
    );
    if (
      candidate.averageRating !== null &&
      candidate.reviewCount >= 2 &&
      candidate.averageRating >= 4.2
    ) {
      matchReasons.push("strong_rating");
    }

    // 6. Verification Status (distinct from rating)
    const verificationStatus = candidate.provider.isVerified ? 1.0 : 0.0;
    if (candidate.provider.isVerified) {
      matchReasons.push("verified_provider");
    }

    // 7. Profile Completeness (using Dalilak's canonical completion calculator)
    const completion = calculateProviderProfileCompletion({
      headlineAr: candidate.provider.headlineAr,
      headlineEn: candidate.provider.headlineEn,
      bioAr: candidate.provider.bioAr,
      bioEn: candidate.provider.bioEn,
      primarySpecialization: candidate.provider.primarySpecialization,
      primaryCategoryId: candidate.provider.primaryCategoryId,
      skills: candidate.provider.skills,
      yearsOfExperience: candidate.provider.yearsOfExperience,
      experienceSummary: candidate.provider.experienceSummary,
      city: candidate.provider.city,
      area: candidate.provider.area,
      qualificationsCount: candidate.demand.qualificationsCount,
    });
    const profileCompleteness = Math.min(
      1,
      completion.percentage / 100 +
        (candidate.demand.portfolioCount > 0 ? 0.1 : 0),
    );
    if (completion.percentage >= 80) {
      matchReasons.push("complete_profile");
    }

    // 8. Real Demand Signals (log-scaled from real service_requests only)
    const realRequestCount = Math.max(
      candidate.demand.serviceTotalRequests,
      candidate.demand.providerTotalRequests,
    );
    const hasHighDemandBadge = qualifiesForHighDemandBadge(candidate.demand);
    const realDemand =
      realRequestCount > 0
        ? Math.min(
            1,
            Math.log1p(realRequestCount) / Math.log1p(15) * 0.7 +
              Math.min(1, candidate.demand.providerCompletedRequests / 5) * 0.3,
          )
        : 0;
    if (hasHighDemandBadge) {
      matchReasons.push("high_demand");
    }

    // 9. Budget Fit
    const budgetEval = computeBudgetScore(
      candidate.priceAmount,
      candidate.pricingModel,
      criteria.maxBudget,
    );
    const budgetFit = budgetEval.score;
    if (budgetEval.exceedsBudget) {
      differences.push("above_budget");
    } else if (budgetEval.withinBudget) {
      matchReasons.push("within_budget");
    }

    // 10. Real Availability
    const availability = candidate.provider.isAvailable ? 1.0 : 0.2;
    if (candidate.provider.isAvailable) {
      matchReasons.push("available_now");
    }

    const breakdown: RecommendationScoreBreakdown = {
      serviceRelevance: Number((serviceRelevance * weights.serviceRelevance * 100).toFixed(2)),
      specializationSkills: Number(
        (specializationSkills * weights.specializationSkills * 100).toFixed(2),
      ),
      locationFit: Number((locationFit * weights.locationFit * 100).toFixed(2)),
      deliveryFit: Number((deliveryFit * weights.deliveryFit * 100).toFixed(2)),
      ratingBayesian: Number((ratingBayesian * weights.ratingBayesian * 100).toFixed(2)),
      verificationStatus: Number(
        (verificationStatus * weights.verificationStatus * 100).toFixed(2),
      ),
      profileCompleteness: Number(
        (profileCompleteness * weights.profileCompleteness * 100).toFixed(2),
      ),
      realDemand: Number((realDemand * weights.realDemand * 100).toFixed(2)),
      budgetFit: Number((budgetFit * weights.budgetFit * 100).toFixed(2)),
      availability: Number((availability * weights.availability * 100).toFixed(2)),
    };

    const totalScore = Number(
      Object.values(breakdown)
        .reduce((acc, val) => acc + val, 0)
        .toFixed(2),
    );

    // Filter out completely unrelated noise when text query was supplied and no category matched
    const hasRelevantSignal =
      queryTokens.length === 0 ||
      serviceRelevance >= 0.12 ||
      skillsRatio >= 0.2 ||
      categoryExact;

    if (!hasRelevantSignal) {
      continue;
    }

    const matchTier: "exact" | "near" =
      differences.length === 0 ? "exact" : "near";

    // Prioritize explicit customer-filter match reasons so budget/location/delivery
    // matches are never truncated ahead of generic profile badges.
    const REASON_PRIORITY: Readonly<Record<RecommendationReasonCode, number>> = {
      service_match: 1,
      specialty_match: 2,
      location_match: 3,
      delivery_match: 4,
      within_budget: 5,
      strong_rating: 6,
      verified_provider: 7,
      high_demand: 8,
      complete_profile: 9,
      available_now: 10,
    };
    const prioritizedReasons = [...matchReasons]
      .sort((a, b) => REASON_PRIORITY[a] - REASON_PRIORITY[b])
      .slice(0, 6);

    rankedItems.push({
      serviceId: candidate.serviceId,
      serviceSlug: candidate.serviceSlug,
      titleAr: candidate.titleAr,
      titleEn: candidate.titleEn,
      descriptionAr: candidate.descriptionAr,
      descriptionEn: candidate.descriptionEn,
      categoryNameAr: candidate.categoryNameAr,
      categoryNameEn: candidate.categoryNameEn,
      subcategoryNameAr: candidate.subcategoryNameAr,
      subcategoryNameEn: candidate.subcategoryNameEn,
      pricingModel: candidate.pricingModel,
      priceAmount: candidate.priceAmount,
      currencyCode: candidate.currencyCode,
      pricingUnit: candidate.pricingUnit,
      deliveryType: candidate.deliveryType,
      city: effectiveCity,
      area: effectiveArea,
      coverImageUrl: candidate.coverImageUrl,
      provider: {
        id: candidate.provider.id,
        slug: candidate.provider.slug,
        displayName: candidate.provider.displayName,
        avatarUrl: candidate.provider.avatarUrl,
        headlineAr: candidate.provider.headlineAr,
        headlineEn: candidate.provider.headlineEn,
        primarySpecialization: candidate.provider.primarySpecialization,
        city: candidate.provider.city,
        area: candidate.provider.area,
        yearsOfExperience: candidate.provider.yearsOfExperience,
        isVerified: candidate.provider.isVerified,
        isAvailable: candidate.provider.isAvailable,
      },
      averageRating: candidate.averageRating,
      reviewCount: candidate.reviewCount,
      hasHighDemandBadge,
      realRequestCount,
      profileCompletionPercent: completion.percentage,
      isSponsored: false,
      matchTier,
      totalScore,
      breakdown,
      matchReasons: prioritizedReasons,
      differences,
    });
  }

  // Exact matches ALWAYS outrank near matches; within same tier sort by score DESC
  rankedItems.sort((a, b) => {
    if (a.matchTier !== b.matchTier) {
      return a.matchTier === "exact" ? -1 : 1;
    }
    if (b.totalScore !== a.totalScore) {
      return b.totalScore - a.totalScore;
    }
    if (b.reviewCount !== a.reviewCount) {
      return b.reviewCount - a.reviewCount;
    }
    if (a.provider.isVerified !== b.provider.isVerified) {
      return a.provider.isVerified ? -1 : 1;
    }
    return a.serviceId.localeCompare(b.serviceId);
  });

  const exactItems = rankedItems.filter((item) => item.matchTier === "exact");
  const nearItems = rankedItems.filter((item) => item.matchTier === "near");

  // Prefer returning exact matches when available; fall back transparently to near matches only if 0 exact matches exist
  const finalItems =
    exactItems.length > 0
      ? exactItems.slice(0, limit)
      : nearItems.slice(0, limit);

  const matchStatus: "exact" | "near" | "no_results" =
    exactItems.length > 0
      ? "exact"
      : nearItems.length > 0
        ? "near"
        : "no_results";

  let notice: string | null = null;
  if (matchStatus === "near") {
    notice =
      locale === "ar"
        ? "لم نجد نتائج مطابقة لجميع الشروط بدقة، لكن هذه أقرب الخيارات المتاحة حالياً في دليلك مع توضيح الاختلافات."
        : "We did not find exact matches for every criterion, so here are the closest available options on Dalilak with differences clearly marked.";
  } else if (matchStatus === "no_results") {
    notice =
      locale === "ar"
        ? "لا توجد حالياً خدمات أو مقدمو خدمات مطابقون لهذا الطلب في منصة دليلك. يمكنك تعديل معايير البحث أو استعراض التصنيفات المتاحة."
        : "No services or providers currently match this request on Dalilak. You can adjust your criteria or browse available categories.";
  }

  return {
    matchStatus,
    items: finalItems,
    exactCount: exactItems.length,
    nearCount: nearItems.length,
    weightsUsed: weights,
    notice,
    locale,
  };
}
