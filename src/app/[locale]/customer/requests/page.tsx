import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Search } from "lucide-react";

import { Container } from "@/components/layout/container";
import { Button, Heading, Text } from "@/components/ui";
import { requireAuthenticatedUser } from "@/features/authentication";
import { getCustomerRequests } from "@/features/requests/actions/request-actions";
import { RequestList } from "@/features/requests/components/request-list";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface CustomerRequestsPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: CustomerRequestsPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "Requests",
  });

  return {
    title: t("customerListTitle"),
    description: t("customerListSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}/customer/requests`,
      languages: {
        ar: "/ar/customer/requests",
        en: "/en/customer/requests",
      },
    },
  };
}

/**
 * Customer Service Requests Page (`/[locale]/customer/requests`).
 * Displays all service requests submitted by the authenticated customer.
 */
export default async function CustomerRequestsPage({
  params,
}: CustomerRequestsPageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  await requireAuthenticatedUser(resolvedLocale, "/customer/requests");

  const [tReq, requests] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "Requests" }),
    getCustomerRequests(),
  ]);

  return (
    <Container as="main" className="py-10 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/80 pb-5">
        <div className="space-y-1">
          <Heading variant="page" as="h1" className="text-2xl font-bold">
            {tReq("customerListTitle")}
          </Heading>
          <Text variant="muted" className="text-sm">
            {tReq("customerListSubtitle")}
          </Text>
        </div>

        <Button asChild variant="outline" size="sm" className="gap-2">
          <Link href={ROUTES.services}>
            <Search className="size-4" />
            <span>{tReq("browseMoreServices")}</span>
          </Link>
        </Button>
      </div>

      <RequestList
        requests={requests}
        role="customer"
        locale={resolvedLocale}
      />
    </Container>
  );
}
