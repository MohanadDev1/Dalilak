import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import {
  Briefcase,
  ExternalLink,
  LayoutDashboard,
} from "lucide-react";

import { Container } from "@/components/layout/container";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { requireAuthenticatedUser } from "@/features/authentication/queries";
import { getProviderPortfolioItems } from "@/features/portfolio/queries";
import { PortfolioManager } from "@/features/portfolio/components/portfolio-manager";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface ProviderPortfolioPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ProviderPortfolioPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "Portfolio",
  });

  return {
    title: t("title"),
    description: t("subtitle"),
    alternates: {
      canonical: `/${resolvedLocale}/provider/portfolio`,
      languages: {
        ar: "/ar/provider/portfolio",
        en: "/en/provider/portfolio",
      },
    },
  };
}

/**
 * Protected Provider Portfolio Management Dashboard (`/[locale]/provider/portfolio`).
 * Scoped strictly to portfolio items owned by the authenticated provider.
 */
export default async function ProviderPortfolioPage({
  params,
}: ProviderPortfolioPageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  const authContext = await requireAuthenticatedUser(
    resolvedLocale,
    "/provider/portfolio",
  );

  const [tPortfolio, tProvider, tNav] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "Portfolio" }),
    getTranslations({ locale: resolvedLocale, namespace: "ProviderProfile" }),
    getTranslations({ locale: resolvedLocale, namespace: "Navigation" }),
  ]);

  const provider = authContext.providerProfile;

  // If user has not yet activated a provider profile
  if (!provider) {
    return (
      <Container as="div" className="py-12">
        <Card className="mx-auto max-w-xl text-center p-8 border-border/80">
          <CardContent className="space-y-4 p-0">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Briefcase className="size-7" aria-hidden="true" />
            </div>
            <Heading variant="subsection" as="h1" className="text-xl font-bold">
              {tProvider("becomeProviderTitle")}
            </Heading>
            <Text variant="muted" className="text-sm">
              {tProvider("becomeProviderSubtitle")}
            </Text>
            <div className="pt-2">
              <Button asChild className="gap-2">
                <Link href={ROUTES.provider.profile}>
                  <span>{tProvider("becomeProviderCta")}</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </Container>
    );
  }

  // Fetch portfolio items owned by this provider
  const items = await getProviderPortfolioItems(provider.id, true);

  return (
    <div className="min-h-screen bg-background">
      {/* Sub-navigation / Breadcrumb bar */}
      <div className="border-b border-border/60 bg-surface/40">
        <Container className="flex h-12 items-center justify-between gap-4 text-xs">
          <nav
            aria-label={tPortfolio("title")}
            data-portfolio-breadcrumb="true"
            className="flex items-center gap-2 text-muted-foreground"
          >
            <Link
              href={ROUTES.provider.dashboard}
              className="flex items-center gap-1.5 hover:text-foreground transition-colors"
            >
              <LayoutDashboard className="size-3.5" />
              <span>{tNav("providerDashboard")}</span>
            </Link>
            <span aria-hidden="true">/</span>
            <span className="font-medium text-foreground">
              {tPortfolio("title")}
            </span>
          </nav>

          {provider.slug && (
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <Link
                href={`/providers/${provider.slug}`}
                target="_blank"
                rel="noreferrer"
              >
                <span>{tPortfolio("previewPublic")}</span>
                <ExternalLink className="size-3" />
              </Link>
            </Button>
          )}
        </Container>
      </div>

      <Container as="div" className="py-8">
        <PortfolioManager
          initialItems={items}
          locale={resolvedLocale}
          providerContext={{
            specialization: provider.primary_specialization || undefined,
            skills: provider.skills ?? [],
          }}
        />
      </Container>
    </div>
  );
}
