import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Briefcase, UserCheck } from "lucide-react";

import { Container } from "@/components/layout/container";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { requireAuthenticatedUser } from "@/features/authentication/queries";
import { getProviderOwnPaymentMethods } from "@/features/payments/actions/payment-method-actions";
import { ProviderPaymentMethodsManager } from "@/features/payments/components/provider-payment-methods-manager";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface ProviderPaymentMethodsPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ProviderPaymentMethodsPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  const tPay = await getTranslations({
    locale: resolvedLocale,
    namespace: "Payments",
  });

  return {
    title: tPay("providerMethods.pageTitle"),
    description: tPay("providerMethods.sectionDesc"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.provider.paymentMethods}`,
      languages: {
        ar: `/ar${ROUTES.provider.paymentMethods}`,
        en: `/en${ROUTES.provider.paymentMethods}`,
      },
    },
  };
}

/**
 * Protected Provider Payment Methods Management Page (`/[locale]/provider/payment-methods`).
 */
export default async function ProviderPaymentMethodsPage({
  params,
}: ProviderPaymentMethodsPageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  const authContext = await requireAuthenticatedUser(
    resolvedLocale,
    ROUTES.provider.paymentMethods,
  );

  const [tPay, tDash, methods] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "Payments" }),
    getTranslations({ locale: resolvedLocale, namespace: "ProviderDashboard" }),
    getProviderOwnPaymentMethods(),
  ]);

  if (!authContext.providerProfile) {
    return (
      <Container as="div" className="py-12">
        <Card className="mx-auto max-w-xl border border-brand/30 bg-emerald-card-gradient p-10 text-center">
          <CardContent className="space-y-4 pt-2">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full border border-brand/30 bg-brand-subtle text-brand-text">
              <UserCheck className="size-7" aria-hidden="true" />
            </div>
            <Heading variant="section" as="h1" className="text-xl font-bold">
              {tDash("onboardingRequiredTitle")}
            </Heading>
            <Text variant="muted" className="text-xs leading-relaxed sm:text-sm">
              {tDash("onboardingRequiredDesc")}
            </Text>
            <div className="pt-2">
              <Button asChild variant="brand" className="gap-2">
                <Link href={ROUTES.provider.profile}>
                  <Briefcase className="size-4" />
                  <span>{tDash("setupProviderButton")}</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </Container>
    );
  }

  return (
    <Container as="div" className="py-10 space-y-6">
      <div className="space-y-1">
        <Heading variant="page" as="h1">
          {tPay("providerMethods.pageTitle")}
        </Heading>
        <Text variant="muted" className="text-sm">
          {tPay("providerMethods.pageSubtitle")}
        </Text>
      </div>

      <ProviderPaymentMethodsManager
        locale={resolvedLocale}
        initialMethods={methods}
      />
    </Container>
  );
}
