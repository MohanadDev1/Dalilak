import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import { requireAuthenticatedUser } from "@/features/authentication/queries";
import { CustomerFavoritesView } from "@/features/favorites/components/customer-favorites-view";
import { FAVORITES_DEFAULT_PAGE_SIZE } from "@/features/favorites/constants";
import { getUserProviderFavorites } from "@/features/favorites/queries";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface CustomerFavoritesPageProps {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ page?: string }>;
}

export async function generateMetadata({
  params,
}: CustomerFavoritesPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tFav = await getTranslations({
    locale: resolvedLocale,
    namespace: "Favorites",
  });

  return {
    title: tFav("page.title"),
    description: tFav("page.subtitle"),
    robots: {
      index: false,
      follow: false,
    },
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.customer.favorites}`,
      languages: {
        ar: `/ar${ROUTES.customer.favorites}`,
        en: `/en${ROUTES.customer.favorites}`,
      },
    },
  };
}

/**
 * Protected Customer Saved Providers Page (`/[locale]/customer/favorites`).
 *
 * Accessible to any active authenticated user (including dual-mode accounts
 * that also own a provider profile) under their personal Customer workspace.
 */
export default async function CustomerFavoritesPage({
  params,
  searchParams,
}: CustomerFavoritesPageProps) {
  const [{ locale }, resolvedSearchParams] = await Promise.all([
    params,
    searchParams ? searchParams : Promise.resolve<{ page?: string }>({}),
  ]);

  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  const authContext = await requireAuthenticatedUser(
    resolvedLocale,
    ROUTES.customer.favorites,
  );

  const rawPage = Number(resolvedSearchParams.page);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;

  const favoritesData = await getUserProviderFavorites({
    page,
    pageSize: FAVORITES_DEFAULT_PAGE_SIZE,
  });

  return (
    <Container as="div" className="py-8 sm:py-10">
      <RefreshableSectionBoundary
        componentName="CustomerFavoritesView"
        sectionKey="dashboard"
      >
        <CustomerFavoritesView
          initialData={favoritesData}
          currentUserId={authContext.userId}
          locale={resolvedLocale}
        />
      </RefreshableSectionBoundary>
    </Container>
  );
}
