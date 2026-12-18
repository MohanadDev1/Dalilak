import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { ProfileView, requirePersonalProfile } from "@/features/users";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

export const dynamic = "force-dynamic";

interface ProfilePageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ProfilePageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tProfile = await getTranslations({
    locale: resolvedLocale,
    namespace: "UserProfile",
  });

  return {
    title: tProfile("pageTitle"),
    description: tProfile("pageSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.profile.root}`,
      languages: {
        ar: `/ar${ROUTES.profile.root}`,
        en: `/en${ROUTES.profile.root}`,
      },
    },
  };
}

/**
 * Protected Personal Profile View Page (`/[locale]/profile`).
 */
export default async function ProfilePage({ params }: ProfilePageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const profile = await requirePersonalProfile(
    resolvedLocale,
    ROUTES.profile.root,
  );

  return (
    <Container as="div" className="py-10">
      <ProfileView profile={profile} locale={resolvedLocale} />
    </Container>
  );
}
