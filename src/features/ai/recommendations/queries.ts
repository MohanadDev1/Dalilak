import "server-only";

import crypto from "node:crypto";

import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import {
  ISOLATED_SYNTHETIC_CANDIDATES,
  isIsolatedTestCatalogEnabled,
} from "@/features/ai/testing/isolated-catalog-fixture";
import { executeMarketplaceSearch } from "@/features/search/queries";
import { AiServiceError } from "@/lib/ai/client";
import { isSupabaseConfigured } from "@/lib/env";
import {
  createSupabasePublicClient,
  createSupabaseServerClient,
} from "@/lib/supabase/server";
import type {
  Locale,
  ProviderDeliveryPreference,
  ProviderProfileRow,
  PublicProfileViewRow,
  ServicePricingModel,
  ServiceRow,
} from "@/types";
import {
  buildRecommendationCriteriaFingerprint,
  extractMeaningfulSearchTokens,
  getSemanticStemVariants,
  rankRecommendationCandidates,
} from "./scoring";

export { buildRecommendationCriteriaFingerprint };
import type {
  RecommendationCandidate,
  RecommendationDemandSignal,
  RecommendationEngineResult,
  RecommendationQueryCriteria,
  RecommendationWeights,
} from "./types";

interface RpcSignalsPayload {
  services?: Array<{
    service_id: string;
    total_requests: number;
    completed_requests: number;
    recent_requests_30d: number;
  }>;
  providers?: Array<{
    provider_id: string;
    total_requests: number;
    completed_requests: number;
    recent_requests_30d: number;
    qualifications_count: number;
    portfolio_count: number;
  }>;
}

const SERVICE_CANDIDATE_COLUMNS =
  "id, slug, provider_id, category_id, subcategory_id, title_ar, title_en, description_ar, description_en, pricing_model, price_amount, currency_code, pricing_unit, delivery_mode, delivery_type, city, area, cover_image_url, status, is_active, created_at";

const PROVIDER_CANDIDATE_COLUMNS =
  "id, user_id, slug, display_name, headline_ar, headline_en, bio_ar, bio_en, primary_category_id, primary_specialization, skills, years_of_experience, experience_summary, city, area, delivery_preference, verification_status, is_available, is_published";

function resolveServiceDelivery(
  row: Pick<ServiceRow, "delivery_type" | "delivery_mode">,
  providerPref: ProviderDeliveryPreference,
): ProviderDeliveryPreference {
  if (
    row.delivery_type === "in_person" ||
    row.delivery_type === "remote" ||
    row.delivery_type === "both"
  ) {
    return row.delivery_type;
  }
  if (row.delivery_mode === "remote") return "remote";
  if (row.delivery_mode === "onsite") return "in_person";
  return providerPref || "both";
}

async function fetchDemandSignals(
  serviceIds: string[],
  providerIds: string[],
): Promise<{
  serviceSignals: Map<
    string,
    { total: number; completed: number; recent30d: number }
  >;
  providerSignals: Map<
    string,
    {
      total: number;
      completed: number;
      recent30d: number;
      qualificationsCount: number;
      portfolioCount: number;
    }
  >;
}> {
  const serviceSignals = new Map<
    string,
    { total: number; completed: number; recent30d: number }
  >();
  const providerSignals = new Map<
    string,
    {
      total: number;
      completed: number;
      recent30d: number;
      qualificationsCount: number;
      portfolioCount: number;
    }
  >();

  if (serviceIds.length === 0 && providerIds.length === 0) {
    return { serviceSignals, providerSignals };
  }

  try {
    const supabase = createSupabasePublicClient();
    const { data, error } = await supabase.rpc("get_recommendation_signals", {
      p_service_ids: serviceIds.slice(0, 100),
      p_provider_ids: providerIds.slice(0, 100),
    });

    if (error || !data || typeof data !== "object") {
      return { serviceSignals, providerSignals };
    }

    const payload = data as unknown as RpcSignalsPayload;
    for (const s of payload.services ?? []) {
      serviceSignals.set(s.service_id, {
        total: Number(s.total_requests) || 0,
        completed: Number(s.completed_requests) || 0,
        recent30d: Number(s.recent_requests_30d) || 0,
      });
    }
    for (const p of payload.providers ?? []) {
      providerSignals.set(p.provider_id, {
        total: Number(p.total_requests) || 0,
        completed: Number(p.completed_requests) || 0,
        recent30d: Number(p.recent_requests_30d) || 0,
        qualificationsCount: Number(p.qualifications_count) || 0,
        portfolioCount: Number(p.portfolio_count) || 0,
      });
    }
  } catch {
    // Gracefully degrade to zero real counts (never fabricate!) if migration 048 is pending
  }

  return { serviceSignals, providerSignals };
}

/**
 * Hydrates real candidate `RecommendationCandidate[]` from Supabase for a list of
 * service IDs (plus optional category fallback services) with real reviews,
 * public profiles, and real demand signals.
 */
async function hydrateCandidatesFromServiceIds(
  serviceIds: string[],
  ratingByProviderId: Map<string, { avg: number | null; count: number }>,
  useAuthenticatedClient = false,
): Promise<RecommendationCandidate[]> {
  if (serviceIds.length === 0 || !isSupabaseConfigured()) {
    return [];
  }

  const supabase = useAuthenticatedClient
    ? await createSupabaseServerClient()
    : createSupabasePublicClient();
  const [categories, servicesRes] = await Promise.all([
    getActiveCategoriesWithSubcategories(),
    supabase
      .from("services")
      .select(SERVICE_CANDIDATE_COLUMNS)
      .in("id", serviceIds.slice(0, 48))
      .eq("status", "published")
      .eq("is_active", true)
      .returns<ServiceRow[]>(),
  ]);

  if (servicesRes.error) {
    throw new AiServiceError({
      code: "AI_DATABASE_ERROR",
      message: "Database error while hydrating candidate services.",
    });
  }

  const serviceRows = servicesRes.data ?? [];
  if (serviceRows.length === 0) {
    return [];
  }

  const providerIds = Array.from(new Set(serviceRows.map((s) => s.provider_id)));
  const [providersRes, signals] = await Promise.all([
    supabase
      .from("provider_profiles")
      .select(PROVIDER_CANDIDATE_COLUMNS)
      .in("id", providerIds)
      .eq("is_published", true)
      .returns<ProviderProfileRow[]>(),
    fetchDemandSignals(
      serviceRows.map((s) => s.id),
      providerIds,
    ),
  ]);

  if (providersRes.error) {
    throw new AiServiceError({
      code: "AI_DATABASE_ERROR",
      message: "Database error while hydrating candidate providers.",
    });
  }

  const providerRows = providersRes.data ?? [];
  const providerById = new Map(providerRows.map((p) => [p.id, p]));
  const userIds = Array.from(new Set(providerRows.map((p) => p.user_id)));

  // Fetch sanitized public profiles & visible reviews if any provider wasn't in search RPC map
  const missingRatingProviderIds = providerIds.filter(
    (id) => !ratingByProviderId.has(id),
  );

  const [publicProfilesRes, missingReviewsRes] = await Promise.all([
    userIds.length > 0
      ? supabase
          .from("public_profiles")
          .select("id, avatar_url, city, area")
          .in("id", userIds)
          .returns<Array<Pick<PublicProfileViewRow, "id" | "avatar_url" | "city" | "area">>>()
      : Promise.resolve({ data: [] }),
    missingRatingProviderIds.length > 0
      ? supabase
          .from("reviews")
          .select("provider_id, rating")
          .in("provider_id", missingRatingProviderIds)
          .eq("is_visible", true)
          .returns<Array<{ provider_id: string; rating: number }>>()
      : Promise.resolve({ data: [] }),
  ]);

  const publicProfileByUserId = new Map(
    (publicProfilesRes.data ?? []).map((p) => [p.id, p]),
  );

  // Aggregate real visible reviews for any hydrated provider missing RPC rating stats
  if ((missingReviewsRes.data ?? []).length > 0) {
    const sums = new Map<string, { sum: number; count: number }>();
    for (const rv of missingReviewsRes.data ?? []) {
      const prev = sums.get(rv.provider_id) ?? { sum: 0, count: 0 };
      prev.sum += Number(rv.rating) || 0;
      prev.count += 1;
      sums.set(rv.provider_id, prev);
    }
    for (const [pid, agg] of sums.entries()) {
      ratingByProviderId.set(pid, {
        avg: agg.count > 0 ? Number((agg.sum / agg.count).toFixed(2)) : null,
        count: agg.count,
      });
    }
  }

  const categoryById = new Map(categories.map((c) => [c.id, c]));
  const subcategoryById = new Map(
    categories.flatMap((c) => c.subcategories.map((s) => [s.id, s] as const)),
  );

  const candidates: RecommendationCandidate[] = [];
  for (const row of serviceRows) {
    const provider = providerById.get(row.provider_id);
    if (!provider) continue;

    // Only include providers whose user profile is active (visible in `public_profiles`)
    const pubProfile = publicProfileByUserId.get(provider.user_id);
    if (!pubProfile) continue;

    const cat = categoryById.get(row.category_id) ?? null;
    const sub = row.subcategory_id
      ? (subcategoryById.get(row.subcategory_id) ?? null)
      : null;

    const ratingInfo = ratingByProviderId.get(provider.id) ?? {
      avg: null,
      count: 0,
    };

    const sSig = signals.serviceSignals.get(row.id);
    const pSig = signals.providerSignals.get(provider.id);

    const demand: RecommendationDemandSignal = {
      serviceTotalRequests: sSig?.total ?? 0,
      serviceCompletedRequests: sSig?.completed ?? 0,
      serviceRecentRequests30d: sSig?.recent30d ?? 0,
      providerTotalRequests: pSig?.total ?? 0,
      providerCompletedRequests: pSig?.completed ?? 0,
      providerRecentRequests30d: pSig?.recent30d ?? 0,
      qualificationsCount: pSig?.qualificationsCount ?? 0,
      portfolioCount: pSig?.portfolioCount ?? 0,
    };

    candidates.push({
      serviceId: row.id,
      serviceSlug: row.slug,
      titleAr: row.title_ar,
      titleEn: row.title_en,
      descriptionAr: row.description_ar,
      descriptionEn: row.description_en,
      categoryId: row.category_id,
      categorySlug: cat?.slug ?? null,
      categoryNameAr: cat?.nameAr ?? null,
      categoryNameEn: cat?.nameEn ?? null,
      subcategoryId: row.subcategory_id,
      subcategorySlug: sub?.slug ?? null,
      subcategoryNameAr: sub?.nameAr ?? null,
      subcategoryNameEn: sub?.nameEn ?? null,
      pricingModel: row.pricing_model as ServicePricingModel,
      priceAmount:
        row.price_amount !== null && row.price_amount !== undefined
          ? Number(row.price_amount)
          : null,
      currencyCode: row.currency_code?.trim() || "YER",
      pricingUnit: row.pricing_unit,
      deliveryType: resolveServiceDelivery(row, provider.delivery_preference),
      city: row.city ?? provider.city ?? pubProfile.city ?? null,
      area: row.area ?? provider.area ?? pubProfile.area ?? null,
      coverImageUrl: row.cover_image_url,
      provider: {
        id: provider.id,
        slug: provider.slug,
        displayName: provider.display_name,
        avatarUrl: pubProfile.avatar_url ?? null,
        headlineAr: provider.headline_ar,
        headlineEn: provider.headline_en,
        bioAr: provider.bio_ar,
        bioEn: provider.bio_en,
        primaryCategoryId: provider.primary_category_id,
        primarySpecialization: provider.primary_specialization,
        skills: Array.isArray(provider.skills) ? provider.skills : [],
        yearsOfExperience: provider.years_of_experience ?? 0,
        experienceSummary: provider.experience_summary,
        city: provider.city ?? pubProfile.city ?? null,
        area: provider.area ?? pubProfile.area ?? null,
        deliveryPreference: provider.delivery_preference,
        verificationStatus: provider.verification_status,
        isVerified: provider.verification_status === "verified",
        isAvailable: provider.is_available,
      },
      averageRating: ratingInfo.avg,
      reviewCount: ratingInfo.count,
      demand,
    });
  }

  return candidates;
}

/**
 * Queries real published Dalilak services & providers from Supabase using a
 * strict domain-faithful 2-stage strategy:
 *   Stage 1: Strict search honoring clean query/keywords + category/subcategory +
 *            delivery + city (if in-person) + budget, plus cross-category semantic
 *            keyword lookup so relevant specialists are found even if mis-categorized.
 *   Stage 2: If Stage 1 returns 0 items AND location/delivery/budget filters were set,
 *            relaxes ONLY location/delivery/budget while PRESERVING semantic keywords
 *            so near-matches stay strictly inside the requested discipline.
 *
 * Strictly NEVER caches across different intents, NEVER dumps unrelated category
 * siblings, and NEVER fabricates providers, services, ratings, or demand counts.
 */
export async function executeAiRecommendations(params: {
  criteria: RecommendationQueryCriteria;
  locale: Locale;
  weightsOverride?: Partial<RecommendationWeights>;
  searchId?: string;
  useAuthenticatedClient?: boolean;
}): Promise<RecommendationEngineResult> {
  const { criteria, locale, weightsOverride, useAuthenticatedClient = false } = params;
  const searchId = params.searchId?.trim() || crypto.randomUUID();
  const criteriaFingerprint = buildRecommendationCriteriaFingerprint(criteria);

  // Explicit isolated test fixture mode (NEVER active in Vercel production)
  if (isIsolatedTestCatalogEnabled()) {
    const rankedFixture = rankRecommendationCandidates({
      candidates: ISOLATED_SYNTHETIC_CANDIDATES,
      criteria,
      locale,
      weightsOverride,
    });
    return {
      ...rankedFixture,
      searchId,
      criteriaFingerprint,
    };
  }

  if (!isSupabaseConfigured()) {
    throw new AiServiceError({
      code: "AI_DATABASE_ERROR",
      message: "Marketplace database connection is not configured.",
    });
  }

  const effectiveCity =
    criteria.deliveryType === "remote" ? undefined : (criteria.city ?? undefined);
  const effectiveArea =
    criteria.deliveryType === "remote" ? undefined : (criteria.area ?? undefined);

  const cleanKeywords = Array.from(
    new Set(
      (criteria.keywords ?? [])
        .map((k) => k.trim())
        .filter((k) => extractMeaningfulSearchTokens(k).length > 0),
    ),
  );

  const meaningfulPrimary = extractMeaningfulSearchTokens(criteria.queryText).join(" ");
  const primarySearchQuery =
    meaningfulPrimary || cleanKeywords.slice(0, 3).join(" ");
  const hasSpecificTextNeed = Boolean(primarySearchQuery || cleanKeywords.length > 0);

  const ratingByProviderId = new Map<
    string,
    { avg: number | null; count: number }
  >();
  const collectedServiceIds = new Set<string>();

  const collectFromResult = (
    res: Awaited<ReturnType<typeof executeMarketplaceSearch>>,
  ) => {
    for (const item of res.services) {
      collectedServiceIds.add(item.service.id);
      ratingByProviderId.set(item.service.providerId, {
        avg: item.averageRating ?? null,
        count: item.reviewCount ?? 0,
      });
    }
    for (const provider of res.providers) {
      if (!ratingByProviderId.has(provider.id)) {
        ratingByProviderId.set(provider.id, {
          avg: provider.averageRating ?? null,
          count: provider.reviewCount ?? 0,
        });
      }
      for (const svc of provider.matchingServices) {
        collectedServiceIds.add(svc.id);
      }
    }
  };

  const queryTokens = extractMeaningfulSearchTokens(
    [primarySearchQuery, ...cleanKeywords].filter(Boolean).join(" "),
  );

  // Build morphological stem queries (e.g. مبرمج -> برمج, مدرس -> تدريس, مصمم -> تصميم, developer -> develop)
  // so SQL ILIKE finds inflected/derived forms in both `services` and `provider_profiles`.
  const expandedTerms: string[] = [];
  for (const kw of cleanKeywords) {
    expandedTerms.push(kw);
  }
  for (const tok of queryTokens.slice(0, 4)) {
    expandedTerms.push(tok);
    for (const stem of getSemanticStemVariants(tok)) {
      if (stem.length >= 3 && stem !== tok) {
        expandedTerms.push(stem);
      }
    }
  }

  // Stage 1a: Strict search matching query + explicit filters (scope: "all" searches services AND provider specializations!)
  const stage1Queries: Array<
    NonNullable<Parameters<typeof executeMarketplaceSearch>[0]>
  > = [];

  if (primarySearchQuery || criteria.categorySlug || criteria.subcategorySlug) {
    stage1Queries.push({
      query: primarySearchQuery,
      scope: "all",
      categorySlug: criteria.categorySlug ?? undefined,
      subcategorySlug: criteria.subcategorySlug ?? undefined,
      city: effectiveCity,
      area: effectiveArea,
      deliveryType: criteria.deliveryType ?? undefined,
      maxPrice:
        criteria.maxBudget && criteria.maxBudget > 0
          ? criteria.maxBudget
          : undefined,
      page: 1,
      pageSize: 24,
    });
  }

  // Also include a category-level candidate fetch when categorySlug/subcategorySlug is specified
  // (e.g. English query against Arabic-titled services in that category); `rankRecommendationCandidates`
  // still strictly filters out any irrelevant services!
  if (primarySearchQuery && (criteria.categorySlug || criteria.subcategorySlug)) {
    stage1Queries.push({
      query: "",
      scope: "services",
      categorySlug: criteria.categorySlug ?? undefined,
      subcategorySlug: criteria.subcategorySlug ?? undefined,
      city: effectiveCity,
      area: effectiveArea,
      deliveryType: criteria.deliveryType ?? undefined,
      maxPrice:
        criteria.maxBudget && criteria.maxBudget > 0
          ? criteria.maxBudget
          : undefined,
      page: 1,
      pageSize: 24,
    });
  }

  // Stage 1b: Cross-category semantic & morphological term queries (deduplicated & capped at 5)
  const seenQueryStrings = new Set<string>(
    primarySearchQuery ? [primarySearchQuery.toLowerCase()] : [],
  );
  let addedExpanded = 0;
  for (const term of expandedTerms) {
    const key = term.trim().toLowerCase();
    if (!key || seenQueryStrings.has(key)) continue;
    seenQueryStrings.add(key);
    stage1Queries.push({
      query: term,
      scope: "all",
      city: effectiveCity,
      area: effectiveArea,
      deliveryType: criteria.deliveryType ?? undefined,
      maxPrice:
        criteria.maxBudget && criteria.maxBudget > 0
          ? criteria.maxBudget
          : undefined,
      page: 1,
      pageSize: 16,
    });
    addedExpanded += 1;
    if (addedExpanded >= 5) break;
  }

  const stage1Results = await Promise.all(
    stage1Queries.map((q) =>
      executeMarketplaceSearch(q, {
        allowEmptyCriteria: Boolean(!q.query && (q.categorySlug || q.subcategorySlug)),
        useAuthenticatedClient,
      }),
    ),
  );
  for (const res of stage1Results) {
    collectFromResult(res);
  }

  // Never convert technical database/RPC failures into a misleading "no_results" response!
  if (
    stage1Results.length > 0 &&
    collectedServiceIds.size === 0 &&
    stage1Results.every((r) => Boolean(r.error))
  ) {
    throw new AiServiceError({
      code: "AI_DATABASE_ERROR",
      message: "Marketplace search RPC failed across all candidate queries.",
    });
  }

  // Stage 2: Controlled near-match relaxation when Stage 1 yields 0 items
  // Relaxes ONLY city / delivery / budget while strictly preserving text/keyword relevance!
  if (collectedServiceIds.size === 0) {
    const relaxedQueries: Array<
      NonNullable<Parameters<typeof executeMarketplaceSearch>[0]>
    > = [];
    const seenRelaxed = new Set<string>();

    if (primarySearchQuery) {
      seenRelaxed.add(primarySearchQuery.toLowerCase());
      relaxedQueries.push({
        query: primarySearchQuery,
        scope: "all",
        page: 1,
        pageSize: 24,
      });
    }

    for (const term of expandedTerms) {
      const key = term.trim().toLowerCase();
      if (!key || seenRelaxed.has(key)) continue;
      seenRelaxed.add(key);
      relaxedQueries.push({
        query: term,
        scope: "all",
        page: 1,
        pageSize: 16,
      });
      if (relaxedQueries.length >= 6) break;
    }

    // Only allow pure category browse when the user gave NO specific subject/keyword text
    if (!hasSpecificTextNeed && (criteria.subcategorySlug || criteria.categorySlug)) {
      relaxedQueries.push({
        query: "",
        scope: "services",
        categorySlug: criteria.categorySlug ?? undefined,
        subcategorySlug: criteria.subcategorySlug ?? undefined,
        page: 1,
        pageSize: 24,
      });
    }

    const relaxedResults = await Promise.all(
      relaxedQueries.map((q) =>
        executeMarketplaceSearch(q, {
          allowEmptyCriteria: Boolean(!q.query && (q.categorySlug || q.subcategorySlug)),
          useAuthenticatedClient,
        }),
      ),
    );
    for (const res of relaxedResults) {
      collectFromResult(res);
    }

    if (
      relaxedResults.length > 0 &&
      collectedServiceIds.size === 0 &&
      relaxedResults.every((r) => Boolean(r.error))
    ) {
      throw new AiServiceError({
        code: "AI_DATABASE_ERROR",
        message: "Marketplace relaxed search RPC failed across all queries.",
      });
    }
  }

  const candidates = await hydrateCandidatesFromServiceIds(
    Array.from(collectedServiceIds),
    ratingByProviderId,
    useAuthenticatedClient,
  );

  const ranked = rankRecommendationCandidates({
    candidates,
    criteria,
    locale,
    weightsOverride,
  });

  return {
    ...ranked,
    searchId,
    criteriaFingerprint,
  };
}
