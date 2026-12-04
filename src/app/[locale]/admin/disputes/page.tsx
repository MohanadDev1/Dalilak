import type { Metadata } from "next";
import { ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import {
  listAdminDisputeCasesAction,
  listAdminSafetyReportsAction,
} from "@/features/admin/disputes/actions/admin-disputes-actions";
import { AdminDisputesConsole } from "@/features/admin/disputes/components/admin-disputes-console";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminDisputesPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: AdminDisputesPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";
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
}: AdminDisputesPageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";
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

  if (!canReadDisputes && !canReadReports) {
    const t = await getTranslations({
      locale: resolvedLocale,
      namespace: "AdminDisputes",
    });
    return (
      <Alert variant="destructive">
        <ShieldAlert className="size-4" aria-hidden="true" />
        <AlertTitle>{t("errors.forbiddenTitle")}</AlertTitle>
        <AlertDescription className="text-xs">
          {t("errors.forbidden")}
        </AlertDescription>
      </Alert>
    );
  }

  const [disputesRes, reportsRes] = await Promise.all([
    canReadDisputes
      ? listAdminDisputeCasesAction({ page: 1, pageSize: 20 }, resolvedLocale)
      : Promise.resolve(null),
    canReadReports
      ? listAdminSafetyReportsAction({ page: 1, pageSize: 20 }, resolvedLocale)
      : Promise.resolve(null),
  ]);

  return (
    <AdminDisputesConsole
      initialDisputes={disputesRes?.success ? disputesRes.data : null}
      initialReports={reportsRes?.success ? reportsRes.data : null}
      canReadDisputes={canReadDisputes}
      canReadReports={canReadReports}
      canManageReports={canManageReports}
      locale={resolvedLocale}
    />
  );
}
