import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import {
  ProviderProfileExperience,
} from "@/features/providers/components/provider-profile-experience";
import {
  PROVIDER_ONBOARDING_STAGES,
  type ProviderOnboardingStageId,
} from "@/features/providers/onboarding";
import {
  getActiveProviderCategories,
  requireProviderWorkspaceContext,
} from "@/features/providers/queries";
import { YEMEN_CITIES_CATALOG } from "@/features/users";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface ProviderProfileEditPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ step?: string; mode?: string }>;
}

export async function generateMetadata({
  params,
}: Omit<ProviderProfileEditPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tProvider = await getTranslations({
    locale: resolvedLocale,
    namespace: "ProviderProfile",
  });

  return {
    title: tProvider("editProfileTitle"),
    description: tProvider("editProfileSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.provider.profile}`,
      languages: {
        ar: `/ar${ROUTES.provider.profile}`,
        en: `/en${ROUTES.provider.profile}`,
      },
    },
  };
}

/**
 * Protected Provider Profile Edit Page (`/[locale]/workspace/profile`).
 * Allows an authenticated user to create or edit their professional provider profile.
 */
export default async function ProviderProfileEditPage({
  params,
  searchParams,
}: ProviderProfileEditPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const [resolvedSearchParams, workspace, categories, categoriesWithSubcategories] =
    await Promise.all([
      searchParams,
      requireProviderWorkspaceContext(resolvedLocale, ROUTES.provider.profile),
      getActiveProviderCategories(),
      getActiveCategoriesWithSubcategories(),
    ]);

  const rawStep = resolvedSearchParams.step;
  const initialStage =
    rawStep &&
    (PROVIDER_ONBOARDING_STAGES as readonly string[]).includes(rawStep)
      ? (rawStep as ProviderOnboardingStageId)
      : undefined;

  return (
    <Container as="div" className="py-10">
      <ProviderProfileExperience
        workspace={workspace}
        categories={categories}
        categoriesWithSubcategories={categoriesWithSubcategories}
        citiesCatalog={YEMEN_CITIES_CATALOG}
        locale={resolvedLocale}
        initialStage={initialStage}
        preferFullEditor={resolvedSearchParams.mode === "full"}
      />
    </Container>
  );
}
