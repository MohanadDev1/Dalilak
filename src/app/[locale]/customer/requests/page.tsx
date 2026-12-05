import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Search } from "lucide-react";

import { Container } from "@/components/layout/container";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/typography";
import { requireAuthenticatedUser } from "@/features/authentication/queries";
import {
  getPaginatedCustomerRequests,
  type RequestFilterGroup,
} from "@/features/requests/actions/request-actions";
import { RequestList } from "@/features/requests/components/request-list";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";
import { ALL_REQUEST_STATUSES, type RequestStatus } from "@/types/request-status";

interface CustomerRequestsPageProps {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{ page?: string; status?: string; group?: string }>;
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
  searchParams,
}: CustomerRequestsPageProps) {
  const { locale } = await params;
  const resolvedSearchParams = searchParams ? await searchParams : {};
  const rawPage = Number(resolvedSearchParams.page);
  const page = Number.isFinite(rawPage) && rawPage > 0 ? Math.floor(rawPage) : 1;
  const rawStatus = resolvedSearchParams.status;
  const status: RequestStatus | "all" =
    rawStatus && ALL_REQUEST_STATUSES.includes(rawStatus as RequestStatus)
      ? (rawStatus as RequestStatus)
      : "all";

  const rawGroup = resolvedSearchParams.group;
  const VALID_GROUPS: readonly RequestFilterGroup[] = [
    "all",
    "active",
    "action_required",
    "closed",
  ];
  const group: RequestFilterGroup =
    status === "all" &&
    rawGroup &&
    VALID_GROUPS.includes(rawGroup as RequestFilterGroup)
      ? (rawGroup as RequestFilterGroup)
      : "all";

  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  await requireAuthenticatedUser(resolvedLocale, "/customer/requests");

  const [tReq, paginatedData] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "Requests" }),
    getPaginatedCustomerRequests({
      status,
      group,
      page,
      pageSize: 10,
    }),
  ]);

  return (
    <Container as="div" className="py-6 sm:py-10 space-y-6 sm:space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3 sm:gap-4 border-b border-border/80 pb-5">
        <div className="min-w-0 space-y-1">
          <Heading variant="page" as="h1" className="break-words text-xl sm:text-2xl font-bold">
            {tReq("customerListTitle")}
          </Heading>
          <Text variant="muted" className="text-xs sm:text-sm">
            {tReq("customerListSubtitle")}
          </Text>
        </div>

        <Button asChild variant="outline" size="sm" className="shrink-0 gap-2">
          <Link href={ROUTES.services}>
            <Search className="size-4" />
            <span>{tReq("browseMoreServices")}</span>
          </Link>
        </Button>
      </div>

      <RequestList
        requests={paginatedData.requests}
        role="customer"
        locale={resolvedLocale}
        currentPage={paginatedData.page}
        totalPages={paginatedData.totalPages}
        totalCount={paginatedData.totalCount}
        currentStatus={status}
        currentGroup={group}
        statusCounts={paginatedData.statusCounts}
        basePath={ROUTES.customer.requests}
      />
    </Container>
  );
}
