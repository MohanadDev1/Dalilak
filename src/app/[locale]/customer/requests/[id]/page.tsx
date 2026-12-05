import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ArrowLeft, ArrowRight, FileQuestion } from "lucide-react";

import { Container } from "@/components/layout/container";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { requireAuthenticatedUser } from "@/features/authentication/queries";
import { getCustomerRequestById } from "@/features/requests/actions/request-actions";
import { RequestDetails } from "@/features/requests/components/request-details";
import { parseOrderStepParam } from "@/features/requests/lib/order-steps";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface CustomerRequestDetailPageProps {
  params: Promise<{ locale: string; id: string }>;
  searchParams?: Promise<{ step?: string | string[] }>;
}

export async function generateMetadata({
  params,
}: CustomerRequestDetailPageProps): Promise<Metadata> {
  const { locale, id } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "Requests",
  });

  return {
    title: t("customerDetailTitle"),
    alternates: {
      canonical: `/${resolvedLocale}/customer/requests/${id}`,
      languages: {
        ar: `/ar/customer/requests/${id}`,
        en: `/en/customer/requests/${id}`,
      },
    },
  };
}

/**
 * Customer Service Request Detail Page (`/[locale]/customer/requests/[id]`).
 * Enforces customer ownership before displaying request details and status controls.
 */
export default async function CustomerRequestDetailPage({
  params,
  searchParams,
}: CustomerRequestDetailPageProps) {
  const [{ locale, id }, resolvedSearchParams] = await Promise.all([
    params,
    searchParams ?? Promise.resolve<{ step?: string | string[] }>({}),
  ]);
  const initialStep = parseOrderStepParam(resolvedSearchParams.step);
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  await requireAuthenticatedUser(resolvedLocale, `/customer/requests/${id}`);

  const [tReq, request] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "Requests" }),
    getCustomerRequestById(id),
  ]);

  const BackIcon = resolvedLocale === "ar" ? ArrowRight : ArrowLeft;

  if (!request) {
    return (
      <Container as="div" className="py-12">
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
      <RequestDetails
        request={request}
        role="customer"
        locale={resolvedLocale}
        initialStep={initialStep}
      />
    </Container>
  );
}
