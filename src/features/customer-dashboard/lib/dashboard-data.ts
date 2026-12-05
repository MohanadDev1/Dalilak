import { calculateProfileCompletion as calculateCanonicalProfileCompletion } from "@/features/users/utils";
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
  | "avatar_url"
  | "bio"
  | "location"
  | "contact";

export interface CustomerProfileSummary {
  id: string;
  full_name: string;
  email: string | null;
  contact_email?: string | null;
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

export type CustomerActionableTaskKind =
  | "approve_agreement"
  | "submit_payment"
  | "review_delivery"
  | "decide_extension";

export interface CustomerActionableTask {
  requestId: string;
  kind: CustomerActionableTaskKind;
  serviceTitle: string;
  providerName: string;
  href: string;
  createdAt: string;
  hasActiveDispute?: boolean;
}

export interface CustomerRequestStatistics {
  totalRequests: number;
  activeRequests: number;
  actionRequiredCount: number;
  favoriteProvidersCount: number;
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
  actionableTasks: CustomerActionableTask[];
  favoriteProvidersCount: number;
  recentRequests: ServiceRequest[];
  recentNotifications: NotificationItem[];
  unreadNotificationsCount: number;
}

const CANONICAL_STEP_TO_FIELD_KEY: Readonly<
  Record<
    "fullName" | "avatar" | "bio" | "location" | "contact",
    ProfileCompletionFieldKey
  >
> = {
  fullName: "full_name",
  avatar: "avatar_url",
  bio: "bio",
  location: "location",
  contact: "contact",
};

/**
 * Evaluates customer profile completion by delegating directly to the single
 * canonical `calculateProfileCompletion` from `@/features/users/utils` (5 steps:
 * fullName, avatar, bio, location, contact) so the Customer Dashboard and
 * Profile pages always report identical completion percentages and missing items.
 */
export function calculateProfileCompletion(
  profile: Partial<CustomerProfileSummary> | null | undefined,
): ProfileCompletionSummary {
  const canonical = calculateCanonicalProfileCompletion({
    fullName: profile?.full_name,
    avatarUrl: profile?.avatar_url,
    bio: profile?.bio,
    city: profile?.city,
    area: profile?.area,
    phone: profile?.phone,
    contactEmail: profile?.contact_email,
  });

  const missingFields: ProfileCompletionFieldKey[] = canonical.steps
    .filter((step) => !step.isComplete)
    .map((step) => CANONICAL_STEP_TO_FIELD_KEY[step.key]);

  return {
    percentage: canonical.percentage,
    completedCount: canonical.completedCount,
    totalCount: canonical.totalCount,
    isComplete: canonical.state === "complete",
    missingFields,
  };
}

/**
 * Aggregates customer request statistics strictly from actual `service_requests` records.
 */
export function calculateCustomerRequestStats(
  requests: readonly Pick<ServiceRequest, "status">[],
  extras?: {
    actionRequiredCount?: number;
    favoriteProvidersCount?: number;
  },
): CustomerRequestStatistics {
  const stats: CustomerRequestStatistics = {
    totalRequests: requests.length,
    activeRequests: 0,
    actionRequiredCount: extras?.actionRequiredCount ?? 0,
    favoriteProvidersCount: extras?.favoriteProvidersCount ?? 0,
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
        stats.activeRequests += 1;
        break;
      case "accepted":
        stats.acceptedRequests += 1;
        stats.activeRequests += 1;
        break;
      case "in_progress":
        stats.inProgressRequests += 1;
        stats.activeRequests += 1;
        break;
      case "delivered":
        stats.inProgressRequests += 1;
        stats.activeRequests += 1;
        stats.deliveredRequests = (stats.deliveredRequests ?? 0) + 1;
        break;
      case "revision_requested":
        stats.inProgressRequests += 1;
        stats.activeRequests += 1;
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

/**
 * Deterministically derives customer actionable tasks ("مطلوب منك الآن") strictly
 * from actual authorized order records and pending provider extension requests.
 */
export function deriveCustomerActionableTasks(
  requests: readonly ServiceRequest[],
  pendingExtensionRequestIds: ReadonlySet<string>,
  locale: "ar" | "en",
): CustomerActionableTask[] {
  const tasks: CustomerActionableTask[] = [];
  const seen = new Set<string>();

  for (const req of requests) {
    const status = normalizeRequestStatus(req.status);
    const serviceTitle = req.service
      ? locale === "ar"
        ? req.service.title_ar
        : req.service.title_en || req.service.title_ar
      : `#${req.id.slice(0, 8)}`;
    const providerName = req.provider?.display_name ?? "";
    const href = `/customer/requests/${req.id}`;

    const pushTask = (kind: CustomerActionableTaskKind) => {
      const key = `${req.id}:${kind}`;
      if (seen.has(key)) return;
      seen.add(key);
      tasks.push({
        requestId: req.id,
        kind,
        serviceTitle,
        providerName,
        href,
        createdAt: req.updated_at || req.created_at,
        hasActiveDispute: Boolean(req.has_active_dispute),
      });
    };

    // 1. Pending provider deadline extension awaiting customer decision
    if (
      pendingExtensionRequestIds.has(req.id) &&
      (status === "accepted" ||
        status === "in_progress" ||
        status === "delivered" ||
        status === "revision_requested")
    ) {
      pushTask("decide_extension");
    }

    // 2. Delivered order awaiting customer receipt confirmation or revision
    if (status === "delivered") {
      pushTask("review_delivery");
      continue;
    }

    // 3. Accepted order awaiting financial agreement approval
    if (status === "accepted" && req.agreement_status === "proposed") {
      pushTask("approve_agreement");
      continue;
    }

    // 4. Approved paid agreement requiring transfer receipt or replacement receipt
    if (
      (status === "accepted" || status === "in_progress") &&
      req.agreement_status === "approved" &&
      !req.agreement_is_free &&
      req.payment_timing !== "free_service" &&
      (req.payment_status === "not_uploaded" ||
        req.payment_status === "rejected")
    ) {
      pushTask("submit_payment");
    }
  }

  return tasks;
}
