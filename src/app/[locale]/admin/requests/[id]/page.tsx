import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AlertCircle, ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { getAdminRequestDetailAction } from "@/features/admin/requests/actions/request-admin-actions";
import { AdminRequestDetailView } from "@/features/admin/requests/components/admin-request-detail-view";
import { ADMIN_REQUESTS_ERROR_CODES } from "@/features/admin/requests/lib/request-admin-schemas";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminRequestDetailPageProps {
  params: Promise<{ locale: string; id: string }>;
}

export async function generateMetadata({
  params,
}: AdminRequestDetailPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminRequests",
  });

  return {
    title: t("detail.pageTitle"),
    description: t("detail.pageSubtitle"),
  };
}

export default async function AdminRequestDetailPage({
  params,
}: AdminRequestDetailPageProps) {
  const { locale, id } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, `/admin/requests/${id}`);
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

  const detailResult = await getAdminRequestDetailAction(id, resolvedLocale);
  if (!detailResult.success) {
    if (
      detailResult.error.code === ADMIN_REQUESTS_ERROR_CODES.NOT_FOUND ||
      detailResult.error.code === ADMIN_REQUESTS_ERROR_CODES.VALIDATION_ERROR
    ) {
      notFound();
    }

    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" aria-hidden="true" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{detailResult.error.message}</AlertDescription>
      </Alert>
    );
  }

  const canManageRequests = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REQUESTS_MANAGE,
  );
  const canManageDisputes = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.DISPUTES_MANAGE,
  );
  const canResolveDisputes = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.DISPUTES_RESOLVE,
  );

  return (
    <AdminRequestDetailView
      detail={detailResult.data}
      canManageRequests={canManageRequests}
      canManageDisputes={canManageDisputes}
      canResolveDisputes={canResolveDisputes}
      locale={resolvedLocale}
    />
  );
}
