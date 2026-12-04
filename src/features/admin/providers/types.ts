import type { ProviderReadinessResult } from "@/features/providers/readiness";
import type {
  Locale,
  ProviderDeliveryPreference,
  ProviderVerificationStatus,
  QualificationType,
  QualificationVerificationStatus,
  UserAccountStatus,
} from "@/types";

export type AdminProviderVerificationFilter = "all" | ProviderVerificationStatus;
export type AdminProviderPublicationFilter = "all" | "published" | "draft";
export type AdminProviderAvailabilityFilter =
  | "all"
  | "available"
  | "unavailable";
export type AdminProviderViewTab =
  | "directory"
  | "queue"
  | "qualifications"
  | "identity";

export type AdminProviderReviewDecision = "approve" | "reject" | "revoke";
export type AdminQualificationReviewDecision = "approve" | "reject";

export type AdminProviderErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "REJECTION_REASON_REQUIRED"
  | "REASON_REQUIRED"
  | "NO_STATUS_CHANGE"
  | "INVALID_STATE_TRANSITION"
  | "SUPABASE_NOT_CONFIGURED"
  | "SERVER_ERROR";

export interface AdminProviderListFilters {
  search?: string;
  verificationStatus?: AdminProviderVerificationFilter;
  publicationStatus?: AdminProviderPublicationFilter;
  availability?: AdminProviderAvailabilityFilter;
  categoryId?: string;
  city?: string;
  queueOnly?: boolean;
  page?: number;
  pageSize?: number;
}

export interface AdminProviderSummaryStats {
  totalProviders: number;
  pendingProviders: number;
  unverifiedProviders: number;
  verifiedProviders: number;
  rejectedProviders: number;
  publishedProviders: number;
  pendingQualifications: number;
}

export interface AdminProviderListItem {
  id: string;
  userId: string;
  slug: string;
  displayName: string;
  ownerName: string;
  ownerEmail: string | null;
  ownerAvatarUrl: string | null;
  ownerAccountStatus: UserAccountStatus;
  primaryCategoryId: string | null;
  categoryNameAr: string | null;
  categoryNameEn: string | null;
  primarySpecialization: string | null;
  city: string | null;
  area: string | null;
  deliveryPreference: ProviderDeliveryPreference;
  verificationStatus: ProviderVerificationStatus;
  verifiedAt: string | null;
  verifiedBy: string | null;
  isPublished: boolean;
  isAvailable: boolean;
  yearsOfExperience: number;
  createdAt: string;
  updatedAt: string;
  qualificationsCount: number;
  pendingQualificationsCount: number;
  verifiedQualificationsCount: number;
  servicesCount: number;
}

export interface AdminProviderCategoryFilterOption {
  id: string;
  nameAr: string;
  nameEn: string;
}

export interface AdminProviderListResult {
  items: AdminProviderListItem[];
  totalCount: number;
  summary: AdminProviderSummaryStats;
  cities: string[];
  categories: AdminProviderCategoryFilterOption[];
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AdminPendingQualificationQueueItem {
  id: string;
  providerId: string;
  providerDisplayName: string;
  providerSlug: string;
  providerVerificationStatus: ProviderVerificationStatus;
  title: string;
  institutionName: string;
  credentialType: QualificationType;
  issueYear: number | null;
  hasSupportingDocument: boolean;
  documentFileName: string | null;
  verificationStatus: QualificationVerificationStatus;
  createdAt: string;
}

export interface AdminPendingQualificationsResult {
  items: AdminPendingQualificationQueueItem[];
  totalCount: number;
}

/**
 * Sanitized qualification record for admin review.
 * Never includes private `document_storage_path`.
 */
export interface AdminProviderQualificationDetail {
  id: string;
  providerId: string;
  title: string;
  institutionName: string;
  credentialType: QualificationType;
  issueYear: number | null;
  hasSupportingDocument: boolean;
  documentFileName: string | null;
  verificationStatus: QualificationVerificationStatus;
  verifiedAt: string | null;
  verifiedBy: string | null;
  verifiedByName: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminProviderAuditEntry {
  id: string;
  adminId: string;
  adminName: string | null;
  adminEmail: string | null;
  entityType: string;
  entityId: string;
  actionType: string;
  reason: string | null;
  createdAt: string;
}

export interface AdminProviderDetail {
  id: string;
  userId: string;
  slug: string;
  displayName: string;
  headlineAr: string | null;
  headlineEn: string | null;
  bioAr: string | null;
  bioEn: string | null;
  primaryCategoryId: string | null;
  categorySlug: string | null;
  categoryNameAr: string | null;
  categoryNameEn: string | null;
  primarySpecialization: string | null;
  skills: string[];
  yearsOfExperience: number;
  experienceSummary: string | null;
  city: string | null;
  area: string | null;
  deliveryPreference: ProviderDeliveryPreference;
  verificationStatus: ProviderVerificationStatus;
  verifiedAt: string | null;
  verifiedBy: string | null;
  verifiedByName: string | null;
  verifiedByEmail: string | null;
  verificationNotes: string | null;
  rejectionReason: string | null;
  isAvailable: boolean;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
  owner: {
    id: string;
    fullName: string;
    email: string | null;
    phone: string | null;
    avatarUrl: string | null;
    accountStatus: UserAccountStatus;
    preferredLocale: Locale;
  };
  counts: {
    servicesCount: number;
    publishedServicesCount: number;
    portfolioCount: number;
    reviewsCount: number;
  };
  qualifications: AdminProviderQualificationDetail[];
  auditLogs: AdminProviderAuditEntry[];
  readiness?: ProviderReadinessResult | null;
}

export interface ReviewProviderVerificationInput {
  providerId: string;
  decision: AdminProviderReviewDecision;
  rejectionReason?: string | null;
  verificationNotes?: string | null;
}

export interface ReviewProviderVerificationResult {
  providerId: string;
  slug: string;
  previousStatus: ProviderVerificationStatus;
  verificationStatus: ProviderVerificationStatus;
  verifiedAt: string | null;
  verifiedBy: string;
  verificationNotes: string | null;
  rejectionReason: string | null;
  notificationId: string | null;
  notificationLocale: Locale;
  auditLogId: string | null;
}

export interface ReviewQualificationInput {
  qualificationId: string;
  decision: AdminQualificationReviewDecision;
  rejectionReason?: string | null;
}

export interface ReviewQualificationResult {
  qualificationId: string;
  providerId: string;
  providerSlug: string;
  previousStatus: QualificationVerificationStatus;
  verificationStatus: QualificationVerificationStatus;
  verifiedAt: string | null;
  verifiedBy: string;
  rejectionReason: string | null;
  notificationId: string | null;
  notificationLocale: Locale;
  auditLogId: string | null;
}

export interface SetProviderPublicationStatusInput {
  providerId: string;
  isPublished: boolean;
  reason?: string | null;
}

export interface SetProviderPublicationStatusResult {
  providerId: string;
  slug: string;
  isPublished: boolean;
  reason: string | null;
  notificationId: string | null;
  auditLogId: string | null;
}

export interface SetProviderServiceRestrictionInput {
  providerId: string;
  restrictCreation: boolean;
  restrictPublication: boolean;
  reason: string;
}

export interface SetProviderServiceRestrictionResult {
  providerId: string;
  slug: string;
  serviceCreationRestricted: boolean;
  servicePublicationRestricted: boolean;
  reason: string | null;
  notificationId: string | null;
  auditLogId: string | null;
  readiness: ProviderReadinessResult | null;
}

export interface AdminQualificationDocumentPreview {
  signedUrl: string;
  fileName: string;
  mimeType: "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
  expiresInSeconds: number;
  expiresAt: string;
}
