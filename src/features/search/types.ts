import type {
  CategoryItem,
  CategoryWithSubcategories,
  SubcategoryItem,
} from "@/features/categories/types";
import type { ServiceItemViewModel } from "@/features/services/types";
import type {
  PaginationParams,
  ProviderDeliveryPreference,
  ProviderVerificationStatus,
  ServicePricingModel,
} from "@/types";
import type { PublicProviderTrustMetrics } from "@/types/trust";
import type {
  SEARCH_ERROR_CODES,
  SEARCH_MATCH_REASONS,
  SEARCH_SCOPES,
  SEARCH_SORT_OPTIONS,
} from "./constants";

export type SearchScope = (typeof SEARCH_SCOPES)[number];

export type SearchSortOption = (typeof SEARCH_SORT_OPTIONS)[number];

export type SearchMatchReason = (typeof SEARCH_MATCH_REASONS)[number];

export type SearchErrorCode =
  (typeof SEARCH_ERROR_CODES)[keyof typeof SEARCH_ERROR_CODES];

/**
 * Filter contract supporting advanced filtering and sorting (T-013).
 */
export interface SearchFilterExtensionParams extends PaginationParams {
  city?: string;
  area?: string;
  deliveryType?: ProviderDeliveryPreference;
  pricingModel?: ServicePricingModel;
  minPrice?: number;
  maxPrice?: number;
  minExp?: number;
  minExperience?: number;
  minRating?: number;
  sort?: SearchSortOption;
  verifiedOnly?: boolean;
  availableOnly?: boolean;
}

/**
 * Input parameters accepted by the core marketplace search engine.
 */
export interface SearchQueryParams extends SearchFilterExtensionParams {
  q?: string;
  query?: string;
  type?: SearchScope;
  scope?: SearchScope;
  category?: string;
  categorySlug?: string;
  subcategory?: string;
  subcategorySlug?: string;
}

/**
 * Sanitized and normalized search criteria used across query execution and scoring.
 */
export interface NormalizedSearchCriteria {
  rawQuery: string;
  sanitizedQuery: string;
  normalizedQuery: string;
  tokens: readonly string[];
  coreTokens: readonly string[];
  scope: SearchScope;
  categorySlug: string | null;
  subcategorySlug: string | null;
  city: string | null;
  area: string | null;
  deliveryType: ProviderDeliveryPreference | null;
  minExperience: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  minRating: number | null;
  sort: SearchSortOption;
  page: number;
  pageSize: number;
  hasActiveSearch: boolean;
}

/**
 * Ranked service search result item wrapping a sanitized `ServiceItemViewModel`.
 */
export interface SearchServiceResultItem {
  service: ServiceItemViewModel;
  relevanceScore: number;
  matchedReasons: readonly SearchMatchReason[];
  /** Real average of visible provider reviews (1-5), or `null` when unrated. */
  averageRating?: number | null;
  reviewCount?: number;
}

/**
 * Sanitized public provider search result item.
 * Strictly omits private user information (`phone`, `contact_email`, `role`,
 * `preferred_locale`, or private qualification document paths).
 */
export interface SearchProviderResultItem {
  id: string;
  userId: string;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  headlineAr: string | null;
  headlineEn: string | null;
  bioAr: string | null;
  bioEn: string | null;
  primaryCategory: CategoryItem | null;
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
  publishedServicesCount: number;
  matchingServices: readonly {
    id: string;
    slug: string;
    titleAr: string;
    titleEn: string | null;
  }[];
  relevanceScore: number;
  matchedReasons: readonly SearchMatchReason[];
  /** ISO creation timestamp used for `newest` ordering. */
  createdAt?: string;
  /** Real average of visible reviews (1-5), or `null` when unrated. */
  averageRating?: number | null;
  reviewCount?: number;
  /** Real WP06 transaction trust metrics hydrated from `get_public_provider_trust_metrics`. */
  trustMetrics?: PublicProviderTrustMetrics | null;
}

/**
 * Quick-search suggestion chip derived from active categories and subcategories.
 */
export interface SearchSuggestionChip {
  id: string;
  labelAr: string;
  labelEn: string;
  query: string;
  categorySlug?: string;
  subcategorySlug?: string;
}

/**
 * Catalog-derived metadata enabling suppression of filters that have no supporting data.
 */
export interface MarketplaceSearchMetadata {
  hasRatings: boolean;
  minPriceInCatalog: number | null;
  maxPriceInCatalog: number | null;
  availableCities: readonly {
    slug: string;
    nameAr: string;
    nameEn: string;
    count: number;
  }[];
  availableAreas: readonly {
    slug: string;
    nameAr: string;
    nameEn: string;
    citySlug: string;
  }[];
  maxExperienceInCatalog: number;
}

/**
 * Unified marketplace search response view model.
 */
export interface MarketplaceSearchViewModel {
  criteria: NormalizedSearchCriteria;
  services: readonly SearchServiceResultItem[];
  providers: readonly SearchProviderResultItem[];
  totalServicesCount: number;
  totalProvidersCount: number;
  totalResultsCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  matchedCategories: readonly CategoryItem[];
  matchedSubcategories: readonly SubcategoryItem[];
  categories: readonly CategoryWithSubcategories[];
  suggestions: readonly SearchSuggestionChip[];
  metadata: MarketplaceSearchMetadata;
  error: {
    code: SearchErrorCode;
    messageKey: "invalidQueryError" | "searchFailedError";
  } | null;
}

/**
 * Parameters accepted by `buildSearchHref`.
 */
export interface BuildSearchHrefParams {
  query?: string | null;
  scope?: SearchScope | null;
  categorySlug?: string | null;
  subcategorySlug?: string | null;
  city?: string | null;
  area?: string | null;
  deliveryType?: ProviderDeliveryPreference | null;
  minExperience?: number | null;
  minPrice?: number | null;
  maxPrice?: number | null;
  minRating?: number | null;
  sort?: SearchSortOption | null;
  page?: number | null;
}
