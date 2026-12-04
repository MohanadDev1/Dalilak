import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { getAdminDisputeCaseDetailAction } from "@/features/admin/disputes/actions/admin-disputes-actions";
import { AdminDisputeDetailView } from "@/features/admin/disputes/components/admin-dispute-detail-view";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminDisputeDetailPageProps {
  params: Promise<{ locale: string; id: string }>;
}

export async function generateMetadata({
  params,
}: AdminDisputeDetailPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";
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
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";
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

  if (!canRead) {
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

  const res = await getAdminDisputeCaseDetailAction(id, resolvedLocale);
  if (!res.success) {
    notFound();
  }

  return (
    <AdminDisputeDetailView
      detail={res.data}
      currentAdminId={admin.userId}
      canManage={canManage}
      canResolve={canResolve}
      locale={resolvedLocale}
    />
  );
}
