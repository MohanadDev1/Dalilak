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
  getAdminTrustPolicyAction,
  listAdminTrustLedgerAction,
} from "@/features/admin/trust/actions/admin-trust-actions";
import { AdminTrustConsole } from "@/features/admin/trust/components/admin-trust-console";
import { DEFAULT_TRUST_ENFORCEMENT_POLICY } from "@/features/trust/constants";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminTrustSafetyPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: AdminTrustSafetyPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminTrust",
  });
  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminTrustSafetyPage({
  params,
}: AdminTrustSafetyPageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/trust-safety");
  const canRead = hasAdminPermission(admin, ADMIN_PERMISSIONS.TRUST_READ);
  const canManage = hasAdminPermission(admin, ADMIN_PERMISSIONS.TRUST_MANAGE);
  const canApprove = hasAdminPermission(admin, ADMIN_PERMISSIONS.TRUST_APPROVE);

  if (!canRead) {
    const t = await getTranslations({
      locale: resolvedLocale,
      namespace: "AdminTrust",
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

  const [ledgerRes, policyRes] = await Promise.all([
    listAdminTrustLedgerAction({ filter: "all", page: 1 }, resolvedLocale),
    getAdminTrustPolicyAction(resolvedLocale),
  ]);

  return (
    <AdminTrustConsole
      initialLedger={
        ledgerRes.success
          ? ledgerRes.data
          : { items: [], total: 0, page: 1, pageSize: 20 }
      }
      initialPolicy={
        policyRes.success ? policyRes.data : DEFAULT_TRUST_ENFORCEMENT_POLICY
      }
      canManage={canManage}
      canApprove={canApprove}
      locale={resolvedLocale}
    />
  );
}
