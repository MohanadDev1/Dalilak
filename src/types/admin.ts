import type { PlatformRole, ProfileRow } from "./index";

/**
 * Granular platform administrative roles.
 */
export type AdminRole = "admin" | "super_admin" | "support_admin";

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
  profile: ProfileRow;
}

/**
 * Aggregated administrative metrics for the admin overview dashboard.
 * All properties represent real data query counts.
 */
export interface AdminOverviewStats {
  totalUsers: number;
  totalProviders: number;
  verifiedProviders: number;
  pendingProviders: number;
  totalServices: number;
  totalServiceRequests: number;
  totalReviews: number;
}

/**
 * Navigation item structure for the admin sidebar and module foundation.
 */
export interface AdminNavItem {
  id: string;
  titleKey: string;
  href: string;
  iconName: string;
  badgeKey?: string;
  isComingSoon?: boolean;
  descriptionKey?: string;
}
