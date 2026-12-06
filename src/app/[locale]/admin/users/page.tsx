import type { Metadata } from "next";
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
import { listAdminUsersAction } from "@/features/admin/users/actions/user-management-actions";
import { UserTable } from "@/features/admin/users/components/user-table";
import { normalizeAdminUsersPageSize } from "@/features/admin/users/lib/user-management-validation";
import { isValidLocale } from "@/lib/i18n/routing";
import type {
  AccountStatusFilter,
  AdminUserAccountTypeFilter,
  AdminUserAdminRoleFilter,
  AdminUserRoleFilter,
  AdminUserSortOption,
  AdminUserVerificationFilter,
  Locale,
} from "@/types";

interface AdminUsersPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    q?: string;
    status?: string;
    role?: string;
    accountType?: string;
    verification?: string;
    adminRole?: string;
    sort?: string;
    pageSize?: string;
    page?: string;
  }>;
}

export async function generateMetadata({
  params,
}: Omit<AdminUsersPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminUsers",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

function normalizeStatusFilter(raw?: string): AccountStatusFilter {
  if (raw === "active" || raw === "suspended") return raw;
  return "all";
}

function normalizeRoleFilter(raw?: string): AdminUserRoleFilter {
  if (raw === "user" || raw === "moderator" || raw === "admin") return raw;
  return "all";
}

function normalizeAccountTypeFilter(raw?: string): AdminUserAccountTypeFilter {
  if (raw === "customers" || raw === "providers") return raw;
  return "all";
}

function normalizeVerificationFilter(
  raw?: string,
): AdminUserVerificationFilter {
  if (
    raw === "pending" ||
    raw === "verified" ||
    raw === "unverified" ||
    raw === "rejected"
  ) {
    return raw;
  }
  return "all";
}

function normalizeAdminRoleFilter(raw?: string): AdminUserAdminRoleFilter {
  if (
    raw === "any_admin" ||
    raw === "none" ||
    raw === "super_admin" ||
    raw === "admin" ||
    raw === "support_admin"
  ) {
    return raw;
  }
  return "all";
}

function normalizeSortOption(raw?: string): AdminUserSortOption {
  if (
    raw === "created_asc" ||
    raw === "name_asc" ||
    raw === "last_sign_in_desc"
  ) {
    return raw;
  }
  return "created_desc";
}

function normalizePage(raw?: string): number {
  const num = Number(raw);
  return Number.isInteger(num) && num >= 1 ? num : 1;
}

export default async function AdminUsersPage({
  params,
  searchParams,
}: AdminUsersPageProps) {
  const [{ locale }, resolvedSearch] = await Promise.all([
    params,
    searchParams,
  ]);

  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/users");
  if (!hasAdminPermission(admin, ADMIN_PERMISSIONS.USERS_READ)) {
    return <AdminAccessDeniedState />;
  }
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminUsers",
  });

  const search = typeof resolvedSearch.q === "string" ? resolvedSearch.q : "";
  const status = normalizeStatusFilter(resolvedSearch.status);
  const role = normalizeRoleFilter(resolvedSearch.role);
  const accountType = normalizeAccountTypeFilter(resolvedSearch.accountType);
  const verificationStatus = normalizeVerificationFilter(
    resolvedSearch.verification,
  );
  const adminRole = normalizeAdminRoleFilter(resolvedSearch.adminRole);
  const sortBy = normalizeSortOption(resolvedSearch.sort);
  const pageSize = normalizeAdminUsersPageSize(resolvedSearch.pageSize);
  const page = normalizePage(resolvedSearch.page);

  const listResult = await listAdminUsersAction(
    {
      search,
      status,
      role,
      accountType,
      verificationStatus,
      adminRole,
      sortBy,
      pageSize,
      page,
    },
    resolvedLocale,
  );

  if (!listResult.success) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{listResult.error.message}</AlertDescription>
      </Alert>
    );
  }

  const canManageUsers = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.USERS_MANAGE,
  );
  const canManageAdminAccounts = isSuperAdminContext(admin);

  return (
    <UserTable
      data={listResult.data}
      currentAdminId={admin.userId}
      canManageUsers={canManageUsers}
      canManageAdminAccounts={canManageAdminAccounts}
      initialSearch={search}
      initialStatus={status}
      initialRole={role}
      initialAccountType={accountType}
      initialVerificationStatus={verificationStatus}
      initialAdminRole={adminRole}
      initialSortBy={sortBy}
      initialPageSize={pageSize}
      locale={resolvedLocale}
    />
  );
}
