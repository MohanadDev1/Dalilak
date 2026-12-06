import type { ProviderOwnIdentityStatus } from "@/features/identity-verification/types";
import type { ProviderReadinessResult } from "@/features/providers/readiness";
import type { ServicePricingModel } from "@/types";
import type { NotificationItem } from "@/types/notification";
import { normalizeRequestStatus } from "@/types/request-status";
import type { ServiceRequest } from "@/types/service-request";
import type { PublicProviderTrustMetrics } from "@/types/trust";

/**
 * Provider Dashboard Data Contracts & Real-Data Aggregators (T-022 + UX06).
 *
 * Computes provider readiness, actionable incoming tasks, operational counts,
 * and actual performance metrics strictly from real database records.
 */

export const PROVIDER_RECENT_REQUESTS_LIMIT = 5;
export const PROVIDER_ACTIONABLE_SCAN_LIMIT = 20;
export const PROVIDER_RECENT_NOTIFICATIONS_LIMIT = 5;
export const PROVIDER_SERVICES_OVERVIEW_LIMIT = 6;

export type ProviderCompletionMilestoneKey =
  | "display_name"
  | "headline"
  | "bio"
  | "city"
  | "skills"
  | "services"
  | "portfolio";

export interface ProviderProfileSummary {
  id: string;
  user_id: string;
  slug: string;
  display_name: string;
  headline_ar: string | null;
  headline_en: string | null;
  bio_ar: string | null;
  bio_en: string | null;
  city: string | null;
  area: string | null;
  skills: string[];
  is_available: boolean;
  is_published: boolean;
  avatar_url: string | null;
}

export interface ProviderServiceSummary {
  id: string;
  slug: string;
  title_ar: string;
  title_en: string | null;
  pricing_model: ServicePricingModel | string;
  price_amount: number | null;
  currency_code: string;
  pricing_unit: string | null;
  is_active: boolean;
  created_at: string;
}

export interface ProviderProfileCompletion {
  percentage: number;
  completedCount: number;
  totalCount: number;
  isComplete: boolean;
  missingMilestones: ProviderCompletionMilestoneKey[];
}

export type ProviderActionableTaskKind =
  | "respond_incoming"
  | "review_payment_receipt"
  | "propose_agreement"
  | "handle_revision"
  | "decide_extension"
  | "submit_delivery";

export interface ProviderActionableTask {
  requestId: string;
  kind: ProviderActionableTaskKind;
  serviceTitle: string;
  customerName: string;
  href: string;
  chatHref: string;
  createdAt: string;
  hasActiveDispute?: boolean;
}

export interface ProviderPerformanceMetrics {
  rating: number | null;
  reviewCount: number;
  trustMetrics: PublicProviderTrustMetrics | null;
}

export interface ProviderDashboardStatistics {
  publishedServicesCount: number;
  totalServicesCount: number;
  pendingRequestsCount: number;
  acceptedRequestsCount: number;
  inProgressRequestsCount: number;
  activeWorkCount: number;
  pendingPaymentReviewsCount: number;
  actionRequiredCount: number;
  deliveredRequestsCount?: number;
  revisionRequestedRequestsCount?: number;
  completedRequestsCount: number;
  totalRequestsCount: number;
  publishedPortfolioCount: number;
}

export interface ProviderDashboardData {
  hasProviderProfile: boolean;
  provider: ProviderProfileSummary | null;
  profileCompletion: ProviderProfileCompletion;
  readiness: ProviderReadinessResult;
  ownIdentityStatus?: ProviderOwnIdentityStatus | null;
  stats: ProviderDashboardStatistics;
  performance: ProviderPerformanceMetrics;
  actionableTasks: ProviderActionableTask[];
  services: ProviderServiceSummary[];
  recentRequests: ServiceRequest[];
  recentNotifications: NotificationItem[];
  unreadNotificationsCount: number;
}

const ALL_MILESTONES: readonly ProviderCompletionMilestoneKey[] = [
  "display_name",
  "headline",
  "bio",
  "city",
  "skills",
  "services",
  "portfolio",
] as const;

/**
 * Computes legacy provider profile milestone summary from actual provider fields.
 */
export function calculateProviderProfileCompletion(
  provider: ProviderProfileSummary | null,
  publishedServicesCount: number,
  publishedPortfolioCount: number,
): ProviderProfileCompletion {
  const totalCount = ALL_MILESTONES.length;

  if (!provider) {
    return {
      percentage: 0,
      completedCount: 0,
      totalCount,
      isComplete: false,
      missingMilestones: [...ALL_MILESTONES],
    };
  }

  const missingMilestones: ProviderCompletionMilestoneKey[] = [];

  if (!provider.display_name || provider.display_name.trim().length < 2) {
    missingMilestones.push("display_name");
  }

  const hasHeadline =
    Boolean(provider.headline_ar?.trim()) ||
    Boolean(provider.headline_en?.trim());
  if (!hasHeadline) {
    missingMilestones.push("headline");
  }

  const hasBio =
    Boolean(provider.bio_ar?.trim()) || Boolean(provider.bio_en?.trim());
  if (!hasBio) {
    missingMilestones.push("bio");
  }

  if (!provider.city || provider.city.trim().length === 0) {
    missingMilestones.push("city");
  }

  if (!Array.isArray(provider.skills) || provider.skills.length === 0) {
    missingMilestones.push("skills");
  }

  if (publishedServicesCount < 1) {
    missingMilestones.push("services");
  }

  if (publishedPortfolioCount < 1) {
    missingMilestones.push("portfolio");
  }

  const completedCount = totalCount - missingMilestones.length;
  const percentage = Math.round((completedCount / totalCount) * 100);

  return {
    percentage,
    completedCount,
    totalCount,
    isComplete: missingMilestones.length === 0,
    missingMilestones,
  };
}

/**
 * Aggregates provider dashboard metrics strictly from real database records.
 */
export function calculateProviderDashboardStats(
  services: readonly Pick<ProviderServiceSummary, "is_active">[],
  requests: readonly Pick<ServiceRequest, "status">[],
  publishedPortfolioCount: number,
  extras?: {
    pendingPaymentReviewsCount?: number;
    actionRequiredCount?: number;
  },
): ProviderDashboardStatistics {
  const publishedServicesCount = services.filter((s) => s.is_active).length;

  const stats: ProviderDashboardStatistics = {
    publishedServicesCount,
    totalServicesCount: services.length,
    pendingRequestsCount: 0,
    acceptedRequestsCount: 0,
    inProgressRequestsCount: 0,
    activeWorkCount: 0,
    pendingPaymentReviewsCount: extras?.pendingPaymentReviewsCount ?? 0,
    actionRequiredCount: extras?.actionRequiredCount ?? 0,
    deliveredRequestsCount: 0,
    revisionRequestedRequestsCount: 0,
    completedRequestsCount: 0,
    totalRequestsCount: requests.length,
    publishedPortfolioCount,
  };

  for (const req of requests) {
    const status = normalizeRequestStatus(req.status);
    switch (status) {
      case "pending":
        stats.pendingRequestsCount += 1;
        break;
      case "accepted":
        stats.acceptedRequestsCount += 1;
        stats.activeWorkCount += 1;
        break;
      case "in_progress":
        stats.inProgressRequestsCount += 1;
        stats.activeWorkCount += 1;
        break;
      case "delivered":
        stats.inProgressRequestsCount += 1;
        stats.activeWorkCount += 1;
        stats.deliveredRequestsCount = (stats.deliveredRequestsCount ?? 0) + 1;
        break;
      case "revision_requested":
        stats.inProgressRequestsCount += 1;
        stats.activeWorkCount += 1;
        stats.revisionRequestedRequestsCount =
          (stats.revisionRequestedRequestsCount ?? 0) + 1;
        break;
      case "completed":
        stats.completedRequestsCount += 1;
        break;
    }
  }

  return stats;
}

/**
 * Deterministically derives provider actionable tasks ("مطلوب منك الآن") strictly
 * from actual incoming/active order states, pending payment receipt reviews,
 * and pending customer deadline extension requests.
 */
export function deriveProviderActionableTasks(
  requests: readonly ServiceRequest[],
  pendingCustomerExtensionRequestIds: ReadonlySet<string>,
  locale: "ar" | "en",
): ProviderActionableTask[] {
  const tasks: ProviderActionableTask[] = [];
  const seen = new Set<string>();

  for (const req of requests) {
    const status = normalizeRequestStatus(req.status);
    const serviceTitle = req.service
      ? locale === "ar"
        ? req.service.title_ar
        : req.service.title_en || req.service.title_ar
      : `#${req.id.slice(0, 8)}`;
    const customerName = req.customer?.full_name?.trim() || "";
    const href = `/provider/requests/${req.id}`;
    const chatHref = `/provider/requests/${req.id}/chat`;

    const pushTask = (kind: ProviderActionableTaskKind) => {
      const key = `${req.id}:${kind}`;
      if (seen.has(key)) return;
      seen.add(key);
      tasks.push({
        requestId: req.id,
        kind,
        serviceTitle,
        customerName,
        href,
        chatHref,
        createdAt: req.updated_at || req.created_at,
        hasActiveDispute: Boolean(req.has_active_dispute),
      });
    };

    // 1. Incoming request awaiting provider acceptance or decline
    if (status === "pending") {
      pushTask("respond_incoming");
      continue;
    }

    // 2. Pending customer-initiated deadline extension decision
    if (
      pendingCustomerExtensionRequestIds.has(req.id) &&
      (status === "accepted" ||
        status === "in_progress" ||
        status === "delivered" ||
        status === "revision_requested")
    ) {
      pushTask("decide_extension");
    }

    // 3. Payment receipt uploaded by customer awaiting provider review
    if (
      (status === "accepted" ||
        status === "in_progress" ||
        status === "delivered") &&
      req.payment_status === "pending_review"
    ) {
      pushTask("review_payment_receipt");
      continue;
    }

    // 4. Customer requested revision on submitted delivery
    if (status === "revision_requested") {
      pushTask("handle_revision");
      continue;
    }

    // 5. Accepted order needing financial agreement proposal
    if (
      status === "accepted" &&
      (!req.agreement_status || req.agreement_status === "not_set")
    ) {
      pushTask("propose_agreement");
      continue;
    }

    // 6. Active execution order ready for work / delivery submission
    if (status === "in_progress") {
      pushTask("submit_delivery");
    }
  }

  return tasks;
}
