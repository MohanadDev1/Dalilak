import type {
  Locale,
  PlatformRole,
  ProviderDeliveryPreference,
  ProviderVerificationStatus,
} from "./index";

/**
 * Explicit account status values enforced by `public.profiles.account_status`
 * and synchronized with `public.profiles.is_active`.
 */
export type UserAccountStatus = "active" | "suspended";

export type AccountStatusFilter = "all" | UserAccountStatus;

export type AdminUserRoleFilter = "all" | PlatformRole;

/**
 * Traceable administrative action types recorded in `public.admin_audit_logs`.
 */
export type AdminAuditActionType = "suspend_user" | "reactivate_user";

/**
 * Database row representation for `public.admin_audit_logs`.
 */
export interface AdminAuditLogRow {
  id: string;
  admin_id: string;
  target_user_id: string;
  action_type: AdminAuditActionType;
  previous_status: UserAccountStatus | null;
  new_status: UserAccountStatus;
  reason: string | null;
  created_at: string;
}

/**
 * Provider summary attached to a user row in the admin directory.
 */
export interface AdminUserProviderBrief {
  id: string;
  slug: string;
  displayName: string;
  verificationStatus: ProviderVerificationStatus;
  isPublished: boolean;
}

/**
 * Row item displayed in the admin user management table.
 * Contains only safe administrative identity fields (no passwords or auth secrets).
 */
export interface AdminManagedUserListItem {
  id: string;
  fullName: string;
  email: string | null;
  contactEmail: string | null;
  phone: string | null;
  avatarUrl: string | null;
  role: PlatformRole;
  accountStatus: UserAccountStatus;
  isActive: boolean;
  city: string | null;
  area: string | null;
  preferredLocale: Locale;
  createdAt: string;
  updatedAt: string;
  suspendedAt: string | null;
  suspensionReason: string | null;
  hasProviderProfile: boolean;
  providerSummary: AdminUserProviderBrief | null;
}

/**
 * Detailed provider profile data inspected by administrators.
 */
export interface AdminManagedProviderDetail {
  id: string;
  slug: string;
  displayName: string;
  headlineAr: string | null;
  headlineEn: string | null;
  bioAr: string | null;
  bioEn: string | null;
  primarySpecialization: string | null;
  skills: string[];
  yearsOfExperience: number;
  verificationStatus: ProviderVerificationStatus;
  verifiedAt: string | null;
  isAvailable: boolean;
  isPublished: boolean;
  deliveryPreference: ProviderDeliveryPreference;
  city: string | null;
  area: string | null;
  createdAt: string;
  updatedAt: string;
  servicesCount: number;
  portfolioCount: number;
  qualificationsCount: number;
}

/**
 * Traceable audit log entry enriched with admin actor display details.
 */
export interface AdminAuditLogEntry {
  id: string;
  adminId: string;
  adminName: string | null;
  adminEmail: string | null;
  targetUserId: string;
  actionType: AdminAuditActionType;
  previousStatus: UserAccountStatus | null;
  newStatus: UserAccountStatus;
  reason: string | null;
  createdAt: string;
}

/**
 * Real activity counts for a specific user account.
 */
export interface AdminUserActivitySummary {
  requestsAsCustomerCount: number;
  reviewsWrittenCount: number;
  servicesCount: number;
  requestsAsProviderCount: number;
}

/**
 * Complete user & provider inspection payload for `/admin/users/[id]`.
 * Never includes passwords, hashes, recovery tokens, or private credentials.
 */
export interface AdminManagedUserDetail {
  id: string;
  fullName: string;
  email: string | null;
  contactEmail: string | null;
  phone: string | null;
  avatarUrl: string | null;
  bio: string | null;
  city: string | null;
  area: string | null;
  role: PlatformRole;
  accountStatus: UserAccountStatus;
  isActive: boolean;
  preferredLocale: Locale;
  isPhoneVisible: boolean;
  isEmailVisible: boolean;
  emailConfirmedAt: string | null;
  lastSignInAt: string | null;
  createdAt: string;
  updatedAt: string;
  suspendedAt: string | null;
  suspendedBy: string | null;
  suspendedByName: string | null;
  suspensionReason: string | null;
  providerProfile: AdminManagedProviderDetail | null;
  activitySummary: AdminUserActivitySummary;
  auditLogs: AdminAuditLogEntry[];
}

export interface AdminUserListFilters {
  search?: string;
  status?: AccountStatusFilter;
  role?: AdminUserRoleFilter;
  page?: number;
  pageSize?: number;
}

export interface AdminUserListResult {
  items: AdminManagedUserListItem[];
  totalCount: number;
  activeCount: number;
  suspendedCount: number;
  providersCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface UpdateUserStatusInput {
  targetUserId: string;
  newStatus: UserAccountStatus;
  reason?: string;
}

export interface UpdateUserStatusResult {
  targetUserId: string;
  accountStatus: UserAccountStatus;
  isActive: boolean;
  suspendedAt: string | null;
  suspensionReason: string | null;
  auditLog: AdminAuditLogEntry | null;
}
