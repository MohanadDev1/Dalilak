import type { AdminNavItem } from "@/types";

/**
 * Recognized administrator role identifiers.
 */
export const ADMIN_ROLES = ["admin", "super_admin", "support_admin"] as const;

/**
 * Granular administrative capabilities enforced across Server Actions & RLS.
 */
export const ADMIN_PERMISSIONS = {
  ALL: "*",
  USERS_READ: "users:read",
  USERS_MANAGE: "users:manage",
  CATEGORIES_READ: "categories:read",
  CATEGORIES_MANAGE: "categories:manage",
  PROVIDERS_READ: "providers:read",
  PROVIDERS_VERIFY: "providers:verify",
  PROVIDERS_MANAGE: "providers:manage",
  IDENTITY_REVIEW: "identity:review",
  SERVICES_READ: "services:read",
  SERVICES_MANAGE: "services:manage",
  REQUESTS_READ: "requests:read",
  REQUESTS_MANAGE: "requests:manage",
  DISPUTES_READ: "disputes:read",
  DISPUTES_MANAGE: "disputes:manage",
  DISPUTES_RESOLVE: "disputes:resolve",
  REPORTS_READ: "reports:read",
  REPORTS_MANAGE: "reports:manage",
  TRUST_READ: "trust:read",
  TRUST_MANAGE: "trust:manage",
  TRUST_APPROVE: "trust:approve",
  REVIEWS_READ: "reviews:read",
  REVIEWS_MANAGE: "reviews:manage",
  PAYMENTS_READ: "payments:read",
  AUDIT_READ: "audit:read",
  ROLES_MANAGE: "roles:manage",
  LOCATIONS_MANAGE: "locations:manage",
  SETTINGS_READ: "settings:read",
  SETTINGS_MANAGE: "settings:manage",
} as const;

export type AdminPermission =
  (typeof ADMIN_PERMISSIONS)[keyof typeof ADMIN_PERMISSIONS];

/**
 * Foundation navigation structure for the Admin Console.
 * Modules marked with `isComingSoon: true` represent planned modules for upcoming tasks.
 */
export const ADMIN_NAV_SECTIONS: readonly AdminNavItem[] = [
  {
    id: "dashboard",
    titleKey: "nav.overview",
    href: "/admin/dashboard",
    iconName: "LayoutDashboard",
    isComingSoon: false,
  },
  {
    id: "users",
    titleKey: "nav.users",
    href: "/admin/users",
    iconName: "Users",
    isComingSoon: false,
    descriptionKey: "modules.usersDesc",
    requiredPermission: ADMIN_PERMISSIONS.USERS_READ,
  },
  {
    id: "roles",
    titleKey: "nav.roles",
    href: "/admin/roles",
    iconName: "UserCog",
    isComingSoon: false,
    descriptionKey: "modules.rolesDesc",
    requiredPermission: ADMIN_PERMISSIONS.ROLES_MANAGE,
  },
  {
    id: "categories",
    titleKey: "nav.categories",
    href: "/admin/categories",
    iconName: "Layers",
    isComingSoon: false,
    descriptionKey: "modules.categoriesDesc",
    requiredPermission: ADMIN_PERMISSIONS.CATEGORIES_READ,
  },
  {
    id: "locations",
    titleKey: "nav.locations",
    href: "/admin/locations",
    iconName: "MapPin",
    isComingSoon: false,
    descriptionKey: "modules.locationsDesc",
    requiredPermission: ADMIN_PERMISSIONS.LOCATIONS_MANAGE,
  },
  {
    id: "providers",
    titleKey: "nav.providers",
    href: "/admin/providers",
    iconName: "ShieldCheck",
    isComingSoon: false,
    descriptionKey: "modules.providersDesc",
    requiredPermission: ADMIN_PERMISSIONS.PROVIDERS_READ,
    anyOfPermissions: [
      ADMIN_PERMISSIONS.PROVIDERS_READ,
      ADMIN_PERMISSIONS.IDENTITY_REVIEW,
    ],
  },
  {
    id: "services",
    titleKey: "nav.services",
    href: "/admin/services",
    iconName: "Briefcase",
    isComingSoon: false,
    descriptionKey: "modules.servicesDesc",
    requiredPermission: ADMIN_PERMISSIONS.SERVICES_READ,
  },
  {
    id: "requests",
    titleKey: "nav.requests",
    href: "/admin/requests",
    iconName: "FileText",
    isComingSoon: false,
    descriptionKey: "modules.requestsDesc",
    requiredPermission: ADMIN_PERMISSIONS.REQUESTS_READ,
  },
  {
    id: "disputes",
    titleKey: "nav.disputes",
    href: "/admin/disputes",
    iconName: "Scale",
    isComingSoon: false,
    descriptionKey: "modules.disputesDesc",
    requiredPermission: ADMIN_PERMISSIONS.DISPUTES_READ,
    anyOfPermissions: [
      ADMIN_PERMISSIONS.DISPUTES_READ,
      ADMIN_PERMISSIONS.REPORTS_READ,
    ],
  },
  {
    id: "trust-safety",
    titleKey: "nav.trustSafety",
    href: "/admin/trust-safety",
    iconName: "ShieldAlert",
    isComingSoon: false,
    descriptionKey: "modules.trustSafetyDesc",
    requiredPermission: ADMIN_PERMISSIONS.TRUST_READ,
  },
  {
    id: "payments",
    titleKey: "nav.payments",
    href: "/admin/payments",
    iconName: "Receipt",
    isComingSoon: false,
    descriptionKey: "modules.paymentsDesc",
    requiredPermission: ADMIN_PERMISSIONS.PAYMENTS_READ,
  },
  {
    id: "reviews",
    titleKey: "nav.reviews",
    href: "/admin/reviews",
    iconName: "Star",
    isComingSoon: false,
    descriptionKey: "modules.reviewsDesc",
    requiredPermission: ADMIN_PERMISSIONS.REVIEWS_READ,
  },
  {
    id: "announcements",
    titleKey: "nav.announcements",
    href: "/admin/announcements",
    iconName: "Megaphone",
    isComingSoon: false,
    descriptionKey: "modules.announcementsDesc",
    requiredPermission: ADMIN_PERMISSIONS.SETTINGS_READ,
  },
  {
    id: "audit-logs",
    titleKey: "nav.auditLogs",
    href: "/admin/audit-logs",
    iconName: "History",
    isComingSoon: false,
    descriptionKey: "modules.auditLogsDesc",
    requiredPermission: ADMIN_PERMISSIONS.AUDIT_READ,
  },
  {
    id: "settings",
    titleKey: "nav.settings",
    href: "/admin/settings",
    iconName: "Settings",
    isComingSoon: false,
    descriptionKey: "modules.settingsDesc",
    requiredPermission: ADMIN_PERMISSIONS.SETTINGS_READ,
  },
] as const;

/**
 * Synchronous check whether a role string represents an admin role.
 */
export function isAdminRole(role: string | null | undefined): boolean {
  if (!role) return false;
  return (ADMIN_ROLES as readonly string[]).includes(role.toLowerCase());
}
