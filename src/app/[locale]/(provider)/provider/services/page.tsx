import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import {
  ProviderServicesManager,
} from "@/features/services/components/provider-services-manager";
import { requireProviderServicesWorkspace } from "@/features/services/queries";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface ProviderServicesPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ProviderServicesPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tServices = await getTranslations({
    locale: resolvedLocale,
    namespace: "Services",
  });

  return {
    title: tServices("providerServicesTitle"),
    description: tServices("providerServicesSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.provider.services}`,
      languages: {
        ar: `/ar${ROUTES.provider.services}`,
        en: `/en${ROUTES.provider.services}`,
      },
    },
  };
}

/**
 * Protected Provider Services Management Page (`/[locale]/provider/services`).
 * Scoped strictly to services owned by the authenticated provider.
 */
export default async function ProviderServicesPage({
  params,
}: ProviderServicesPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const workspace = await requireProviderServicesWorkspace(
    resolvedLocale,
    ROUTES.provider.services,
  );

  return (
    <Container as="div" className="py-10">
      <ProviderServicesManager
        workspace={workspace}
        locale={resolvedLocale}
      />
    </Container>
  );
}
