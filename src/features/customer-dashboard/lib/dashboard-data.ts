import type { NotificationItem } from "@/types/notification";
import { normalizeRequestStatus } from "@/types/request-status";
import type { ServiceRequest } from "@/types/service-request";

/**
 * Customer Dashboard Data Contracts & Pure Aggregators (Task T-021).
 *
 * Computes profile completion and request statistics exclusively from
 * real database records.
 */

export const RECENT_REQUESTS_LIMIT = 5;
export const RECENT_NOTIFICATIONS_LIMIT = 5;

export type ProfileCompletionFieldKey =
  | "full_name"
  | "phone"
  | "city"
  | "area"
  | "bio"
  | "avatar_url";

export interface CustomerProfileSummary {
  id: string;
  full_name: string;
  email: string | null;
  avatar_url: string | null;
  bio: string | null;
  city: string | null;
  area: string | null;
  phone: string | null;
  created_at?: string;
}

export interface ProfileCompletionSummary {
  percentage: number;
  completedCount: number;
  totalCount: number;
  isComplete: boolean;
  missingFields: ProfileCompletionFieldKey[];
}

export interface CustomerRequestStatistics {
  totalRequests: number;
  pendingRequests: number;
  acceptedRequests: number;
  inProgressRequests: number;
  deliveredRequests?: number;
  revisionRequestedRequests?: number;
  completedRequests: number;
  rejectedRequests: number;
  cancelledRequests: number;
}

export interface CustomerDashboardData {
  profile: CustomerProfileSummary;
  profileCompletion: ProfileCompletionSummary;
  stats: CustomerRequestStatistics;
  recentRequests: ServiceRequest[];
  recentNotifications: NotificationItem[];
  unreadNotificationsCount: number;
}

const PROFILE_COMPLETION_FIELDS: readonly ProfileCompletionFieldKey[] = [
  "full_name",
  "phone",
  "city",
  "area",
  "bio",
  "avatar_url",
] as const;

/**
 * Evaluates profile completion strictly from the customer's stored profile fields.
 */
export function calculateProfileCompletion(
  profile: Partial<CustomerProfileSummary> | null | undefined,
): ProfileCompletionSummary {
  const totalCount = PROFILE_COMPLETION_FIELDS.length;

  if (!profile) {
    return {
      percentage: 0,
      completedCount: 0,
      totalCount,
      isComplete: false,
      missingFields: [...PROFILE_COMPLETION_FIELDS],
    };
  }

  const missingFields: ProfileCompletionFieldKey[] = [];

  for (const key of PROFILE_COMPLETION_FIELDS) {
    const val = profile[key];
    const isPresent = typeof val === "string" && val.trim().length > 0;
    if (!isPresent) {
      missingFields.push(key);
    }
  }

  const completedCount = totalCount - missingFields.length;
  const percentage = Math.round((completedCount / totalCount) * 100);

  return {
    percentage,
    completedCount,
    totalCount,
    isComplete: missingFields.length === 0,
    missingFields,
  };
}

/**
 * Aggregates customer request statistics strictly from actual `service_requests` records.
 */
export function calculateCustomerRequestStats(
  requests: readonly Pick<ServiceRequest, "status">[],
): CustomerRequestStatistics {
  const stats: CustomerRequestStatistics = {
    totalRequests: requests.length,
    pendingRequests: 0,
    acceptedRequests: 0,
    inProgressRequests: 0,
    deliveredRequests: 0,
    revisionRequestedRequests: 0,
    completedRequests: 0,
    rejectedRequests: 0,
    cancelledRequests: 0,
  };

  for (const req of requests) {
    const status = normalizeRequestStatus(req.status);
    switch (status) {
      case "pending":
        stats.pendingRequests += 1;
        break;
      case "accepted":
        stats.acceptedRequests += 1;
        break;
      case "in_progress":
        stats.inProgressRequests += 1;
        break;
      case "delivered":
        stats.inProgressRequests += 1;
        stats.deliveredRequests = (stats.deliveredRequests ?? 0) + 1;
        break;
      case "revision_requested":
        stats.inProgressRequests += 1;
        stats.revisionRequestedRequests =
          (stats.revisionRequestedRequests ?? 0) + 1;
        break;
      case "completed":
        stats.completedRequests += 1;
        break;
      case "rejected":
        stats.rejectedRequests += 1;
        break;
      case "cancelled":
        stats.cancelledRequests += 1;
        break;
    }
  }

  return stats;
}
