import type {
  AdminNavItem,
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

  if (normalized === "/admin/disputes" || normalized.startsWith("/admin/disputes/")) {
    return {
      titleKey: "nav.disputes",
      subtitleKey: "modules.disputesDesc",
      breadcrumbs: [
        rootCrumb,
        { labelKey: "nav.disputes", href: null },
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
    if (!item.requiredPermission) return true;
    return hasAdminPermission(admin, item.requiredPermission);
  });
}

/**
 * Builds permission-scoped pending task counters for the Admin Header bell,
 * Sidebar badges, and Attention Queue. Domains the caller cannot read are
 * masked as `null` and excluded from `totalPendingTasks`.
 */
export function buildPermissionScopedTaskCounters(
  stats: AdminOverviewStats,
  admin: AdminPermissionSubject,
): AdminShellTaskCounters {
  const canReadProviders = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PROVIDERS_READ,
  );
  const canReadRequestsOrSettings =
    hasAdminPermission(admin, ADMIN_PERMISSIONS.REQUESTS_READ) ||
    hasAdminPermission(admin, ADMIN_PERMISSIONS.SETTINGS_READ);
  const canReadPayments = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PAYMENTS_READ,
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

export type AttentionQueueItemId =
  | "pending_providers"
  | "pending_qualifications"
  | "expired_requests"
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

  if (counters.expiredPendingRequests !== null) {
    items.push({
      id: "expired_requests",
      count: counters.expiredPendingRequests,
      href: "/admin/requests?expiry=overdue&status=pending",
      severity: counters.expiredPendingRequests > 0 ? "destructive" : "info",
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
      "qualifications",
      "queue",
      "مقدمي",
      "توثيق",
      "مؤهلات",
    ],
    requiredPermission: ADMIN_PERMISSIONS.PROVIDERS_READ,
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
  const permitted = ADMIN_QUICK_PAGES.filter((page) =>
    page.requiredPermission
      ? hasAdminPermission(admin, page.requiredPermission)
      : true,
  );
  const normalized = query.trim().toLowerCase();
  if (!normalized) return permitted;

  return permitted.filter(
    (page) =>
      page.href.toLowerCase().includes(normalized) ||
      page.keywords.some((kw) => kw.toLowerCase().includes(normalized)),
  );
}
