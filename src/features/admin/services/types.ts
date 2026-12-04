import type {
  ProviderDeliveryPreference,
  ProviderVerificationStatus,
  ServicePricingModel,
  ServicePublicationStatus,
} from "@/types";

export type AdminServiceStatusFilter = "all" | ServicePublicationStatus;

export type AdminServicePricingFilter = "all" | ServicePricingModel;

export type AdminServiceReactivationBlockReason =
  | "already_published"
  | "provider_suspended"
  | "provider_unpublished"
  | "provider_identity_unapproved"
  | "provider_publication_restricted"
  | "provider_requirements_incomplete"
  | "category_inactive"
  | "subcategory_inactive";

export interface AdminServiceProviderSummary {
  id: string;
  userId: string;
  displayName: string;
  slug: string;
  avatarUrl: string | null;
  verificationStatus: ProviderVerificationStatus;
  isPublished: boolean;
  accountStatus: "active" | "suspended";
  profileIsActive: boolean;
  averageRating: number;
  totalReviews: number;
}

export interface AdminServiceCategorySummary {
  id: string;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
}

export interface AdminServiceSubcategorySummary {
  id: string;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
}

export interface AdminServiceListItem {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string | null;
  descriptionAr: string;
  descriptionEn: string | null;
  coverImageUrl: string | null;
  pricingModel: ServicePricingModel;
  priceAmount: number | null;
  currencyCode: string;
  pricingUnit: string | null;
  deliveryType: ProviderDeliveryPreference;
  city: string | null;
  area: string | null;
  status: ServicePublicationStatus;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  provider: AdminServiceProviderSummary;
  category: AdminServiceCategorySummary;
  subcategory: AdminServiceSubcategorySummary | null;
  requestsCount: number;
  activeRequestsCount: number;
  completedRequestsCount: number;
  canDelete: boolean;
  canReactivate: boolean;
  reactivationBlockReason: AdminServiceReactivationBlockReason | null;
}

export interface AdminServicesSummary {
  total: number;
  published: number;
  draft: number;
  inactive: number;
  withActiveRequests: number;
}

export interface AdminServiceCategoryFilterOption {
  id: string;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
}

export interface AdminServiceSubcategoryFilterOption {
  id: string;
  categoryId: string;
  nameAr: string;
  nameEn: string;
  isActive: boolean;
}

export interface AdminServiceProviderFilterOption {
  id: string;
  displayName: string;
  isPublished: boolean;
  verificationStatus: ProviderVerificationStatus;
}

export interface AdminServiceFilterOptions {
  categories: AdminServiceCategoryFilterOption[];
  subcategories: AdminServiceSubcategoryFilterOption[];
  cities: string[];
  providers: AdminServiceProviderFilterOption[];
}

export interface AdminServiceListFilters {
  search?: string;
  status?: AdminServiceStatusFilter;
  categoryId?: string;
  subcategoryId?: string;
  pricingModel?: AdminServicePricingFilter;
  city?: string;
  providerId?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminServiceListResult {
  items: AdminServiceListItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  summary: AdminServicesSummary;
  filterOptions: AdminServiceFilterOptions;
}

export interface AdminServiceRequestsBreakdown {
  total: number;
  active: number;
  pending: number;
  accepted: number;
  inProgress: number;
  completed: number;
  cancelled: number;
  declined: number;
}

export interface AdminServiceRatingSummary {
  serviceAverageRating: number;
  serviceReviewsCount: number;
  providerAverageRating: number;
  providerTotalReviews: number;
}

export interface AdminServiceAuditEntry {
  id: string;
  actionType: string;
  reason: string | null;
  previousData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  adminId: string;
  adminName: string;
  createdAt: string;
}

export interface AdminServiceDetail {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string | null;
  descriptionAr: string;
  descriptionEn: string | null;
  coverImageUrl: string | null;
  pricingModel: ServicePricingModel;
  priceAmount: number | null;
  currencyCode: string;
  pricingUnit: string | null;
  deliveryType: ProviderDeliveryPreference;
  city: string | null;
  area: string | null;
  status: ServicePublicationStatus;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  provider: AdminServiceProviderSummary;
  category: AdminServiceCategorySummary;
  subcategory: AdminServiceSubcategorySummary | null;
  requests: AdminServiceRequestsBreakdown;
  ratings: AdminServiceRatingSummary;
  canDelete: boolean;
  canReactivate: boolean;
  reactivationBlockReason: AdminServiceReactivationBlockReason | null;
  canReadAudit: boolean;
  auditLogs: AdminServiceAuditEntry[];
}

export interface DeactivateAdminServiceInput {
  serviceId: string;
  reason: string;
}

export interface DeactivateAdminServiceResult {
  serviceId: string;
  slug: string;
  previousStatus: ServicePublicationStatus;
  status: ServicePublicationStatus;
  auditLogId: string | null;
  notificationId: string | null;
}

export interface ReactivateAdminServiceInput {
  serviceId: string;
  reason?: string;
}

export interface ReactivateAdminServiceResult {
  serviceId: string;
  slug: string;
  previousStatus: ServicePublicationStatus;
  status: ServicePublicationStatus;
  auditLogId: string | null;
  notificationId: string | null;
}

export interface RecategorizeAdminServiceInput {
  serviceId: string;
  categoryId: string;
  subcategoryId?: string | null;
  reason?: string;
}

export interface RecategorizeAdminServiceResult {
  serviceId: string;
  categoryId: string;
  subcategoryId: string | null;
  auditLogId: string | null;
  notificationId: string | null;
}

export interface DeleteAdminServiceInput {
  serviceId: string;
  reason: string;
  confirmed: boolean;
}

export interface DeleteAdminServiceResult {
  serviceId: string;
  slug: string;
  deleted: boolean;
  auditLogId: string | null;
  notificationId: string | null;
}
