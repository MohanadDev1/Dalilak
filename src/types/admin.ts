import type { PlatformRole, ProfileRow } from "./index";

/**
 * Granular platform administrative roles.
 */
export type AdminRole = "admin" | "super_admin" | "support_admin";

/**
 * Strongly typed translation keys under the `Admin` namespace used across
 * the Admin Shell, eliminating unsafe `as never` casts.
 */
export type AdminRoleTranslationKey =
  | "roles.super_admin"
  | "roles.support_admin"
  | "roles.moderator"
  | "roles.admin";

export type AdminNavTitleKey =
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
  | "nav.settings";

export type AdminModuleDescKey =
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
  | "modules.settingsDesc";

export type AdminModuleTitleKey =
  | "modules.usersTitle"
  | "modules.rolesTitle"
  | "modules.categoriesTitle"
  | "modules.locationsTitle"
  | "modules.providersTitle"
  | "modules.servicesTitle"
  | "modules.requestsTitle"
  | "modules.disputesTitle"
  | "modules.trustSafetyTitle"
  | "modules.paymentsTitle"
  | "modules.reviewsTitle"
  | "modules.announcementsTitle"
  | "modules.auditLogsTitle"
  | "modules.settingsTitle";

/**
 * Database representation of an explicit admin role assignment (`public.admin_roles`).
 */
export interface AdminRoleRow {
  id: string;
  user_id: string;
  role: AdminRole;
  permissions: string[];
  is_active: boolean;
  notes: string | null;
  assigned_by: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Authenticated admin account context for server-side authorization.
 */
export interface AdminUserContext {
  userId: string;
  email: string;
  fullName: string;
  avatarUrl: string | null;
  role: AdminRole | PlatformRole;
  permissions: string[];
  isActive: boolean;
  isSuperAdmin?: boolean;
  isLegacyProfileAdmin?: boolean;
  profile: ProfileRow;
}

/**
 * Aggregated administrative metrics for the admin overview dashboard.
 * All properties represent real data query counts.
 */
export interface AdminOverviewStats {
  totalUsers: number;
  activeUsers: number;
  suspendedUsers: number;
  totalProviders: number;
  verifiedProviders: number;
  pendingProviders: number;
  totalCategories: number;
  activeCategories: number;
  pendingQualifications: number;
  totalServices: number;
  totalServiceRequests: number;
  pendingRequests: number;
  expiredPendingRequests: number;
  totalReviews: number;
  pendingPaymentReceipts: number;
  newUsers7d: number;
  newUsers30d: number;
  newProviders7d: number;
  newProviders30d: number;
  newRequests7d: number;
  newRequests30d: number;
}

/**
 * Permission-scoped live pending task counters rendered in the Admin Header,
 * Sidebar badges, and Attention Queue. Null fields denote domains the current
 * administrator is not permitted to view.
 */
export interface AdminOperationalQueueCounts {
  pendingIdentityReviews: number | null;
  activeDisputes: number | null;
  activeSafetyReports: number | null;
  stageOverdueRequests: number | null;
  pendingTrustAppeals: number | null;
  pendingTrustApprovals: number | null;
}

export interface AdminShellTaskCounters {
  pendingProviders: number | null;
  pendingQualifications: number | null;
  expiredPendingRequests: number | null;
  pendingPaymentReceipts: number | null;
  pendingIdentityReviews?: number | null;
  activeDisputes?: number | null;
  activeSafetyReports?: number | null;
  stageOverdueRequests?: number | null;
  pendingTrustAppeals?: number | null;
  pendingTrustApprovals?: number | null;
  totalPendingTasks: number;
}

/**
 * Recent immutable administrative action item rendered on the Operations Dashboard.
 */
export interface AdminRecentAuditItem {
  id: string;
  entityType: string;
  entityId: string;
  actionType: string;
  reason: string | null;
  adminId: string;
  adminName: string | null;
  createdAt: string;
  targetHref: string | null;
}

/**
 * Navigation item structure for the admin sidebar and module foundation.
 */
export interface AdminNavItem {
  id: string;
  titleKey: AdminNavTitleKey;
  href: string;
  iconName: string;
  badgeKey?: string;
  isComingSoon?: boolean;
  descriptionKey?: AdminModuleDescKey;
  requiredPermission?: string;
  anyOfPermissions?: readonly string[];
}
