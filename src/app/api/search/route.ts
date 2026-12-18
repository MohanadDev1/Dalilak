import { NextResponse, type NextRequest } from "next/server";

import { executeMarketplaceSearch } from "@/features/search/queries";
import { rawSearchUrlParamsSchema } from "@/features/search/schemas";
import { parseSearchScope } from "@/features/search/utils";
import { checkRateLimit, extractClientIp } from "@/lib/security/rate-limit";
import type { QuickSearchResponse } from "@/types/search";

const MAX_QUICK_SERVICES = 5;
const MAX_QUICK_PROVIDERS = 5;
const MAX_QUICK_CATEGORIES = 24;
const MAX_MATCHED_CATEGORIES = 4;

const RATE_LIMIT_WINDOW_SECONDS = 60;
const RATE_LIMIT_MAX_REQUESTS = 60;

/**
 * Thin public Route Handler powering the header expanding quick-search panel (T-037).
 *
 * Strictly reuses `executeMarketplaceSearch` from `@/features/search/queries.ts`
 * without duplicating search logic or modifying database queries:
 * - Applies per-IP distributed-ready rate limiting (`src/lib/security/rate-limit.ts`)
 *   and short-lived public caching headers (`s-maxage=30, stale-while-revalidate=120`)
 *   on valid 200 responses.
 * - Empty query: returns active database category suggestion chips with zero
 *   service/provider queries.
 * - Active query: returns real ranked published services & published providers
 *   using explicit public column projections.
 */
export async function GET(request: NextRequest): Promise<NextResponse<QuickSearchResponse>> {
  const clientIp = extractClientIp(request.headers);
  const rateLimit = await checkRateLimit({
    key: `api:search:${clientIp}`,
    limit: RATE_LIMIT_MAX_REQUESTS,
    windowSeconds: RATE_LIMIT_WINDOW_SECONDS,
  });
  const rateLimitHeaders: Record<string, string> = {
    "X-RateLimit-Limit": String(rateLimit.limit),
    "X-RateLimit-Remaining": String(rateLimit.remaining),
    "X-RateLimit-Reset": String(rateLimit.resetSeconds),
  };

  if (!rateLimit.allowed) {
    const throttledPayload: QuickSearchResponse = {
      query: "",
      scope: "all",
      suggestions: [],
      categories: [],
      matchedCategories: [],
      services: [],
      providers: [],
      totalServicesCount: 0,
      totalProvidersCount: 0,
      totalResultsCount: 0,
      error: {
        code: "RATE_LIMITED",
        messageKey: "searchFailedError",
      },
    };

    return NextResponse.json(throttledPayload, {
      status: 429,
      headers: {
        ...rateLimitHeaders,
        "Retry-After": String(rateLimit.resetSeconds),
        "Cache-Control": "no-store",
      },
    });
  }

  try {
    const { searchParams } = new URL(request.url);

    const parsedParams = rawSearchUrlParamsSchema.safeParse({
      q: searchParams.get("q") ?? undefined,
      query: searchParams.get("query") ?? undefined,
      type: searchParams.get("type") ?? undefined,
      scope: searchParams.get("scope") ?? undefined,
      category: searchParams.get("category") ?? undefined,
      subcategory: searchParams.get("subcategory") ?? undefined,
    });

    const data = parsedParams.success ? parsedParams.data : {};
    const rawQuery = data.q ?? data.query ?? "";
    const resolvedScope = parseSearchScope(data.type ?? data.scope);

    const result = await executeMarketplaceSearch({
      query: rawQuery,
      scope: resolvedScope,
      categorySlug: data.category,
      subcategorySlug: data.subcategory,
    });

    const payload: QuickSearchResponse = {
      query: result.criteria.sanitizedQuery,
      scope: result.criteria.scope,
      suggestions: result.suggestions.map((chip) => ({
        id: chip.id,
        labelAr: chip.labelAr,
        labelEn: chip.labelEn,
        query: chip.query,
        categorySlug: chip.categorySlug,
        subcategorySlug: chip.subcategorySlug,
      })),
      categories: result.categories
        .filter((category) => category.isActive)
        .slice(0, MAX_QUICK_CATEGORIES)
        .map((category) => ({
          id: category.id,
          slug: category.slug,
          nameAr: category.nameAr,
          nameEn: category.nameEn,
          iconName: category.iconName,
          subcategories: category.subcategories
            .filter((sub) => sub.isActive)
            .map((sub) => ({
              id: sub.id,
              slug: sub.slug,
              nameAr: sub.nameAr,
              nameEn: sub.nameEn,
              iconName: sub.iconName,
            })),
        })),
      matchedCategories: result.matchedCategories
        .filter((category) => category.isActive)
        .slice(0, MAX_MATCHED_CATEGORIES)
        .map((category) => ({
          id: category.id,
          slug: category.slug,
          nameAr: category.nameAr,
          nameEn: category.nameEn,
          iconName: category.iconName,
        })),
      services: result.services.slice(0, MAX_QUICK_SERVICES).map((item) => ({
        id: item.service.id,
        slug: item.service.slug,
        titleAr: item.service.titleAr,
        titleEn: item.service.titleEn,
        categoryNameAr: item.service.category?.nameAr ?? null,
        categoryNameEn: item.service.category?.nameEn ?? null,
        providerName: item.service.provider.displayName,
        city: item.service.city,
        pricingModel: item.service.pricingModel,
        priceAmount: item.service.priceAmount,
        currencyCode: item.service.currencyCode,
      })),
      providers: result.providers.slice(0, MAX_QUICK_PROVIDERS).map((provider) => ({
        id: provider.id,
        slug: provider.slug,
        displayName: provider.displayName,
        avatarUrl: provider.avatarUrl,
        headlineAr: provider.headlineAr,
        headlineEn: provider.headlineEn,
        primarySpecialization: provider.primarySpecialization,
        city: provider.city,
        isVerified: provider.isVerified,
        isAvailable: provider.isAvailable,
        publishedServicesCount: provider.publishedServicesCount,
      })),
      totalServicesCount: result.totalServicesCount,
      totalProvidersCount: result.totalProvidersCount,
      totalResultsCount: result.totalResultsCount,
      error: result.error,
    };

    const isInvalidQuery = result.error?.code === "INVALID_QUERY";
    const isRateLimited = result.error?.code === "RATE_LIMITED";
    const hasError = Boolean(result.error);

    return NextResponse.json(payload, {
      status: isInvalidQuery ? 400 : isRateLimited ? 429 : hasError ? 503 : 200,
      headers: {
        ...rateLimitHeaders,
        "Cache-Control": hasError
          ? "no-store"
          : "public, s-maxage=30, stale-while-revalidate=120",
      },
    });
  } catch (err) {
    console.error("[DalilakAPI] /api/search failed unexpectedly:", err instanceof Error ? err.message : "unknown");
    const fallbackPayload: QuickSearchResponse = {
      query: "",
      scope: "all",
      suggestions: [],
      categories: [],
      matchedCategories: [],
      services: [],
      providers: [],
      totalServicesCount: 0,
      totalProvidersCount: 0,
      totalResultsCount: 0,
      error: {
        code: "SEARCH_UNAVAILABLE",
        messageKey: "searchFailedError",
      },
    };
    return NextResponse.json(fallbackPayload, {
      status: 500,
      headers: {
        ...rateLimitHeaders,
        "Cache-Control": "no-store",
      },
    });
  }
}
