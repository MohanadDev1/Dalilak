import type { Metadata } from "next";
import { AlertCircle, ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { listAdminPaymentReceiptsAction } from "@/features/admin/payments/actions/payment-admin-actions";
import { AdminPaymentsManager } from "@/features/admin/payments/components/admin-payments-manager";
import {
  normalizePaymentCurrencyFilter,
  normalizePaymentDateFilter,
  normalizePaymentStatusFilter,
} from "@/features/admin/payments/lib/payment-admin-schemas";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminPaymentsPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    q?: string;
    status?: string;
    currency?: string;
    overdue?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: string;
  }>;
}

function normalizePage(raw?: string): number {
  const num = Number(raw);
  return Number.isInteger(num) && num >= 1 && num <= 1000 ? num : 1;
}

export async function generateMetadata({
  params,
}: Omit<AdminPaymentsPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminPayments",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminPaymentsPage({
  params,
  searchParams,
}: AdminPaymentsPageProps) {
  const [{ locale }, sp] = await Promise.all([params, searchParams]);
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/payments");
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminPayments",
  });

  const canReadPayments = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PAYMENTS_READ,
  );
  if (!canReadPayments) {
    return (
      <Alert variant="destructive">
        <ShieldAlert className="size-4" aria-hidden="true" />
        <AlertTitle>{t("feedback.forbiddenTitle")}</AlertTitle>
        <AlertDescription>{t("feedback.forbidden")}</AlertDescription>
      </Alert>
    );
  }

  const search = typeof sp.q === "string" ? sp.q.trim().slice(0, 120) : "";
  const status = normalizePaymentStatusFilter(sp.status);
  const currency = normalizePaymentCurrencyFilter(sp.currency);
  const overdueOnly = sp.overdue === "true" || sp.overdue === "1";
  const dateFrom = normalizePaymentDateFilter(sp.dateFrom);
  const dateTo = normalizePaymentDateFilter(sp.dateTo);
  const page = normalizePage(sp.page);

  const listResult = await listAdminPaymentReceiptsAction(
    {
      search: search || undefined,
      status,
      currency,
      overdueOnly,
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

  return (
    <AdminPaymentsManager
      data={listResult.data}
      initialSearch={search}
      initialStatus={status}
      initialCurrency={currency}
      initialOverdueOnly={overdueOnly}
      initialDateFrom={dateFrom}
      initialDateTo={dateTo}
      locale={resolvedLocale}
    />
  );
}
