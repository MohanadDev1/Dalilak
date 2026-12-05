import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { FaqAccordion } from "@/components/shared/faq-accordion";
import { PublicInfoPage } from "@/components/shared/public-info-page";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface FaqPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: FaqPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  return {
    title: t("faq.metaTitle"),
    description: t("faq.metaDescription"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.faq}`,
      languages: {
        ar: `/ar${ROUTES.faq}`,
        en: `/en${ROUTES.faq}`,
      },
    },
  };
}

export default async function FaqPage({ params }: FaqPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  const groups = [
    {
      id: "general",
      heading: t("faq.groups.general.heading"),
      items: [
        {
          id: "what-is-dalilak",
          question: t("faq.groups.general.q1"),
          answer: t("faq.groups.general.a1"),
        },
        {
          id: "single-account",
          question: t("faq.groups.general.q2"),
          answer: t("faq.groups.general.a2"),
        },
        {
          id: "ai-assistant",
          question: t("faq.groups.general.q3"),
          answer: t("faq.groups.general.a3"),
        },
      ],
    },
    {
      id: "orders-and-payments",
      heading: t("faq.groups.orders.heading"),
      items: [
        {
          id: "how-payments-work",
          question: t("faq.groups.orders.q1"),
          answer: t("faq.groups.orders.a1"),
        },
        {
          id: "order-stages",
          question: t("faq.groups.orders.q2"),
          answer: t("faq.groups.orders.a2"),
        },
        {
          id: "order-chat-and-disputes",
          question: t("faq.groups.orders.q3"),
          answer: t("faq.groups.orders.a3"),
        },
      ],
    },
    {
      id: "providers",
      heading: t("faq.groups.providers.heading"),
      items: [
        {
          id: "how-to-join",
          question: t("faq.groups.providers.q1"),
          answer: t("faq.groups.providers.a1"),
        },
        {
          id: "identity-verification",
          question: t("faq.groups.providers.q2"),
          answer: t("faq.groups.providers.a2"),
        },
        {
          id: "publishing-services",
          question: t("faq.groups.providers.q3"),
          answer: t("faq.groups.providers.a3"),
        },
      ],
    },
  ] as const;

  return (
    <PublicInfoPage
      homeLabel={t("common.home")}
      badge={t("faq.badge")}
      title={t("faq.title")}
      subtitle={t("faq.subtitle")}
      sections={[]}
      relatedLinksHeading={t("common.relatedLinks")}
      relatedLinks={[
        { href: ROUTES.about, label: t("common.links.about") },
        { href: ROUTES.assistant, label: t("common.links.assistant") },
        {
          href: ROUTES.paymentCancellationPolicy,
          label: t("common.links.paymentCancellationPolicy"),
        },
        { href: ROUTES.contact, label: t("common.links.contact") },
      ]}
    >
      <div className="space-y-8">
        {groups.map((group) => (
          <section key={group.id} id={group.id} className="space-y-3">
            <h2 className="text-lg font-bold tracking-tight text-foreground">
              {group.heading}
            </h2>
            <FaqAccordion
              items={group.items}
              defaultOpenId={group.id === "general" ? group.items[0].id : null}
            />
          </section>
        ))}
      </div>
    </PublicInfoPage>
  );
}
