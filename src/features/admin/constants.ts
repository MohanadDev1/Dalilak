import type { AdminNavItem } from "@/types";

/**
 * Recognized administrator role identifiers.
 */
export const ADMIN_ROLES = ["admin", "super_admin", "support_admin"] as const;

/**
 * Default administrative capabilities.
 */
export const ADMIN_PERMISSIONS = {
  ALL: "*",
  USERS_READ: "users:read",
  USERS_MANAGE: "users:manage",
  PROVIDERS_READ: "providers:read",
  PROVIDERS_VERIFY: "providers:verify",
  SERVICES_READ: "services:read",
  SERVICES_MANAGE: "services:manage",
  REQUESTS_READ: "requests:read",
  REVIEWS_READ: "reviews:read",
  REVIEWS_MANAGE: "reviews:manage",
  SETTINGS_MANAGE: "settings:manage",
} as const;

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
  },
  {
    id: "categories",
    titleKey: "nav.categories",
    href: "/admin/categories",
    iconName: "Layers",
    isComingSoon: false,
    descriptionKey: "modules.categoriesDesc",
  },
  {
    id: "providers",
    titleKey: "nav.providers",
    href: "/admin/providers",
    iconName: "ShieldCheck",
    isComingSoon: true,
    descriptionKey: "modules.providersDesc",
  },
  {
    id: "services",
    titleKey: "nav.services",
    href: "/admin/services",
    iconName: "Briefcase",
    isComingSoon: true,
    descriptionKey: "modules.servicesDesc",
  },
  {
    id: "requests",
    titleKey: "nav.requests",
    href: "/admin/requests",
    iconName: "FileText",
    isComingSoon: true,
    descriptionKey: "modules.requestsDesc",
  },
  {
    id: "reviews",
    titleKey: "nav.reviews",
    href: "/admin/reviews",
    iconName: "Star",
    isComingSoon: true,
    descriptionKey: "modules.reviewsDesc",
  },
  {
    id: "settings",
    titleKey: "nav.settings",
    href: "/admin/settings",
    iconName: "Settings",
    isComingSoon: false,
    descriptionKey: "modules.settingsDesc",
  },
] as const;

/**
 * Synchronous check whether a role string represents an admin role.
 */
export function isAdminRole(role: string | null | undefined): boolean {
  if (!role) return false;
  return (ADMIN_ROLES as readonly string[]).includes(role.toLowerCase());
}
