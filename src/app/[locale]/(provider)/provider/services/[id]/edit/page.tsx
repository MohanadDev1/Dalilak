import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { ServiceForm } from "@/features/services/components/service-form";
import { requireProviderOwnedServiceById } from "@/features/services/queries";
import { YEMEN_CITIES_CATALOG } from "@/features/users";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface EditServicePageProps {
  params: Promise<{ locale: string; id: string }>;
}

export async function generateMetadata({
  params,
}: EditServicePageProps): Promise<Metadata> {
  const { locale, id } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tServices = await getTranslations({
    locale: resolvedLocale,
    namespace: "Services",
  });

  return {
    title: tServices("editServiceTitle"),
    description: tServices("editServiceSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.provider.services}/${id}/edit`,
      languages: {
        ar: `/ar${ROUTES.provider.services}/${id}/edit`,
        en: `/en${ROUTES.provider.services}/${id}/edit`,
      },
    },
  };
}

/**
 * Protected Provider Edit Service Page (`/[locale]/provider/services/[id]/edit`).
 * Verifies ownership on the server; returns `notFound()` if the service does not
 * exist or is not owned by the authenticated provider.
 */
export default async function EditServicePage({
  params,
}: EditServicePageProps) {
  const { locale, id } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const [{ workspace, service }, categories] = await Promise.all([
    requireProviderOwnedServiceById(id, resolvedLocale),
    getActiveCategoriesWithSubcategories(),
  ]);

  if (!service) {
    notFound();
  }

  return (
    <Container as="div" className="py-10">
      <ServiceForm
        mode="edit"
        workspace={workspace}
        categories={categories}
        citiesCatalog={YEMEN_CITIES_CATALOG}
        initialService={service}
        locale={resolvedLocale}
      />
    </Container>
  );
}
