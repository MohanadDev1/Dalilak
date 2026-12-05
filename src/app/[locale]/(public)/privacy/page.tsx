import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PublicInfoPage } from "@/components/shared/public-info-page";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface PrivacyPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: PrivacyPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  return {
    title: t("privacy.metaTitle"),
    description: t("privacy.metaDescription"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.privacy}`,
      languages: {
        ar: `/ar${ROUTES.privacy}`,
        en: `/en${ROUTES.privacy}`,
      },
    },
  };
}

export default async function PrivacyPage({ params }: PrivacyPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  return (
    <PublicInfoPage
      homeLabel={t("common.home")}
      badge={t("privacy.badge")}
      versionBadge={t("common.approvedBadge")}
      title={t("privacy.title")}
      subtitle={t("privacy.subtitle")}
      sections={[
        {
          id: "data-we-collect",
          title: t("privacy.sections.collection.title"),
          body: t("privacy.sections.collection.body"),
          bullets: [
            t("privacy.sections.collection.bullet1"),
            t("privacy.sections.collection.bullet2"),
            t("privacy.sections.collection.bullet3"),
          ],
        },
        {
          id: "identity-verification-data",
          title: t("privacy.sections.identity.title"),
          body: t("privacy.sections.identity.body"),
          bullets: [
            t("privacy.sections.identity.bullet1"),
            t("privacy.sections.identity.bullet2"),
            t("privacy.sections.identity.bullet3"),
          ],
        },
        {
          id: "contact-visibility-and-chat",
          title: t("privacy.sections.communications.title"),
          body: t("privacy.sections.communications.body"),
          bullets: [
            t("privacy.sections.communications.bullet1"),
            t("privacy.sections.communications.bullet2"),
          ],
        },
        {
          id: "payment-receipts-and-security",
          title: t("privacy.sections.security.title"),
          body: t("privacy.sections.security.body"),
        },
        {
          id: "user-controls",
          title: t("privacy.sections.controls.title"),
          body: t("privacy.sections.controls.body"),
        },
      ]}
      relatedLinksHeading={t("common.relatedLinks")}
      relatedLinks={[
        { href: ROUTES.terms, label: t("common.links.terms") },
        { href: ROUTES.servicePolicy, label: t("common.links.servicePolicy") },
        {
          href: ROUTES.paymentCancellationPolicy,
          label: t("common.links.paymentCancellationPolicy"),
        },
        { href: ROUTES.contact, label: t("common.links.contact") },
      ]}
    />
  );
}
