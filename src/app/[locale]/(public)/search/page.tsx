import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import { ScopedIntlProvider } from "@/components/shared/scoped-intl-provider";
import { getFavoriteProviderIds } from "@/features/favorites/queries";
import { UnifiedSearchView } from "@/features/search/components/unified-search-view";
import { executeMarketplaceSearch } from "@/features/search/queries";
import { rawSearchUrlParamsSchema } from "@/features/search/schemas";
import { parseSearchScope, parseSearchSortOption } from "@/features/search/utils";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface SearchPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function getFirstParamValue(
  value: string | string[] | undefined,
): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0];
  }
  return undefined;
}

export async function generateMetadata({
  params,
}: SearchPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tSearch = await getTranslations({
    locale: resolvedLocale,
    namespace: "Search",
  });

  return {
    title: tSearch("pageTitle"),
    description: tSearch("pageSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.search}`,
      languages: {
        ar: `/ar${ROUTES.search}`,
        en: `/en${ROUTES.search}`,
      },
    },
  };
}

/**
 * Unified Marketplace Search Page (`/[locale]/search`).
 * Supports searching published services and published providers by service name,
 * provider name, specialty, category/subcategory, and relevant keywords in
 * both Arabic and English.
 */
export default async function SearchPage({
  params,
  searchParams,
}: SearchPageProps) {
  const [{ locale }, rawSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const normalizedUrlParams = rawSearchUrlParamsSchema.safeParse({
    q: getFirstParamValue(rawSearchParams.q),
    query: getFirstParamValue(rawSearchParams.query),
    type: getFirstParamValue(rawSearchParams.type),
    scope: getFirstParamValue(rawSearchParams.scope),
    category: getFirstParamValue(rawSearchParams.category),
    subcategory: getFirstParamValue(rawSearchParams.subcategory),
    city: getFirstParamValue(rawSearchParams.city),
    area: getFirstParamValue(rawSearchParams.area),
    deliveryType: getFirstParamValue(rawSearchParams.deliveryType),
    minExp: getFirstParamValue(rawSearchParams.minExp),
    minExperience: getFirstParamValue(rawSearchParams.minExperience),
    minPrice: getFirstParamValue(rawSearchParams.minPrice),
    maxPrice: getFirstParamValue(rawSearchParams.maxPrice),
    minRating: getFirstParamValue(rawSearchParams.minRating),
    sort: getFirstParamValue(rawSearchParams.sort),
    page: getFirstParamValue(rawSearchParams.page),
  });

  const parsed = normalizedUrlParams.success ? normalizedUrlParams.data : {};
  const queryText = parsed.q ?? parsed.query ?? "";
  const resolvedScope = parseSearchScope(parsed.type ?? parsed.scope);

  const resolvedDeliveryType =
    parsed.deliveryType === "in_person" ||
    parsed.deliveryType === "remote" ||
    parsed.deliveryType === "both"
      ? parsed.deliveryType
      : undefined;

  const resolvedSort = parsed.sort
    ? parseSearchSortOption(parsed.sort)
    : undefined;

  const searchModel = await executeMarketplaceSearch({
    query: queryText,
    scope: resolvedScope,
    categorySlug: parsed.category,
    subcategorySlug: parsed.subcategory,
    city: parsed.city,
    area: parsed.area,
    deliveryType: resolvedDeliveryType,
    minExp: parsed.minExp ? Number(parsed.minExp) : undefined,
    minExperience: parsed.minExperience ? Number(parsed.minExperience) : undefined,
    minPrice: parsed.minPrice ? Number(parsed.minPrice) : undefined,
    maxPrice: parsed.maxPrice ? Number(parsed.maxPrice) : undefined,
    minRating: parsed.minRating ? Number(parsed.minRating) : undefined,
    sort: resolvedSort,
    page: parsed.page ? Number(parsed.page) : undefined,
  });

  const favoriteContext = await getFavoriteProviderIds(
    searchModel.providers.map((provider) => provider.id),
  );

  return (
    <ScopedIntlProvider
      locale={resolvedLocale}
      namespaces={[
        "Ai",
        "Search",
        "Services",
        "ProviderProfile",
        "Categories",
        "Favorites",
      ]}
    >
      <Container as="div" className="py-5 sm:py-8 lg:py-10">
        <RefreshableSectionBoundary
          componentName="UnifiedSearchView"
          sectionKey="searchResults"
        >
          <UnifiedSearchView
            searchModel={searchModel}
            favoriteContext={favoriteContext}
            locale={resolvedLocale}
          />
        </RefreshableSectionBoundary>
      </Container>
    </ScopedIntlProvider>
  );
}
