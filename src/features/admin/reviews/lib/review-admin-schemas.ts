import { z } from "zod";

import type {
  AdminReviewCustomerOption,
  AdminReviewListItem,
  AdminReviewListResult,
  AdminReviewProviderOption,
  AdminReviewStats,
  AdminReviewVisibilityFilter,
  ReviewStarLevel,
} from "../types";

export const ADMIN_REVIEWS_PAGE_SIZE = 20;
export const ADMIN_REVIEW_REASON_MIN = 5;
export const ADMIN_REVIEW_REASON_MAX = 500;

/**
 * Explicit allowlist of columns administrators are permitted to mutate on
 * `public.reviews`. Original review content (`rating`, `comment`, `customer_id`,
 * `provider_id`, `service_request_id`, `created_at`) is strictly immutable.
 */
export const ALLOWED_ADMIN_REVIEW_MODERATION_COLUMNS = [
  "is_visible",
  "moderated_by",
  "moderated_at",
  "moderation_reason",
] as const;

export const IMMUTABLE_ADMIN_REVIEW_CONTENT_COLUMNS = [
  "id",
  "customer_id",
  "provider_id",
  "service_request_id",
  "rating",
  "comment",
  "created_at",
] as const;

/**
 * Accepted confirmation words for permanent review deletion (English & Arabic).
 */
export const DELETE_REVIEW_CONFIRMATION_TOKENS = ["DELETE", "حذف"] as const;

export const ADMIN_REVIEWS_ERROR_CODES = {
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  REASON_REQUIRED: "REASON_REQUIRED",
  CONFIRMATION_REQUIRED: "CONFIRMATION_REQUIRED",
  NOT_FOUND: "NOT_FOUND",
  ALREADY_HIDDEN: "ALREADY_HIDDEN",
  ALREADY_VISIBLE: "ALREADY_VISIBLE",
  IMMUTABLE_CONTENT_FORBIDDEN: "IMMUTABLE_CONTENT_FORBIDDEN",
  MIGRATION_REQUIRED: "MIGRATION_REQUIRED",
  OPERATION_FAILED: "OPERATION_FAILED",
} as const;

export type AdminReviewErrorCode =
  (typeof ADMIN_REVIEWS_ERROR_CODES)[keyof typeof ADMIN_REVIEWS_ERROR_CODES];

export interface AdminReviewValidationMessages {
  invalidId: string;
  reasonRequired: string;
  reasonMinLength: string;
  reasonMaxLength: string;
  confirmationRequired: string;
  confirmationWordMismatch: string;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const adminReviewUuidSchema = z
  .string()
  .trim()
  .regex(UUID_REGEX, "Invalid UUID");

export const adminReviewVisibilityFilterSchema = z.enum([
  "all",
  "visible",
  "hidden",
]);

export const adminReviewListFilterSchema = z.object({
  search: z.string().trim().max(120).optional(),
  rating: z
    .union([z.number().int().min(1).max(5), z.null()])
    .optional()
    .default(null),
  visibility: adminReviewVisibilityFilterSchema.default("all"),
  providerId: z
    .string()
    .trim()
    .refine((v) => v === "" || UUID_REGEX.test(v), "Invalid provider ID")
    .optional(),
  customerId: z
    .string()
    .trim()
    .refine((v) => v === "" || UUID_REGEX.test(v), "Invalid customer ID")
    .optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(ADMIN_REVIEWS_PAGE_SIZE),
});

export function isValidDeleteConfirmationToken(value: string): boolean {
  const normalized = value.trim().toUpperCase();
  return (
    normalized === "DELETE" ||
    value.trim() === "حذف"
  );
}

export function createHideReviewSchema(messages: AdminReviewValidationMessages) {
  return z.object({
    reviewId: z.string().trim().regex(UUID_REGEX, messages.invalidId),
    reason: z
      .string()
      .trim()
      .min(1, messages.reasonRequired)
      .min(ADMIN_REVIEW_REASON_MIN, messages.reasonMinLength)
      .max(ADMIN_REVIEW_REASON_MAX, messages.reasonMaxLength),
  });
}

export function createUnhideReviewSchema(
  messages: AdminReviewValidationMessages,
) {
  return z.object({
    reviewId: z.string().trim().regex(UUID_REGEX, messages.invalidId),
    reason: z
      .string()
      .trim()
      .max(ADMIN_REVIEW_REASON_MAX, messages.reasonMaxLength)
      .optional()
      .transform((val) => (val && val.length > 0 ? val : undefined)),
  });
}

export function createDeleteReviewSchema(
  messages: AdminReviewValidationMessages,
) {
  return z.object({
    reviewId: z.string().trim().regex(UUID_REGEX, messages.invalidId),
    reason: z
      .string()
      .trim()
      .min(1, messages.reasonRequired)
      .min(ADMIN_REVIEW_REASON_MIN, messages.reasonMinLength)
      .max(ADMIN_REVIEW_REASON_MAX, messages.reasonMaxLength),
    confirmed: z.literal(true, {
      errorMap: () => ({ message: messages.confirmationRequired }),
    }),
    confirmationText: z
      .string()
      .trim()
      .refine((v) => isValidDeleteConfirmationToken(v), {
        message: messages.confirmationWordMismatch,
      }),
  });
}

/**
 * Pure policy check verifying that an administrative review mutation only
 * touches moderation columns and never alters original review content.
 */
export function validateAdminReviewModerationColumns(
  attemptedFields: readonly string[],
): { ok: true } | { ok: false; forbiddenFields: string[] } {
  const allowed = new Set<string>(ALLOWED_ADMIN_REVIEW_MODERATION_COLUMNS);
  const forbiddenFields = attemptedFields
    .map((f) => f.trim().toLowerCase())
    .filter((f) => f.length > 0 && !allowed.has(f));

  if (forbiddenFields.length > 0) {
    return { ok: false, forbiddenFields };
  }
  return { ok: true };
}

/**
 * Maps deterministic PostgreSQL RPC exception prefixes into safe application
 * error codes without ever exposing raw SQL details to the UI.
 */
export function parseAdminReviewRpcError(
  message: string | null | undefined,
): AdminReviewErrorCode {
  const raw = String(message ?? "").trim();

  if (raw.includes("cannot alter rating, comment, or ownership")) {
    return ADMIN_REVIEWS_ERROR_CODES.IMMUTABLE_CONTENT_FORBIDDEN;
  }
  if (raw.startsWith("FORBIDDEN:") || raw.includes("FORBIDDEN:")) {
    return ADMIN_REVIEWS_ERROR_CODES.FORBIDDEN;
  }
  if (raw.startsWith("REASON_REQUIRED:") || raw.includes("REASON_REQUIRED:")) {
    return ADMIN_REVIEWS_ERROR_CODES.REASON_REQUIRED;
  }
  if (raw.startsWith("NOT_FOUND:") || raw.includes("NOT_FOUND:")) {
    return ADMIN_REVIEWS_ERROR_CODES.NOT_FOUND;
  }
  if (raw.startsWith("ALREADY_HIDDEN:") || raw.includes("ALREADY_HIDDEN:")) {
    return ADMIN_REVIEWS_ERROR_CODES.ALREADY_HIDDEN;
  }
  if (raw.startsWith("ALREADY_VISIBLE:") || raw.includes("ALREADY_VISIBLE:")) {
    return ADMIN_REVIEWS_ERROR_CODES.ALREADY_VISIBLE;
  }
  if (
    raw.startsWith("VALIDATION_ERROR:") ||
    raw.includes("VALIDATION_ERROR:")
  ) {
    return ADMIN_REVIEWS_ERROR_CODES.VALIDATION_ERROR;
  }
  return ADMIN_REVIEWS_ERROR_CODES.OPERATION_FAILED;
}

export function normalizeVisibilityFilter(
  raw?: string | null,
): AdminReviewVisibilityFilter {
  if (raw === "visible" || raw === "hidden") return raw;
  return "all";
}

export function normalizeRatingFilter(raw?: string | number | null): number | null {
  if (raw === null || raw === undefined || raw === "" || raw === "all") {
    return null;
  }
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 1 && n <= 5) {
    return n;
  }
  return null;
}

export interface StarDistributionBar {
  star: ReviewStarLevel;
  count: number;
  percentage: number;
}

/**
 * Computes ordered 5 -> 1 star distribution rows with safe rounded percentages.
 */
export function buildStarDistributionBars(
  stats: Pick<AdminReviewStats, "total" | "ratingDistribution">,
): StarDistributionBar[] {
  const stars: readonly ReviewStarLevel[] = [5, 4, 3, 2, 1];
  const denominator = stats.total > 0 ? stats.total : 0;

  return stars.map((star) => {
    const count = Math.max(0, stats.ratingDistribution[star] ?? 0);
    const percentage =
      denominator > 0 ? Math.round((count / denominator) * 100) : 0;
    return { star, count, percentage };
  });
}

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
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function parseVerificationStatus(
  value: unknown,
): "unverified" | "pending" | "verified" | "rejected" {
  if (
    value === "pending" ||
    value === "verified" ||
    value === "rejected" ||
    value === "unverified"
  ) {
    return value;
  }
  return "unverified";
}

function mapReviewItem(raw: unknown): AdminReviewListItem | null {
  const rec = asRecord(raw);
  if (!rec) return null;

  const id = asString(rec.id);
  if (!id) return null;

  const customerRec = asRecord(rec.customer);
  const providerRec = asRecord(rec.provider);
  const serviceRec = asRecord(rec.service);

  const rating = Math.min(5, Math.max(1, Math.round(asNumber(rec.rating, 1))));

  return {
    id,
    rating,
    comment: asString(rec.comment),
    isVisible: rec.is_visible !== false,
    serviceRequestId: asNullableString(rec.service_request_id),
    moderatedBy: asNullableString(rec.moderated_by),
    moderatedByName: asNullableString(rec.moderated_by_name),
    moderatedAt: asNullableString(rec.moderated_at),
    moderationReason: asNullableString(rec.moderation_reason),
    createdAt: asString(rec.created_at),
    updatedAt: asString(rec.updated_at),
    customer: {
      id: asString(customerRec?.id),
      fullName: asString(customerRec?.full_name, "—"),
      email: asNullableString(customerRec?.email),
      avatarUrl: asNullableString(customerRec?.avatar_url),
      accountStatus:
        customerRec?.account_status === "suspended" ? "suspended" : "active",
    },
    provider: {
      id: asString(providerRec?.id),
      userId: asString(providerRec?.user_id),
      displayName: asString(providerRec?.display_name, "—"),
      slug: asString(providerRec?.slug),
      avatarUrl: asNullableString(providerRec?.avatar_url),
      verificationStatus: parseVerificationStatus(
        providerRec?.verification_status,
      ),
      averageRating: asNumber(providerRec?.average_rating, 0),
      visibleReviewsCount: asNumber(providerRec?.visible_reviews_count, 0),
    },
    service: serviceRec
      ? {
          id: asString(serviceRec.id),
          slug: asString(serviceRec.slug),
          titleAr: asString(serviceRec.title_ar),
          titleEn: asNullableString(serviceRec.title_en),
        }
      : null,
  };
}

export function mapAdminReviewListRpcPayload(
  payload: unknown,
  page: number,
  pageSize: number,
): AdminReviewListResult | null {
  const root = asRecord(payload);
  if (!root || !Array.isArray(root.items)) {
    return null;
  }

  const items: AdminReviewListItem[] = [];
  for (const rawItem of root.items) {
    const mapped = mapReviewItem(rawItem);
    if (mapped) items.push(mapped);
  }

  const totalCount = Math.max(0, asNumber(root.total_count, items.length));
  const safePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));

  const statsRec = asRecord(root.stats);
  const distRec = asRecord(statsRec?.rating_distribution);
  const stats: AdminReviewStats = {
    total: Math.max(0, asNumber(statsRec?.total, totalCount)),
    visible: Math.max(0, asNumber(statsRec?.visible, 0)),
    hidden: Math.max(0, asNumber(statsRec?.hidden, 0)),
    averageVisibleRating: Math.max(
      0,
      asNumber(statsRec?.average_visible_rating, 0),
    ),
    ratingDistribution: {
      1: Math.max(0, asNumber(distRec?.["1"], 0)),
      2: Math.max(0, asNumber(distRec?.["2"], 0)),
      3: Math.max(0, asNumber(distRec?.["3"], 0)),
      4: Math.max(0, asNumber(distRec?.["4"], 0)),
      5: Math.max(0, asNumber(distRec?.["5"], 0)),
    },
  };

  const optionsRec = asRecord(root.filter_options);
  const providers: AdminReviewProviderOption[] = Array.isArray(
    optionsRec?.providers,
  )
    ? optionsRec.providers
        .map((entry) => {
          const rec = asRecord(entry);
          if (!rec) return null;
          const id = asString(rec.id);
          if (!id) return null;
          return { id, displayName: asString(rec.display_name, "—") };
        })
        .filter((x): x is AdminReviewProviderOption => x !== null)
    : [];

  const customers: AdminReviewCustomerOption[] = Array.isArray(
    optionsRec?.customers,
  )
    ? optionsRec.customers
        .map((entry) => {
          const rec = asRecord(entry);
          if (!rec) return null;
          const id = asString(rec.id);
          if (!id) return null;
          return {
            id,
            fullName: asString(rec.full_name, "—"),
            email: asNullableString(rec.email),
          };
        })
        .filter((x): x is AdminReviewCustomerOption => x !== null)
    : [];

  return {
    items,
    totalCount,
    page: Math.max(1, page),
    pageSize: safePageSize,
    totalPages,
    stats,
    filterOptions: {
      providers,
      customers,
    },
  };
}
