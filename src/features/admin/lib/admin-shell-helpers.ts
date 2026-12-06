import type {
  AdminNavItem,
  AdminOperationalQueueCounts,
  AdminOverviewStats,
  AdminRoleTranslationKey,
  AdminShellTaskCounters,
} from "@/types";
import { ADMIN_PERMISSIONS } from "../constants";
import {
  type AdminPermissionSubject,
  hasAdminPermission,
} from "./admin-rbac";

/**
 * Resolves the canonical `Admin.roles.*` translation key for any admin role.
 */
export function resolveAdminRoleKey(
  role: string | null | undefined,
): AdminRoleTranslationKey {
  const normalized = String(role ?? "")
    .trim()
    .toLowerCase();
  if (normalized === "super_admin") return "roles.super_admin";
  if (normalized === "support_admin") return "roles.support_admin";
  if (normalized === "moderator") return "roles.moderator";
  return "roles.admin";
}

/**
 * Unified helper for rendering a localized administrator role label across
 * `AdminHeader`, `AdminSidebar`, `AdminOverview`, and error views.
 */
export function getAdminRoleLabel(
  role: string | null | undefined,
  translate: (key: AdminRoleTranslationKey) => string,
): string {
  return translate(resolveAdminRoleKey(role));
}

export type AdminBreadcrumbLabelKey =
  | "title"
  | "nav.overview"
  | "nav.users"
  | "nav.roles"
  | "nav.categories"
  | "nav.locations"
  | "nav.providers"
  | "nav.services"
  | "nav.requests"
  | "nav.disputes"
  | "nav.trustSafety"
  | "nav.payments"
  | "nav.reviews"
  | "nav.announcements"
  | "nav.auditLogs"
  | "nav.settings"
  | "breadcrumbs.userDetail"
  | "breadcrumbs.providerDetail"
  | "breadcrumbs.requestDetail"
  | "breadcrumbs.disputeDetail"
  | "breadcrumbs.paymentDetail"
  | "notFound.title";

export type AdminPageTitleKey =
  | "dashboardTitle"
  | "nav.users"
  | "nav.roles"
  | "nav.categories"
  | "nav.locations"
  | "nav.providers"
  | "nav.services"
  | "nav.requests"
  | "nav.disputes"
  | "nav.trustSafety"
  | "nav.payments"
  | "nav.reviews"
  | "nav.announcements"
  | "nav.auditLogs"
  | "nav.settings"
  | "breadcrumbs.userDetail"
  | "breadcrumbs.providerDetail"
  | "breadcrumbs.requestDetail"
  | "breadcrumbs.disputeDetail"
  | "breadcrumbs.paymentDetail"
  | "notFound.title";

export type AdminPageSubtitleKey =
  | "dashboardSubtitle"
  | "modules.usersDesc"
  | "modules.rolesDesc"
  | "modules.categoriesDesc"
  | "modules.locationsDesc"
  | "modules.providersDesc"
  | "modules.servicesDesc"
  | "modules.requestsDesc"
  | "modules.disputesDesc"
  | "modules.trustSafetyDesc"
  | "modules.paymentsDesc"
  | "modules.reviewsDesc"
  | "modules.announcementsDesc"
  | "modules.auditLogsDesc"
  | "modules.settingsDesc"
  | "notFound.subtitle";

export interface AdminBreadcrumbSegment {
  labelKey: AdminBreadcrumbLabelKey;
  href: string | null;
}

export interface AdminRouteMeta {
  titleKey: AdminPageTitleKey;
  subtitleKey: AdminPageSubtitleKey;
  breadcrumbs: readonly AdminBreadcrumbSegment[];
}

function normalizeAdminPathname(pathname: string): string {
  const stripped = pathname.replace(/^\/(ar|en)(?=\/|$)/, "") || "/";
  return stripped.length > 1 && stripped.endsWith("/")
    ? stripped.slice(0, -1)
    : stripped;
}

/**
 * Resolves dynamic page title, subtitle, and breadcrumb trail for every
 * administrative route without hardcoding static UI copy.
 */
export function resolveAdminRouteMeta(pathname: string): AdminRouteMeta {
  const normalized = normalizeAdminPathname(pathname);
  const rootCrumb: AdminBreadcrumbSegment = {
    labelKey: "title",
    href: "/admin/dashboard",
  };

  if (normalized === "/admin" || normalized === "/admin/dashboard") {
    return {
      titleKey: "dashboardTitle",
      subtitleKey: "dashboardSubtitle",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.overview", href: null },
      ],
    };
  }

  if (normalized === "/admin/users") {
    return {
      titleKey: "nav.users",
      subtitleKey: "modules.usersDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.users", href: null },
      ],
    };
  }

  if (normalized === "/admin/roles") {
    return {
      titleKey: "nav.roles",
      subtitleKey: "modules.rolesDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.roles", href: null },
      ],
    };
  }

  if (normalized.startsWith("/admin/users/")) {
    return {
      titleKey: "breadcrumbs.userDetail",
      subtitleKey: "modules.usersDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.users", href: "/admin/users" },
        { labelKey: "breadcrumbs.userDetail", href: null },
      ],
    };
  }

  if (normalized === "/admin/categories") {
    return {
      titleKey: "nav.categories",
      subtitleKey: "modules.categoriesDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.categories", href: null },
      ],
    };
  }

  if (normalized === "/admin/locations") {
    return {
      titleKey: "nav.locations",
      subtitleKey: "modules.locationsDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.locations", href: null },
      ],
    };
  }

  if (normalized === "/admin/providers") {
    return {
      titleKey: "nav.providers",
      subtitleKey: "modules.providersDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.providers", href: null },
      ],
    };
  }

  if (normalized.startsWith("/admin/providers/")) {
    return {
      titleKey: "breadcrumbs.providerDetail",
      subtitleKey: "modules.providersDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.providers", href: "/admin/providers" },
        { labelKey: "breadcrumbs.providerDetail", href: null },
      ],
    };
  }

  if (normalized === "/admin/services") {
    return {
      titleKey: "nav.services",
      subtitleKey: "modules.servicesDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.services", href: null },
      ],
    };
  }

  if (normalized === "/admin/requests") {
    return {
      titleKey: "nav.requests",
      subtitleKey: "modules.requestsDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.requests", href: null },
      ],
    };
  }

  if (normalized.startsWith("/admin/requests/")) {
    return {
      titleKey: "breadcrumbs.requestDetail",
      subtitleKey: "modules.requestsDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.requests", href: "/admin/requests" },
        { labelKey: "breadcrumbs.requestDetail", href: null },
      ],
    };
  }

  if (normalized === "/admin/disputes") {
    return {
      titleKey: "nav.disputes",
      subtitleKey: "modules.disputesDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.disputes", href: null },
      ],
    };
  }

  if (normalized.startsWith("/admin/disputes/")) {
    return {
      titleKey: "nav.disputes",
      subtitleKey: "modules.disputesDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.disputes", href: "/admin/disputes" },
        { labelKey: "breadcrumbs.disputeDetail", href: null },
      ],
    };
  }

  if (normalized === "/admin/trust-safety") {
    return {
      titleKey: "nav.trustSafety",
      subtitleKey: "modules.trustSafetyDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.trustSafety", href: null },
      ],
    };
  }

  if (normalized === "/admin/payments") {
    return {
      titleKey: "nav.payments",
      subtitleKey: "modules.paymentsDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.payments", href: null },
      ],
    };
  }

  if (normalized.startsWith("/admin/payments/")) {
    return {
      titleKey: "breadcrumbs.paymentDetail",
      subtitleKey: "modules.paymentsDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.payments", href: "/admin/payments" },
        { labelKey: "breadcrumbs.paymentDetail", href: null },
      ],
    };
  }

  if (normalized === "/admin/reviews") {
    return {
      titleKey: "nav.reviews",
      subtitleKey: "modules.reviewsDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.reviews", href: null },
      ],
    };
  }

  if (normalized === "/admin/announcements") {
    return {
      titleKey: "nav.announcements",
      subtitleKey: "modules.announcementsDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.announcements", href: null },
      ],
    };
  }

  if (normalized === "/admin/audit-logs") {
    return {
      titleKey: "nav.auditLogs",
      subtitleKey: "modules.auditLogsDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.auditLogs", href: null },
      ],
    };
  }

  if (normalized === "/admin/settings") {
    return {
      titleKey: "nav.settings",
      subtitleKey: "modules.settingsDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.settings", href: null },
      ],
    };
  }

  return {
    titleKey: "notFound.title",
    subtitleKey: "notFound.subtitle",
    breadcrumbs: [
      rootCrumb,
      { labelKey: "notFound.title", href: null },
    ],
  };
}

/**
 * Filters `ADMIN_NAV_SECTIONS` strictly according to the current administrator's
 * granular permissions so unauthorized modules are never exposed in navigation.
 */
export function filterAdminNavForPermissions(
  sections: readonly AdminNavItem[],
  admin: AdminPermissionSubject,
): AdminNavItem[] {
  return sections.filter((item) => {
    if (item.anyOfPermissions && item.anyOfPermissions.length > 0) {
      return item.anyOfPermissions.some((perm) =>
        hasAdminPermission(admin, perm),
      );
    }
    if (!item.requiredPermission) return true;
    return hasAdminPermission(admin, item.requiredPermission);
  });
}

/**
 * Resolves the concrete landing URL for a permitted navigation item so
 * specialized reviewers (`identity:review`-only or `reports:read`-only) land
 * directly on their authorized tab.
 */
export function resolveAdminNavItemHref(
  item: Pick<AdminNavItem, "id" | "href">,
  admin: AdminPermissionSubject,
): string {
  if (
    item.id === "providers" &&
    !hasAdminPermission(admin, ADMIN_PERMISSIONS.PROVIDERS_READ) &&
    hasAdminPermission(admin, ADMIN_PERMISSIONS.IDENTITY_REVIEW)
  ) {
    return "/admin/providers?tab=identity";
  }
  if (
    item.id === "disputes" &&
    !hasAdminPermission(admin, ADMIN_PERMISSIONS.DISPUTES_READ) &&
    hasAdminPermission(admin, ADMIN_PERMISSIONS.REPORTS_READ)
  ) {
    return "/admin/disputes?tab=reports";
  }
  return item.href;
}

/**
 * Verifies whether the current administrator is permitted to open a given
 * internal `/admin/*` target URL (used to filter audit, breadcrumb, and fallback links).
 */
export function canAccessAdminHref(
  href: string | null | undefined,
  admin: AdminPermissionSubject,
): boolean {
  if (!href) return false;
  const pathPart = href.split("?")[0] ?? "";
  const queryPart = href.split("?")[1] ?? "";
  const normalized = normalizeAdminPathname(pathPart);

  if (normalized === "/admin" || normalized === "/admin/dashboard") return true;
  if (normalized === "/admin/users" || normalized.startsWith("/admin/users/")) {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.USERS_READ);
  }
  if (normalized === "/admin/roles") {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.ROLES_MANAGE);
  }
  if (normalized === "/admin/providers") {
    if (queryPart.includes("tab=identity")) {
      return hasAdminPermission(admin, ADMIN_PERMISSIONS.IDENTITY_REVIEW);
    }
    return (
      hasAdminPermission(admin, ADMIN_PERMISSIONS.PROVIDERS_READ) ||
      hasAdminPermission(admin, ADMIN_PERMISSIONS.IDENTITY_REVIEW)
    );
  }
  if (normalized.startsWith("/admin/providers/")) {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.PROVIDERS_READ);
  }
  if (normalized === "/admin/categories") {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.CATEGORIES_READ);
  }
  if (normalized === "/admin/locations") {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.LOCATIONS_MANAGE);
  }
  if (normalized === "/admin/services") {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.SERVICES_READ);
  }
  if (
    normalized === "/admin/requests" ||
    normalized.startsWith("/admin/requests/")
  ) {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.REQUESTS_READ);
  }
  if (normalized === "/admin/disputes") {
    return (
      hasAdminPermission(admin, ADMIN_PERMISSIONS.DISPUTES_READ) ||
      hasAdminPermission(admin, ADMIN_PERMISSIONS.REPORTS_READ)
    );
  }
  if (normalized.startsWith("/admin/disputes/")) {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.DISPUTES_READ);
  }
  if (normalized === "/admin/trust-safety") {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.TRUST_READ);
  }
  if (
    normalized === "/admin/payments" ||
    normalized.startsWith("/admin/payments/")
  ) {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.PAYMENTS_READ);
  }
  if (normalized === "/admin/reviews") {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.REVIEWS_READ);
  }
  if (
    normalized === "/admin/announcements" ||
    normalized === "/admin/settings"
  ) {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.SETTINGS_READ);
  }
  if (normalized === "/admin/audit-logs") {
    return hasAdminPermission(admin, ADMIN_PERMISSIONS.AUDIT_READ);
  }
  return false;
}

/**
 * Builds permission-scoped pending task counters for the Admin Header bell,
 * Sidebar badges, and Attention Queue. Domains the caller cannot read are
 * masked as `null` and excluded from `totalPendingTasks`.
 */
export function buildPermissionScopedTaskCounters(
  stats: AdminOverviewStats,
  admin: AdminPermissionSubject,
  operational?: Partial<AdminOperationalQueueCounts>,
): AdminShellTaskCounters {
  const canReadProviders = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PROVIDERS_READ,
  );
  const canReviewIdentity = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.IDENTITY_REVIEW,
  );
  const canReadRequestsOrSettings =
    hasAdminPermission(admin, ADMIN_PERMISSIONS.REQUESTS_READ) ||
    hasAdminPermission(admin, ADMIN_PERMISSIONS.SETTINGS_READ);
  const canReadRequests = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REQUESTS_READ,
  );
  const canReadPayments = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PAYMENTS_READ,
  );
  const canReadDisputes = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.DISPUTES_READ,
  );
  const canReadReports = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REPORTS_READ,
  );
  const canReadTrust = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.TRUST_READ,
  );

  const pendingProviders = canReadProviders ? stats.pendingProviders : null;
  const pendingQualifications = canReadProviders
    ? stats.pendingQualifications
    : null;
  const expiredPendingRequests = canReadRequestsOrSettings
    ? stats.expiredPendingRequests
    : null;
  const pendingPaymentReceipts = canReadPayments
    ? stats.pendingPaymentReceipts
    : null;

  if (!operational) {
    const totalPendingTasks =
      (pendingProviders ?? 0) +
      (pendingQualifications ?? 0) +
      (expiredPendingRequests ?? 0) +
      (pendingPaymentReceipts ?? 0);

    return {
      pendingProviders,
      pendingQualifications,
      expiredPendingRequests,
      pendingPaymentReceipts,
      totalPendingTasks,
    };
  }

  const pendingIdentityReviews = canReviewIdentity
    ? (operational.pendingIdentityReviews ?? null)
    : null;
  const activeDisputes = canReadDisputes
    ? (operational.activeDisputes ?? null)
    : null;
  const activeSafetyReports = canReadReports
    ? (operational.activeSafetyReports ?? null)
    : null;
  const stageOverdueRequests = canReadRequests
    ? (operational.stageOverdueRequests ?? null)
    : null;
  const pendingTrustAppeals = canReadTrust
    ? (operational.pendingTrustAppeals ?? null)
    : null;
  const pendingTrustApprovals = canReadTrust
    ? (operational.pendingTrustApprovals ?? null)
    : null;

  const totalPendingTasks =
    (pendingProviders ?? 0) +
    (pendingQualifications ?? 0) +
    (expiredPendingRequests ?? 0) +
    (stageOverdueRequests ?? 0) +
    (pendingPaymentReceipts ?? 0) +
    (pendingIdentityReviews ?? 0) +
    (activeDisputes ?? 0) +
    (activeSafetyReports ?? 0) +
    (pendingTrustAppeals ?? 0) +
    (pendingTrustApprovals ?? 0);

  return {
    pendingProviders,
    pendingQualifications,
    expiredPendingRequests,
    pendingPaymentReceipts,
    pendingIdentityReviews,
    activeDisputes,
    activeSafetyReports,
    stageOverdueRequests,
    pendingTrustAppeals,
    pendingTrustApprovals,
    totalPendingTasks,
  };
}

export type AttentionQueueItemId =
  | "pending_providers"
  | "pending_qualifications"
  | "pending_identity_reviews"
  | "active_disputes"
  | "active_safety_reports"
  | "expired_requests"
  | "pending_trust_appeals"
  | "pending_receipts";

export interface AttentionQueueItem {
  id: AttentionQueueItemId;
  count: number;
  href: string | null;
  isUpcoming?: boolean;
  severity: "warning" | "destructive" | "info";
}

/**
 * Constructs the Actionable Attention Queue from permission-scoped live counters.
 * Never includes metrics for domains the caller is not permitted to inspect.
 */
export function buildAttentionQueueItems(
  counters: AdminShellTaskCounters,
): AttentionQueueItem[] {
  const items: AttentionQueueItem[] = [];

  if (
    counters.pendingIdentityReviews !== undefined &&
    counters.pendingIdentityReviews !== null
  ) {
    items.push({
      id: "pending_identity_reviews",
      count: counters.pendingIdentityReviews,
      href: "/admin/providers?tab=identity",
      severity: counters.pendingIdentityReviews > 0 ? "warning" : "info",
    });
  }

  if (counters.pendingProviders !== null) {
    items.push({
      id: "pending_providers",
      count: counters.pendingProviders,
      href: "/admin/providers?status=pending",
      severity: counters.pendingProviders > 0 ? "warning" : "info",
    });
  }

  if (counters.pendingQualifications !== null) {
    items.push({
      id: "pending_qualifications",
      count: counters.pendingQualifications,
      href: "/admin/providers?tab=qualifications",
      severity: counters.pendingQualifications > 0 ? "warning" : "info",
    });
  }

  if (
    counters.activeDisputes !== undefined &&
    counters.activeDisputes !== null
  ) {
    items.push({
      id: "active_disputes",
      count: counters.activeDisputes,
      href: "/admin/disputes",
      severity: counters.activeDisputes > 0 ? "destructive" : "info",
    });
  }

  if (
    counters.activeSafetyReports !== undefined &&
    counters.activeSafetyReports !== null
  ) {
    items.push({
      id: "active_safety_reports",
      count: counters.activeSafetyReports,
      href: "/admin/disputes?tab=reports",
      severity: counters.activeSafetyReports > 0 ? "warning" : "info",
    });
  }

  if (counters.expiredPendingRequests !== null) {
    const combinedOverdue =
      counters.expiredPendingRequests + (counters.stageOverdueRequests ?? 0);
    items.push({
      id: "expired_requests",
      count: combinedOverdue,
      href:
        (counters.stageOverdueRequests ?? 0) > 0 &&
        counters.expiredPendingRequests === 0
          ? "/admin/requests?expiry=overdue"
          : "/admin/requests?expiry=overdue&status=pending",
      severity: combinedOverdue > 0 ? "destructive" : "info",
    });
  }

  if (
    counters.pendingTrustAppeals !== undefined &&
    counters.pendingTrustAppeals !== null
  ) {
    const trustActionCount =
      counters.pendingTrustAppeals + (counters.pendingTrustApprovals ?? 0);
    items.push({
      id: "pending_trust_appeals",
      count: trustActionCount,
      href: "/admin/trust-safety?filter=pending_appeals",
      severity: trustActionCount > 0 ? "warning" : "info",
    });
  }

  if (counters.pendingPaymentReceipts !== null) {
    items.push({
      id: "pending_receipts",
      count: counters.pendingPaymentReceipts,
      href: "/admin/payments?status=pending_review",
      severity: counters.pendingPaymentReceipts > 0 ? "warning" : "info",
    });
  }

  return items;
}

/**
 * Maps an immutable audit entry's `(entityType, entityId)` to a safe internal
 * admin detail link when a live detail route exists.
 */
export function resolveAuditEntityHref(
  entityType: string,
  entityId: string,
): string | null {
  const trimmedId = entityId.trim();
  if (!trimmedId) return null;

  switch (entityType) {
    case "user":
      return `/admin/users/${trimmedId}`;
    case "provider":
      return `/admin/providers/${trimmedId}`;
    case "provider_identity":
      return `/admin/providers?tab=identity&submission=${trimmedId}`;
    case "category":
    case "subcategory":
      return "/admin/categories";
    case "platform_setting":
      return "/admin/settings";
    case "qualification":
      return "/admin/providers?tab=qualifications";
    case "service":
      return "/admin/services";
    case "service_request":
      return `/admin/requests/${trimmedId}`;
    case "request_dispute":
      return `/admin/disputes/${trimmedId}`;
    case "safety_report":
      return "/admin/disputes";
    case "trust_violation_ledger":
      return "/admin/trust-safety";
    case "payment_receipt":
      return `/admin/payments/${trimmedId}`;
    case "review":
      return "/admin/reviews";
    case "admin_role":
      return `/admin/roles?highlight=${trimmedId}`;
    case "location":
      return "/admin/locations";
    case "announcement":
      return "/admin/announcements";
    default:
      return null;
  }
}

export interface AdminQuickPageDefinition {
  id: string;
  href: string;
  titleKey: AdminPageTitleKey;
  subtitleKey: AdminPageSubtitleKey;
  keywords: readonly string[];
  requiredPermission?: string;
  anyOfPermissions?: readonly string[];
}

const ADMIN_QUICK_PAGES: readonly AdminQuickPageDefinition[] = [
  {
    id: "page-dashboard",
    href: "/admin/dashboard",
    titleKey: "dashboardTitle",
    subtitleKey: "dashboardSubtitle",
    keywords: ["dashboard", "overview", "home", "stats", "لوحة", "نظرة", "إحصائيات"],
  },
  {
    id: "page-users",
    href: "/admin/users",
    titleKey: "nav.users",
    subtitleKey: "modules.usersDesc",
    keywords: ["users", "accounts", "members", "suspend", "مستخدمين", "حسابات"],
    requiredPermission: ADMIN_PERMISSIONS.USERS_READ,
  },
  {
    id: "page-roles",
    href: "/admin/roles",
    titleKey: "nav.roles",
    subtitleKey: "modules.rolesDesc",
    keywords: [
      "roles",
      "admins",
      "permissions",
      "rbac",
      "team",
      "super_admin",
      "مشرفين",
      "أدوار",
      "صلاحيات",
    ],
    requiredPermission: ADMIN_PERMISSIONS.ROLES_MANAGE,
  },
  {
    id: "page-providers",
    href: "/admin/providers",
    titleKey: "nav.providers",
    subtitleKey: "modules.providersDesc",
    keywords: [
      "providers",
      "verification",
      "identity",
      "qualifications",
      "queue",
      "مقدمي",
      "توثيق",
      "هوية",
      "مؤهلات",
    ],
    requiredPermission: ADMIN_PERMISSIONS.PROVIDERS_READ,
    anyOfPermissions: [
      ADMIN_PERMISSIONS.PROVIDERS_READ,
      ADMIN_PERMISSIONS.IDENTITY_REVIEW,
    ],
  },
  {
    id: "page-categories",
    href: "/admin/categories",
    titleKey: "nav.categories",
    subtitleKey: "modules.categoriesDesc",
    keywords: ["categories", "subcategories", "taxonomy", "تصنيفات", "تخصصات"],
    requiredPermission: ADMIN_PERMISSIONS.CATEGORIES_READ,
  },
  {
    id: "page-locations",
    href: "/admin/locations",
    titleKey: "nav.locations",
    subtitleKey: "modules.locationsDesc",
    keywords: [
      "locations",
      "cities",
      "districts",
      "regions",
      "مواقع",
      "مدن",
      "مديريات",
      "مناطق",
    ],
    requiredPermission: ADMIN_PERMISSIONS.LOCATIONS_MANAGE,
  },
  {
    id: "page-services",
    href: "/admin/services",
    titleKey: "nav.services",
    subtitleKey: "modules.servicesDesc",
    keywords: ["services", "catalog", "listings", "pricing", "خدمات", "دليل"],
    requiredPermission: ADMIN_PERMISSIONS.SERVICES_READ,
  },
  {
    id: "page-requests",
    href: "/admin/requests",
    titleKey: "nav.requests",
    subtitleKey: "modules.requestsDesc",
    keywords: ["requests", "orders", "auto-cancel", "طلبات"],
    requiredPermission: ADMIN_PERMISSIONS.REQUESTS_READ,
  },
  {
    id: "page-disputes",
    href: "/admin/disputes",
    titleKey: "nav.disputes",
    subtitleKey: "modules.disputesDesc",
    keywords: ["disputes", "reports", "abuse", "cases", "نزاعات", "بلاغات", "شكاوى"],
    requiredPermission: ADMIN_PERMISSIONS.DISPUTES_READ,
    anyOfPermissions: [
      ADMIN_PERMISSIONS.DISPUTES_READ,
      ADMIN_PERMISSIONS.REPORTS_READ,
    ],
  },
  {
    id: "page-trust-safety",
    href: "/admin/trust-safety",
    titleKey: "nav.trustSafety",
    subtitleKey: "modules.trustSafetyDesc",
    keywords: [
      "trust",
      "safety",
      "violations",
      "points",
      "restrictions",
      "appeals",
      "ثقة",
      "سلامة",
      "مخالفات",
      "قيود",
      "طعون",
    ],
    requiredPermission: ADMIN_PERMISSIONS.TRUST_READ,
  },
  {
    id: "page-payments",
    href: "/admin/payments",
    titleKey: "nav.payments",
    subtitleKey: "modules.paymentsDesc",
    keywords: [
      "payments",
      "receipts",
      "transfers",
      "kuraimi",
      "yer",
      "sar",
      "usd",
      "مدفوعات",
      "إيصالات",
      "تحويلات",
      "الكريمي",
    ],
    requiredPermission: ADMIN_PERMISSIONS.PAYMENTS_READ,
  },
  {
    id: "page-reviews",
    href: "/admin/reviews",
    titleKey: "nav.reviews",
    subtitleKey: "modules.reviewsDesc",
    keywords: [
      "reviews",
      "ratings",
      "moderation",
      "feedback",
      "stars",
      "تقييمات",
      "مراجعات",
      "نجوم",
      "إشراف",
    ],
    requiredPermission: ADMIN_PERMISSIONS.REVIEWS_READ,
  },
  {
    id: "page-announcements",
    href: "/admin/announcements",
    titleKey: "nav.announcements",
    subtitleKey: "modules.announcementsDesc",
    keywords: [
      "announcements",
      "broadcast",
      "notifications",
      "alerts",
      "إعلانات",
      "تنبيهات",
      "إشعارات",
    ],
    requiredPermission: ADMIN_PERMISSIONS.SETTINGS_READ,
  },
  {
    id: "page-audit-logs",
    href: "/admin/audit-logs",
    titleKey: "nav.auditLogs",
    subtitleKey: "modules.auditLogsDesc",
    keywords: [
      "audit",
      "logs",
      "history",
      "compliance",
      "activity",
      "تدقيق",
      "سجل",
      "نشاط",
    ],
    requiredPermission: ADMIN_PERMISSIONS.AUDIT_READ,
  },
  {
    id: "page-settings",
    href: "/admin/settings",
    titleKey: "nav.settings",
    subtitleKey: "modules.settingsDesc",
    keywords: ["settings", "policies", "config", "auto-cancel", "إعدادات", "سياسات"],
    requiredPermission: ADMIN_PERMISSIONS.SETTINGS_READ,
  },
];

/**
 * Returns admin console pages the caller is permitted to access, optionally
 * filtered by a search query across Arabic and English keywords.
 */
export function filterAdminQuickPages(
  query: string,
  admin: AdminPermissionSubject,
): AdminQuickPageDefinition[] {
  const permitted = ADMIN_QUICK_PAGES.filter((page) => {
    if (page.anyOfPermissions && page.anyOfPermissions.length > 0) {
      return page.anyOfPermissions.some((perm) =>
        hasAdminPermission(admin, perm),
      );
    }
    return page.requiredPermission
      ? hasAdminPermission(admin, page.requiredPermission)
      : true;
  }).map((page) => {
    if (page.id === "page-providers") {
      return {
        ...page,
        href: resolveAdminNavItemHref({ id: "providers", href: page.href }, admin),
      };
    }
    if (page.id === "page-disputes") {
      return {
        ...page,
        href: resolveAdminNavItemHref({ id: "disputes", href: page.href }, admin),
      };
    }
    return page;
  });

  const normalized = query.trim().toLowerCase();
  if (!normalized) return permitted;

  return permitted.filter(
    (page) =>
      page.href.toLowerCase().includes(normalized) ||
      page.keywords.some((kw) => kw.toLowerCase().includes(normalized)),
  );
}
