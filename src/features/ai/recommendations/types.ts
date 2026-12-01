import type {
  Locale,
  ProviderDeliveryPreference,
  ProviderVerificationStatus,
  ServicePricingModel,
} from "@/types";

export interface RecommendationWeights {
  serviceRelevance: number;
  specializationSkills: number;
  locationFit: number;
  deliveryFit: number;
  ratingBayesian: number;
  verificationStatus: number;
  profileCompleteness: number;
  realDemand: number;
  budgetFit: number;
  availability: number;
}

export interface RecommendationQueryCriteria {
  queryText: string;
  categorySlug?: string | null;
  subcategorySlug?: string | null;
  keywords?: readonly string[];
  deliveryType?: ProviderDeliveryPreference | null;
  city?: string | null;
  area?: string | null;
  maxBudget?: number | null;
  currencyCode?: "YER" | "USD" | "SAR" | null;
  limit?: number;
}

export interface RecommendationDemandSignal {
  serviceTotalRequests: number;
  serviceCompletedRequests: number;
  serviceRecentRequests30d: number;
  providerTotalRequests: number;
  providerCompletedRequests: number;
  providerRecentRequests30d: number;
  qualificationsCount: number;
  portfolioCount: number;
}

export interface RecommendationCandidate {
  serviceId: string;
  serviceSlug: string;
  titleAr: string;
  titleEn: string | null;
  descriptionAr: string;
  descriptionEn: string | null;
  categoryId: string;
  categorySlug: string | null;
  categoryNameAr: string | null;
  categoryNameEn: string | null;
  subcategoryId: string | null;
  subcategorySlug: string | null;
  subcategoryNameAr: string | null;
  subcategoryNameEn: string | null;
  pricingModel: ServicePricingModel;
  priceAmount: number | null;
  currencyCode: string;
  pricingUnit: string | null;
  deliveryType: ProviderDeliveryPreference;
  city: string | null;
  area: string | null;
  coverImageUrl: string | null;
  provider: {
    id: string;
    slug: string;
    displayName: string;
    avatarUrl: string | null;
    headlineAr: string | null;
    headlineEn: string | null;
    bioAr: string | null;
    bioEn: string | null;
    primaryCategoryId: string | null;
    primarySpecialization: string | null;
    skills: readonly string[];
    yearsOfExperience: number;
    experienceSummary: string | null;
    city: string | null;
    area: string | null;
    deliveryPreference: ProviderDeliveryPreference;
    verificationStatus: ProviderVerificationStatus;
    isVerified: boolean;
    isAvailable: boolean;
  };
  averageRating: number | null;
  reviewCount: number;
  demand: RecommendationDemandSignal;
}

export type RecommendationReasonCode =
  | "service_match"
  | "specialty_match"
  | "location_match"
  | "delivery_match"
  | "strong_rating"
  | "verified_provider"
  | "complete_profile"
  | "high_demand"
  | "within_budget"
  | "available_now";

export type RecommendationDifferenceCode =
  | "different_city"
  | "different_delivery_mode"
  | "above_budget"
  | "broader_category";

export interface RecommendationScoreBreakdown {
  serviceRelevance: number;
  specializationSkills: number;
  locationFit: number;
  deliveryFit: number;
  ratingBayesian: number;
  verificationStatus: number;
  profileCompleteness: number;
  realDemand: number;
  budgetFit: number;
  availability: number;
}

export interface RankedRecommendationItem {
  serviceId: string;
  serviceSlug: string;
  titleAr: string;
  titleEn: string | null;
  descriptionAr: string;
  descriptionEn: string | null;
  categoryNameAr: string | null;
  categoryNameEn: string | null;
  subcategoryNameAr: string | null;
  subcategoryNameEn: string | null;
  pricingModel: ServicePricingModel;
  priceAmount: number | null;
  currencyCode: string;
  pricingUnit: string | null;
  deliveryType: ProviderDeliveryPreference;
  city: string | null;
  area: string | null;
  coverImageUrl: string | null;
  provider: {
    id: string;
    slug: string;
    displayName: string;
    avatarUrl: string | null;
    headlineAr: string | null;
    headlineEn: string | null;
    primarySpecialization: string | null;
    city: string | null;
    area: string | null;
    yearsOfExperience: number;
    isVerified: boolean;
    isAvailable: boolean;
  };
  /** Real visible review average (1-5) or null if unrated. Never fabricated. */
  averageRating: number | null;
  reviewCount: number;
  /** Strictly true ONLY when real DB request counts meet `HIGH_DEMAND_THRESHOLDS`. */
  hasHighDemandBadge: boolean;
  realRequestCount: number;
  profileCompletionPercent: number;
  /** Explicitly separates organic ranking from any future sponsored placements. */
  isSponsored: false;
  matchTier: "exact" | "near";
  totalScore: number;
  breakdown: RecommendationScoreBreakdown;
  matchReasons: RecommendationReasonCode[];
  differences: RecommendationDifferenceCode[];
}

export interface RecommendationEngineResult {
  searchId?: string;
  criteriaFingerprint?: string;
  matchStatus: "exact" | "near" | "no_results";
  items: RankedRecommendationItem[];
  exactCount: number;
  nearCount: number;
  weightsUsed: RecommendationWeights;
  notice: string | null;
  locale: Locale;
}
