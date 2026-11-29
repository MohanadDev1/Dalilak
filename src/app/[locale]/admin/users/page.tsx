import type { Metadata } from "next";
import { AlertCircle } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { requireAdminUser } from "@/features/admin/lib/admin-permissions";
import { listAdminUsersAction } from "@/features/admin/users/actions/user-management-actions";
import { UserTable } from "@/features/admin/users/components/user-table";
import { isValidLocale } from "@/lib/i18n/routing";
import type {
  AccountStatusFilter,
  AdminUserRoleFilter,
  Locale,
} from "@/types";

interface AdminUsersPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    q?: string;
    status?: string;
    role?: string;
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
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminUsers",
  });

  const search = typeof resolvedSearch.q === "string" ? resolvedSearch.q : "";
  const status = normalizeStatusFilter(resolvedSearch.status);
  const role = normalizeRoleFilter(resolvedSearch.role);
  const page = normalizePage(resolvedSearch.page);

  const listResult = await listAdminUsersAction(
    { search, status, role, page },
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

  return (
    <UserTable
      data={listResult.data}
      currentAdminId={admin.userId}
      initialSearch={search}
      initialStatus={status}
      initialRole={role}
      locale={resolvedLocale}
    />
  );
}
