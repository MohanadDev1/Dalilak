import type { IdentityVerificationStatus } from "@/features/identity-verification/constants";
import type { ProviderOwnIdentityStatus } from "@/features/identity-verification/types";
import type { ProviderPaymentMethodItem } from "@/features/payments/types";
import type {
  ProviderDeliveryPreference,
  ProviderVerificationStatus,
  QualificationType,
  QualificationVerificationStatus,
  ServiceDeliveryMode,
  ServicePricingModel,
  ServicePublicationStatus,
} from "@/types";
import type { PortfolioItem } from "@/types/portfolio";
import type { PublicProviderTrustMetrics } from "@/types/trust";
import type {
  ALLOWED_DOCUMENT_MIME_TYPES,
  PROVIDER_ERROR_CODES,
} from "./constants";
import type { ProviderOnboardingReadiness } from "./onboarding";
import type { ProviderReadinessResult } from "./readiness";

export type AllowedDocumentMimeType =
  (typeof ALLOWED_DOCUMENT_MIME_TYPES)[number];

export type ProviderErrorCode =
  (typeof PROVIDER_ERROR_CODES)[keyof typeof PROVIDER_ERROR_CODES];

export type ProviderCompletionStepKey =
  | "headline"
  | "bio"
  | "specialization"
  | "skills"
  | "experience"
  | "location"
  | "qualifications";

export interface ProviderCompletionStep {
  key: ProviderCompletionStepKey;
  isComplete: boolean;
}

export type ProviderCompletionState = "incomplete" | "in_progress" | "complete";

export interface ProviderCompletionSummary {
  percentage: number;
  completedCount: number;
  totalCount: number;
  state: ProviderCompletionState;
  steps: readonly ProviderCompletionStep[];
}

export interface ProviderCategoryOption {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
}

/**
 * Qualification item model.
 * Note: `documentFileName` is only populated in the owner's private workspace view;
 * public views never receive private storage paths or filenames.
 */
export interface ProviderQualificationItem {
  id: string;
  title: string;
  institutionName: string;
  credentialType: QualificationType;
  issueYear: number | null;
  hasSupportingDocument: boolean;
  documentFileName?: string | null;
  verificationStatus: QualificationVerificationStatus;
  verifiedAt: string | null;
  createdAt: string;
}

export interface ProviderServiceSummaryItem {
  id: string;
  slug: string;
  categoryId?: string;
  categoryNameAr?: string | null;
  categoryNameEn?: string | null;
  titleAr: string;
  titleEn: string | null;
  descriptionAr: string;
  descriptionEn: string | null;
  pricingModel: ServicePricingModel;
  priceAmount: number | null;
  currencyCode: string;
  pricingUnit?: string | null;
  deliveryMode: ServiceDeliveryMode;
  deliveryType?: ProviderDeliveryPreference;
  coverImageUrl?: string | null;
  city?: string | null;
  area?: string | null;
  status?: ServicePublicationStatus;
}

export interface ProviderPortfolioItem {
  id: string;
  providerId: string;
  serviceId: string | null;
  categoryId: string | null;
  titleAr: string;
  titleEn: string | null;
  descriptionAr: string;
  descriptionEn: string | null;
  coverImageUrl: string;
  projectUrl: string | null;
  completedAt: string | null;
  sortOrder: number;
  isPublished: boolean;
}

export interface ProviderReviewItem {
  id: string;
  serviceId?: string | null;
  rating: number;
  comment: string;
  createdAt: string;
  reviewerName: string | null;
  reviewerAvatarUrl: string | null;
  serviceTitleAr?: string | null;
  serviceTitleEn?: string | null;
}

/**
 * Owner's full provider workspace view model.
 */
export interface ProviderWorkspaceViewModel {
  userId: string;
  accountFullName: string;
  accountAvatarUrl: string | null;
  accountPhone: string | null;
  accountCity: string | null;
  accountArea: string | null;
  hasProviderProfile: boolean;
  providerId: string | null;
  slug: string;
  displayName: string;
  headlineAr: string;
  headlineEn: string;
  bioAr: string;
  bioEn: string;
  primaryCategoryId: string;
  primarySpecialization: string;
  skills: readonly string[];
  yearsOfExperience: number;
  experienceSummary: string;
  city: string;
  area: string;
  deliveryPreference: ProviderDeliveryPreference;
  verificationStatus: ProviderVerificationStatus;
  verifiedAt: string | null;
  identityVerificationStatus: IdentityVerificationStatus;
  identityVerifiedAt: string | null;
  ownIdentityStatus?: ProviderOwnIdentityStatus | null;
  isAvailable: boolean;
  isPublished: boolean;
  qualifications: readonly ProviderQualificationItem[];
  paymentMethods: readonly ProviderPaymentMethodItem[];
  services: readonly ProviderServiceSummaryItem[];
  portfolioItems: readonly PortfolioItem[];
  completion: ProviderCompletionSummary;
  onboardingReadiness: ProviderOnboardingReadiness;
  readiness: ProviderReadinessResult;
}

/**
 * Sanitized Public Provider Profile View Model for `/[locale]/providers/[slug]`.
 * Strictly excludes private user phone numbers, emails, and private document storage paths.
 */
export interface PublicProviderProfileViewModel {
  id: string;
  userId: string;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  headlineAr: string | null;
  headlineEn: string | null;
  bioAr: string | null;
  bioEn: string | null;
  primaryCategory: ProviderCategoryOption | null;
  primarySpecialization: string | null;
  skills: readonly string[];
  yearsOfExperience: number;
  experienceSummary: string | null;
  city: string | null;
  area: string | null;
  deliveryPreference: ProviderDeliveryPreference;
  verificationStatus: ProviderVerificationStatus;
  verifiedAt: string | null;
  isAvailable: boolean;
  isPublished: boolean;
  isOwner?: boolean;
  isOwnerPreview: boolean;
  createdAt: string;
  qualifications: readonly ProviderQualificationItem[];
  services: readonly ProviderServiceSummaryItem[];
  portfolioItems: readonly ProviderPortfolioItem[];
  reviews: readonly ProviderReviewItem[];
  rating: number | null;
  reviewCount: number;
  trustMetrics?: PublicProviderTrustMetrics | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
  isPhoneVisible?: boolean;
  isEmailVisible?: boolean;
}

/**
 * Filter & Pagination parameters for public provider discovery.
 */
export interface GetPublishedProvidersParams {
  page?: number;
  pageSize?: number;
  query?: string;
}

/**
 * Paginated data contract for the public provider discovery directory.
 */
export interface PublishedProvidersDirectoryData {
  providers: readonly PublicProviderProfileViewModel[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  query: string;
}

export interface ProviderValidationMessages {
  required: string;
  displayNameMinLength: string;
  displayNameMaxLength: string;
  slugInvalid: string;
  headlineMinLength: string;
  headlineMaxLength: string;
  providerBioMinLength: string;
  providerBioMaxLength: string;
  specializationMinLength: string;
  specializationMaxLength: string;
  experienceRange: string;
  experienceSummaryMaxLength: string;
  cityMinLength: string;
  cityMaxLength: string;
  areaMinLength: string;
  areaMaxLength: string;
  skillsLimit: string;
  qualificationTitleRequired: string;
  institutionRequired: string;
  issueYearRange: string;
  documentInvalidType: string;
  documentTooLarge: string;
}
