export const IDENTITY_DOCUMENTS_BUCKET = "provider-identity-documents" as const;

export const IDENTITY_DOCUMENT_TYPES = ["national_id", "passport"] as const;
export type IdentityDocumentType = (typeof IDENTITY_DOCUMENT_TYPES)[number];

export const IDENTITY_DOCUMENT_SIDES = [
  "front",
  "back",
  "passport_photo_page",
] as const;
export type IdentityDocumentSide = (typeof IDENTITY_DOCUMENT_SIDES)[number];

export const IDENTITY_REQUIRED_SIDES_BY_TYPE: Readonly<
  Record<IdentityDocumentType, readonly IdentityDocumentSide[]>
> = {
  national_id: ["front", "back"],
  passport: ["passport_photo_page"],
} as const;

export const IDENTITY_VERIFICATION_STATUSES = [
  "not_submitted",
  "submitted",
  "screening_pending",
  "screening_completed",
  "under_review",
  "resubmission_required",
  "approved",
  "rejected",
] as const;
export type IdentityVerificationStatus =
  (typeof IDENTITY_VERIFICATION_STATUSES)[number];

export const IDENTITY_SCREENING_STATUSES = [
  "pending",
  "processing",
  "completed",
  "failed",
  "skipped",
] as const;
export type IdentityScreeningStatus =
  (typeof IDENTITY_SCREENING_STATUSES)[number];

export const IDENTITY_REVIEW_QUEUES = [
  "ready_quick_review",
  "detailed_review",
  "resubmission_suggested",
  "technical_failure",
] as const;
export type IdentityReviewQueue = (typeof IDENTITY_REVIEW_QUEUES)[number];

export const IDENTITY_REVIEW_PRIORITIES = [
  "low",
  "normal",
  "high",
  "urgent",
] as const;
export type IdentityReviewPriority =
  (typeof IDENTITY_REVIEW_PRIORITIES)[number];

export const IDENTITY_REVIEW_DECISIONS = [
  "approved",
  "rejected",
  "resubmission_required",
] as const;
export type IdentityReviewDecision = (typeof IDENTITY_REVIEW_DECISIONS)[number];

export const ALLOWED_IDENTITY_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export type AllowedIdentityMimeType =
  (typeof ALLOWED_IDENTITY_MIME_TYPES)[number];

export const IDENTITY_MIME_TO_EXTENSION: Readonly<
  Record<AllowedIdentityMimeType, string>
> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
} as const;

export const MAX_IDENTITY_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB per side
export const MIN_IDENTITY_FILE_SIZE_BYTES = 2_048; // 2 KB minimum to reject empty/stub files
export const MAX_IDENTITY_FILES_PER_SUBMISSION = 2;
export const MIN_IDENTITY_IMAGE_WIDTH = 400;
export const MIN_IDENTITY_IMAGE_HEIGHT = 250;
export const RECOMMENDED_IDENTITY_IMAGE_WIDTH = 800;
export const RECOMMENDED_IDENTITY_IMAGE_HEIGHT = 500;
export const MAX_IDENTITY_IMAGE_DIMENSION = 10_000;
export const MAX_IDENTITY_IMAGE_PIXELS = 40_000_000;

export const IDENTITY_SCREENING_VERSION = "wp01-v1.0.0" as const;
export const LOCAL_SCREENING_MODEL_ID =
  "dalilak-local-document-inspector/1.0" as const;

export const IDENTITY_SUBMIT_RATE_LIMIT = {
  limit: 6,
  windowSeconds: 3600,
} as const;

export const IDENTITY_PREVIEW_RATE_LIMIT = {
  limit: 60,
  windowSeconds: 600,
} as const;

export const IDENTITY_ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  ACCOUNT_SUSPENDED: "ACCOUNT_SUSPENDED",
  PROVIDER_PROFILE_REQUIRED: "PROVIDER_PROFILE_REQUIRED",
  CONSENT_REQUIRED: "CONSENT_REQUIRED",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  INVALID_FILE_TYPE: "INVALID_FILE_TYPE",
  FILE_TOO_LARGE: "FILE_TOO_LARGE",
  FILE_TOO_SMALL: "FILE_TOO_SMALL",
  MALICIOUS_FILE_DETECTED: "MALICIOUS_FILE_DETECTED",
  MISSING_REQUIRED_SIDES: "MISSING_REQUIRED_SIDES",
  DUPLICATE_ACTIVE_SUBMISSION: "DUPLICATE_ACTIVE_SUBMISSION",
  ALREADY_APPROVED: "ALREADY_APPROVED",
  UNCHANGED_SUBMISSION: "UNCHANGED_SUBMISSION",
  RATE_LIMITED: "RATE_LIMITED",
  NOT_FOUND: "NOT_FOUND",
  DOCUMENTS_PURGED: "DOCUMENTS_PURGED",
  CONCURRENT_CONFLICT: "CONCURRENT_CONFLICT",
  REJECTION_REASON_REQUIRED: "REJECTION_REASON_REQUIRED",
  RESUBMISSION_INSTRUCTIONS_REQUIRED: "RESUBMISSION_INSTRUCTIONS_REQUIRED",
  INVALID_STATE_TRANSITION: "INVALID_STATE_TRANSITION",
  STORAGE_UPLOAD_FAILED: "STORAGE_UPLOAD_FAILED",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  MIGRATION_REQUIRED: "MIGRATION_REQUIRED",
  SERVER_ERROR: "SERVER_ERROR",
} as const;

export type IdentityErrorCode =
  (typeof IDENTITY_ERROR_CODES)[keyof typeof IDENTITY_ERROR_CODES];
