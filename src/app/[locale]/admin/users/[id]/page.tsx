import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AlertCircle } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AdminAccessDeniedState } from "@/features/admin/components/admin-access-denied-state";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  isSuperAdminContext,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { getAdminUserDetailAction } from "@/features/admin/users/actions/user-management-actions";
import { UserDetails } from "@/features/admin/users/components/user-details";
import { USER_MANAGEMENT_ERROR_CODES } from "@/features/admin/users/lib/user-management-validation";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminUserDetailPageProps {
  params: Promise<{ locale: string; id: string }>;
}

export async function generateMetadata({
  params,
}: AdminUserDetailPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminUsers",
  });

  return {
    title: t("details.pageTitle"),
    description: t("details.pageSubtitle"),
  };
}

export default async function AdminUserDetailPage({
  params,
}: AdminUserDetailPageProps) {
  const { locale, id } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, `/admin/users/${id}`);
  if (!hasAdminPermission(admin, ADMIN_PERMISSIONS.USERS_READ)) {
    return <AdminAccessDeniedState />;
  }
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminUsers",
  });

  const detailResult = await getAdminUserDetailAction(id, resolvedLocale);

  if (!detailResult.success) {
    if (detailResult.error.code === USER_MANAGEMENT_ERROR_CODES.NOT_FOUND) {
      notFound();
    }

    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{detailResult.error.message}</AlertDescription>
      </Alert>
    );
  }

  const canManageUsers = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.USERS_MANAGE,
  );
  const canManageAdminAccounts = isSuperAdminContext(admin);

  return (
    <UserDetails
      initialDetail={detailResult.data}
      currentAdminId={admin.userId}
      canManageUsers={canManageUsers}
      canManageAdminAccounts={canManageAdminAccounts}
      locale={resolvedLocale}
    />
  );
}
