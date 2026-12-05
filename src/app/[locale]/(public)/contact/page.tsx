import type { Metadata } from "next";
import { LifeBuoy, Mail, MessageSquare, ShieldAlert, Sparkles } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PublicInfoPage } from "@/components/shared/public-info-page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { OFFICIAL_SUPPORT_EMAIL, ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface ContactPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ContactPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  return {
    title: t("contact.metaTitle"),
    description: t("contact.metaDescription"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.contact}`,
      languages: {
        ar: `/ar${ROUTES.contact}`,
        en: `/en${ROUTES.contact}`,
      },
    },
  };
}

export default async function ContactPage({ params }: ContactPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const t = await getTranslations({ locale: resolvedLocale, namespace: "PublicPages" });

  const channels = [
    {
      id: "order-support",
      icon: MessageSquare,
      title: t("contact.channels.orders.title"),
      description: t("contact.channels.orders.description"),
      href: ROUTES.customer.requests,
      cta: t("contact.channels.orders.cta"),
    },
    {
      id: "trust-center",
      icon: ShieldAlert,
      title: t("contact.channels.trust.title"),
      description: t("contact.channels.trust.description"),
      href: ROUTES.customer.trustCenter,
      cta: t("contact.channels.trust.cta"),
    },
    {
      id: "ai-assistant",
      icon: Sparkles,
      title: t("contact.channels.assistant.title"),
      description: t("contact.channels.assistant.description"),
      href: ROUTES.assistant,
      cta: t("contact.channels.assistant.cta"),
    },
    {
      id: "faq-center",
      icon: LifeBuoy,
      title: t("contact.channels.faq.title"),
      description: t("contact.channels.faq.description"),
      href: ROUTES.faq,
      cta: t("contact.channels.faq.cta"),
    },
  ] as const;

  return (
    <PublicInfoPage
      homeLabel={t("common.home")}
      badge={t("contact.badge")}
      title={t("contact.title")}
      subtitle={t("contact.subtitle")}
      sections={[]}
      relatedLinksHeading={t("common.relatedLinks")}
      relatedLinks={[
        { href: ROUTES.about, label: t("common.links.about") },
        { href: ROUTES.faq, label: t("common.links.faq") },
        { href: ROUTES.terms, label: t("common.links.terms") },
        { href: ROUTES.privacy, label: t("common.links.privacy") },
      ]}
    >
      {/* Real in-platform support channels */}
      <section className="space-y-3">
        <h2 className="text-lg font-bold tracking-tight text-foreground">
          {t("contact.channelsHeading")}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          {channels.map((channel) => {
            const Icon = channel.icon;
            return (
              <Card
                key={channel.id}
                className="flex flex-col justify-between border-border/80 bg-surface/85 shadow-2xs"
              >
                <CardHeader className="pb-2">
                  <CardTitle className="flex items-center gap-2.5 text-base font-bold text-foreground">
                    <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-subtle text-brand-text">
                      <Icon className="size-4" aria-hidden="true" />
                    </span>
                    <span>{channel.title}</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="flex flex-1 flex-col justify-between gap-4 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                  <p>{channel.description}</p>
                  <div>
                    <Link
                      href={channel.href}
                      className="inline-flex items-center rounded-lg border border-brand/30 bg-brand-subtle/60 px-3 py-1.5 text-xs font-semibold text-brand-text transition-colors hover:bg-brand-subtle"
                    >
                      {channel.cta}
                    </Link>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      </section>

      {/* Official direct support email */}
      <Card
        data-official-contact-card="true"
        className="border-brand/30 bg-brand-subtle/35 shadow-2xs"
      >
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2.5 text-base font-bold text-foreground">
            <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-subtle text-brand-text">
              <Mail className="size-4" aria-hidden="true" />
            </span>
            <span>{t("contact.officialEmail.title")}</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-xs leading-relaxed text-muted-foreground sm:text-sm">
          <p>{t("contact.officialEmail.description")}</p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <a
              href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`}
              dir="ltr"
              className="inline-flex items-center gap-2 rounded-lg border border-brand/35 bg-card px-4 py-2 font-mono text-xs font-semibold text-brand-text shadow-2xs transition-colors hover:bg-brand-subtle sm:text-sm"
            >
              <Mail className="size-4 shrink-0" aria-hidden="true" />
              <span>{OFFICIAL_SUPPORT_EMAIL}</span>
            </a>
          </div>
        </CardContent>
      </Card>
    </PublicInfoPage>
  );
}
