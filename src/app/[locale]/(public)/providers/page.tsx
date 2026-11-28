import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import {
  getPublishedProvidersDirectory,
  PublicProvidersDirectory,
} from "@/features/providers";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface ProvidersDirectoryPageProps {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ page?: string; q?: string }>;
}

export async function generateMetadata({
  params,
  searchParams,
}: ProvidersDirectoryPageProps): Promise<Metadata> {
  const [{ locale }, rawSearchParams] = await Promise.all([
    params,
    searchParams ? searchParams : Promise.resolve<{ page?: string; q?: string }>({}),
  ]);
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tProvider = await getTranslations({
    locale: resolvedLocale,
    namespace: "ProviderProfile",
  });

  const query = typeof rawSearchParams.q === "string" ? rawSearchParams.q.trim() : "";
  const baseTitle = tProvider("directoryTitle");
  const pageTitle = query ? `${query} | ${baseTitle}` : baseTitle;

  return {
    title: pageTitle,
    description: tProvider("directorySubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.providers}`,
      languages: {
        ar: `/ar${ROUTES.providers}`,
        en: `/en${ROUTES.providers}`,
      },
    },
  };
}

/**
 * Public Providers Discovery Directory Page (`/[locale]/providers`).
 * Displays published provider profiles with search input, pagination, and honest states.
 */
export default async function ProvidersDirectoryPage({
  params,
  searchParams,
}: ProvidersDirectoryPageProps) {
  const [{ locale }, rawSearchParams] = await Promise.all([
    params,
    searchParams ? searchParams : Promise.resolve<{ page?: string; q?: string }>({}),
  ]);
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const rawPage = Number(rawSearchParams.page);
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1;
  const query = typeof rawSearchParams.q === "string" ? rawSearchParams.q : "";

  const directoryData = await getPublishedProvidersDirectory({
    page,
    query,
  });

  return (
    <Container as="div" className="py-5 sm:py-8 lg:py-10">
      <PublicProvidersDirectory
        initialData={directoryData}
        locale={resolvedLocale}
      />
    </Container>
  );
}
