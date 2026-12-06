import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { AdminAccessDeniedState } from "@/features/admin/components/admin-access-denied-state";
import {
  listAdminDisputeCasesAction,
  listAdminSafetyReportsAction,
} from "@/features/admin/disputes/actions/admin-disputes-actions";
import { AdminDisputesConsole } from "@/features/admin/disputes/components/admin-disputes-console";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminDisputesPageProps {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{
    tab?: string;
    page?: string;
  }>;
}

export async function generateMetadata({
  params,
}: Omit<AdminDisputesPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminDisputes",
  });
  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminDisputesPage({
  params,
  searchParams,
}: AdminDisputesPageProps) {
  const [{ locale }, resolvedSearch] = await Promise.all([
    params,
    searchParams ?? Promise.resolve({}),
  ]);
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/disputes");
  const canReadDisputes = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.DISPUTES_READ,
  );
  const canReadReports = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REPORTS_READ,
  );
  const canManageReports = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REPORTS_MANAGE,
  );
  const canReadRequests = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REQUESTS_READ,
  );

  if (!canReadDisputes && !canReadReports) {
    const t = await getTranslations({
      locale: resolvedLocale,
      namespace: "AdminDisputes",
    });
    return (
      <AdminAccessDeniedState
        title={t("errors.forbiddenTitle")}
        description={t("errors.forbidden")}
      />
    );
  }

  const parsedPage = Number.parseInt(
    (resolvedSearch as { page?: string }).page ?? "1",
    10,
  );
  const initialPage =
    Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;
  const requestedTab = (resolvedSearch as { tab?: string }).tab;
  const initialTab: "disputes" | "reports" =
    requestedTab === "reports" && canReadReports
      ? "reports"
      : canReadDisputes
        ? "disputes"
        : "reports";

  const [disputesRes, reportsRes] = await Promise.all([
    canReadDisputes
      ? listAdminDisputeCasesAction(
          {
            page: initialTab === "disputes" ? initialPage : 1,
            pageSize: 20,
          },
          resolvedLocale,
        )
      : Promise.resolve(null),
    canReadReports
      ? listAdminSafetyReportsAction(
          {
            page: initialTab === "reports" ? initialPage : 1,
            pageSize: 20,
          },
          resolvedLocale,
        )
      : Promise.resolve(null),
  ]);

  return (
    <AdminDisputesConsole
      initialDisputes={disputesRes?.success ? disputesRes.data : null}
      initialReports={reportsRes?.success ? reportsRes.data : null}
      initialDisputesError={
        disputesRes && !disputesRes.success ? disputesRes.error.message : null
      }
      initialReportsError={
        reportsRes && !reportsRes.success ? reportsRes.error.message : null
      }
      initialTab={initialTab}
      canReadDisputes={canReadDisputes}
      canReadReports={canReadReports}
      canManageReports={canManageReports}
      canReadRequests={canReadRequests}
      locale={resolvedLocale}
    />
  );
}
