import { getActiveCategoriesWithSubcategories } from "@/features/categories";
import { isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase";
import type {
  ProviderProfileRow,
  PublicProfileViewRow,
  ServiceRow,
} from "@/types";
import {
  DEFAULT_SEARCH_RESULTS_LIMIT,
  MAX_SEARCH_CANDIDATE_ROWS,
  MAX_SEARCH_QUERY_LENGTH,
  PUBLIC_PROFILE_SEARCH_COLUMNS,
  PUBLIC_PROVIDER_SEARCH_COLUMNS,
  PUBLIC_SERVICE_SEARCH_COLUMNS,
  SEARCH_ERROR_CODES,
} from "./constants";
import type {
  MarketplaceSearchMetadata,
  MarketplaceSearchViewModel,
  SearchProviderResultItem,
  SearchQueryParams,
  SearchServiceResultItem,
} from "./types";
import {
  buildSearchSuggestionChips,
  matchCategoriesAndSubcategories,
  parseNormalizedSearchCriteria,
  rankAndFilterMarketplaceCatalog,
} from "./utils";

const DEFAULT_EMPTY_SEARCH_METADATA: MarketplaceSearchMetadata = {
  hasRatings: false,
  minPriceInCatalog: null,
  maxPriceInCatalog: null,
  availableCities: [],
  availableAreas: [],
  maxExperienceInCatalog: 15,
};

/**
 * Executes a unified marketplace search across published services and published
 * provider profiles, supporting combined advanced filters and sorting (T-013).
 *
 * Security & Efficiency Guarantees:
 * - Validates and sanitizes search input before touching the database.
 * - Skips database queries on empty search queries to avoid unnecessary load.
 * - Queries ONLY published providers (`is_published = true`) and published
 *   services (`status = 'published'` AND `is_active = true`).
 * - Queries ONLY explicit public column projections and the sanitized
 *   `public_profiles` view; never accesses private `profiles` fields (`phone`,
 *   `contact_email`, `role`, `preferred_locale`) or private qualification documents.
 */
export async function executeMarketplaceSearch(
  rawParams: SearchQueryParams = {},
): Promise<MarketplaceSearchViewModel> {
  const isTooLong =
    typeof rawParams.query === "string" &&
    rawParams.query.trim().length > MAX_SEARCH_QUERY_LENGTH;

  const criteria = parseNormalizedSearchCriteria(rawParams);
  const categories = await getActiveCategoriesWithSubcategories();
  const suggestions = buildSearchSuggestionChips(categories);

  if (isTooLong) {
    return {
      criteria,
      services: [],
      providers: [],
      totalServicesCount: 0,
      totalProvidersCount: 0,
      totalResultsCount: 0,
      matchedCategories: [],
      matchedSubcategories: [],
      categories,
      suggestions,
      metadata: DEFAULT_EMPTY_SEARCH_METADATA,
      error: {
        code: SEARCH_ERROR_CODES.INVALID_QUERY,
        messageKey: "invalidQueryError",
      },
    };
  }

  // Empty query state: avoid unnecessary database queries to services/providers
  if (!criteria.hasActiveSearch || !isSupabaseConfigured()) {
    return {
      criteria,
      services: [],
      providers: [],
      totalServicesCount: 0,
      totalProvidersCount: 0,
      totalResultsCount: 0,
      matchedCategories: [],
      matchedSubcategories: [],
      categories,
      suggestions,
      metadata: DEFAULT_EMPTY_SEARCH_METADATA,
      error: null,
    };
  }

  const { matchedCategories, matchedSubcategories } =
    matchCategoriesAndSubcategories(categories, criteria);

  try {
    const supabase = await createSupabaseServerClient();

    const [providersRes, servicesRes] = await Promise.all([
      supabase
        .from("provider_profiles")
        .select(PUBLIC_PROVIDER_SEARCH_COLUMNS)
        .eq("is_published", true)
        .order("created_at", { ascending: false })
        .limit(MAX_SEARCH_CANDIDATE_ROWS)
        .returns<ProviderProfileRow[]>(),
      supabase
        .from("services")
        .select(PUBLIC_SERVICE_SEARCH_COLUMNS)
        .eq("status", "published")
        .eq("is_active", true)
        .order("created_at", { ascending: false })
        .limit(MAX_SEARCH_CANDIDATE_ROWS)
        .returns<ServiceRow[]>(),
    ]);

    if (providersRes.error || servicesRes.error) {
      return {
        criteria,
        services: [],
        providers: [],
        totalServicesCount: 0,
        totalProvidersCount: 0,
        totalResultsCount: 0,
        matchedCategories,
        matchedSubcategories,
        categories,
        suggestions,
        metadata: DEFAULT_EMPTY_SEARCH_METADATA,
        error: {
          code: SEARCH_ERROR_CODES.SEARCH_FAILED,
          messageKey: "searchFailedError",
        },
      };
    }

    const providerRows = providersRes.data ?? [];
    const serviceRows = servicesRes.data ?? [];

    if (providerRows.length === 0 && serviceRows.length === 0) {
      return {
        criteria,
        services: [],
        providers: [],
        totalServicesCount: 0,
        totalProvidersCount: 0,
        totalResultsCount: 0,
        matchedCategories,
        matchedSubcategories,
        categories,
        suggestions,
        metadata: DEFAULT_EMPTY_SEARCH_METADATA,
        error: null,
      };
    }

    // First-pass ranking to determine which providers/services actually match
    const emptyMap = new Map<string, string | null>();
    const initialRanked = rankAndFilterMarketplaceCatalog({
      providerRows,
      serviceRows,
      categoriesWithSubs: categories,
      avatarByUserId: emptyMap,
      criteria,
    });

    const matchedUserIds = Array.from(
      new Set([
        ...initialRanked.providers.map((p) => p.userId),
        ...initialRanked.services.map((s) => s.service.provider.userId),
      ]),
    );

    const avatarByUserId = new Map<string, string | null>();
    const cityByUserId = new Map<string, string | null>();
    const areaByUserId = new Map<string, string | null>();

    // Only query `public_profiles` for users that actually matched the search
    if (matchedUserIds.length > 0) {
      const { data: publicProfiles } = await supabase
        .from("public_profiles")
        .select(PUBLIC_PROFILE_SEARCH_COLUMNS)
        .in("id", matchedUserIds)
        .returns<PublicProfileViewRow[]>();

      for (const pub of publicProfiles ?? []) {
        avatarByUserId.set(pub.id, pub.avatar_url);
        cityByUserId.set(pub.id, pub.city);
        areaByUserId.set(pub.id, pub.area);
      }
    }

    // Hydrate matched services and providers with sanitized public profile metadata
    const hydratedServices: SearchServiceResultItem[] =
      initialRanked.services.map((item) => {
        const userId = item.service.provider.userId;
        const avatarUrl = avatarByUserId.get(userId) ?? null;
        const fallbackCity =
          item.service.provider.city ?? cityByUserId.get(userId) ?? null;
        const fallbackArea =
          item.service.provider.area ?? areaByUserId.get(userId) ?? null;

        return {
          ...item,
          service: {
            ...item.service,
            city: item.service.city ?? fallbackCity,
            area: item.service.area ?? fallbackArea,
            provider: {
              ...item.service.provider,
              avatarUrl,
              city: fallbackCity,
              area: fallbackArea,
            },
          },
        };
      });

    const hydratedProviders: SearchProviderResultItem[] =
      initialRanked.providers.map((provider) => ({
        ...provider,
        avatarUrl: avatarByUserId.get(provider.userId) ?? null,
        city: provider.city ?? cityByUserId.get(provider.userId) ?? null,
        area: provider.area ?? areaByUserId.get(provider.userId) ?? null,
      }));

    const totalServicesCount = hydratedServices.length;
    const totalProvidersCount = hydratedProviders.length;
    const totalResultsCount = totalServicesCount + totalProvidersCount;

    return {
      criteria,
      services: hydratedServices.slice(0, DEFAULT_SEARCH_RESULTS_LIMIT),
      providers: hydratedProviders.slice(0, DEFAULT_SEARCH_RESULTS_LIMIT),
      totalServicesCount,
      totalProvidersCount,
      totalResultsCount,
      matchedCategories,
      matchedSubcategories,
      categories,
      suggestions,
      metadata: initialRanked.metadata,
      error: null,
    };
  } catch {
    return {
      criteria,
      services: [],
      providers: [],
      totalServicesCount: 0,
      totalProvidersCount: 0,
      totalResultsCount: 0,
      matchedCategories,
      matchedSubcategories,
      categories,
      suggestions,
      metadata: DEFAULT_EMPTY_SEARCH_METADATA,
      error: {
        code: SEARCH_ERROR_CODES.SEARCH_FAILED,
        messageKey: "searchFailedError",
      },
    };
  }
}
