export type AdminReviewVisibilityFilter = "all" | "visible" | "hidden";

export type AdminReviewRatingFilter = "all" | "1" | "2" | "3" | "4" | "5";

export type ReviewStarLevel = 1 | 2 | 3 | 4 | 5;

export interface AdminReviewCustomerSummary {
  id: string;
  fullName: string;
  email: string | null;
  avatarUrl: string | null;
  accountStatus: "active" | "suspended";
}

export interface AdminReviewProviderSummary {
  id: string;
  userId: string;
  displayName: string;
  slug: string;
  avatarUrl: string | null;
  verificationStatus: "unverified" | "pending" | "verified" | "rejected";
  averageRating: number;
  visibleReviewsCount: number;
}

export interface AdminReviewServiceSummary {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string | null;
}

export interface AdminReviewListItem {
  id: string;
  rating: number;
  comment: string;
  isVisible: boolean;
  serviceRequestId: string | null;
  moderatedBy: string | null;
  moderatedByName: string | null;
  moderatedAt: string | null;
  moderationReason: string | null;
  createdAt: string;
  updatedAt: string;
  customer: AdminReviewCustomerSummary;
  provider: AdminReviewProviderSummary;
  service: AdminReviewServiceSummary | null;
}

export interface AdminReviewStats {
  total: number;
  visible: number;
  hidden: number;
  averageVisibleRating: number;
  ratingDistribution: Record<ReviewStarLevel, number>;
}

export interface AdminReviewProviderOption {
  id: string;
  displayName: string;
}

export interface AdminReviewCustomerOption {
  id: string;
  fullName: string;
  email: string | null;
}

export interface AdminReviewFilterOptions {
  providers: AdminReviewProviderOption[];
  customers: AdminReviewCustomerOption[];
}

export interface AdminReviewListFilters {
  search?: string;
  rating?: number | null;
  visibility?: AdminReviewVisibilityFilter;
  providerId?: string;
  customerId?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminReviewListResult {
  items: AdminReviewListItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  stats: AdminReviewStats;
  filterOptions: AdminReviewFilterOptions;
}

export interface HideAdminReviewInput {
  reviewId: string;
  reason: string;
}

export interface HideAdminReviewResult {
  reviewId: string;
  providerId: string;
  providerSlug: string | null;
  serviceRequestId: string | null;
  isVisible: false;
  moderatedBy: string;
  moderatedAt: string;
  moderationReason: string;
  providerAverageRating: number;
  providerVisibleReviewsCount: number;
  auditLogId: string | null;
}

export interface UnhideAdminReviewInput {
  reviewId: string;
  reason?: string;
}

export interface UnhideAdminReviewResult {
  reviewId: string;
  providerId: string;
  providerSlug: string | null;
  serviceRequestId: string | null;
  isVisible: true;
  moderatedBy: string;
  moderatedAt: string;
  moderationReason: string | null;
  providerAverageRating: number;
  providerVisibleReviewsCount: number;
  auditLogId: string | null;
}

export interface DeleteAdminReviewInput {
  reviewId: string;
  reason: string;
  confirmed: boolean;
  confirmationText: string;
}

export interface DeleteAdminReviewResult {
  reviewId: string;
  providerId: string;
  providerSlug: string | null;
  serviceRequestId: string | null;
  deleted: true;
  providerAverageRating: number;
  providerVisibleReviewsCount: number;
  auditLogId: string | null;
}
