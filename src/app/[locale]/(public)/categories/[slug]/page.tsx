import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { ScopedIntlProvider } from "@/components/shared/scoped-intl-provider";
import { CategoryDetailView } from "@/features/categories/components/category-detail-view";
import { getActiveCategoryDetailBySlug } from "@/features/categories/queries";
import { resolveLocalizedCategoryText } from "@/features/categories/utils";
import { getFavoriteProviderIds } from "@/features/favorites/queries";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface CategoryDetailPageProps {
  params: Promise<{ locale: string; slug: string }>;
  searchParams?: Promise<{
    page?: string;
    servicesPage?: string;
    providersPage?: string;
  }>;
}

export async function generateMetadata({
  params,
}: CategoryDetailPageProps): Promise<Metadata> {
  const { locale, slug } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const [detail, tCat] = await Promise.all([
    getActiveCategoryDetailBySlug(slug),
    getTranslations({
      locale: resolvedLocale,
      namespace: "Categories",
    }),
  ]);

  if (!detail) {
    return {
      title: tCat("pageTitle"),
    };
  }

  const { name, description } = resolveLocalizedCategoryText(
    detail.category,
    resolvedLocale,
  );

  return {
    title: `${name} | ${tCat("title")}`,
    description: description ?? tCat("pageSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.categories}/${detail.category.slug}`,
      languages: {
        ar: `/ar${ROUTES.categories}/${detail.category.slug}`,
        en: `/en${ROUTES.categories}/${detail.category.slug}`,
      },
    },
  };
}

/**
 * Public Category Detail & Specializations Page (`/[locale]/categories/[slug]`).
 * Returns 404 (`notFound()`) if the category does not exist or has `is_active = false`.
 */
export default async function CategoryDetailPage({
  params,
  searchParams,
}: CategoryDetailPageProps) {
  const { locale, slug } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const parsePositivePage = (raw: string | undefined): number | undefined => {
    const n = Number(raw);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
  };
  const legacyPage = parsePositivePage(resolvedSearchParams.page);
  const servicesPage =
    parsePositivePage(resolvedSearchParams.servicesPage) ?? legacyPage ?? 1;
  const providersPage =
    parsePositivePage(resolvedSearchParams.providersPage) ?? 1;

  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const detail = await getActiveCategoryDetailBySlug(slug, {
    servicesPage,
    providersPage,
    pageSize: 12,
  });

  if (!detail) {
    notFound();
  }

  const favoriteContext = await getFavoriteProviderIds(
    detail.providers.map((provider) => provider.id),
  );

  return (
    <ScopedIntlProvider
      locale={resolvedLocale}
      namespaces={["Categories", "ProviderProfile", "Services", "Favorites"]}
    >
      <Container as="div" className="py-5 sm:py-8 lg:py-10">
        <CategoryDetailView
          detail={detail}
          favoriteContext={favoriteContext}
          locale={resolvedLocale}
        />
      </Container>
    </ScopedIntlProvider>
  );
}
