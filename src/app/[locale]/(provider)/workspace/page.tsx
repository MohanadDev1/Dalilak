import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { ProviderWorkspaceDashboard } from "@/features/providers/components/provider-workspace-dashboard";
import {
  PROVIDER_ONBOARDING_STAGES,
  type ProviderOnboardingStageId,
} from "@/features/providers/onboarding";
import { requireProviderWorkspaceContext } from "@/features/providers/queries";
import type { ProviderCategoryOption } from "@/features/providers/types";
import { YEMEN_CITIES_CATALOG } from "@/features/users/constants";
import { ROUTES } from "@/lib/constants";
import { redirect } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface ProviderWorkspacePageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ step?: string }>;
}

export async function generateMetadata({
  params,
}: Omit<ProviderWorkspacePageProps, "searchParams">): Promise<Metadata> {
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
 * - Published providers (`hasProviderProfile === true && isPublished === true`)
 *   are redirected cleanly to `/[locale]/provider/dashboard` as their single
 *   unified workspace unless an explicit onboarding `step` query param is given.
 * - Authenticated users without a provider profile OR with an unpublished draft
 *   (`isPublished === false`) stay in the interactive guided onboarding journey
 *   with their saved draft data pre-loaded so they resume right where they left off.
 */
export default async function ProviderWorkspacePage({
  params,
  searchParams,
}: ProviderWorkspacePageProps) {
  const [{ locale }, resolvedSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const workspace = await requireProviderWorkspaceContext(
    resolvedLocale,
    ROUTES.provider.workspace,
  );

  const rawStep = resolvedSearchParams.step;
  const initialStage =
    rawStep &&
    (PROVIDER_ONBOARDING_STAGES as readonly string[]).includes(rawStep)
      ? (rawStep as ProviderOnboardingStageId)
      : undefined;

  if (workspace.hasProviderProfile && workspace.isPublished && !initialStage) {
    return redirect({
      href: ROUTES.provider.dashboard,
      locale: resolvedLocale,
    });
  }

  const categoriesWithSubcategories =
    await getActiveCategoriesWithSubcategories();
  const categories: ProviderCategoryOption[] = categoriesWithSubcategories.map(
    (cat) => ({
      id: cat.id,
      slug: cat.slug,
      nameAr: cat.nameAr,
      nameEn: cat.nameEn,
    }),
  );

  return (
    <Container as="div" className="py-10">
      <ProviderWorkspaceDashboard
        workspace={workspace}
        categories={categories}
        categoriesWithSubcategories={categoriesWithSubcategories}
        citiesCatalog={YEMEN_CITIES_CATALOG}
        locale={resolvedLocale}
        initialStage={initialStage}
      />
    </Container>
  );
}
