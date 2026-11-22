import { NextResponse, type NextRequest } from "next/server";

import {
  executeMarketplaceSearch,
  parseSearchScope,
  rawSearchUrlParamsSchema,
} from "@/features/search";
import type { QuickSearchResponse } from "@/types/search";

const MAX_QUICK_SERVICES = 5;
const MAX_QUICK_PROVIDERS = 5;
const MAX_QUICK_CATEGORIES = 6;
const MAX_MATCHED_CATEGORIES = 4;

/**
 * Thin public Route Handler powering the header expanding quick-search panel (T-037).
 *
 * Strictly reuses `executeMarketplaceSearch` from `@/features/search/queries.ts`
 * without duplicating search logic or modifying database queries:
 * - Empty query: returns active database category suggestion chips with zero
 *   service/provider queries.
 * - Active query: returns real ranked published services & published providers
 *   using explicit public column projections.
 */
export async function GET(request: NextRequest): Promise<NextResponse<QuickSearchResponse>> {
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

  return NextResponse.json(payload, {
    status: result.error?.code === "INVALID_QUERY" ? 400 : 200,
    headers: {
      "Cache-Control": "no-store",
    },
  });
}
