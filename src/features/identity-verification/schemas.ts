import { z } from "zod";

import {
  IDENTITY_DOCUMENT_SIDES,
  IDENTITY_DOCUMENT_TYPES,
  IDENTITY_ERROR_CODES,
  IDENTITY_REVIEW_DECISIONS,
  IDENTITY_REVIEW_PRIORITIES,
  IDENTITY_REVIEW_QUEUES,
  IDENTITY_VERIFICATION_STATUSES,
  type IdentityErrorCode,
} from "./constants";
import type {
  AdminIdentityQueueItem,
  AdminIdentityQueueResult,
  AdminIdentitySubmissionDetail,
  IdentityScreeningReport,
  ProviderOwnIdentityStatus,
} from "./types";

export const identityUuidSchema = z.string().trim().uuid();

export const identityDocumentTypeSchema = z.enum(IDENTITY_DOCUMENT_TYPES);

export const identityScreeningFindingSchema = z.object({
  code: z.string().trim().min(2).max(64),
  severity: z.enum(["info", "warning", "attention"]),
  category: z.enum([
    "readability",
    "image_quality",
    "document_structure",
    "missing_sides",
    "name_consistency",
    "expiration",
    "unreadable_fields",
    "visual_inconsistency",
    "security",
  ]),
  summaryEn: z.string().trim().min(3).max(280),
  summaryAr: z.string().trim().min(3).max(280),
  side: z.enum(IDENTITY_DOCUMENT_SIDES).optional(),
});

export const identityScreeningReportSchema: z.ZodType<IdentityScreeningReport> =
  z.object({
    documentQuality: z.object({
      overall: z.enum(["good", "acceptable", "poor", "unreadable"]),
      readability: z.enum(["good", "acceptable", "poor", "unreadable"]),
      expectedStructureDetected: z.boolean(),
      requiredSidesComplete: z.boolean(),
      sidesChecked: z.array(z.enum(IDENTITY_DOCUMENT_SIDES)).max(3),
      missingSides: z.array(z.enum(IDENTITY_DOCUMENT_SIDES)).max(3),
    }),
    fieldConsistency: z.object({
      nameConsistency: z.enum([
        "consistent",
        "partial_match",
        "inconsistent",
        "unverifiable_locally",
      ]),
      documentExpired: z.enum(["not_expired", "expired", "unreadable"]),
      missingOrUnreadableFields: z.array(z.string().trim().min(1).max(80)).max(12),
      visualInconsistenciesFlagged: z.boolean(),
    }),
    screeningFindings: z.array(identityScreeningFindingSchema).max(20),
    uncertainFields: z.array(z.string().trim().min(1).max(80)).max(12),
    recommendedReviewPriority: z.enum(IDENTITY_REVIEW_PRIORITIES),
    suggestedNextAction: z.enum([
      "quick_human_review",
      "detailed_human_review",
      "request_resubmission",
      "manual_review_after_technical_failure",
    ]),
    reviewQueue: z.enum(IDENTITY_REVIEW_QUEUES),
    analysisTimestamp: z.string().datetime(),
    modelIdentifier: z.string().trim().min(2).max(120),
    screeningVersion: z.string().trim().min(2).max(40),
    screeningMode: z.enum(["local_only", "external_ai_vision"]),
    advisoryDisclaimer: z.string().trim().min(10).max(400),
  });

/**
 * Schema strictly constraining raw external AI model JSON responses.
 * Deliberately rejects any extra biometric, authenticity-verdict, or document-number
 * fields by using `.strict()` on sub-objects and disallowing automated rejection verdicts.
 */
export const externalAiScreeningOutputSchema = z
  .object({
    documentQuality: z
      .object({
        overall: z.enum(["good", "acceptable", "poor", "unreadable"]),
        readability: z.enum(["good", "acceptable", "poor", "unreadable"]),
        expectedStructureDetected: z.boolean(),
      })
      .strict(),
    fieldConsistency: z
      .object({
        nameConsistency: z.enum([
          "consistent",
          "partial_match",
          "inconsistent",
          "unverifiable_locally",
        ]),
        documentExpired: z.enum(["not_expired", "expired", "unreadable"]),
        missingOrUnreadableFields: z
          .array(z.string().trim().min(1).max(80))
          .max(10),
        visualInconsistenciesFlagged: z.boolean(),
      })
      .strict(),
    screeningFindings: z.array(identityScreeningFindingSchema).max(12),
    uncertainFields: z.array(z.string().trim().min(1).max(80)).max(10),
    recommendedReviewPriority: z.enum(IDENTITY_REVIEW_PRIORITIES),
    suggestedNextAction: z.enum([
      "quick_human_review",
      "detailed_human_review",
      "request_resubmission",
    ]),
  })
  .strict();

export const adminIdentityQueueFilterSchema = z.object({
  search: z
    .string()
    .trim()
    .max(120)
    .optional()
    .default(""),
  status: z
    .enum(["all", "pending_review", ...IDENTITY_VERIFICATION_STATUSES])
    .optional()
    .default("all"),
  reviewQueue: z
    .enum(["all", ...IDENTITY_REVIEW_QUEUES])
    .optional()
    .default("all"),
  priority: z
    .enum(["all", ...IDENTITY_REVIEW_PRIORITIES])
    .optional()
    .default("all"),
  assignedFilter: z.string().trim().max(64).optional().default("all"),
  dateFrom: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined)),
  dateTo: z
    .string()
    .trim()
    .optional()
    .transform((val) => (val && val.length > 0 ? val : undefined)),
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce.number().int().min(5).max(50).optional().default(20),
});

export const adminAssignIdentitySchema = z.object({
  submissionId: identityUuidSchema,
  assigneeId: identityUuidSchema.nullable().optional().default(null),
});

export const adminDecideIdentitySchema = z
  .object({
    submissionId: identityUuidSchema,
    decision: z.enum(IDENTITY_REVIEW_DECISIONS),
    expectedVersion: z.coerce.number().int().min(1),
    rejectionReason: z
      .string()
      .trim()
      .max(1000)
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
    resubmissionInstructions: z
      .string()
      .trim()
      .max(1000)
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
    internalNotes: z
      .string()
      .trim()
      .max(2000)
      .nullable()
      .optional()
      .transform((val) => (val && val.length > 0 ? val : null)),
  })
  .superRefine((val, ctx) => {
    if (
      val.decision === "rejected" &&
      (!val.rejectionReason || val.rejectionReason.length < 10)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["rejectionReason"],
        message: "REJECTION_REASON_REQUIRED",
      });
    }
    if (
      val.decision === "resubmission_required" &&
      (!val.resubmissionInstructions || val.resubmissionInstructions.length < 10)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["resubmissionInstructions"],
        message: "RESUBMISSION_INSTRUCTIONS_REQUIRED",
      });
    }
  });

export function parseIdentityRpcError(
  message?: string | null,
  pgCode?: string | null,
): IdentityErrorCode {
  const upper = String(message ?? "").toUpperCase();

  if (
    pgCode === "PGRST202" ||
    pgCode === "42883" ||
    pgCode === "42P01" ||
    upper.includes("COULD NOT FIND THE FUNCTION")
  ) {
    return IDENTITY_ERROR_CODES.MIGRATION_REQUIRED;
  }
  if (upper.includes("UNAUTHORIZED")) return IDENTITY_ERROR_CODES.UNAUTHORIZED;
  if (upper.includes("FORBIDDEN") || pgCode === "42501") {
    return IDENTITY_ERROR_CODES.FORBIDDEN;
  }
  if (upper.includes("CONSENT_REQUIRED")) {
    return IDENTITY_ERROR_CODES.CONSENT_REQUIRED;
  }
  if (upper.includes("PROVIDER_PROFILE_REQUIRED")) {
    return IDENTITY_ERROR_CODES.PROVIDER_PROFILE_REQUIRED;
  }
  if (upper.includes("DUPLICATE_ACTIVE_SUBMISSION") || pgCode === "23505") {
    return IDENTITY_ERROR_CODES.DUPLICATE_ACTIVE_SUBMISSION;
  }
  if (upper.includes("ALREADY_APPROVED")) {
    return IDENTITY_ERROR_CODES.ALREADY_APPROVED;
  }
  if (upper.includes("UNCHANGED_SUBMISSION")) {
    return IDENTITY_ERROR_CODES.UNCHANGED_SUBMISSION;
  }
  if (upper.includes("MISSING_REQUIRED_SIDES")) {
    return IDENTITY_ERROR_CODES.MISSING_REQUIRED_SIDES;
  }
  if (upper.includes("DOCUMENTS_PURGED")) {
    return IDENTITY_ERROR_CODES.DOCUMENTS_PURGED;
  }
  if (upper.includes("CONCURRENT_CONFLICT")) {
    return IDENTITY_ERROR_CODES.CONCURRENT_CONFLICT;
  }
  if (upper.includes("REJECTION_REASON_REQUIRED")) {
    return IDENTITY_ERROR_CODES.REJECTION_REASON_REQUIRED;
  }
  if (upper.includes("RESUBMISSION_INSTRUCTIONS_REQUIRED")) {
    return IDENTITY_ERROR_CODES.RESUBMISSION_INSTRUCTIONS_REQUIRED;
  }
  if (upper.includes("INVALID_STATE_TRANSITION")) {
    return IDENTITY_ERROR_CODES.INVALID_STATE_TRANSITION;
  }
  if (upper.includes("NOT_FOUND")) {
    return IDENTITY_ERROR_CODES.NOT_FOUND;
  }
  if (upper.includes("VALIDATION_ERROR")) {
    return IDENTITY_ERROR_CODES.VALIDATION_ERROR;
  }

  return IDENTITY_ERROR_CODES.SERVER_ERROR;
}

export function parseProviderOwnIdentityStatusPayload(
  raw: unknown,
): ProviderOwnIdentityStatus | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const r = raw as Record<string, unknown>;
  const rawSub =
    r.submission && typeof r.submission === "object" && !Array.isArray(r.submission)
      ? (r.submission as Record<string, unknown>)
      : null;

  const rawDocs = Array.isArray(rawSub?.documents)
    ? (rawSub.documents as Array<Record<string, unknown>>)
    : [];

  return {
    hasProviderProfile: Boolean(r.has_provider_profile),
    providerId: typeof r.provider_id === "string" ? r.provider_id : null,
    status: (IDENTITY_VERIFICATION_STATUSES as readonly string[]).includes(
      String(r.status ?? ""),
    )
      ? (String(r.status) as ProviderOwnIdentityStatus["status"])
      : "not_submitted",
    verifiedAt: typeof r.verified_at === "string" ? r.verified_at : null,
    totalVersions: Number(r.total_versions ?? 0) || 0,
    canSubmit: r.can_submit === true,
    submission: rawSub
      ? {
          id: String(rawSub.id ?? ""),
          documentType:
            rawSub.document_type === "passport" ? "passport" : "national_id",
          submissionVersion: Number(rawSub.submission_version ?? 1) || 1,
          status: (IDENTITY_VERIFICATION_STATUSES as readonly string[]).includes(
            String(rawSub.status ?? ""),
          )
            ? (String(rawSub.status) as ProviderOwnIdentityStatus["status"])
            : "submitted",
          submittedAt: String(rawSub.submitted_at ?? ""),
          decisionAt:
            typeof rawSub.decision_at === "string" ? rawSub.decision_at : null,
          rejectionReason:
            typeof rawSub.rejection_reason === "string"
              ? rawSub.rejection_reason
              : null,
          resubmissionInstructions:
            typeof rawSub.resubmission_instructions === "string"
              ? rawSub.resubmission_instructions
              : null,
          documentsPurged: Boolean(rawSub.documents_purged),
          documents: rawDocs.map((d) => ({
            documentSide: (IDENTITY_DOCUMENT_SIDES as readonly string[]).includes(
              String(d.document_side ?? ""),
            )
              ? (String(d.document_side) as ProviderOwnIdentityStatus["submission"] extends infer S
                  ? S extends { documents: Array<{ documentSide: infer Side }> }
                    ? Side
                    : never
                  : never)
              : "front",
            fileName: String(d.file_name ?? "document"),
            mimeType:
              d.mime_type === "image/png" || d.mime_type === "image/webp"
                ? d.mime_type
                : "image/jpeg",
            fileSizeBytes: Number(d.file_size_bytes ?? 0) || 0,
            createdAt: String(d.created_at ?? ""),
          })),
        }
      : null,
  };
}

export function parseAdminIdentityQueuePayload(
  raw: unknown,
  page: number,
  pageSize: number,
): AdminIdentityQueueResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const rawItems = Array.isArray(record.items)
    ? (record.items as Array<Record<string, unknown>>)
    : [];
  const rawSummary =
    record.summary && typeof record.summary === "object"
      ? (record.summary as Record<string, unknown>)
      : {};
  const rawReviewers = Array.isArray(record.reviewers)
    ? (record.reviewers as Array<Record<string, unknown>>)
    : [];

  const totalCount = Number(record.total_count ?? rawItems.length) || 0;

  const items: AdminIdentityQueueItem[] = rawItems.map((item) => ({
    id: String(item.id ?? ""),
    providerId: String(item.provider_id ?? ""),
    userId: String(item.user_id ?? ""),
    providerDisplayName: String(item.provider_display_name ?? ""),
    providerSlug: String(item.provider_slug ?? ""),
    providerCity:
      typeof item.provider_city === "string" ? item.provider_city : null,
    providerProfileVerificationStatus: String(
      item.provider_profile_verification_status ?? "unverified",
    ),
    ownerName: String(item.owner_name ?? ""),
    ownerEmail: typeof item.owner_email === "string" ? item.owner_email : null,
    ownerAccountStatus:
      item.owner_account_status === "suspended" ? "suspended" : "active",
    documentType:
      item.document_type === "passport" ? "passport" : "national_id",
    submissionVersion: Number(item.submission_version ?? 1) || 1,
    status: (IDENTITY_VERIFICATION_STATUSES as readonly string[]).includes(
      String(item.status ?? ""),
    )
      ? (String(item.status) as AdminIdentityQueueItem["status"])
      : "submitted",
    screeningStatus:
      item.screening_status === "processing" ||
      item.screening_status === "completed" ||
      item.screening_status === "failed" ||
      item.screening_status === "skipped"
        ? item.screening_status
        : "pending",
    reviewQueue: (IDENTITY_REVIEW_QUEUES as readonly string[]).includes(
      String(item.review_queue ?? ""),
    )
      ? (String(item.review_queue) as AdminIdentityQueueItem["reviewQueue"])
      : "detailed_review",
    reviewPriority: (IDENTITY_REVIEW_PRIORITIES as readonly string[]).includes(
      String(item.review_priority ?? ""),
    )
      ? (String(item.review_priority) as AdminIdentityQueueItem["reviewPriority"])
      : "normal",
    assignedReviewerId:
      typeof item.assigned_reviewer_id === "string"
        ? item.assigned_reviewer_id
        : null,
    assignedReviewerName:
      typeof item.assigned_reviewer_name === "string"
        ? item.assigned_reviewer_name
        : null,
    assignedAt: typeof item.assigned_at === "string" ? item.assigned_at : null,
    reviewerId: typeof item.reviewer_id === "string" ? item.reviewer_id : null,
    reviewerName:
      typeof item.reviewer_name === "string" ? item.reviewer_name : null,
    decision:
      item.decision === "approved" ||
      item.decision === "rejected" ||
      item.decision === "resubmission_required"
        ? item.decision
        : null,
    decisionAt: typeof item.decision_at === "string" ? item.decision_at : null,
    screeningModel:
      typeof item.screening_model === "string" ? item.screening_model : null,
    screeningVersion:
      typeof item.screening_version === "string"
        ? item.screening_version
        : null,
    screeningCompletedAt:
      typeof item.screening_completed_at === "string"
        ? item.screening_completed_at
        : null,
    submittedAt: String(item.submitted_at ?? ""),
    documentsCount: Number(item.documents_count ?? 0) || 0,
    legalHold: Boolean(item.legal_hold),
    documentsPurged: Boolean(item.documents_purged),
  }));

  return {
    items,
    totalCount,
    summary: {
      total: Number(rawSummary.total ?? 0) || 0,
      pendingReview: Number(rawSummary.pending_review ?? 0) || 0,
      readyQuickReview: Number(rawSummary.ready_quick_review ?? 0) || 0,
      detailedReview: Number(rawSummary.detailed_review ?? 0) || 0,
      resubmissionSuggested: Number(rawSummary.resubmission_suggested ?? 0) || 0,
      technicalFailure: Number(rawSummary.technical_failure ?? 0) || 0,
      resubmissionRequired: Number(rawSummary.resubmission_required ?? 0) || 0,
      approved: Number(rawSummary.approved ?? 0) || 0,
      rejected: Number(rawSummary.rejected ?? 0) || 0,
      assignedToMe: Number(rawSummary.assigned_to_me ?? 0) || 0,
    },
    reviewers: rawReviewers
      .map((rev) => ({
        id: String(rev.id ?? ""),
        fullName: String(rev.full_name ?? "Reviewer"),
      }))
      .filter((rev) => rev.id.length > 0),
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
  };
}

export function parseAdminIdentityDetailPayload(
  raw: unknown,
): AdminIdentitySubmissionDetail | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const r = raw as Record<string, unknown>;
  const provider =
    r.provider && typeof r.provider === "object" && !Array.isArray(r.provider)
      ? (r.provider as Record<string, unknown>)
      : null;

  if (!provider || !r.id) {
    return null;
  }

  const validatedReport = r.screening_report
    ? identityScreeningReportSchema.safeParse(r.screening_report)
    : null;

  const rawDocs = Array.isArray(r.documents)
    ? (r.documents as Array<Record<string, unknown>>)
    : [];
  const rawVersions = Array.isArray(r.versions)
    ? (r.versions as Array<Record<string, unknown>>)
    : [];
  const rawAudits = Array.isArray(r.audit_logs)
    ? (r.audit_logs as Array<Record<string, unknown>>)
    : [];
  const rawJob =
    r.latest_job && typeof r.latest_job === "object" && !Array.isArray(r.latest_job)
      ? (r.latest_job as Record<string, unknown>)
      : null;

  return {
    id: String(r.id),
    providerId: String(r.provider_id ?? ""),
    userId: String(r.user_id ?? ""),
    documentType: r.document_type === "passport" ? "passport" : "national_id",
    submissionVersion: Number(r.submission_version ?? 1) || 1,
    status: (IDENTITY_VERIFICATION_STATUSES as readonly string[]).includes(
      String(r.status ?? ""),
    )
      ? (String(r.status) as AdminIdentitySubmissionDetail["status"])
      : "submitted",
    screeningStatus:
      r.screening_status === "processing" ||
      r.screening_status === "completed" ||
      r.screening_status === "failed" ||
      r.screening_status === "skipped"
        ? r.screening_status
        : "pending",
    reviewQueue: (IDENTITY_REVIEW_QUEUES as readonly string[]).includes(
      String(r.review_queue ?? ""),
    )
      ? (String(r.review_queue) as AdminIdentitySubmissionDetail["reviewQueue"])
      : "detailed_review",
    reviewPriority: (IDENTITY_REVIEW_PRIORITIES as readonly string[]).includes(
      String(r.review_priority ?? ""),
    )
      ? (String(r.review_priority) as AdminIdentitySubmissionDetail["reviewPriority"])
      : "normal",
    assignedReviewerId:
      typeof r.assigned_reviewer_id === "string" ? r.assigned_reviewer_id : null,
    assignedReviewerName:
      typeof r.assigned_reviewer_name === "string"
        ? r.assigned_reviewer_name
        : null,
    assignedAt: typeof r.assigned_at === "string" ? r.assigned_at : null,
    reviewerId: typeof r.reviewer_id === "string" ? r.reviewer_id : null,
    reviewerName: typeof r.reviewer_name === "string" ? r.reviewer_name : null,
    decision:
      r.decision === "approved" ||
      r.decision === "rejected" ||
      r.decision === "resubmission_required"
        ? r.decision
        : null,
    decisionAt: typeof r.decision_at === "string" ? r.decision_at : null,
    rejectionReason:
      typeof r.rejection_reason === "string" ? r.rejection_reason : null,
    resubmissionInstructions:
      typeof r.resubmission_instructions === "string"
        ? r.resubmission_instructions
        : null,
    internalReviewNotes:
      typeof r.internal_review_notes === "string"
        ? r.internal_review_notes
        : null,
    screeningReport: validatedReport?.success ? validatedReport.data : null,
    screeningModel:
      typeof r.screening_model === "string" ? r.screening_model : null,
    screeningVersion:
      typeof r.screening_version === "string" ? r.screening_version : null,
    screeningCompletedAt:
      typeof r.screening_completed_at === "string"
        ? r.screening_completed_at
        : null,
    submittedAt: String(r.submitted_at ?? ""),
    retentionDeleteAfter:
      typeof r.retention_delete_after === "string"
        ? r.retention_delete_after
        : null,
    legalHold: Boolean(r.legal_hold),
    legalHoldReason:
      typeof r.legal_hold_reason === "string" ? r.legal_hold_reason : null,
    documentsPurged: Boolean(r.documents_purged),
    provider: {
      id: String(provider.id ?? ""),
      userId: String(provider.user_id ?? ""),
      displayName: String(provider.display_name ?? ""),
      slug: String(provider.slug ?? ""),
      city: typeof provider.city === "string" ? provider.city : null,
      area: typeof provider.area === "string" ? provider.area : null,
      profileVerificationStatus: String(
        provider.profile_verification_status ?? "unverified",
      ),
      identityVerificationStatus: (
        IDENTITY_VERIFICATION_STATUSES as readonly string[]
      ).includes(String(provider.identity_verification_status ?? ""))
        ? (String(
            provider.identity_verification_status,
          ) as AdminIdentitySubmissionDetail["status"])
        : "not_submitted",
      identityVerifiedAt:
        typeof provider.identity_verified_at === "string"
          ? provider.identity_verified_at
          : null,
      ownerName: String(provider.owner_name ?? ""),
      ownerEmail:
        typeof provider.owner_email === "string" ? provider.owner_email : null,
      ownerAccountStatus:
        provider.owner_account_status === "suspended" ? "suspended" : "active",
    },
    documents: rawDocs.map((d) => ({
      id: String(d.id ?? ""),
      documentSide: (IDENTITY_DOCUMENT_SIDES as readonly string[]).includes(
        String(d.document_side ?? ""),
      )
        ? (String(
            d.document_side,
          ) as AdminIdentitySubmissionDetail["documents"][number]["documentSide"])
        : "front",
      fileName: String(d.file_name ?? "document"),
      mimeType:
        d.mime_type === "image/png" || d.mime_type === "image/webp"
          ? d.mime_type
          : "image/jpeg",
      fileSizeBytes: Number(d.file_size_bytes ?? 0) || 0,
      imageWidth:
        typeof d.image_width === "number" ? d.image_width : null,
      imageHeight:
        typeof d.image_height === "number" ? d.image_height : null,
      metadataStripped: Boolean(d.metadata_stripped),
      createdAt: String(d.created_at ?? ""),
    })),
    versions: rawVersions.map((v) => ({
      id: String(v.id ?? ""),
      submissionVersion: Number(v.submission_version ?? 1) || 1,
      documentType: v.document_type === "passport" ? "passport" : "national_id",
      status: (IDENTITY_VERIFICATION_STATUSES as readonly string[]).includes(
        String(v.status ?? ""),
      )
        ? (String(v.status) as AdminIdentitySubmissionDetail["status"])
        : "submitted",
      reviewQueue: (IDENTITY_REVIEW_QUEUES as readonly string[]).includes(
        String(v.review_queue ?? ""),
      )
        ? (String(v.review_queue) as AdminIdentitySubmissionDetail["reviewQueue"])
        : "detailed_review",
      submittedAt: String(v.submitted_at ?? ""),
      decision:
        v.decision === "approved" ||
        v.decision === "rejected" ||
        v.decision === "resubmission_required"
          ? v.decision
          : null,
      decisionAt: typeof v.decision_at === "string" ? v.decision_at : null,
    })),
    auditLogs: rawAudits.map((a) => ({
      id: String(a.id ?? ""),
      actorId: typeof a.actor_id === "string" ? a.actor_id : null,
      actorName: typeof a.actor_name === "string" ? a.actor_name : null,
      actorRole:
        a.actor_role === "provider" || a.actor_role === "reviewer"
          ? a.actor_role
          : "system",
      action: String(a.action ?? ""),
      previousStatus:
        typeof a.previous_status === "string" ? a.previous_status : null,
      newStatus: typeof a.new_status === "string" ? a.new_status : null,
      reason: typeof a.reason === "string" ? a.reason : null,
      createdAt: String(a.created_at ?? ""),
    })),
    latestJob: rawJob
      ? {
          id: String(rawJob.id ?? ""),
          status: String(rawJob.status ?? "queued"),
          screeningMode:
            rawJob.screening_mode === "external_ai_vision"
              ? "external_ai_vision"
              : "local_only",
          attemptCount: Number(rawJob.attempt_count ?? 0) || 0,
          maxAttempts: Number(rawJob.max_attempts ?? 3) || 3,
          lastErrorCode:
            typeof rawJob.last_error_code === "string"
              ? rawJob.last_error_code
              : null,
          completedAt:
            typeof rawJob.completed_at === "string" ? rawJob.completed_at : null,
          createdAt: String(rawJob.created_at ?? ""),
        }
      : null,
  };
}
