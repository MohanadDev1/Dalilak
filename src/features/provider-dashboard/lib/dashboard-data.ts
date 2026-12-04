import type { ProviderReadinessResult } from "@/features/providers/readiness";
import type { ServicePricingModel } from "@/types";
import type { NotificationItem } from "@/types/notification";
import { normalizeRequestStatus } from "@/types/request-status";
import type { ServiceRequest } from "@/types/service-request";

/**
 * Provider Dashboard Data Contracts & Real-Data Aggregators (Task T-022).
 *
 * Computes provider profile completion and workspace statistics exclusively
 * from real database records belonging to the authenticated provider.
 */

export const PROVIDER_RECENT_REQUESTS_LIMIT = 5;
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

export interface ProviderDashboardStatistics {
  publishedServicesCount: number;
  totalServicesCount: number;
  pendingRequestsCount: number;
  acceptedRequestsCount: number;
  inProgressRequestsCount: number;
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
  stats: ProviderDashboardStatistics;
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
 * Computes provider profile readiness from actual provider profile fields,
 * published services count, and published portfolio items count.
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
): ProviderDashboardStatistics {
  const publishedServicesCount = services.filter((s) => s.is_active).length;

  const stats: ProviderDashboardStatistics = {
    publishedServicesCount,
    totalServicesCount: services.length,
    pendingRequestsCount: 0,
    acceptedRequestsCount: 0,
    inProgressRequestsCount: 0,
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
        break;
      case "in_progress":
        stats.inProgressRequestsCount += 1;
        break;
      case "delivered":
        stats.inProgressRequestsCount += 1;
        stats.deliveredRequestsCount = (stats.deliveredRequestsCount ?? 0) + 1;
        break;
      case "revision_requested":
        stats.inProgressRequestsCount += 1;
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
