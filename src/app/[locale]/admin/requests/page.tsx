import type { Metadata } from "next";
import { AlertCircle, ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { listAdminServiceRequestsAction } from "@/features/admin/requests/actions/request-admin-actions";
import { AdminRequestsDirectory } from "@/features/admin/requests/components/admin-requests-directory";
import type {
  AdminRequestExpiryFilter,
  AdminRequestStatusFilter,
} from "@/features/admin/requests/types";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminRequestsPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    q?: string;
    status?: string;
    expiry?: string;
    customerId?: string;
    providerId?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: string;
  }>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function normalizeUuid(raw?: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  return UUID_REGEX.test(trimmed) ? trimmed : "";
}

function normalizeDate(raw?: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  return DATE_REGEX.test(trimmed) ? trimmed : "";
}

function normalizeStatus(raw?: string): AdminRequestStatusFilter {
  if (
    raw === "pending" ||
    raw === "accepted" ||
    raw === "in_progress" ||
    raw === "delivered" ||
    raw === "revision_requested" ||
    raw === "completed" ||
    raw === "rejected" ||
    raw === "cancelled"
  ) {
    return raw;
  }
  return "all";
}

function normalizeExpiry(raw?: string): AdminRequestExpiryFilter {
  if (raw === "overdue" || raw === "expiring_soon") return raw;
  return "all";
}

function normalizePage(raw?: string): number {
  const num = Number(raw);
  return Number.isInteger(num) && num >= 1 && num <= 1000 ? num : 1;
}

export async function generateMetadata({
  params,
}: Omit<AdminRequestsPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminRequests",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminRequestsPage({
  params,
  searchParams,
}: AdminRequestsPageProps) {
  const [{ locale }, sp] = await Promise.all([params, searchParams]);
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/requests");
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminRequests",
  });

  const canReadRequests = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REQUESTS_READ,
  );
  if (!canReadRequests) {
    return (
      <Alert variant="destructive">
        <ShieldAlert className="size-4" aria-hidden="true" />
        <AlertTitle>{t("feedback.forbiddenTitle")}</AlertTitle>
        <AlertDescription>{t("feedback.forbidden")}</AlertDescription>
      </Alert>
    );
  }

  const search = typeof sp.q === "string" ? sp.q.trim().slice(0, 120) : "";
  const status = normalizeStatus(sp.status);
  const expiryState = normalizeExpiry(sp.expiry);
  const customerId = normalizeUuid(sp.customerId);
  const providerId = normalizeUuid(sp.providerId);
  const dateFrom = normalizeDate(sp.dateFrom);
  const dateTo = normalizeDate(sp.dateTo);
  const page = normalizePage(sp.page);

  const listResult = await listAdminServiceRequestsAction(
    {
      search: search || undefined,
      status,
      expiryState,
      customerId: customerId || undefined,
      providerId: providerId || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      page,
    },
    resolvedLocale,
  );

  if (!listResult.success) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" aria-hidden="true" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{listResult.error.message}</AlertDescription>
      </Alert>
    );
  }

  const canManageRequests = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REQUESTS_MANAGE,
  );

  return (
    <AdminRequestsDirectory
      data={listResult.data}
      canManageRequests={canManageRequests}
      initialSearch={search}
      initialStatus={status}
      initialExpiryState={expiryState}
      initialCustomerId={customerId}
      initialProviderId={providerId}
      initialDateFrom={dateFrom}
      initialDateTo={dateTo}
      locale={resolvedLocale}
    />
  );
}
