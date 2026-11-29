import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import { ScopedIntlProvider } from "@/components/shared/scoped-intl-provider";
import { CategoriesDirectory } from "@/features/categories/components/categories-directory";
import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface CategoriesPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: CategoriesPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tCat = await getTranslations({
    locale: resolvedLocale,
    namespace: "Categories",
  });

  return {
    title: tCat("pageTitle"),
    description: tCat("pageSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.categories}`,
      languages: {
        ar: `/ar${ROUTES.categories}`,
        en: `/en${ROUTES.categories}`,
      },
    },
  };
}

/**
 * Public Categories & Specializations Directory Page (`/[locale]/categories`).
 * Retrieves active categories and their associated subcategories from the database
 * ordered by `sort_order ASC`. Inactive categories are never displayed publicly.
 */
export default async function CategoriesPage({ params }: CategoriesPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const categories = await getActiveCategoriesWithSubcategories();

  return (
    <ScopedIntlProvider locale={resolvedLocale} namespaces={["Categories"]}>
      <Container as="div" className="py-5 sm:py-8 lg:py-10">
        <RefreshableSectionBoundary
          componentName="CategoriesDirectory"
          sectionKey="categoriesNav"
        >
          <CategoriesDirectory categories={categories} locale={resolvedLocale} />
        </RefreshableSectionBoundary>
      </Container>
    </ScopedIntlProvider>
  );
}
