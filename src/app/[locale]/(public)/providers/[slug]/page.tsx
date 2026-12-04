import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { ScopedIntlProvider } from "@/components/shared/scoped-intl-provider";
import { getFavoriteProviderIds } from "@/features/favorites/queries";
import { PublicProviderProfile } from "@/features/providers/components/public-provider-profile";
import { getPublicProviderProfileBySlug } from "@/features/providers/queries";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface PublicProviderProfilePageProps {
  params: Promise<{ locale: string; slug: string }>;
}

export async function generateMetadata({
  params,
}: PublicProviderProfilePageProps): Promise<Metadata> {
  const { locale, slug } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const [profile, tProvider] = await Promise.all([
    getPublicProviderProfileBySlug(slug),
    getTranslations({
      locale: resolvedLocale,
      namespace: "ProviderProfile",
    }),
  ]);

  if (!profile) {
    return {
      title: tProvider("directoryTitle"),
      robots: {
        index: false,
        follow: false,
      },
    };
  }

  const headline =
    resolvedLocale === "ar"
      ? profile.headlineAr || profile.headlineEn
      : profile.headlineEn || profile.headlineAr;

  return {
    title: profile.displayName,
    description: headline ?? profile.primarySpecialization ?? undefined,
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.providers}/${profile.slug}`,
      languages: {
        ar: `/ar${ROUTES.providers}/${profile.slug}`,
        en: `/en${ROUTES.providers}/${profile.slug}`,
      },
    },
  };
}

/**
 * Reusable Public Provider Profile Page (`/[locale]/providers/[slug]`).
 *
 * Security & Privacy:
 * - Unpublished provider profiles return 404 (`notFound()`) for everyone except the owning user.
 * - Never exposes private phone numbers, emails, or supporting document storage paths.
 * - Never fabricates services, portfolio items, reviews, or completed orders.
 */
export default async function PublicProviderProfilePage({
  params,
}: PublicProviderProfilePageProps) {
  const { locale, slug } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const profile = await getPublicProviderProfileBySlug(slug);

  if (!profile) {
    notFound();
  }

  const favoriteContext = await getFavoriteProviderIds(
    profile.isPublished && !profile.isOwnerPreview ? [profile.id] : [],
  );

  return (
    <ScopedIntlProvider
      locale={resolvedLocale}
      namespaces={[
        "ProviderProfile",
        "UserProfile",
        "Services",
        "Portfolio",
        "ContactActions",
        "Requests",
        "Reviews",
        "Favorites",
        "SafetyReports",
      ]}
    >
      <Container as="div" className="py-10">
        <PublicProviderProfile
          profile={profile}
          favoriteContext={favoriteContext}
          locale={resolvedLocale}
        />
      </Container>
    </ScopedIntlProvider>
  );
}
