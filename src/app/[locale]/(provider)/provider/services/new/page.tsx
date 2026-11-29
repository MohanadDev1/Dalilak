import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { ServiceForm } from "@/features/services/components/service-form";
import { requireProviderServicesWorkspace } from "@/features/services/queries";
import { YEMEN_CITIES_CATALOG } from "@/features/users";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface CreateServicePageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: CreateServicePageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tServices = await getTranslations({
    locale: resolvedLocale,
    namespace: "Services",
  });

  return {
    title: tServices("createServiceTitle"),
    description: tServices("createServiceSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.provider.serviceNew}`,
      languages: {
        ar: `/ar${ROUTES.provider.serviceNew}`,
        en: `/en${ROUTES.provider.serviceNew}`,
      },
    },
  };
}

/**
 * Protected Provider Create Service Page (`/[locale]/provider/services/new`).
 */
export default async function CreateServicePage({
  params,
}: CreateServicePageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const [workspace, categories] = await Promise.all([
    requireProviderServicesWorkspace(resolvedLocale, ROUTES.provider.serviceNew),
    getActiveCategoriesWithSubcategories(),
  ]);

  return (
    <Container as="div" className="py-10">
      <ServiceForm
        mode="create"
        workspace={workspace}
        categories={categories}
        citiesCatalog={YEMEN_CITIES_CATALOG}
        locale={resolvedLocale}
      />
    </Container>
  );
}
