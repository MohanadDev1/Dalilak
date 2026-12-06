import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { AdminAccessDeniedState } from "@/features/admin/components/admin-access-denied-state";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import {
  getAdminTrustPolicyAction,
  getAdminTrustQueueSummaryAction,
  listAdminTrustLedgerAction,
} from "@/features/admin/trust/actions/admin-trust-actions";
import { AdminTrustConsole } from "@/features/admin/trust/components/admin-trust-console";
import { DEFAULT_TRUST_ENFORCEMENT_POLICY } from "@/features/trust/constants";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminTrustSafetyPageProps {
  params: Promise<{ locale: string }>;
  searchParams?: Promise<{
    tab?: string;
    filter?: string;
    page?: string;
    userId?: string;
    disputeId?: string;
  }>;
}

export async function generateMetadata({
  params,
}: Omit<AdminTrustSafetyPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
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
  searchParams,
}: AdminTrustSafetyPageProps) {
  const [{ locale }, resolvedSearch] = await Promise.all([
    params,
    searchParams ?? Promise.resolve({}),
  ]);
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/trust-safety");
  const canRead = hasAdminPermission(admin, ADMIN_PERMISSIONS.TRUST_READ);
  const canManage = hasAdminPermission(admin, ADMIN_PERMISSIONS.TRUST_MANAGE);
  const canApprove = hasAdminPermission(admin, ADMIN_PERMISSIONS.TRUST_APPROVE);
  const canReadUsers = hasAdminPermission(admin, ADMIN_PERMISSIONS.USERS_READ);
  const canReadDisputes = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.DISPUTES_READ,
  );

  if (!canRead) {
    const t = await getTranslations({
      locale: resolvedLocale,
      namespace: "AdminTrust",
    });
    return (
      <AdminAccessDeniedState
        title={t("errors.forbiddenTitle")}
        description={t("errors.forbidden")}
      />
    );
  }

  const sp = resolvedSearch as {
    tab?: string;
    filter?: string;
    page?: string;
    userId?: string;
    disputeId?: string;
  };

  const initialFilter:
    | "all"
    | "pending_approval"
    | "pending_appeals"
    | "reversals" =
    sp.filter === "pending_approval" ||
    sp.filter === "pending_appeals" ||
    sp.filter === "reversals"
      ? sp.filter
      : "all";

  const parsedPage = Number.parseInt(sp.page ?? "1", 10);
  const initialPage =
    Number.isFinite(parsedPage) && parsedPage >= 1 ? parsedPage : 1;

  const initialTab: "ledger" | "record" | "policy" =
    sp.tab === "record" && canManage
      ? "record"
      : sp.tab === "policy"
        ? "policy"
        : "ledger";

  const initialUserId =
    typeof sp.userId === "string" ? sp.userId.trim() : "";
  const initialDisputeId =
    typeof sp.disputeId === "string" ? sp.disputeId.trim() : "";

  const [ledgerRes, policyRes, summaryRes] = await Promise.all([
    listAdminTrustLedgerAction(
      { filter: initialFilter, page: initialPage, pageSize: 20 },
      resolvedLocale,
    ),
    getAdminTrustPolicyAction(resolvedLocale),
    getAdminTrustQueueSummaryAction(resolvedLocale),
  ]);

  return (
    <AdminTrustConsole
      initialLedger={
        ledgerRes.success
          ? ledgerRes.data
          : { items: [], total: 0, page: initialPage, pageSize: 20 }
      }
      initialLedgerError={!ledgerRes.success ? ledgerRes.error.message : null}
      initialPolicy={
        policyRes.success ? policyRes.data : DEFAULT_TRUST_ENFORCEMENT_POLICY
      }
      initialQueueSummary={
        summaryRes.success
          ? summaryRes.data
          : { pendingApprovals: 0, pendingAppeals: 0 }
      }
      initialTab={initialTab}
      initialFilter={initialFilter}
      initialUserId={initialUserId}
      initialDisputeId={initialDisputeId}
      canManage={canManage}
      canApprove={canApprove}
      canReadUsers={canReadUsers}
      canReadDisputes={canReadDisputes}
      locale={resolvedLocale}
    />
  );
}
