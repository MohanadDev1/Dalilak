import type {
  ProviderDeliveryPreference,
  ServicePricingModel,
  ServicePublicationStatus,
} from "@/types";

export const SERVICE_IMAGES_BUCKET = "service-images";

export const MAX_SERVICE_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB

export const ALLOWED_SERVICE_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export const SERVICE_IMAGE_MIME_TO_EXT: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

/**
 * Supported Service Statuses per T-010 specification:
 * - Draft (`draft`)
 * - Published (`published`)
 * - Inactive (`inactive`)
 */
export const SERVICE_STATUSES: readonly ServicePublicationStatus[] = [
  "draft",
  "published",
  "inactive",
] as const;

export const SERVICE_DELIVERY_TYPES: readonly ProviderDeliveryPreference[] = [
  "in_person",
  "remote",
  "both",
] as const;

export const SERVICE_PRICING_MODELS: readonly ServicePricingModel[] = [
  "fixed",
  "starting_at",
  "hourly",
  "custom_quote",
] as const;

export const SUPPORTED_SERVICE_CURRENCIES = ["YER", "USD", "SAR"] as const;

export const SUGGESTED_PRICING_UNIT_KEYS = [
  "session",
  "hour",
  "project",
  "day",
  "course",
  "document",
  "consultation",
] as const;

export const MIN_SERVICE_TITLE_LENGTH = 3;
export const MAX_SERVICE_TITLE_LENGTH = 160;
export const MIN_SERVICE_DESC_LENGTH = 15;
export const MAX_SERVICE_DESC_LENGTH = 3000;
export const MAX_PRICING_UNIT_LENGTH = 60;

export type ServiceFormStepId = "content" | "pricing" | "cover" | "review";

export const SERVICE_FORM_STEPS: readonly ServiceFormStepId[] = [
  "content",
  "pricing",
  "cover",
  "review",
] as const;

export const SERVICE_ERROR_CODES = {
  VALIDATION_ERROR: "VALIDATION_ERROR",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  PROVIDER_REQUIRED: "PROVIDER_REQUIRED",
  SERVICE_READINESS_BLOCKED: "SERVICE_READINESS_BLOCKED",
  SERVICE_PUBLICATION_BLOCKED: "SERVICE_PUBLICATION_BLOCKED",
  IMAGE_INVALID_TYPE: "IMAGE_INVALID_TYPE",
  IMAGE_TOO_LARGE: "IMAGE_TOO_LARGE",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  SAVE_FAILED: "SAVE_FAILED",
} as const;
