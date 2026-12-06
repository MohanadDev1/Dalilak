import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AlertCircle, ArrowLeft } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { AdminAccessDeniedState } from "@/features/admin/components/admin-access-denied-state";
import { getAdminDisputeCaseDetailAction } from "@/features/admin/disputes/actions/admin-disputes-actions";
import { AdminDisputeDetailView } from "@/features/admin/disputes/components/admin-dispute-detail-view";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminDisputeDetailPageProps {
  params: Promise<{ locale: string; id: string }>;
}

export async function generateMetadata({
  params,
}: AdminDisputeDetailPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminDisputes",
  });
  return {
    title: t("detail.pageTitle"),
  };
}

export default async function AdminDisputeDetailPage({
  params,
}: AdminDisputeDetailPageProps) {
  const { locale, id } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(
    resolvedLocale,
    `/admin/disputes/${id}`,
  );
  const canRead = hasAdminPermission(admin, ADMIN_PERMISSIONS.DISPUTES_READ);
  const canManage = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.DISPUTES_MANAGE,
  );
  const canResolve = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.DISPUTES_RESOLVE,
  );
  const canReadRequests = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REQUESTS_READ,
  );
  const canReadUsers = hasAdminPermission(admin, ADMIN_PERMISSIONS.USERS_READ);
  const canReadProviders = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PROVIDERS_READ,
  );
  const canReadPayments = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PAYMENTS_READ,
  );
  const canManageTrust = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.TRUST_MANAGE,
  );

  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminDisputes",
  });

  if (!canRead) {
    return (
      <AdminAccessDeniedState
        title={t("errors.forbiddenTitle")}
        description={t("errors.forbidden")}
      />
    );
  }

  const res = await getAdminDisputeCaseDetailAction(id, resolvedLocale);
  if (!res.success) {
    if (
      res.error.code === "NOT_FOUND" ||
      res.error.code === "VALIDATION_ERROR"
    ) {
      notFound();
    }

    return (
      <div className="space-y-4">
        <Button asChild variant="ghost" size="sm" className="gap-1.5 px-0 text-xs">
          <Link href="/admin/disputes">
            <ArrowLeft className="size-3.5 rtl:rotate-180" aria-hidden="true" />
            <span>{t("detail.backToQueue")}</span>
          </Link>
        </Button>
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertTitle>{t("errors.loadFailed")}</AlertTitle>
          <AlertDescription className="text-xs">
            {res.error.message}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <AdminDisputeDetailView
      detail={res.data}
      currentAdminId={admin.userId}
      canManage={canManage}
      canResolve={canResolve}
      canReadRequests={canReadRequests}
      canReadUsers={canReadUsers}
      canReadProviders={canReadProviders}
      canReadPayments={canReadPayments}
      canManageTrust={canManageTrust}
      locale={resolvedLocale}
    />
  );
}
