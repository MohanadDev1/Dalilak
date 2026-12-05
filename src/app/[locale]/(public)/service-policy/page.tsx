import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PublicInfoPage } from "@/components/shared/public-info-page";
import { CURRENT_SERVICE_POLICY_VERSION } from "@/features/authentication/constants";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface ServicePolicyPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ServicePolicyPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  return {
    title: t("servicePolicy.metaTitle"),
    description: t("servicePolicy.metaDescription"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.servicePolicy}`,
      languages: {
        ar: `/ar${ROUTES.servicePolicy}`,
        en: `/en${ROUTES.servicePolicy}`,
      },
    },
  };
}

export default async function ServicePolicyPage({
  params,
}: ServicePolicyPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  return (
    <PublicInfoPage
      homeLabel={t("common.home")}
      badge={t("servicePolicy.badge")}
      versionBadge={t("common.policyVersion", {
        version: CURRENT_SERVICE_POLICY_VERSION,
      })}
      title={t("servicePolicy.title")}
      subtitle={t("servicePolicy.subtitle")}
      sections={[
        {
          id: "provider-readiness",
          title: t("servicePolicy.sections.readiness.title"),
          body: t("servicePolicy.sections.readiness.body"),
          bullets: [
            t("servicePolicy.sections.readiness.bullet1"),
            t("servicePolicy.sections.readiness.bullet2"),
            t("servicePolicy.sections.readiness.bullet3"),
          ],
        },
        {
          id: "service-listings",
          title: t("servicePolicy.sections.listings.title"),
          body: t("servicePolicy.sections.listings.body"),
          bullets: [
            t("servicePolicy.sections.listings.bullet1"),
            t("servicePolicy.sections.listings.bullet2"),
          ],
        },
        {
          id: "order-lifecycle",
          title: t("servicePolicy.sections.lifecycle.title"),
          body: t("servicePolicy.sections.lifecycle.body"),
          bullets: [
            t("servicePolicy.sections.lifecycle.bullet1"),
            t("servicePolicy.sections.lifecycle.bullet2"),
            t("servicePolicy.sections.lifecycle.bullet3"),
          ],
        },
        {
          id: "disputes-and-reviews",
          title: t("servicePolicy.sections.disputes.title"),
          body: t("servicePolicy.sections.disputes.body"),
        },
      ]}
      relatedLinksHeading={t("common.relatedLinks")}
      relatedLinks={[
        { href: ROUTES.terms, label: t("common.links.terms") },
        {
          href: ROUTES.paymentCancellationPolicy,
          label: t("common.links.paymentCancellationPolicy"),
        },
        { href: ROUTES.privacy, label: t("common.links.privacy") },
        { href: ROUTES.faq, label: t("common.links.faq") },
      ]}
    />
  );
}
