import type {
  AdminRole,
  Locale,
  PlatformRole,
  ProviderDeliveryPreference,
  ProviderVerificationStatus,
  QualificationType,
  QualificationVerificationStatus,
} from "./index";

/**
 * Explicit account status values enforced by `public.profiles.account_status`
 * and synchronized with `public.profiles.is_active`.
 */
export type UserAccountStatus = "active" | "suspended";

export type AccountStatusFilter = "all" | UserAccountStatus;

export type AdminUserRoleFilter = "all" | PlatformRole;

export type AdminUserAccountTypeFilter = "all" | "customers" | "providers";

export type AdminUserVerificationFilter = "all" | ProviderVerificationStatus;

export type AdminUserAdminRoleFilter =
  | "all"
  | "any_admin"
  | "none"
  | AdminRole;

export type AdminUserSortOption =
  | "created_desc"
  | "created_asc"
  | "name_asc"
  | "last_sign_in_desc";

export type AdminUserPageSize = 20 | 50;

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
  adminRole?: AdminRole | null;
  isLegacyProfileAdmin?: boolean;
  accountStatus: UserAccountStatus;
  isActive: boolean;
  city: string | null;
  area: string | null;
  preferredLocale: Locale;
  lastSignInAt?: string | null;
  createdAt: string;
  updatedAt: string;
  suspendedAt: string | null;
  suspensionReason: string | null;
  hasProviderProfile: boolean;
  providerSummary: AdminUserProviderBrief | null;
}

/**
 * Safe qualification record displayed inside `/admin/users/[id]`.
 * Never exposes private `document_storage_path`.
 */
export interface AdminUserQualificationBrief {
  id: string;
  title: string;
  institutionName: string;
  credentialType: QualificationType | string;
  issueYear: number | null;
  verificationStatus: QualificationVerificationStatus;
  verifiedAt: string | null;
  rejectionReason: string | null;
  hasSupportingDocument: boolean;
  createdAt: string;
}

/**
 * Real recent service request linked to a user (as customer or provider).
 */
export interface AdminUserRecentRequestItem {
  id: string;
  status: string;
  roleInRequest: "customer" | "provider";
  serviceId: string | null;
  serviceTitleAr: string | null;
  serviceTitleEn: string | null;
  counterpartName: string | null;
  agreedAmount: number | null;
  agreedCurrency: string | null;
  createdAt: string;
}

/**
 * Real recent review linked to a user (written as customer or received as provider).
 */
export interface AdminUserRecentReviewItem {
  id: string;
  rating: number;
  comment: string;
  isVisible: boolean;
  roleInReview: "author" | "recipient";
  serviceRequestId: string | null;
  counterpartName: string | null;
  createdAt: string;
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
  reviewsReceivedCount?: number;
  servicesCount: number;
  requestsAsProviderCount: number;
}

export interface AdminUserAdminAssignment {
  role: string;
  permissions: string[];
  isActive: boolean;
  isSuperAdmin: boolean;
  isLegacyProfileAdmin: boolean;
  notes: string | null;
  assignedBy: string | null;
  assignedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminUserAuditLogsMeta {
  totalCount: number;
  limit: number;
  offset: number;
  hasMore: boolean;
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
  adminAssignment?: AdminUserAdminAssignment | null;
  providerProfile: AdminManagedProviderDetail | null;
  providerQualifications?: AdminUserQualificationBrief[];
  recentRequests?: AdminUserRecentRequestItem[];
  recentReviews?: AdminUserRecentReviewItem[];
  activitySummary: AdminUserActivitySummary;
  auditLogs: AdminAuditLogEntry[];
  auditLogsMeta?: AdminUserAuditLogsMeta;
}

export interface AdminUserListFilters {
  search?: string;
  status?: AccountStatusFilter;
  role?: AdminUserRoleFilter;
  accountType?: AdminUserAccountTypeFilter;
  verificationStatus?: AdminUserVerificationFilter;
  adminRole?: AdminUserAdminRoleFilter;
  sortBy?: AdminUserSortOption;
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

export interface ExportAdminUsersCsvResult {
  filename: string;
  csvContent: string;
  rowCount: number;
  truncated: boolean;
}

export interface LoadMoreUserAuditLogsResult {
  items: AdminAuditLogEntry[];
  meta: AdminUserAuditLogsMeta;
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
