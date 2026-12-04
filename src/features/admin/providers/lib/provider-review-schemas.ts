import { z } from "zod";

import { parseProviderReadinessRpcPayload } from "@/features/providers/readiness";
import type {
  Locale,
  ProviderDeliveryPreference,
  ProviderVerificationStatus,
  QualificationType,
  QualificationVerificationStatus,
  UserAccountStatus,
} from "@/types";
import type {
  AdminPendingQualificationQueueItem,
  AdminPendingQualificationsResult,
  AdminProviderAuditEntry,
  AdminProviderCategoryFilterOption,
  AdminProviderDetail,
  AdminProviderErrorCode,
  AdminProviderListItem,
  AdminProviderListResult,
  AdminProviderQualificationDetail,
  AdminProviderSummaryStats,
} from "../types";

export const ADMIN_PROVIDERS_DEFAULT_PAGE_SIZE = 20;
export const ADMIN_PROVIDERS_MAX_PAGE_SIZE = 50;
export const MIN_REJECTION_REASON_LENGTH = 5;
export const MIN_RESTRICTION_REASON_LENGTH = 10;
export const MAX_REJECTION_REASON_LENGTH = 1000;
export const MAX_VERIFICATION_NOTES_LENGTH = 2000;

export const ADMIN_PROVIDERS_ERROR_CODES: Record<
  AdminProviderErrorCode,
  AdminProviderErrorCode
> = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  NOT_FOUND: "NOT_FOUND",
  REJECTION_REASON_REQUIRED: "REJECTION_REASON_REQUIRED",
  REASON_REQUIRED: "REASON_REQUIRED",
  NO_STATUS_CHANGE: "NO_STATUS_CHANGE",
  INVALID_STATE_TRANSITION: "INVALID_STATE_TRANSITION",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  SERVER_ERROR: "SERVER_ERROR",
} as const;

export const adminProviderUuidSchema = z.string().trim().uuid();

export const adminProviderListFilterSchema = z.object({
  search: z.string().trim().max(120).optional().default(""),
  verificationStatus: z
    .enum(["all", "pending", "unverified", "verified", "rejected"])
    .optional()
    .default("all"),
  publicationStatus: z
    .enum(["all", "published", "draft"])
    .optional()
    .default("all"),
  availability: z
    .enum(["all", "available", "unavailable"])
    .optional()
    .default("all"),
  categoryId: z
    .string()
    .trim()
    .optional()
    .transform((val) => (!val || val === "all" ? "" : val))
    .refine(
      (val) => val === "" || adminProviderUuidSchema.safeParse(val).success,
      { message: "Invalid category identifier." },
    )
    .default(""),
  city: z
    .string()
    .trim()
    .max(80)
    .optional()
    .transform((val) => (!val || val === "all" ? "" : val))
    .default(""),
  queueOnly: z.boolean().optional().default(false),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(5)
    .max(ADMIN_PROVIDERS_MAX_PAGE_SIZE)
    .optional()
    .default(ADMIN_PROVIDERS_DEFAULT_PAGE_SIZE),
});

export interface ProviderReviewValidationMessages {
  invalidId: string;
  invalidDecision: string;
  rejectionReasonRequired: string;
  rejectionReasonMinLength: string;
  rejectionReasonMaxLength: string;
  notesMaxLength: string;
  unpublishReasonRequired: string;
}

const DEFAULT_VALIDATION_MESSAGES: ProviderReviewValidationMessages = {
  invalidId: "Invalid identifier.",
  invalidDecision: "Invalid review decision.",
  rejectionReasonRequired: "A rejection or revocation reason is required.",
  rejectionReasonMinLength: `Reason must be at least ${MIN_REJECTION_REASON_LENGTH} characters.`,
  rejectionReasonMaxLength: `Reason cannot exceed ${MAX_REJECTION_REASON_LENGTH} characters.`,
  notesMaxLength: `Verification notes cannot exceed ${MAX_VERIFICATION_NOTES_LENGTH} characters.`,
  unpublishReasonRequired:
    "Please provide a clear reason (at least 5 characters) when hiding a provider profile.",
};

function resolveMessages(
  messages?: Partial<ProviderReviewValidationMessages>,
): ProviderReviewValidationMessages {
  return { ...DEFAULT_VALIDATION_MESSAGES, ...messages };
}

export function createReviewProviderVerificationSchema(
  messages?: Partial<ProviderReviewValidationMessages>,
) {
  const msg = resolveMessages(messages);
  return z
    .object({
      providerId: z.string().trim().uuid({ message: msg.invalidId }),
      decision: z.enum(["approve", "reject", "revoke"], {
        errorMap: () => ({ message: msg.invalidDecision }),
      }),
      rejectionReason: z
        .string()
        .trim()
        .max(MAX_REJECTION_REASON_LENGTH, {
          message: msg.rejectionReasonMaxLength,
        })
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null)),
      verificationNotes: z
        .string()
        .trim()
        .max(MAX_VERIFICATION_NOTES_LENGTH, { message: msg.notesMaxLength })
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null)),
    })
    .superRefine((data, ctx) => {
      if (data.decision === "reject" || data.decision === "revoke") {
        if (!data.rejectionReason) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["rejectionReason"],
            message: msg.rejectionReasonRequired,
          });
        } else if (data.rejectionReason.length < MIN_REJECTION_REASON_LENGTH) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["rejectionReason"],
            message: msg.rejectionReasonMinLength,
          });
        }
      }
    });
}

export function createReviewQualificationSchema(
  messages?: Partial<ProviderReviewValidationMessages>,
) {
  const msg = resolveMessages(messages);
  return z
    .object({
      qualificationId: z.string().trim().uuid({ message: msg.invalidId }),
      decision: z.enum(["approve", "reject"], {
        errorMap: () => ({ message: msg.invalidDecision }),
      }),
      rejectionReason: z
        .string()
        .trim()
        .max(MAX_REJECTION_REASON_LENGTH, {
          message: msg.rejectionReasonMaxLength,
        })
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null)),
    })
    .superRefine((data, ctx) => {
      if (data.decision === "reject") {
        if (!data.rejectionReason) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["rejectionReason"],
            message: msg.rejectionReasonRequired,
          });
        } else if (data.rejectionReason.length < MIN_REJECTION_REASON_LENGTH) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["rejectionReason"],
            message: msg.rejectionReasonMinLength,
          });
        }
      }
    });
}

export function createSetProviderPublicationSchema(
  messages?: Partial<ProviderReviewValidationMessages>,
) {
  const msg = resolveMessages(messages);
  return z
    .object({
      providerId: z.string().trim().uuid({ message: msg.invalidId }),
      isPublished: z.boolean(),
      reason: z
        .string()
        .trim()
        .max(MAX_REJECTION_REASON_LENGTH, {
          message: msg.rejectionReasonMaxLength,
        })
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null)),
    })
    .superRefine((data, ctx) => {
      if (!data.isPublished) {
        if (!data.reason || data.reason.length < MIN_REJECTION_REASON_LENGTH) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["reason"],
            message: msg.unpublishReasonRequired,
          });
        }
      }
    });
}

export function createSetProviderServiceRestrictionSchema(
  messages?: Partial<ProviderReviewValidationMessages>,
) {
  const msg = resolveMessages(messages);
  return z.object({
    providerId: z.string().trim().uuid({ message: msg.invalidId }),
    restrictCreation: z.boolean(),
    restrictPublication: z.boolean(),
    reason: z
      .string()
      .trim()
      .min(MIN_RESTRICTION_REASON_LENGTH, {
        message: msg.unpublishReasonRequired,
      })
      .max(MAX_REJECTION_REASON_LENGTH, {
        message: msg.rejectionReasonMaxLength,
      }),
  });
}

/**
 * Verifies that a private qualification storage path belongs exclusively to
 * the owning provider user's folder (`<ownerUserId>/<filename>`) and contains
 * no path traversal sequences.
 */
export function isQualificationDocumentPathOwnedByUser(
  storagePath: string | null | undefined,
  ownerUserId: string | null | undefined,
): boolean {
  if (!storagePath || !ownerUserId) return false;
  const trimmedPath = storagePath.trim();
  const trimmedOwner = ownerUserId.trim();
  if (!trimmedPath || !trimmedOwner) return false;
  if (
    trimmedPath.includes("..") ||
    trimmedPath.includes("\\") ||
    trimmedPath.startsWith("/")
  ) {
    return false;
  }
  const segments = trimmedPath.split("/");
  return segments.length === 2 && segments[0] === trimmedOwner && Boolean(segments[1]);
}

/**
 * Computes deterministic temporary expiration metadata for short-lived Signed URLs.
 */
export function computeSignedUrlExpiry(
  ttlSeconds: number,
  nowMs: number = Date.now(),
): { expiresInSeconds: number; expiresAt: string } {
  const safeTtl =
    Number.isFinite(ttlSeconds) && ttlSeconds > 0 ? Math.floor(ttlSeconds) : 300;
  return {
    expiresInSeconds: safeTtl,
    expiresAt: new Date(nowMs + safeTtl * 1000).toISOString(),
  };
}

/**
 * Safely maps deterministic PostgreSQL RPC prefixes into typed error codes
 * without leaking internal SQL details.
 */
export function parseAdminProviderRpcError(
  message?: string | null,
  dbCode?: string | null,
): AdminProviderErrorCode {
  const msg = (message ?? "").trim();

  if (msg.includes("FORBIDDEN:")) return "FORBIDDEN";
  if (msg.includes("NOT_FOUND:")) return "NOT_FOUND";
  if (msg.includes("REJECTION_REASON_REQUIRED:")) {
    return "REJECTION_REASON_REQUIRED";
  }
  if (msg.includes("REASON_REQUIRED:")) return "REASON_REQUIRED";
  if (msg.includes("NO_STATUS_CHANGE:")) return "NO_STATUS_CHANGE";
  if (msg.includes("INVALID_STATE_TRANSITION:")) {
    return "INVALID_STATE_TRANSITION";
  }
  if (msg.includes("VALIDATION_ERROR:")) return "VALIDATION_ERROR";

  const lower = msg.toLowerCase();
  if (
    dbCode === "42501" ||
    lower.includes("row-level security") ||
    lower.includes("permission denied")
  ) {
    return "FORBIDDEN";
  }

  return "SERVER_ERROR";
}

function toSafeCount(value: unknown): number {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
}

function normalizeProviderVerificationStatus(
  raw: unknown,
): ProviderVerificationStatus {
  if (
    raw === "pending" ||
    raw === "verified" ||
    raw === "rejected" ||
    raw === "unverified"
  ) {
    return raw;
  }
  return "unverified";
}

function normalizeQualificationVerificationStatus(
  raw: unknown,
): QualificationVerificationStatus {
  if (raw === "verified" || raw === "rejected" || raw === "pending") {
    return raw;
  }
  return "pending";
}

function normalizeQualificationType(raw: unknown): QualificationType {
  if (
    raw === "academic_degree" ||
    raw === "professional_license" ||
    raw === "certificate" ||
    raw === "training"
  ) {
    return raw;
  }
  return "certificate";
}

function normalizeDeliveryPreference(raw: unknown): ProviderDeliveryPreference {
  if (raw === "in_person" || raw === "remote" || raw === "both") {
    return raw;
  }
  return "both";
}

function normalizeAccountStatus(raw: unknown): UserAccountStatus {
  return raw === "suspended" ? "suspended" : "active";
}

export function mapRawAdminProviderListItem(
  raw: Record<string, unknown>,
): AdminProviderListItem {
  return {
    id: String(raw.id),
    userId: String(raw.user_id),
    slug: String(raw.slug ?? ""),
    displayName: String(raw.display_name ?? ""),
    ownerName: String(raw.owner_name ?? ""),
    ownerEmail: raw.owner_email ? String(raw.owner_email) : null,
    ownerAvatarUrl: raw.owner_avatar_url ? String(raw.owner_avatar_url) : null,
    ownerAccountStatus: normalizeAccountStatus(raw.owner_account_status),
    primaryCategoryId: raw.primary_category_id
      ? String(raw.primary_category_id)
      : null,
    categoryNameAr: raw.category_name_ar ? String(raw.category_name_ar) : null,
    categoryNameEn: raw.category_name_en ? String(raw.category_name_en) : null,
    primarySpecialization: raw.primary_specialization
      ? String(raw.primary_specialization)
      : null,
    city: raw.city ? String(raw.city) : null,
    area: raw.area ? String(raw.area) : null,
    deliveryPreference: normalizeDeliveryPreference(raw.delivery_preference),
    verificationStatus: normalizeProviderVerificationStatus(
      raw.verification_status,
    ),
    verifiedAt: raw.verified_at ? String(raw.verified_at) : null,
    verifiedBy: raw.verified_by ? String(raw.verified_by) : null,
    isPublished: Boolean(raw.is_published),
    isAvailable: raw.is_available !== false,
    yearsOfExperience: toSafeCount(raw.years_of_experience),
    createdAt: String(raw.created_at ?? ""),
    updatedAt: String(raw.updated_at ?? raw.created_at ?? ""),
    qualificationsCount: toSafeCount(raw.qualifications_count),
    pendingQualificationsCount: toSafeCount(raw.pending_qualifications_count),
    verifiedQualificationsCount: toSafeCount(raw.verified_qualifications_count),
    servicesCount: toSafeCount(raw.services_count),
  };
}

export function parseAdminProviderListRpcPayload(
  raw: unknown,
  categories: AdminProviderCategoryFilterOption[],
  page: number,
  pageSize: number,
): AdminProviderListResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const payload = raw as Record<string, unknown>;
  const rawItems = Array.isArray(payload.items)
    ? (payload.items as Record<string, unknown>[])
    : [];
  const rawSummary = (payload.summary ?? {}) as Record<string, unknown>;
  const rawCities = Array.isArray(payload.cities) ? payload.cities : [];
  const totalCount = toSafeCount(payload.total_count);

  const summary: AdminProviderSummaryStats = {
    totalProviders: toSafeCount(rawSummary.total_providers),
    pendingProviders: toSafeCount(rawSummary.pending_providers),
    unverifiedProviders: toSafeCount(rawSummary.unverified_providers),
    verifiedProviders: toSafeCount(rawSummary.verified_providers),
    rejectedProviders: toSafeCount(rawSummary.rejected_providers),
    publishedProviders: toSafeCount(rawSummary.published_providers),
    pendingQualifications: toSafeCount(rawSummary.pending_qualifications),
  };

  return {
    items: rawItems.map(mapRawAdminProviderListItem),
    totalCount,
    summary,
    cities: rawCities.map(String).filter((c) => c.trim().length > 0),
    categories,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
  };
}

export function parseAdminPendingQualificationsRpcPayload(
  raw: unknown,
): AdminPendingQualificationsResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const payload = raw as Record<string, unknown>;
  const rawItems = Array.isArray(payload.items)
    ? (payload.items as Record<string, unknown>[])
    : [];

  const items: AdminPendingQualificationQueueItem[] = rawItems.map((item) => ({
    id: String(item.id),
    providerId: String(item.provider_id),
    providerDisplayName: String(item.provider_display_name ?? ""),
    providerSlug: String(item.provider_slug ?? ""),
    providerVerificationStatus: normalizeProviderVerificationStatus(
      item.provider_verification_status,
    ),
    title: String(item.title ?? ""),
    institutionName: String(item.institution_name ?? ""),
    credentialType: normalizeQualificationType(item.credential_type),
    issueYear:
      typeof item.issue_year === "number"
        ? item.issue_year
        : item.issue_year
          ? Number(item.issue_year) || null
          : null,
    hasSupportingDocument: Boolean(item.has_supporting_document),
    documentFileName: item.document_file_name
      ? String(item.document_file_name)
      : null,
    verificationStatus: normalizeQualificationVerificationStatus(
      item.verification_status,
    ),
    createdAt: String(item.created_at ?? ""),
  }));

  return {
    items,
    totalCount: toSafeCount(payload.total_count),
  };
}

export function parseAdminProviderDetailRpcPayload(
  raw: unknown,
): AdminProviderDetail | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const payload = raw as Record<string, unknown>;
  if (!payload.provider || typeof payload.provider !== "object") {
    return null;
  }

  const p = payload.provider as Record<string, unknown>;
  const o = (payload.owner ?? {}) as Record<string, unknown>;
  const c = (payload.counts ?? {}) as Record<string, unknown>;
  const rawQuals = Array.isArray(payload.qualifications)
    ? (payload.qualifications as Record<string, unknown>[])
    : [];
  const rawAudits = Array.isArray(payload.audit_logs)
    ? (payload.audit_logs as Record<string, unknown>[])
    : [];

  const qualifications: AdminProviderQualificationDetail[] = rawQuals.map(
    (q) => ({
      id: String(q.id),
      providerId: String(q.provider_id),
      title: String(q.title ?? ""),
      institutionName: String(q.institution_name ?? ""),
      credentialType: normalizeQualificationType(q.credential_type),
      issueYear:
        typeof q.issue_year === "number"
          ? q.issue_year
          : q.issue_year
            ? Number(q.issue_year) || null
            : null,
      hasSupportingDocument: Boolean(q.has_supporting_document),
      documentFileName: q.document_file_name
        ? String(q.document_file_name)
        : null,
      verificationStatus: normalizeQualificationVerificationStatus(
        q.verification_status,
      ),
      verifiedAt: q.verified_at ? String(q.verified_at) : null,
      verifiedBy: q.verified_by ? String(q.verified_by) : null,
      verifiedByName: q.verified_by_name ? String(q.verified_by_name) : null,
      rejectionReason: q.rejection_reason ? String(q.rejection_reason) : null,
      createdAt: String(q.created_at ?? ""),
      updatedAt: String(q.updated_at ?? q.created_at ?? ""),
    }),
  );

  const auditLogs: AdminProviderAuditEntry[] = rawAudits.map((a) => ({
    id: String(a.id),
    adminId: String(a.admin_id),
    adminName: a.admin_name ? String(a.admin_name) : null,
    adminEmail: a.admin_email ? String(a.admin_email) : null,
    entityType: String(a.entity_type ?? "provider"),
    entityId: String(a.entity_id ?? ""),
    actionType: String(a.action_type ?? ""),
    reason: a.reason ? String(a.reason) : null,
    createdAt: String(a.created_at ?? ""),
  }));

  return {
    id: String(p.id),
    userId: String(p.user_id),
    slug: String(p.slug ?? ""),
    displayName: String(p.display_name ?? ""),
    headlineAr: p.headline_ar ? String(p.headline_ar) : null,
    headlineEn: p.headline_en ? String(p.headline_en) : null,
    bioAr: p.bio_ar ? String(p.bio_ar) : null,
    bioEn: p.bio_en ? String(p.bio_en) : null,
    primaryCategoryId: p.primary_category_id
      ? String(p.primary_category_id)
      : null,
    categorySlug: p.category_slug ? String(p.category_slug) : null,
    categoryNameAr: p.category_name_ar ? String(p.category_name_ar) : null,
    categoryNameEn: p.category_name_en ? String(p.category_name_en) : null,
    primarySpecialization: p.primary_specialization
      ? String(p.primary_specialization)
      : null,
    skills: Array.isArray(p.skills) ? p.skills.map(String) : [],
    yearsOfExperience: toSafeCount(p.years_of_experience),
    experienceSummary: p.experience_summary
      ? String(p.experience_summary)
      : null,
    city: p.city ? String(p.city) : null,
    area: p.area ? String(p.area) : null,
    deliveryPreference: normalizeDeliveryPreference(p.delivery_preference),
    verificationStatus: normalizeProviderVerificationStatus(
      p.verification_status,
    ),
    verifiedAt: p.verified_at ? String(p.verified_at) : null,
    verifiedBy: p.verified_by ? String(p.verified_by) : null,
    verifiedByName: p.verified_by_name ? String(p.verified_by_name) : null,
    verifiedByEmail: p.verified_by_email ? String(p.verified_by_email) : null,
    verificationNotes: p.verification_notes
      ? String(p.verification_notes)
      : null,
    rejectionReason: p.rejection_reason ? String(p.rejection_reason) : null,
    isAvailable: p.is_available !== false,
    isPublished: Boolean(p.is_published),
    createdAt: String(p.created_at ?? ""),
    updatedAt: String(p.updated_at ?? p.created_at ?? ""),
    owner: {
      id: String(o.id ?? p.user_id),
      fullName: String(o.full_name ?? ""),
      email: o.email ? String(o.email) : null,
      phone: o.phone ? String(o.phone) : null,
      avatarUrl: o.avatar_url ? String(o.avatar_url) : null,
      accountStatus: normalizeAccountStatus(o.account_status),
      preferredLocale: (o.preferred_locale === "en" ? "en" : "ar") as Locale,
    },
    counts: {
      servicesCount: toSafeCount(c.services_count),
      publishedServicesCount: toSafeCount(c.published_services_count),
      portfolioCount: toSafeCount(c.portfolio_count),
      reviewsCount: toSafeCount(c.reviews_count),
    },
    qualifications,
    auditLogs,
    readiness: parseProviderReadinessRpcPayload(payload.readiness),
  };
}
