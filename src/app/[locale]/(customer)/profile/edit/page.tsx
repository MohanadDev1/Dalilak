import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import {
  getCitiesAndAreasCatalog,
  ProfileEditForm,
  requirePersonalProfile,
} from "@/features/users";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

export const dynamic = "force-dynamic";

interface ProfileEditPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ProfileEditPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tProfile = await getTranslations({
    locale: resolvedLocale,
    namespace: "UserProfile",
  });

  return {
    title: tProfile("editPageTitle"),
    description: tProfile("editPageSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.profile.edit}`,
      languages: {
        ar: `/ar${ROUTES.profile.edit}`,
        en: `/en${ROUTES.profile.edit}`,
      },
    },
  };
}

/**
 * Protected Personal Profile Edit Page (`/[locale]/profile/edit`).
 */
export default async function ProfileEditPage({
  params,
}: ProfileEditPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const [profile, citiesCatalog] = await Promise.all([
    requirePersonalProfile(resolvedLocale, ROUTES.profile.edit),
    getCitiesAndAreasCatalog(),
  ]);

  return (
    <Container as="div" className="py-10">
      <ProfileEditForm
        profile={profile}
        citiesCatalog={citiesCatalog}
        locale={resolvedLocale}
      />
    </Container>
  );
}
