import type { ServicePricingModel } from "./database";

export type QuickSearchScope = "all" | "services" | "providers";

export interface QuickSearchSuggestion {
  id: string;
  labelAr: string;
  labelEn: string;
  query: string;
  categorySlug?: string;
  subcategorySlug?: string;
}

export interface QuickSearchSubcategoryHit {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  iconName: string | null;
}

export interface QuickSearchCategoryHit {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  iconName: string | null;
  subcategories?: QuickSearchSubcategoryHit[];
}

export interface QuickSearchServiceHit {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string | null;
  categoryNameAr: string | null;
  categoryNameEn: string | null;
  providerName: string;
  city: string | null;
  pricingModel: ServicePricingModel;
  priceAmount: number | null;
  currencyCode: string;
}

export interface QuickSearchProviderHit {
  id: string;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  headlineAr: string | null;
  headlineEn: string | null;
  primarySpecialization: string | null;
  city: string | null;
  isVerified: boolean;
  isAvailable: boolean;
  publishedServicesCount: number;
}

export interface QuickSearchResponse {
  query: string;
  scope: QuickSearchScope;
  suggestions: QuickSearchSuggestion[];
  categories: QuickSearchCategoryHit[];
  matchedCategories: QuickSearchCategoryHit[];
  services: QuickSearchServiceHit[];
  providers: QuickSearchProviderHit[];
  totalServicesCount: number;
  totalProvidersCount: number;
  totalResultsCount: number;
  error: {
    code: string;
    messageKey: "invalidQueryError" | "searchFailedError";
  } | null;
}
