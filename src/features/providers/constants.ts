import type {
  ProviderDeliveryPreference,
  QualificationType,
} from "@/types";
import type { ProviderCategoryOption } from "./types";

/**
 * Provider Profile & Private Qualification Storage Constants (T-008).
 */

export const PROVIDER_DOCUMENTS_BUCKET = "provider-documents";

export const QUALIFICATION_SIGNED_URL_TTL_SECONDS = 300; // 5 minutes

export const MAX_DOCUMENT_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_DOCUMENT_MIME_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const DOCUMENT_MIME_TO_EXTENSION: Readonly<Record<string, string>> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

/**
 * Supported Service Delivery Types per T-008 specification:
 * - In-person (`in_person`)
 * - Remote (`remote`)
 * - Both (`both`)
 */
export const PROVIDER_DELIVERY_TYPES: readonly ProviderDeliveryPreference[] = [
  "in_person",
  "remote",
  "both",
] as const;

export const QUALIFICATION_TYPES: readonly QualificationType[] = [
  "academic_degree",
  "professional_license",
  "certificate",
  "training",
] as const;

export const MIN_DISPLAY_NAME_LENGTH = 2;
export const MAX_DISPLAY_NAME_LENGTH = 120;

/**
 * Public Providers Directory Pagination Constants (T-012).
 */
export const DEFAULT_PROVIDERS_PAGE_SIZE = 12;
export const MAX_PROVIDERS_PAGE_SIZE = 48;

export const MIN_HEADLINE_LENGTH = 5;
export const MAX_HEADLINE_LENGTH = 160;

export const MIN_PROVIDER_BIO_LENGTH = 20;
export const MAX_PROVIDER_BIO_LENGTH = 2000;

export const MIN_SPECIALIZATION_LENGTH = 2;
export const MAX_SPECIALIZATION_LENGTH = 120;

export const MAX_EXPERIENCE_YEARS = 70;
export const MAX_EXPERIENCE_SUMMARY_LENGTH = 2000;

export const MAX_SKILLS_COUNT = 25;
export const MAX_SKILL_TAG_LENGTH = 50;

export const MIN_QUALIFICATION_TITLE_LENGTH = 2;
export const MAX_QUALIFICATION_TITLE_LENGTH = 160;

export const SLUG_REGEX = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const PROVIDER_ERROR_CODES = {
  VALIDATION_ERROR: "VALIDATION_ERROR",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  SLUG_TAKEN: "SLUG_TAKEN",
  PROFILE_INCOMPLETE_FOR_PUBLISH: "PROFILE_INCOMPLETE_FOR_PUBLISH",
  TERMS_VERSION_MISMATCH: "TERMS_VERSION_MISMATCH",
  PROVIDER_PROFILE_REQUIRED: "PROVIDER_PROFILE_REQUIRED",
  DOCUMENT_INVALID_TYPE: "DOCUMENT_INVALID_TYPE",
  DOCUMENT_TOO_LARGE: "DOCUMENT_TOO_LARGE",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  SAVE_FAILED: "SAVE_FAILED",
} as const;

/**
 * Foundational service categories matching `20261110000008_categories_and_specializations.sql`.
 */
export const FOUNDATION_CATEGORIES_CATALOG: readonly ProviderCategoryOption[] = [
  {
    id: "11111111-1111-4111-8111-111111111101",
    slug: "educational-services",
    nameAr: "الخدمات التعليمية",
    nameEn: "Educational Services",
  },
  {
    id: "11111111-1111-4111-8111-111111111102",
    slug: "technical-services",
    nameAr: "الخدمات التقنية",
    nameEn: "Technical Services",
  },
  {
    id: "11111111-1111-4111-8111-111111111103",
    slug: "academic-services",
    nameAr: "الخدمات الأكاديمية",
    nameEn: "Academic Services",
  },
  {
    id: "11111111-1111-4111-8111-111111111104",
    slug: "creative-services",
    nameAr: "الخدمات الإبداعية",
    nameEn: "Creative Services",
  },
  {
    id: "11111111-1111-4111-8111-111111111105",
    slug: "professional-services",
    nameAr: "الخدمات المهنية",
    nameEn: "Professional Services",
  },
] as const;
