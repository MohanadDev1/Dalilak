import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { getActiveCategoriesWithSubcategories } from "@/features/categories";
import {
  getActiveProviderCategories,
  ProviderWorkspaceDashboard,
  requireProviderWorkspaceContext,
} from "@/features/providers";
import { YEMEN_CITIES_CATALOG } from "@/features/users";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface ProviderWorkspacePageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ProviderWorkspacePageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tProvider = await getTranslations({
    locale: resolvedLocale,
    namespace: "ProviderProfile",
  });

  return {
    title: tProvider("workspaceTitle"),
    description: tProvider("workspaceSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.provider.root}`,
      languages: {
        ar: `/ar${ROUTES.provider.root}`,
        en: `/en${ROUTES.provider.root}`,
      },
    },
  };
}

/**
 * Protected Provider Workspace & "Become a Service Provider" Onboarding Page (`/[locale]/workspace`).
 *
 * Business Rule:
 * Uses the user's existing authenticated identity (`public.profiles`).
 * If the user has not yet created a provider profile, renders the onboarding
 * form to activate their provider identity under the same account.
 */
export default async function ProviderWorkspacePage({
  params,
}: ProviderWorkspacePageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const [workspace, categories, categoriesWithSubcategories] = await Promise.all([
    requireProviderWorkspaceContext(resolvedLocale, ROUTES.provider.root),
    getActiveProviderCategories(),
    getActiveCategoriesWithSubcategories(),
  ]);

  return (
    <Container as="main" className="py-10">
      <ProviderWorkspaceDashboard
        workspace={workspace}
        categories={categories}
        categoriesWithSubcategories={categoriesWithSubcategories}
        citiesCatalog={YEMEN_CITIES_CATALOG}
        locale={resolvedLocale}
      />
    </Container>
  );
}
