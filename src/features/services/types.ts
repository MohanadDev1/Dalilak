import type { CategoryItem, SubcategoryItem } from "@/features/categories/types";
import type { ProviderReadinessResult } from "@/features/providers/readiness";
import type {
  ProviderDeliveryPreference,
  ServiceDeliveryMode,
  ServicePricingModel,
  ServicePublicationStatus,
} from "@/types";
import type {
  ALLOWED_SERVICE_IMAGE_MIME_TYPES,
  SERVICE_ERROR_CODES,
} from "./constants";

export type AllowedServiceImageMimeType =
  (typeof ALLOWED_SERVICE_IMAGE_MIME_TYPES)[number];

export type ServiceErrorCode =
  (typeof SERVICE_ERROR_CODES)[keyof typeof SERVICE_ERROR_CODES];

export interface ServiceProviderSummary {
  id: string;
  userId: string;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  headlineAr: string | null;
  headlineEn: string | null;
  primarySpecialization: string | null;
  city: string | null;
  area: string | null;
  yearsOfExperience: number;
  isAvailable: boolean;
  isVerified: boolean;
  rating?: number | null;
  reviewCount?: number;
  contactPhone?: string | null;
  contactEmail?: string | null;
}

export interface ServiceItemViewModel {
  id: string;
  slug: string;
  providerId: string;
  categoryId: string;
  subcategoryId: string | null;
  titleAr: string;
  titleEn: string | null;
  descriptionAr: string;
  descriptionEn: string | null;
  pricingModel: ServicePricingModel;
  priceAmount: number | null;
  currencyCode: string;
  pricingUnit: string | null;
  deliveryMode: ServiceDeliveryMode;
  deliveryType: ProviderDeliveryPreference;
  city: string | null;
  area: string | null;
  coverImageUrl: string | null;
  status: ServicePublicationStatus;
  createdAt: string;
  updatedAt: string;
  category: CategoryItem | null;
  subcategory: SubcategoryItem | null;
  provider: ServiceProviderSummary;
}

export interface ProviderServicesWorkspaceViewModel {
  userId: string;
  hasProviderProfile: boolean;
  providerId: string | null;
  providerDisplayName: string;
  providerCity: string;
  providerArea: string;
  providerDeliveryPreference: ProviderDeliveryPreference;
  services: readonly ServiceItemViewModel[];
  readiness: ProviderReadinessResult;
}

export interface PublicServiceDetailViewModel {
  service: ServiceItemViewModel;
  isOwner?: boolean;
  isOwnerPreview: boolean;
  relatedServices: readonly ServiceItemViewModel[];
  providerRating: number | null;
  providerReviewCount: number;
  contactPhone: string | null;
  contactEmail: string | null;
  isPhoneVisible?: boolean;
  isEmailVisible?: boolean;
}

export interface ServiceValidationMessages {
  required: string;
  serviceTitleMinLength: string;
  serviceTitleMaxLength: string;
  serviceDescMinLength: string;
  serviceDescMaxLength: string;
  serviceCategoryRequired: string;
  serviceSubcategoryMismatch: string;
  servicePriceInvalid: string;
  serviceCurrencyInvalid: string;
  servicePricingUnitMaxLength: string;
  cityMinLength: string;
  cityMaxLength: string;
  areaMinLength: string;
  areaMaxLength: string;
  serviceImageInvalidType: string;
  serviceImageTooLarge: string;
}
