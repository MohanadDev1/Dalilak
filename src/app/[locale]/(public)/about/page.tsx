import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PublicInfoPage } from "@/components/shared/public-info-page";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface AboutPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: AboutPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  return {
    title: t("about.metaTitle"),
    description: t("about.metaDescription"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.about}`,
      languages: {
        ar: `/ar${ROUTES.about}`,
        en: `/en${ROUTES.about}`,
      },
    },
  };
}

export default async function AboutPage({ params }: AboutPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  return (
    <PublicInfoPage
      homeLabel={t("common.home")}
      badge={t("about.badge")}
      title={t("about.title")}
      subtitle={t("about.subtitle")}
      sections={[
        {
          id: "mission",
          title: t("about.sections.mission.title"),
          body: t("about.sections.mission.body"),
        },
        {
          id: "what-dalilak-offers",
          title: t("about.sections.platform.title"),
          body: t("about.sections.platform.body"),
          bullets: [
            t("about.sections.platform.bullet1"),
            t("about.sections.platform.bullet2"),
            t("about.sections.platform.bullet3"),
            t("about.sections.platform.bullet4"),
          ],
        },
        {
          id: "trust-and-transparency",
          title: t("about.sections.trust.title"),
          body: t("about.sections.trust.body"),
          bullets: [
            t("about.sections.trust.bullet1"),
            t("about.sections.trust.bullet2"),
            t("about.sections.trust.bullet3"),
          ],
        },
        {
          id: "yemen-scope",
          title: t("about.sections.scope.title"),
          body: t("about.sections.scope.body"),
        },
      ]}
      relatedLinksHeading={t("common.relatedLinks")}
      relatedLinks={[
        { href: ROUTES.services, label: t("common.links.services") },
        { href: ROUTES.providers, label: t("common.links.providers") },
        { href: ROUTES.faq, label: t("common.links.faq") },
        { href: ROUTES.contact, label: t("common.links.contact") },
      ]}
    />
  );
}
