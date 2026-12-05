import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ArrowLeft, ArrowRight, FileQuestion } from "lucide-react";

import { Container } from "@/components/layout/container";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { requireAuthenticatedUser } from "@/features/authentication/queries";
import { getCustomerRequestById } from "@/features/requests/actions/request-actions";
import { OrderDisputesView } from "@/features/requests/components/order-disputes-view";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface CustomerRequestDisputesPageProps {
  params: Promise<{ locale: string; id: string }>;
}

export async function generateMetadata({
  params,
}: CustomerRequestDisputesPageProps): Promise<Metadata> {
  const { locale, id } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "Requests",
  });

  return {
    title: t("steps.disputesPageTitle"),
    alternates: {
      canonical: `/${resolvedLocale}/customer/requests/${id}/disputes`,
      languages: {
        ar: `/ar/customer/requests/${id}/disputes`,
        en: `/en/customer/requests/${id}/disputes`,
      },
    },
  };
}

export default async function CustomerRequestDisputesPage({
  params,
}: CustomerRequestDisputesPageProps) {
  const { locale, id } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  await requireAuthenticatedUser(
    resolvedLocale,
    `/customer/requests/${id}/disputes`,
  );

  const [tReq, request] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "Requests" }),
    getCustomerRequestById(id),
  ]);

  const BackIcon = resolvedLocale === "ar" ? ArrowRight : ArrowLeft;

  if (!request) {
    return (
      <Container as="div" className="py-10">
        <Card className="mx-auto max-w-lg border border-border/80 bg-surface p-8 text-center">
          <CardContent className="space-y-4 pt-2">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-muted text-muted-foreground">
              <FileQuestion className="size-7" />
            </div>
            <Heading variant="section" as="h1" className="text-lg font-bold">
              {tReq("notFoundTitle")}
            </Heading>
            <Text variant="muted" className="text-xs leading-relaxed">
              {tReq("notFoundDesc")}
            </Text>
            <div className="pt-2">
              <Button asChild variant="outline" size="sm" className="gap-2">
                <Link href="/customer/requests">
                  <BackIcon className="size-4" />
                  <span>{tReq("backToCustomerRequests")}</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </Container>
    );
  }

  return (
    <Container as="div" className="py-6 sm:py-8">
      <OrderDisputesView
        request={request}
        role="customer"
        locale={resolvedLocale}
      />
    </Container>
  );
}
