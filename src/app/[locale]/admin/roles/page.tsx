import type { Metadata } from "next";
import { AlertCircle, ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  isSuperAdminContext,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { listAdminRolesAction } from "@/features/admin/roles/actions/role-admin-actions";
import { AdminRolesManager } from "@/features/admin/roles/components/admin-roles-manager";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminRolesPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ highlight?: string }>;
}

export async function generateMetadata({
  params,
}: Omit<AdminRolesPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminRoles",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminRolesPage({
  params,
  searchParams,
}: AdminRolesPageProps) {
  const [{ locale }, resolvedSearch] = await Promise.all([
    params,
    searchParams,
  ]);

  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/roles");
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminRoles",
  });

  // Strict server-side super_admin enforcement — hiding the nav link is never sufficient.
  if (!isSuperAdminContext(admin)) {
    return (
      <Card className="border-destructive/40 bg-destructive/5">
        <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
          <div className="flex size-12 items-center justify-center rounded-full bg-destructive/15 text-destructive">
            <ShieldAlert className="size-6" />
          </div>
          <h2 className="font-heading text-lg font-bold text-foreground">
            {t("accessDenied.title")}
          </h2>
          <p className="max-w-md text-xs leading-relaxed text-muted-foreground">
            {t("accessDenied.description")}
          </p>
          <Button asChild variant="outline" size="sm" className="mt-2">
            <Link href="/admin/dashboard">
              {t("accessDenied.backToDashboard")}
            </Link>
          </Button>
        </CardContent>
      </Card>
    );
  }

  const listResult = await listAdminRolesAction(resolvedLocale);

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
    <AdminRolesManager
      data={listResult.data}
      currentAdminId={admin.userId}
      locale={resolvedLocale}
      highlightUserId={
        typeof resolvedSearch.highlight === "string"
          ? resolvedSearch.highlight
          : undefined
      }
    />
  );
}
