import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PublicInfoPage } from "@/components/shared/public-info-page";
import { CURRENT_TERMS_OF_SERVICE_VERSION } from "@/features/authentication/constants";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface TermsPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: TermsPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  return {
    title: t("terms.metaTitle"),
    description: t("terms.metaDescription"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.terms}`,
      languages: {
        ar: `/ar${ROUTES.terms}`,
        en: `/en${ROUTES.terms}`,
      },
    },
  };
}

export default async function TermsPage({ params }: TermsPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  return (
    <PublicInfoPage
      homeLabel={t("common.home")}
      badge={t("terms.badge")}
      versionBadge={t("common.policyVersion", {
        version: CURRENT_TERMS_OF_SERVICE_VERSION,
      })}
      title={t("terms.title")}
      subtitle={t("terms.subtitle")}
      sections={[
        {
          id: "platform-role",
          title: t("terms.sections.role.title"),
          body: t("terms.sections.role.body"),
        },
        {
          id: "accounts-and-eligibility",
          title: t("terms.sections.accounts.title"),
          body: t("terms.sections.accounts.body"),
          bullets: [
            t("terms.sections.accounts.bullet1"),
            t("terms.sections.accounts.bullet2"),
            t("terms.sections.accounts.bullet3"),
          ],
        },
        {
          id: "acceptable-use",
          title: t("terms.sections.conduct.title"),
          body: t("terms.sections.conduct.body"),
          bullets: [
            t("terms.sections.conduct.bullet1"),
            t("terms.sections.conduct.bullet2"),
            t("terms.sections.conduct.bullet3"),
          ],
        },
        {
          id: "enforcement-and-appeals",
          title: t("terms.sections.enforcement.title"),
          body: t("terms.sections.enforcement.body"),
        },
        {
          id: "limitation-and-updates",
          title: t("terms.sections.liability.title"),
          body: t("terms.sections.liability.body"),
        },
      ]}
      relatedLinksHeading={t("common.relatedLinks")}
      relatedLinks={[
        { href: ROUTES.servicePolicy, label: t("common.links.servicePolicy") },
        { href: ROUTES.privacy, label: t("common.links.privacy") },
        {
          href: ROUTES.paymentCancellationPolicy,
          label: t("common.links.paymentCancellationPolicy"),
        },
        { href: ROUTES.contact, label: t("common.links.contact") },
      ]}
    />
  );
}
