import { unstable_cache } from "next/cache";

import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { fetchPublicProviderTrustMetricsByIds } from "@/features/providers/queries";
import { PUBLIC_CACHE_TAGS } from "@/lib/cache/public-cache";
import {
  isLaravelAuthAdapterEnabled,
  isLaravelCatalogAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import {
  createSupabasePublicClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import type {
  ProviderProfileRow,
  PublicProfileViewRow,
  ServiceRow,
} from "@/types";
import {
  PUBLIC_PROFILE_SEARCH_COLUMNS,
  PUBLIC_PROVIDER_SEARCH_COLUMNS,
  PUBLIC_SERVICE_SEARCH_COLUMNS,
  MAX_SEARCH_QUERY_LENGTH,
  SEARCH_ERROR_CODES,
  SEARCH_MATCH_REASONS,
} from "./constants";
import type {
  MarketplaceSearchMetadata,
  MarketplaceSearchViewModel,
  NormalizedSearchCriteria,
  SearchMatchReason,
  SearchProviderResultItem,
  SearchQueryParams,
  SearchServiceResultItem,
} from "./types";
import {
  buildMarketplaceSearchMetadata,
  buildSearchSuggestionChips,
  matchCategoriesAndSubcategories,
  parseNormalizedSearchCriteria,
  rankAndFilterMarketplaceCatalog,
  resolveLocationAliases,
} from "./utils";

const DEFAULT_EMPTY_SEARCH_METADATA: MarketplaceSearchMetadata = {
  hasRatings: false,
  minPriceInCatalog: null,
  maxPriceInCatalog: null,
  availableCities: [],
  availableAreas: [],
  maxExperienceInCatalog: 15,
};

interface RpcSearchItem {
  id: string;
  score: number;
  avg_rating: number | string | null;
  review_count: number;
  reasons: string[] | null;
}

interface RpcSearchResult {
  page: number;
  page_size: number;
  services: { total: number; items: RpcSearchItem[] };
  providers: { total: number; items: RpcSearchItem[] };
  metadata: {
    has_ratings: boolean;
    min_price: number | string | null;
    max_price: number | string | null;
    max_experience: number;
    city_counts: { city: string; count: number }[];
  };
}

export interface ExecuteMarketplaceSearchOptions {
  /**
   * Runs the database search even when no query/filter is active (used by
   * browse pages such as `/services` and `/categories/[slug]`).
   */
  allowEmptyCriteria?: boolean;
  /** When true, uses the caller's RLS-bound authenticated server session instead of `anon`. */
  useAuthenticatedClient?: boolean;
}

function toNumberOrNull(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeReasons(
  reasons: readonly string[] | null | undefined,
): SearchMatchReason[] {
  const valid = new Set<string>(SEARCH_MATCH_REASONS);
  const out = (reasons ?? []).filter((r): r is SearchMatchReason =>
    valid.has(r),
  );
  return out.length > 0 ? out : ["category"];
}

function buildEmptyModel(params: {
  criteria: NormalizedSearchCriteria;
  categories: Awaited<ReturnType<typeof getActiveCategoriesWithSubcategories>>;
  suggestions: ReturnType<typeof buildSearchSuggestionChips>;
  matchedCategories?: MarketplaceSearchViewModel["matchedCategories"];
  matchedSubcategories?: MarketplaceSearchViewModel["matchedSubcategories"];
  metadata?: MarketplaceSearchMetadata;
  error?: MarketplaceSearchViewModel["error"];
}): MarketplaceSearchViewModel {
  return {
    criteria: params.criteria,
    services: [],
    providers: [],
    totalServicesCount: 0,
    totalProvidersCount: 0,
    totalResultsCount: 0,
    page: params.criteria.page,
    pageSize: params.criteria.pageSize,
    totalPages: 1,
    matchedCategories: params.matchedCategories ?? [],
    matchedSubcategories: params.matchedSubcategories ?? [],
    categories: params.categories,
    suggestions: params.suggestions,
    metadata: params.metadata ?? DEFAULT_EMPTY_SEARCH_METADATA,
    error: params.error ?? null,
  };
}

async function callSearchRpc(
  supabase: ReturnType<typeof createSupabasePublicClient>,
  criteria: NormalizedSearchCriteria,
  page: number,
): Promise<RpcSearchResult | null> {
  const cityAliases = criteria.city
    ? resolveLocationAliases(criteria.city, "city")
    : [];
  const areaAliases = criteria.area
    ? resolveLocationAliases(criteria.area, "area")
    : [];

  const { data, error } = await supabase.rpc("search_marketplace", {
    p_scope: criteria.scope,
    p_tokens: [...criteria.tokens],
    p_core_tokens: [...criteria.coreTokens],
    p_normalized_query: criteria.normalizedQuery,
    p_category_slug: criteria.categorySlug ?? undefined,
    p_subcategory_slug: criteria.subcategorySlug ?? undefined,
    p_city_aliases: cityAliases.length > 0 ? cityAliases : undefined,
    p_area_aliases: areaAliases.length > 0 ? areaAliases : undefined,
    p_delivery_type: criteria.deliveryType ?? undefined,
    p_min_price:
      criteria.minPrice !== null && criteria.minPrice > 0
        ? criteria.minPrice
        : undefined,
    p_max_price:
      criteria.maxPrice !== null && criteria.maxPrice > 0
        ? criteria.maxPrice
        : undefined,
    p_min_experience:
      criteria.minExperience !== null && criteria.minExperience > 0
        ? criteria.minExperience
        : undefined,
    p_min_rating:
      criteria.minRating !== null && criteria.minRating > 0
        ? criteria.minRating
        : undefined,
    p_sort: criteria.sort,
    p_page: page,
    p_page_size: criteria.pageSize,
  });

  if (error || !data) {
    return null;
  }

  return data as unknown as RpcSearchResult;
}

async function executeMarketplaceSearchCore(
  criteria: NormalizedSearchCriteria,
  allowEmptyCriteria: boolean,
  useAuthenticatedClient = false,
): Promise<MarketplaceSearchViewModel> {
  const needsCatalog = criteria.hasActiveSearch || allowEmptyCriteria;
  if (!needsCatalog || !isSupabaseConfigured()) {
    const categories = await getActiveCategoriesWithSubcategories();
    const suggestions = buildSearchSuggestionChips(categories);
    return buildEmptyModel({
      criteria,
      categories,
      suggestions,
      error: needsCatalog
        ? { code: SEARCH_ERROR_CODES.SEARCH_FAILED, messageKey: "searchFailedError" }
        : null,
    });
  }

  const supabase = useAuthenticatedClient
    ? await createSupabaseServerClient()
    : createSupabasePublicClient();

  try {
    // Tier 1: Fetch active categories and execute the indexed search RPC in parallel.
    const [categories, initialResult] = await Promise.all([
      getActiveCategoriesWithSubcategories(),
      callSearchRpc(supabase, criteria, criteria.page),
    ]);

    const suggestions = buildSearchSuggestionChips(categories);
    const { matchedCategories, matchedSubcategories } =
      matchCategoriesAndSubcategories(categories, criteria);

    let result = initialResult;
    if (!result) {
      return buildEmptyModel({
        criteria,
        categories,
        suggestions,
        matchedCategories,
        matchedSubcategories,
        error: {
          code: SEARCH_ERROR_CODES.SEARCH_FAILED,
          messageKey: "searchFailedError",
        },
      });
    }

    const totalServicesCount = result.services.total;
    const totalProvidersCount = result.providers.total;

    const activeTotal =
      criteria.scope === "services"
        ? totalServicesCount
        : criteria.scope === "providers"
          ? totalProvidersCount
          : Math.max(totalServicesCount, totalProvidersCount);
    const totalPages = Math.max(1, Math.ceil(activeTotal / criteria.pageSize));

    // Requested page is beyond the last page: re-run on the final page.
    let effectivePage = criteria.page;
    if (criteria.page > totalPages && activeTotal > 0) {
      effectivePage = totalPages;
      const retried = await callSearchRpc(supabase, criteria, effectivePage);
      if (retried) {
        result = retried;
      }
    }

    const metadata = buildMarketplaceSearchMetadata({
      hasRatings: Boolean(result.metadata?.has_ratings),
      minPrice: toNumberOrNull(result.metadata?.min_price),
      maxPrice: toNumberOrNull(result.metadata?.max_price),
      maxExperience: Number(result.metadata?.max_experience ?? 0),
      cityCounts: result.metadata?.city_counts ?? [],
    });

    const serviceIds = result.services.items.map((i) => i.id);
    const providerIds = result.providers.items.map((i) => i.id);

    // Tier 2: Fetch service rows, provider-owned service rows, and already-known
    // provider profiles concurrently.
    const [serviceRowsRes, providerServiceRowsRes, initialProviderRowsRes] =
      await Promise.all([
        serviceIds.length > 0
          ? supabase
              .from("services")
              .select(PUBLIC_SERVICE_SEARCH_COLUMNS)
              .in("id", serviceIds)
              .returns<ServiceRow[]>()
          : Promise.resolve({ data: [] as ServiceRow[], error: null }),
        providerIds.length > 0
          ? supabase
              .from("services")
              .select(PUBLIC_SERVICE_SEARCH_COLUMNS)
              .in("provider_id", providerIds)
              .eq("status", "published")
              .eq("is_active", true)
              .order("created_at", { ascending: false })
              .returns<ServiceRow[]>()
          : Promise.resolve({ data: [] as ServiceRow[], error: null }),
        providerIds.length > 0
          ? supabase
              .from("provider_profiles")
              .select(PUBLIC_PROVIDER_SEARCH_COLUMNS)
              .in("id", providerIds)
              .eq("is_published", true)
              .returns<ProviderProfileRow[]>()
          : Promise.resolve({ data: [] as ProviderProfileRow[], error: null }),
      ]);

    if (serviceRowsRes.error || providerServiceRowsRes.error) {
      return buildEmptyModel({
        criteria,
        categories,
        suggestions,
        matchedCategories,
        matchedSubcategories,
        error: {
          code: SEARCH_ERROR_CODES.SEARCH_FAILED,
          messageKey: "searchFailedError",
        },
      });
    }

    const pageServiceRows = serviceRowsRes.data ?? [];
    const providerServiceRows = providerServiceRowsRes.data ?? [];
    const initialProviderRows = initialProviderRowsRes.data ?? [];

    const initialProviderIdSet = new Set(providerIds);
    const extraProviderIds = Array.from(
      new Set(
        pageServiceRows
          .map((row) => row.provider_id)
          .filter((id) => !initialProviderIdSet.has(id)),
      ),
    );

    const extraProviderRowsRes =
      extraProviderIds.length > 0
        ? await supabase
            .from("provider_profiles")
            .select(PUBLIC_PROVIDER_SEARCH_COLUMNS)
            .in("id", extraProviderIds)
            .eq("is_published", true)
            .returns<ProviderProfileRow[]>()
        : { data: [] as ProviderProfileRow[], error: null };

    const providerRows = [
      ...initialProviderRows,
      ...(extraProviderRowsRes.data ?? []),
    ];
    const userIds = Array.from(new Set(providerRows.map((p) => p.user_id)));

    const avatarByUserId = new Map<string, string | null>();
    const cityByUserId = new Map<string, string | null>();
    const areaByUserId = new Map<string, string | null>();

    const [publicProfilesRes, trustMetricsByProviderId] = await Promise.all([
      userIds.length > 0
        ? supabase
            .from("public_profiles")
            .select(PUBLIC_PROFILE_SEARCH_COLUMNS)
            .in("id", userIds)
            .returns<PublicProfileViewRow[]>()
        : Promise.resolve({ data: [] as PublicProfileViewRow[] }),
      providerIds.length > 0
        ? fetchPublicProviderTrustMetricsByIds(supabase, providerIds)
        : Promise.resolve(new Map()),
    ]);

    for (const pub of publicProfilesRes.data ?? []) {
      avatarByUserId.set(pub.id, pub.avatar_url);
      cityByUserId.set(pub.id, pub.city);
      areaByUserId.set(pub.id, pub.area);
    }

    // Hydrate ONLY the current page. All filtering already happened in the database,
    // so the in-memory ranker runs in unfiltered "browse" mode purely to map rows
    // into view models.
    const browseCriteria: NormalizedSearchCriteria = {
      ...criteria,
      normalizedQuery: "",
      sanitizedQuery: "",
      tokens: [],
      coreTokens: [],
      categorySlug: null,
      subcategorySlug: null,
      city: null,
      area: null,
      deliveryType: null,
      minExperience: null,
      minPrice: null,
      maxPrice: null,
      minRating: null,
      sort: "relevance",
    };

    const mergedServiceRows = new Map<string, ServiceRow>();
    for (const row of [...pageServiceRows, ...providerServiceRows]) {
      mergedServiceRows.set(row.id, row);
    }

    const ranked = rankAndFilterMarketplaceCatalog({
      providerRows,
      serviceRows: Array.from(mergedServiceRows.values()),
      categoriesWithSubs: categories,
      avatarByUserId,
      cityByUserId,
      areaByUserId,
      criteria: browseCriteria,
      hasRatings: metadata.hasRatings,
    });

    const serviceViewById = new Map(
      ranked.services.map((item) => [item.service.id, item]),
    );
    const providerViewById = new Map(
      ranked.providers.map((item) => [item.id, item]),
    );

    const services: SearchServiceResultItem[] = [];
    for (const entry of result.services.items) {
      const base = serviceViewById.get(entry.id);
      if (!base) continue;
      services.push({
        ...base,
        relevanceScore: Number(entry.score) || 0,
        matchedReasons: normalizeReasons(entry.reasons),
        averageRating: toNumberOrNull(entry.avg_rating),
        reviewCount: Number(entry.review_count) || 0,
      });
    }

    const providers: SearchProviderResultItem[] = [];
    for (const entry of result.providers.items) {
      const base = providerViewById.get(entry.id);
      if (!base) continue;
      providers.push({
        ...base,
        relevanceScore: Number(entry.score) || 0,
        matchedReasons: normalizeReasons(entry.reasons),
        averageRating: toNumberOrNull(entry.avg_rating),
        reviewCount: Number(entry.review_count) || 0,
        trustMetrics: trustMetricsByProviderId.get(entry.id) ?? null,
      });
    }

    return {
      criteria,
      services,
      providers,
      totalServicesCount: result.services.total,
      totalProvidersCount: result.providers.total,
      totalResultsCount: result.services.total + result.providers.total,
      page: effectivePage,
      pageSize: criteria.pageSize,
      totalPages,
      matchedCategories,
      matchedSubcategories,
      categories,
      suggestions,
      metadata,
      error: null,
    };
  } catch {
    const categories = await getActiveCategoriesWithSubcategories();
    const suggestions = buildSearchSuggestionChips(categories);
    const { matchedCategories, matchedSubcategories } =
      matchCategoriesAndSubcategories(categories, criteria);
    return buildEmptyModel({
      criteria,
      categories,
      suggestions,
      matchedCategories,
      matchedSubcategories,
      error: {
        code: SEARCH_ERROR_CODES.SEARCH_FAILED,
        messageKey: "searchFailedError",
      },
    });
  }
}

const getCachedBrowseSearch = unstable_cache(
  async (
    serializedCriteria: string,
    allowEmptyCriteria: boolean,
  ): Promise<MarketplaceSearchViewModel> => {
    const criteria = JSON.parse(serializedCriteria) as NormalizedSearchCriteria;
    return executeMarketplaceSearchCore(criteria, allowEmptyCriteria);
  },
  ["public-marketplace-browse-search-v1"],
  {
    revalidate: 60,
    tags: [
      PUBLIC_CACHE_TAGS.catalog,
      PUBLIC_CACHE_TAGS.services,
      PUBLIC_CACHE_TAGS.providers,
      PUBLIC_CACHE_TAGS.categories,
      PUBLIC_CACHE_TAGS.reviews,
    ],
  },
);

/**
 * Executes the unified marketplace search against the indexed PostgreSQL RPC
 * `public.search_marketplace`, which performs filtering, ranking, sorting,
 * pagination and real rating aggregation INSIDE the database (no more
 * "latest 100 rows in memory"). Only the requested page is hydrated with
 * sanitized public columns.
 *
 * Security: the RPC is SECURITY INVOKER, so RLS keeps hiding unpublished or
 * suspended-owner records from guests; private profile fields are never read.
 */
async function executeLaravelMarketplaceSearch(
  criteria: NormalizedSearchCriteria,
  allowEmptyCriteria: boolean,
  useAuthenticatedClient: boolean,
): Promise<MarketplaceSearchViewModel> {
  const needsCatalog = criteria.hasActiveSearch || allowEmptyCriteria;
  if (!needsCatalog) {
    const categories = await getActiveCategoriesWithSubcategories();
    const suggestions = buildSearchSuggestionChips(categories);
    return buildEmptyModel({
      criteria,
      categories,
      suggestions,
      error: null,
    });
  }

  const qs = new URLSearchParams();
  if (criteria.rawQuery.trim()) qs.set("q", criteria.rawQuery.trim());
  qs.set("scope", criteria.scope);
  if (criteria.categorySlug) qs.set("categorySlug", criteria.categorySlug);
  if (criteria.subcategorySlug) qs.set("subcategorySlug", criteria.subcategorySlug);
  if (criteria.city) qs.set("city", criteria.city);
  if (criteria.area) qs.set("area", criteria.area);
  if (criteria.deliveryType) qs.set("deliveryType", criteria.deliveryType);
  if (criteria.minPrice !== null && criteria.minPrice > 0) {
    qs.set("minPrice", String(criteria.minPrice));
  }
  if (criteria.maxPrice !== null && criteria.maxPrice > 0) {
    qs.set("maxPrice", String(criteria.maxPrice));
  }
  if (criteria.minExperience !== null && criteria.minExperience > 0) {
    qs.set("minExperience", String(criteria.minExperience));
  }
  if (criteria.minRating !== null && criteria.minRating > 0) {
    qs.set("minRating", String(criteria.minRating));
  }
  qs.set("sort", criteria.sort);
  qs.set("page", String(criteria.page));
  qs.set("pageSize", String(criteria.pageSize));
  if (allowEmptyCriteria) qs.set("allowEmptyCriteria", "true");

  const bearerToken =
    useAuthenticatedClient && isLaravelAuthAdapterEnabled()
      ? await getLaravelSessionToken()
      : null;

  try {
    const res = await laravelFetch<MarketplaceSearchViewModel>(
      `/api/v1/search?${qs.toString()}`,
      {
        method: "GET",
        ...(bearerToken ? { bearerToken } : {}),
      },
    );

    if (res.ok) {
      return res.data;
    }

    const categories = await getActiveCategoriesWithSubcategories();
    const suggestions = buildSearchSuggestionChips(categories);
    const { matchedCategories, matchedSubcategories } =
      matchCategoriesAndSubcategories(categories, criteria);

    if (res.status === 400 || res.error.code === "INVALID_QUERY") {
      return buildEmptyModel({
        criteria,
        categories,
        suggestions,
        matchedCategories,
        matchedSubcategories,
        error: {
          code: SEARCH_ERROR_CODES.INVALID_QUERY,
          messageKey: "invalidQueryError",
        },
      });
    }

    if (res.status === 429 || res.error.code === "RATE_LIMITED") {
      return buildEmptyModel({
        criteria,
        categories,
        suggestions,
        matchedCategories,
        matchedSubcategories,
        error: {
          code: SEARCH_ERROR_CODES.RATE_LIMITED,
          messageKey: "searchFailedError",
        },
      });
    }

    // NEVER represent a database or upstream failure as an empty search result!
    return buildEmptyModel({
      criteria,
      categories,
      suggestions,
      matchedCategories,
      matchedSubcategories,
      error: {
        code: SEARCH_ERROR_CODES.SEARCH_FAILED,
        messageKey: "searchFailedError",
      },
    });
  } catch {
    const categories = await getActiveCategoriesWithSubcategories();
    const suggestions = buildSearchSuggestionChips(categories);
    const { matchedCategories, matchedSubcategories } =
      matchCategoriesAndSubcategories(categories, criteria);
    return buildEmptyModel({
      criteria,
      categories,
      suggestions,
      matchedCategories,
      matchedSubcategories,
      error: {
        code: SEARCH_ERROR_CODES.SEARCH_FAILED,
        messageKey: "searchFailedError",
      },
    });
  }
}

export async function executeMarketplaceSearch(
  rawParams: SearchQueryParams = {},
  options: ExecuteMarketplaceSearchOptions = {},
): Promise<MarketplaceSearchViewModel> {
  const isTooLong =
    typeof rawParams.query === "string" &&
    rawParams.query.trim().length > MAX_SEARCH_QUERY_LENGTH;

  const criteria = parseNormalizedSearchCriteria(rawParams);

  if (isTooLong) {
    const categories = await getActiveCategoriesWithSubcategories();
    const suggestions = buildSearchSuggestionChips(categories);
    return buildEmptyModel({
      criteria,
      categories,
      suggestions,
      error: {
        code: SEARCH_ERROR_CODES.INVALID_QUERY,
        messageKey: "invalidQueryError",
      },
    });
  }

  const allowEmpty = Boolean(options.allowEmptyCriteria);
  const useAuth = Boolean(options.useAuthenticatedClient);

  if (isLaravelCatalogAdapterEnabled()) {
    return executeLaravelMarketplaceSearch(criteria, allowEmpty, useAuth);
  }

  // Cache low-cardinality public catalog browse views (e.g. `/services`, category
  // filters, default `/search`, empty `/api/search` suggestions) across requests;
  // free-text queries run directly with flattened parallel tiers to avoid cache bloat.
  if (!useAuth && !criteria.normalizedQuery && isSupabaseConfigured()) {
    return getCachedBrowseSearch(JSON.stringify(criteria), allowEmpty);
  }

  return executeMarketplaceSearchCore(criteria, allowEmpty, useAuth);
}
