import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { ScopedIntlProvider } from "@/components/shared/scoped-intl-provider";
import { PublicServiceDetail } from "@/features/services/components/public-service-detail";
import { getPublicServiceDetailById } from "@/features/services/queries";
import { resolveLocalizedServiceText } from "@/features/services/utils";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface PublicServiceDetailPageProps {
  params: Promise<{ locale: string; id: string }>;
}

export async function generateMetadata({
  params,
}: PublicServiceDetailPageProps): Promise<Metadata> {
  const { locale, id } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const [detail, tServices] = await Promise.all([
    getPublicServiceDetailById(id),
    getTranslations({
      locale: resolvedLocale,
      namespace: "Services",
    }),
  ]);

  if (!detail) {
    return {
      title: tServices("publicDirectoryTitle"),
      robots: {
        index: false,
        follow: false,
      },
    };
  }

  const { title, description } = resolveLocalizedServiceText(
    detail.service,
    resolvedLocale,
  );

  const images = detail.service.coverImageUrl
    ? [{ url: detail.service.coverImageUrl, alt: title }]
    : [];

  return {
    title: `${title} | ${tServices("title")}`,
    description: description.slice(0, 160),
    openGraph: {
      title: `${title} | ${detail.service.provider.displayName}`,
      description: description.slice(0, 160),
      images,
      type: "website",
    },
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.services}/${detail.service.id}`,
      languages: {
        ar: `/ar${ROUTES.services}/${detail.service.id}`,
        en: `/en${ROUTES.services}/${detail.service.id}`,
      },
    },
  };
}

/**
 * Public Service Detail Page (`/[locale]/services/[id]`).
 * Displays published services to public visitors, and returns 404 (`notFound()`)
 * for draft or inactive services unless viewed by the owning provider.
 */
export default async function PublicServiceDetailPage({
  params,
}: PublicServiceDetailPageProps) {
  const { locale, id } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const detail = await getPublicServiceDetailById(id);

  if (!detail) {
    notFound();
  }

  return (
    <ScopedIntlProvider
      locale={resolvedLocale}
      namespaces={["Services", "ProviderProfile", "ContactActions", "Requests", "SafetyReports"]}
    >
      <Container as="div" className="py-10">
        <PublicServiceDetail detail={detail} locale={resolvedLocale} />
      </Container>
    </ScopedIntlProvider>
  );
}
