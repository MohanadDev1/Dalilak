import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import { ScopedIntlProvider } from "@/components/shared/scoped-intl-provider";
import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { executeMarketplaceSearch } from "@/features/search/queries";
import { PublicServicesDirectory } from "@/features/services/components/public-services-directory";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

const SERVICES_PAGE_SIZE = 12;

interface PublicServicesPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

function firstValue(value: string | string[] | undefined): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value) && typeof value[0] === "string") return value[0];
  return undefined;
}

export async function generateMetadata({
  params,
}: PublicServicesPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tServices = await getTranslations({
    locale: resolvedLocale,
    namespace: "Services",
  });

  return {
    title: tServices("publicDirectoryTitle"),
    description: tServices("publicDirectorySubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.services}`,
      languages: {
        ar: `/ar${ROUTES.services}`,
        en: `/en${ROUTES.services}`,
      },
    },
  };
}

/**
 * Public Marketplace Services Directory Page (`/[locale]/services`).
 * Server-side search, category filter, and pagination over published services
 * using the indexed `search_marketplace` RPC (no fixed row cap).
 */
export default async function PublicServicesPage({
  params,
  searchParams,
}: PublicServicesPageProps) {
  const [{ locale }, rawSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const queryText = (firstValue(rawSearchParams.q) ?? "").slice(0, 120);
  const requestedPage = Number(firstValue(rawSearchParams.page));

  const [model, categories] = await Promise.all([
    executeMarketplaceSearch(
      {
        query: queryText,
        scope: "services",
        categorySlug: firstValue(rawSearchParams.category),
        subcategorySlug: firstValue(rawSearchParams.subcategory),
        sort: queryText.trim() ? "relevance" : "newest",
        page: Number.isFinite(requestedPage) ? requestedPage : 1,
        pageSize: SERVICES_PAGE_SIZE,
      },
      { allowEmptyCriteria: true },
    ),
    getActiveCategoriesWithSubcategories(),
  ]);

  return (
    <ScopedIntlProvider locale={resolvedLocale} namespaces={["Services", "Search"]}>
      <Container as="div" className="py-5 sm:py-8 lg:py-10">
        <RefreshableSectionBoundary
          componentName="PublicServicesDirectory"
          sectionKey="servicesList"
        >
          <PublicServicesDirectory
            services={model.services.map((item) => item.service)}
            categories={categories}
            locale={resolvedLocale}
            page={model.page}
            totalPages={model.totalPages}
            totalCount={model.totalServicesCount}
            query={model.criteria.sanitizedQuery}
            categorySlug={model.criteria.categorySlug}
            subcategorySlug={model.criteria.subcategorySlug}
          />
        </RefreshableSectionBoundary>
      </Container>
    </ScopedIntlProvider>
  );
}
