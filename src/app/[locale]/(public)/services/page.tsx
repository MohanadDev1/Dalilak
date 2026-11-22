import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { getActiveCategoriesWithSubcategories } from "@/features/categories";
import {
  listPublishedServices,
  PublicServicesDirectory,
} from "@/features/services";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface PublicServicesPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: PublicServicesPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tServices = await getTranslations({
    locale: resolvedLocale,
    namespace: "Services",
  });

  return {
    title: tServices("publicDirectoryTitle"),
    description: tServices("publicDirectorySubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.services}`,
      languages: {
        ar: `/ar${ROUTES.services}`,
        en: `/en${ROUTES.services}`,
      },
    },
  };
}

/**
 * Public Marketplace Services Directory Page (`/[locale]/services`).
 * Displays published services (`status = 'published'`) only.
 */
export default async function PublicServicesPage({
  params,
}: PublicServicesPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const [services, categories] = await Promise.all([
    listPublishedServices(),
    getActiveCategoriesWithSubcategories(),
  ]);

  return (
    <Container as="main" className="py-10">
      <PublicServicesDirectory
        services={services}
        categories={categories}
        locale={resolvedLocale}
      />
    </Container>
  );
}
