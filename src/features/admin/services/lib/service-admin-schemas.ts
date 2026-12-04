import { z } from "zod";

import type {
  ProviderDeliveryPreference,
  ProviderVerificationStatus,
  ServicePricingModel,
  ServicePublicationStatus,
} from "@/types";
import type {
  AdminServiceAuditEntry,
  AdminServiceCategoryFilterOption,
  AdminServiceDetail,
  AdminServiceListItem,
  AdminServiceListResult,
  AdminServiceProviderFilterOption,
  AdminServiceProviderSummary,
  AdminServiceReactivationBlockReason,
  AdminServiceSubcategoryFilterOption,
} from "../types";

export const ADMIN_SERVICES_DEFAULT_PAGE_SIZE = 20;
export const ADMIN_SERVICES_MAX_PAGE_SIZE = 100;
export const MIN_ADMIN_SERVICE_REASON_LENGTH = 5;
export const MAX_ADMIN_SERVICE_REASON_LENGTH = 500;

export const ADMIN_SERVICES_ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  REASON_REQUIRED: "REASON_REQUIRED",
  CONFIRMATION_REQUIRED: "CONFIRMATION_REQUIRED",
  NOT_FOUND: "NOT_FOUND",
  NO_STATUS_CHANGE: "NO_STATUS_CHANGE",
  NO_CATEGORY_CHANGE: "NO_CATEGORY_CHANGE",
  PROVIDER_ACCOUNT_SUSPENDED: "PROVIDER_ACCOUNT_SUSPENDED",
  PROVIDER_UNPUBLISHED: "PROVIDER_UNPUBLISHED",
  PROVIDER_IDENTITY_UNAPPROVED: "PROVIDER_IDENTITY_UNAPPROVED",
  PROVIDER_PUBLICATION_RESTRICTED: "PROVIDER_PUBLICATION_RESTRICTED",
  PROVIDER_REQUIREMENTS_INCOMPLETE: "PROVIDER_REQUIREMENTS_INCOMPLETE",
  CATEGORY_INACTIVE: "CATEGORY_INACTIVE",
  SUBCATEGORY_INACTIVE: "SUBCATEGORY_INACTIVE",
  INVALID_CATEGORY: "INVALID_CATEGORY",
  INVALID_SUBCATEGORY: "INVALID_SUBCATEGORY",
  SERVICE_HAS_ACTIVE_REQUESTS: "SERVICE_HAS_ACTIVE_REQUESTS",
  SERVICE_HAS_HISTORICAL_REQUESTS: "SERVICE_HAS_HISTORICAL_REQUESTS",
  MIGRATION_REQUIRED: "MIGRATION_REQUIRED",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  QUERY_FAILED: "QUERY_FAILED",
  ACTION_FAILED: "ACTION_FAILED",
} as const;

export type AdminServiceErrorCode =
  (typeof ADMIN_SERVICES_ERROR_CODES)[keyof typeof ADMIN_SERVICES_ERROR_CODES];

export const adminServiceUuidSchema = z.string().trim().uuid();

const optionalUuidFilterSchema = z.preprocess(
  (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
  z.string().trim().uuid().optional(),
);

export const adminServiceListFilterSchema = z.object({
  search: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  status: z
    .enum(["all", "published", "draft", "inactive"])
    .optional()
    .default("all"),
  categoryId: optionalUuidFilterSchema,
  subcategoryId: optionalUuidFilterSchema,
  pricingModel: z
    .enum(["all", "fixed", "starting_at", "hourly", "custom_quote"])
    .optional()
    .default("all"),
  city: z
    .string()
    .trim()
    .max(80)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  providerId: optionalUuidFilterSchema,
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(ADMIN_SERVICES_MAX_PAGE_SIZE)
    .optional()
    .default(ADMIN_SERVICES_DEFAULT_PAGE_SIZE),
});

export interface ServiceAdminValidationMessages {
  invalidId: string;
  reasonRequired: string;
  reasonMinLength: string;
  reasonMaxLength: string;
  categoryRequired: string;
  invalidSubcategory: string;
  confirmationRequired: string;
}

export function createDeactivateServiceSchema(
  messages: ServiceAdminValidationMessages,
) {
  return z.object({
    serviceId: z.string().trim().uuid(messages.invalidId),
    reason: z
      .string()
      .trim()
      .min(1, messages.reasonRequired)
      .min(MIN_ADMIN_SERVICE_REASON_LENGTH, messages.reasonMinLength)
      .max(MAX_ADMIN_SERVICE_REASON_LENGTH, messages.reasonMaxLength),
  });
}

export function createReactivateServiceSchema(
  messages: ServiceAdminValidationMessages,
) {
  return z.object({
    serviceId: z.string().trim().uuid(messages.invalidId),
    reason: z
      .string()
      .trim()
      .max(MAX_ADMIN_SERVICE_REASON_LENGTH, messages.reasonMaxLength)
      .optional()
      .transform((val) => (val && val.length > 0 ? val : undefined)),
  });
}

export function createRecategorizeServiceSchema(
  messages: ServiceAdminValidationMessages,
) {
  return z.object({
    serviceId: z.string().trim().uuid(messages.invalidId),
    categoryId: z.string().trim().uuid(messages.categoryRequired),
    subcategoryId: z
      .union([z.string().trim().uuid(messages.invalidSubcategory), z.literal(""), z.null()])
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
    reason: z
      .string()
      .trim()
      .max(MAX_ADMIN_SERVICE_REASON_LENGTH, messages.reasonMaxLength)
      .optional()
      .transform((val) => (val && val.length > 0 ? val : undefined)),
  });
}

export function createDeleteServiceSchema(
  messages: ServiceAdminValidationMessages,
) {
  return z.object({
    serviceId: z.string().trim().uuid(messages.invalidId),
    reason: z
      .string()
      .trim()
      .min(1, messages.reasonRequired)
      .min(MIN_ADMIN_SERVICE_REASON_LENGTH, messages.reasonMinLength)
      .max(MAX_ADMIN_SERVICE_REASON_LENGTH, messages.reasonMaxLength),
    confirmed: z.literal(true, {
      errorMap: () => ({ message: messages.confirmationRequired }),
    }),
  });
}

/**
 * Pure business-policy evaluator determining whether an inactive or draft
 * service is eligible to be republished by an administrator.
 */
export function evaluateServiceReactivationEligibility(input: {
  status: ServicePublicationStatus;
  providerAccountStatus: string;
  providerProfileIsActive: boolean;
  providerIsPublished: boolean;
  providerIdentityStatus?: string;
  providerPublicationRestricted?: boolean;
  providerCanPublishService?: boolean;
  categoryIsActive: boolean;
  hasSubcategory: boolean;
  subcategoryIsActive: boolean | null;
}): {
  canReactivate: boolean;
  blockReason: AdminServiceReactivationBlockReason | null;
} {
  if (input.status === "published") {
    return { canReactivate: false, blockReason: "already_published" };
  }
  if (!input.providerProfileIsActive || input.providerAccountStatus !== "active") {
    return { canReactivate: false, blockReason: "provider_suspended" };
  }
  if (!input.providerIsPublished) {
    return { canReactivate: false, blockReason: "provider_unpublished" };
  }
  if (
    input.providerIdentityStatus !== undefined &&
    input.providerIdentityStatus !== "approved"
  ) {
    return { canReactivate: false, blockReason: "provider_identity_unapproved" };
  }
  if (input.providerPublicationRestricted === true) {
    return {
      canReactivate: false,
      blockReason: "provider_publication_restricted",
    };
  }
  if (input.providerCanPublishService === false) {
    return {
      canReactivate: false,
      blockReason: "provider_requirements_incomplete",
    };
  }
  if (!input.categoryIsActive) {
    return { canReactivate: false, blockReason: "category_inactive" };
  }
  if (input.hasSubcategory && !input.subcategoryIsActive) {
    return { canReactivate: false, blockReason: "subcategory_inactive" };
  }
  return { canReactivate: true, blockReason: null };
}

/**
 * Pure business-policy evaluator determining whether a service may be safely
 * deleted without breaking active requests or `fk_service_requests_service`.
 */
export function evaluateServiceDeletionEligibility(input: {
  activeRequestsCount: number;
  totalRequestsCount: number;
}): {
  canDelete: boolean;
  reason: "active_requests" | "historical_requests" | null;
} {
  if (input.activeRequestsCount > 0) {
    return { canDelete: false, reason: "active_requests" };
  }
  if (input.totalRequestsCount > 0) {
    return { canDelete: false, reason: "historical_requests" };
  }
  return { canDelete: true, reason: null };
}

export interface ParsedAdminServiceRpcError {
  code: AdminServiceErrorCode;
  count?: number;
}

/**
 * Maps deterministic PostgreSQL RPC error prefixes cleanly into typed domain
 * error codes without ever leaking raw SQL or internal identifiers.
 */
export function parseAdminServiceRpcError(
  rawMessage: string | null | undefined,
): ParsedAdminServiceRpcError {
  const msg = String(rawMessage ?? "");

  const activeMatch = msg.match(/SERVICE_HAS_ACTIVE_REQUESTS:(\d+)/);
  if (activeMatch) {
    return {
      code: ADMIN_SERVICES_ERROR_CODES.SERVICE_HAS_ACTIVE_REQUESTS,
      count: Number.parseInt(activeMatch[1] ?? "0", 10),
    };
  }

  const historicalMatch = msg.match(/SERVICE_HAS_HISTORICAL_REQUESTS:(\d+)/);
  if (historicalMatch) {
    return {
      code: ADMIN_SERVICES_ERROR_CODES.SERVICE_HAS_HISTORICAL_REQUESTS,
      count: Number.parseInt(historicalMatch[1] ?? "0", 10),
    };
  }

  if (msg.includes("FORBIDDEN:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.FORBIDDEN };
  }
  if (msg.includes("NOT_FOUND:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.NOT_FOUND };
  }
  if (msg.includes("REASON_REQUIRED:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.REASON_REQUIRED };
  }
  if (msg.includes("NO_STATUS_CHANGE:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.NO_STATUS_CHANGE };
  }
  if (msg.includes("NO_CATEGORY_CHANGE:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.NO_CATEGORY_CHANGE };
  }
  if (msg.includes("PROVIDER_ACCOUNT_SUSPENDED:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.PROVIDER_ACCOUNT_SUSPENDED };
  }
  if (msg.includes("PROVIDER_UNPUBLISHED:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.PROVIDER_UNPUBLISHED };
  }
  if (msg.includes("PROVIDER_IDENTITY_UNAPPROVED:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.PROVIDER_IDENTITY_UNAPPROVED };
  }
  if (msg.includes("PROVIDER_PUBLICATION_RESTRICTED:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.PROVIDER_PUBLICATION_RESTRICTED };
  }
  if (
    msg.includes("PROVIDER_REQUIREMENTS_INCOMPLETE:") ||
    msg.includes("PROVIDER_NOT_ELIGIBLE_PUBLISH:")
  ) {
    return {
      code: ADMIN_SERVICES_ERROR_CODES.PROVIDER_REQUIREMENTS_INCOMPLETE,
    };
  }
  if (msg.includes("CATEGORY_INACTIVE:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.CATEGORY_INACTIVE };
  }
  if (msg.includes("SUBCATEGORY_INACTIVE:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.SUBCATEGORY_INACTIVE };
  }
  if (msg.includes("INVALID_CATEGORY:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.INVALID_CATEGORY };
  }
  if (msg.includes("INVALID_SUBCATEGORY:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.INVALID_SUBCATEGORY };
  }
  if (msg.includes("VALIDATION_ERROR:")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.VALIDATION_ERROR };
  }
  if (msg.includes("fk_service_requests_service")) {
    return { code: ADMIN_SERVICES_ERROR_CODES.SERVICE_HAS_HISTORICAL_REQUESTS };
  }

  return { code: ADMIN_SERVICES_ERROR_CODES.ACTION_FAILED };
}

// ============================================================================
// Safe RPC Payload Mappers
// ============================================================================

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function parseServiceStatus(value: unknown): ServicePublicationStatus {
  if (value === "published" || value === "draft" || value === "inactive") {
    return value;
  }
  return "draft";
}

function parsePricingModel(value: unknown): ServicePricingModel {
  if (
    value === "fixed" ||
    value === "starting_at" ||
    value === "hourly" ||
    value === "custom_quote"
  ) {
    return value;
  }
  return "fixed";
}

function parseDeliveryType(value: unknown): ProviderDeliveryPreference {
  if (value === "in_person" || value === "remote" || value === "both") {
    return value;
  }
  return "both";
}

function parseVerificationStatus(value: unknown): ProviderVerificationStatus {
  if (
    value === "unverified" ||
    value === "pending" ||
    value === "verified" ||
    value === "rejected"
  ) {
    return value;
  }
  return "unverified";
}

function parseReactivationBlockReason(
  value: unknown,
): AdminServiceReactivationBlockReason | null {
  if (
    value === "already_published" ||
    value === "provider_suspended" ||
    value === "provider_unpublished" ||
    value === "provider_identity_unapproved" ||
    value === "provider_publication_restricted" ||
    value === "provider_requirements_incomplete" ||
    value === "category_inactive" ||
    value === "subcategory_inactive"
  ) {
    return value;
  }
  return null;
}

function mapProviderSummary(raw: unknown): AdminServiceProviderSummary {
  const rec = asRecord(raw);
  return {
    id: asString(rec?.id),
    userId: asString(rec?.user_id),
    displayName: asString(rec?.display_name),
    slug: asString(rec?.slug),
    avatarUrl: asNullableString(rec?.avatar_url),
    verificationStatus: parseVerificationStatus(rec?.verification_status),
    isPublished: asBoolean(rec?.is_published, false),
    accountStatus: rec?.account_status === "suspended" ? "suspended" : "active",
    profileIsActive: asBoolean(rec?.profile_is_active, true),
    averageRating: asNumber(rec?.average_rating, 0),
    totalReviews: asNumber(rec?.total_reviews, 0),
  };
}

function mapServiceListItem(raw: unknown): AdminServiceListItem | null {
  const rec = asRecord(raw);
  if (!rec || typeof rec.id !== "string") return null;

  const categoryRec = asRecord(rec.category);
  const subcategoryRec = asRecord(rec.subcategory);

  return {
    id: rec.id,
    slug: asString(rec.slug),
    titleAr: asString(rec.title_ar),
    titleEn: asNullableString(rec.title_en),
    descriptionAr: asString(rec.description_ar),
    descriptionEn: asNullableString(rec.description_en),
    coverImageUrl: asNullableString(rec.cover_image_url),
    pricingModel: parsePricingModel(rec.pricing_model),
    priceAmount: asNullableNumber(rec.price_amount),
    currencyCode: asString(rec.currency_code, "YER"),
    pricingUnit: asNullableString(rec.pricing_unit),
    deliveryType: parseDeliveryType(rec.delivery_type),
    city: asNullableString(rec.city),
    area: asNullableString(rec.area),
    status: parseServiceStatus(rec.status),
    isActive: asBoolean(rec.is_active, false),
    createdAt: asString(rec.created_at),
    updatedAt: asString(rec.updated_at),
    provider: mapProviderSummary(rec.provider),
    category: {
      id: asString(categoryRec?.id),
      nameAr: asString(categoryRec?.name_ar),
      nameEn: asString(categoryRec?.name_en),
      isActive: asBoolean(categoryRec?.is_active, true),
    },
    subcategory: subcategoryRec?.id
      ? {
          id: asString(subcategoryRec.id),
          nameAr: asString(subcategoryRec.name_ar),
          nameEn: asString(subcategoryRec.name_en),
          isActive: asBoolean(subcategoryRec.is_active, true),
        }
      : null,
    requestsCount: asNumber(rec.requests_count, 0),
    activeRequestsCount: asNumber(rec.active_requests_count, 0),
    completedRequestsCount: asNumber(rec.completed_requests_count, 0),
    canDelete: asBoolean(rec.can_delete, false),
    canReactivate: asBoolean(rec.can_reactivate, false),
    reactivationBlockReason: parseReactivationBlockReason(
      rec.reactivation_block_reason,
    ),
  };
}

export function parseAdminServiceListRpcPayload(
  payload: unknown,
  page: number,
  pageSize: number,
): AdminServiceListResult | null {
  const root = asRecord(payload);
  if (!root || !Array.isArray(root.items)) return null;

  const items = root.items
    .map(mapServiceListItem)
    .filter((item): item is AdminServiceListItem => item !== null);

  const totalCount = Math.max(0, asNumber(root.total_count, items.length));
  const safePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));

  const summaryRec = asRecord(root.summary);
  const optionsRec = asRecord(root.filter_options);

  const categories: AdminServiceCategoryFilterOption[] = Array.isArray(
    optionsRec?.categories,
  )
    ? optionsRec.categories
        .map(asRecord)
        .filter((r): r is Record<string, unknown> => r !== null && typeof r.id === "string")
        .map((r) => ({
          id: asString(r.id),
          nameAr: asString(r.name_ar),
          nameEn: asString(r.name_en),
          isActive: asBoolean(r.is_active, true),
        }))
    : [];

  const subcategories: AdminServiceSubcategoryFilterOption[] = Array.isArray(
    optionsRec?.subcategories,
  )
    ? optionsRec.subcategories
        .map(asRecord)
        .filter((r): r is Record<string, unknown> => r !== null && typeof r.id === "string")
        .map((r) => ({
          id: asString(r.id),
          categoryId: asString(r.category_id),
          nameAr: asString(r.name_ar),
          nameEn: asString(r.name_en),
          isActive: asBoolean(r.is_active, true),
        }))
    : [];

  const cities: string[] = Array.isArray(optionsRec?.cities)
    ? optionsRec.cities
        .filter((c): c is string => typeof c === "string" && c.trim().length > 0)
        .map((c) => c.trim())
    : [];

  const providers: AdminServiceProviderFilterOption[] = Array.isArray(
    optionsRec?.providers,
  )
    ? optionsRec.providers
        .map(asRecord)
        .filter((r): r is Record<string, unknown> => r !== null && typeof r.id === "string")
        .map((r) => ({
          id: asString(r.id),
          displayName: asString(r.display_name),
          isPublished: asBoolean(r.is_published, false),
          verificationStatus: parseVerificationStatus(r.verification_status),
        }))
    : [];

  return {
    items,
    totalCount,
    page,
    pageSize: safePageSize,
    totalPages,
    summary: {
      total: asNumber(summaryRec?.total, totalCount),
      published: asNumber(summaryRec?.published, 0),
      draft: asNumber(summaryRec?.draft, 0),
      inactive: asNumber(summaryRec?.inactive, 0),
      withActiveRequests: asNumber(summaryRec?.with_active_requests, 0),
    },
    filterOptions: {
      categories,
      subcategories,
      cities,
      providers,
    },
  };
}

export function parseAdminServiceDetailRpcPayload(
  payload: unknown,
): AdminServiceDetail | null {
  const rec = asRecord(payload);
  if (!rec || typeof rec.id !== "string") return null;

  const categoryRec = asRecord(rec.category);
  const subcategoryRec = asRecord(rec.subcategory);
  const reqRec = asRecord(rec.requests);
  const ratingsRec = asRecord(rec.ratings);

  const auditLogs: AdminServiceAuditEntry[] = Array.isArray(rec.audit_logs)
    ? rec.audit_logs
        .map(asRecord)
        .filter((r): r is Record<string, unknown> => r !== null && typeof r.id === "string")
        .map((r) => ({
          id: asString(r.id),
          actionType: asString(r.action_type),
          reason: asNullableString(r.reason),
          previousData: asRecord(r.previous_data),
          newData: asRecord(r.new_data),
          adminId: asString(r.admin_id),
          adminName: asString(r.admin_name, "Admin"),
          createdAt: asString(r.created_at),
        }))
    : [];

  return {
    id: rec.id,
    slug: asString(rec.slug),
    titleAr: asString(rec.title_ar),
    titleEn: asNullableString(rec.title_en),
    descriptionAr: asString(rec.description_ar),
    descriptionEn: asNullableString(rec.description_en),
    coverImageUrl: asNullableString(rec.cover_image_url),
    pricingModel: parsePricingModel(rec.pricing_model),
    priceAmount: asNullableNumber(rec.price_amount),
    currencyCode: asString(rec.currency_code, "YER"),
    pricingUnit: asNullableString(rec.pricing_unit),
    deliveryType: parseDeliveryType(rec.delivery_type),
    city: asNullableString(rec.city),
    area: asNullableString(rec.area),
    status: parseServiceStatus(rec.status),
    isActive: asBoolean(rec.is_active, false),
    createdAt: asString(rec.created_at),
    updatedAt: asString(rec.updated_at),
    provider: mapProviderSummary(rec.provider),
    category: {
      id: asString(categoryRec?.id),
      nameAr: asString(categoryRec?.name_ar),
      nameEn: asString(categoryRec?.name_en),
      isActive: asBoolean(categoryRec?.is_active, true),
    },
    subcategory: subcategoryRec?.id
      ? {
          id: asString(subcategoryRec.id),
          nameAr: asString(subcategoryRec.name_ar),
          nameEn: asString(subcategoryRec.name_en),
          isActive: asBoolean(subcategoryRec.is_active, true),
        }
      : null,
    requests: {
      total: asNumber(reqRec?.total, 0),
      active: asNumber(reqRec?.active, 0),
      pending: asNumber(reqRec?.pending, 0),
      accepted: asNumber(reqRec?.accepted, 0),
      inProgress: asNumber(reqRec?.in_progress, 0),
      completed: asNumber(reqRec?.completed, 0),
      cancelled: asNumber(reqRec?.cancelled, 0),
      declined: asNumber(reqRec?.declined, 0),
    },
    ratings: {
      serviceAverageRating: asNumber(ratingsRec?.service_average_rating, 0),
      serviceReviewsCount: asNumber(ratingsRec?.service_reviews_count, 0),
      providerAverageRating: asNumber(ratingsRec?.provider_average_rating, 0),
      providerTotalReviews: asNumber(ratingsRec?.provider_total_reviews, 0),
    },
    canDelete: asBoolean(rec.can_delete, false),
    canReactivate: asBoolean(rec.can_reactivate, false),
    reactivationBlockReason: parseReactivationBlockReason(
      rec.reactivation_block_reason,
    ),
    canReadAudit: asBoolean(rec.can_read_audit, false),
    auditLogs,
  };
}
