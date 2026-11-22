import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import {
  getActiveProviderCategories,
  ProviderProfileForm,
  requireProviderWorkspaceContext,
} from "@/features/providers";
import { YEMEN_CITIES_CATALOG } from "@/features/users";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface ProviderProfileEditPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ProviderProfileEditPageProps): Promise<Metadata> {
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
}: ProviderProfileEditPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const [workspace, categories] = await Promise.all([
    requireProviderWorkspaceContext(resolvedLocale, ROUTES.provider.profile),
    getActiveProviderCategories(),
  ]);

  return (
    <Container as="main" className="py-10">
      <ProviderProfileForm
        workspace={workspace}
        categories={categories}
        citiesCatalog={YEMEN_CITIES_CATALOG}
        locale={resolvedLocale}
      />
    </Container>
  );
}
