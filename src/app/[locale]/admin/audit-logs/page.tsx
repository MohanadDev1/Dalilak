import type { Metadata } from "next";
import { AlertCircle, ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { listAdminAuditLogsAction } from "@/features/admin/audit-logs/actions/audit-log-actions";
import { AuditLogsConsole } from "@/features/admin/audit-logs/components/audit-logs-console";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminAuditLogsPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    adminId?: string;
    action?: string;
    entity?: string;
    dateFrom?: string;
    dateTo?: string;
    q?: string;
    page?: string;
  }>;
}

export async function generateMetadata({
  params,
}: Omit<AdminAuditLogsPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminAuditLogs",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminAuditLogsPage({
  params,
  searchParams,
}: AdminAuditLogsPageProps) {
  const [{ locale }, resolvedSearch] = await Promise.all([
    params,
    searchParams,
  ]);

  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/audit-logs");
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminAuditLogs",
  });

  if (!hasAdminPermission(admin, ADMIN_PERMISSIONS.AUDIT_READ)) {
    return (
      <Card className="border-destructive/40 bg-destructive/5">
        <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-destructive/15 text-destructive">
            <ShieldAlert className="size-6" />
          </div>
          <h2 className="font-heading text-lg font-bold text-foreground">
            {t("accessDenied.title")}
          </h2>
          <p className="max-w-md text-xs text-muted-foreground">
            {t("accessDenied.description")}
          </p>
          <Button asChild variant="outline" size="sm">
            <Link href="/admin/dashboard">
              {t("accessDenied.backToDashboard")}
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const adminId =
    typeof resolvedSearch.adminId === "string" && resolvedSearch.adminId
      ? resolvedSearch.adminId
      : "all";
  const actionType =
    typeof resolvedSearch.action === "string" && resolvedSearch.action
      ? resolvedSearch.action
      : "all";
  const entityType =
    typeof resolvedSearch.entity === "string" && resolvedSearch.entity
      ? resolvedSearch.entity
      : "all";
  const dateFrom =
    typeof resolvedSearch.dateFrom === "string" ? resolvedSearch.dateFrom : "";
  const dateTo =
    typeof resolvedSearch.dateTo === "string" ? resolvedSearch.dateTo : "";
  const search = typeof resolvedSearch.q === "string" ? resolvedSearch.q : "";
  const pageNum = Number(resolvedSearch.page);
  const page = Number.isInteger(pageNum) && pageNum >= 1 ? pageNum : 1;

  const result = await listAdminAuditLogsAction(
    {
      adminId,
      actionType,
      entityType,
      dateFrom,
      dateTo,
      search,
      page,
    },
    resolvedLocale,
  );

  if (!result.success) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{result.error.message}</AlertDescription>
      </Alert>
    );
  }

  return (
    <AuditLogsConsole
      data={result.data}
      initialAdminId={adminId}
      initialActionType={actionType}
      initialEntityType={entityType}
      initialDateFrom={dateFrom}
      initialDateTo={dateTo}
      initialSearch={search}
      locale={resolvedLocale}
    />
  );
}
