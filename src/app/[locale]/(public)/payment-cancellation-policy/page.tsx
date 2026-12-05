import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PublicInfoPage } from "@/components/shared/public-info-page";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface PaymentCancellationPolicyPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: PaymentCancellationPolicyPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  return {
    title: t("paymentCancellation.metaTitle"),
    description: t("paymentCancellation.metaDescription"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.paymentCancellationPolicy}`,
      languages: {
        ar: `/ar${ROUTES.paymentCancellationPolicy}`,
        en: `/en${ROUTES.paymentCancellationPolicy}`,
      },
    },
  };
}

export default async function PaymentCancellationPolicyPage({
  params,
}: PaymentCancellationPolicyPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  return (
    <PublicInfoPage
      homeLabel={t("common.home")}
      badge={t("paymentCancellation.badge")}
      versionBadge={t("common.approvedBadge")}
      title={t("paymentCancellation.title")}
      subtitle={t("paymentCancellation.subtitle")}
      sections={[
        {
          id: "direct-local-transfers",
          title: t("paymentCancellation.sections.model.title"),
          body: t("paymentCancellation.sections.model.body"),
          bullets: [
            t("paymentCancellation.sections.model.bullet1"),
            t("paymentCancellation.sections.model.bullet2"),
            t("paymentCancellation.sections.model.bullet3"),
          ],
        },
        {
          id: "financial-agreement",
          title: t("paymentCancellation.sections.agreement.title"),
          body: t("paymentCancellation.sections.agreement.body"),
          bullets: [
            t("paymentCancellation.sections.agreement.bullet1"),
            t("paymentCancellation.sections.agreement.bullet2"),
          ],
        },
        {
          id: "receipts-and-confirmation",
          title: t("paymentCancellation.sections.receipts.title"),
          body: t("paymentCancellation.sections.receipts.body"),
          bullets: [
            t("paymentCancellation.sections.receipts.bullet1"),
            t("paymentCancellation.sections.receipts.bullet2"),
          ],
        },
        {
          id: "cancellation-and-timeouts",
          title: t("paymentCancellation.sections.cancellation.title"),
          body: t("paymentCancellation.sections.cancellation.body"),
          bullets: [
            t("paymentCancellation.sections.cancellation.bullet1"),
            t("paymentCancellation.sections.cancellation.bullet2"),
            t("paymentCancellation.sections.cancellation.bullet3"),
          ],
        },
        {
          id: "payment-disputes",
          title: t("paymentCancellation.sections.disputes.title"),
          body: t("paymentCancellation.sections.disputes.body"),
        },
      ]}
      relatedLinksHeading={t("common.relatedLinks")}
      relatedLinks={[
        { href: ROUTES.servicePolicy, label: t("common.links.servicePolicy") },
        { href: ROUTES.terms, label: t("common.links.terms") },
        { href: ROUTES.faq, label: t("common.links.faq") },
        { href: ROUTES.contact, label: t("common.links.contact") },
      ]}
    />
  );
}
