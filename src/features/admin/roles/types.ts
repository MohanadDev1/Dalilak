import type { AdminRole, UserAccountStatus } from "@/types";

export interface AdminRoleDirectoryItem {
  id: string | null;
  userId: string;
  fullName: string;
  email: string | null;
  avatarUrl: string | null;
  accountStatus: UserAccountStatus;
  profileIsActive: boolean;
  role: AdminRole;
  permissions: string[];
  isActive: boolean;
  isSuperAdmin: boolean;
  isLegacyProfileAdmin: boolean;
  notes: string | null;
  assignedBy: string | null;
  assignedByName: string | null;
  lastSignInAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminRolesSummary {
  totalCount: number;
  activeCount: number;
  inactiveCount: number;
  superAdminCount: number;
  adminCount: number;
  supportAdminCount: number;
  activeSuperAdminCount: number;
}

export interface AdminRolesDirectoryResult {
  items: AdminRoleDirectoryItem[];
  summary: AdminRolesSummary;
}

export interface PromotableUserCandidate {
  userId: string;
  fullName: string;
  email: string | null;
  avatarUrl: string | null;
  accountStatus: UserAccountStatus;
  profileIsActive: boolean;
  profileRole: string;
  existingAdminRole: AdminRole | null;
  existingAdminActive: boolean | null;
  isCurrentlyActiveAdmin: boolean;
  createdAt: string;
}

export interface AssignAdminRoleInput {
  targetUserId: string;
  role: AdminRole;
  permissions?: string[];
  notes?: string;
}

export interface UpdateAdminRoleInput {
  targetUserId: string;
  role: AdminRole;
  permissions?: string[];
  notes?: string;
}

export interface SetAdminRoleStatusInput {
  targetUserId: string;
  isActive: boolean;
  reason?: string;
}

export interface AdminRoleMutationResult {
  id: string | null;
  userId: string;
  role: AdminRole;
  permissions: string[];
  isActive: boolean;
  notes: string | null;
  assignedBy: string | null;
  createdAt: string;
  updatedAt: string;
}
