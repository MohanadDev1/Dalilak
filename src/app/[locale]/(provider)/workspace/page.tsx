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
import { redirect } from "@/lib/i18n/navigation";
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
      canonical: `/${resolvedLocale}${ROUTES.provider.dashboard}`,
      languages: {
        ar: `/ar${ROUTES.provider.dashboard}`,
        en: `/en${ROUTES.provider.dashboard}`,
      },
    },
  };
}

/**
 * Provider Workspace & "Become a Service Provider" Entry Page (`/[locale]/workspace`).
 *
 * Consolidation Rule:
 * - Established providers (`hasProviderProfile === true`) are redirected cleanly
 *   to `/[locale]/provider/dashboard` as their single unified workspace.
 * - Authenticated users without a provider profile stay in the interactive
 *   guided onboarding journey to activate their provider profile.
 */
export default async function ProviderWorkspacePage({
  params,
}: ProviderWorkspacePageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const [workspace, categories, categoriesWithSubcategories] = await Promise.all([
    requireProviderWorkspaceContext(resolvedLocale, ROUTES.provider.workspace),
    getActiveProviderCategories(),
    getActiveCategoriesWithSubcategories(),
  ]);

  if (workspace.hasProviderProfile) {
    return redirect({
      href: ROUTES.provider.dashboard,
      locale: resolvedLocale,
    });
  }

  return (
    <Container as="div" className="py-10">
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
