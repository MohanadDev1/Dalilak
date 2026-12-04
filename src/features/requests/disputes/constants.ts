import type { DisputeReasonCategory, DisputeStatus } from "@/types/dispute";

/**
 * Primary structured dispute categories presented to transaction participants (WP05).
 * Remember: selecting a category is a claim only, NEVER a proven finding.
 */
export const DISPUTE_REASON_CATEGORIES = [
  "non_delivery",
  "incomplete_delivery",
  "delivery_mismatch",
  "payment_not_received",
  "payment_evidence_disagreement",
  "unjustified_delay",
  "unauthorized_cancellation",
  "fraud_or_impersonation",
  "abusive_conduct",
  "other",
] as const satisfies readonly DisputeReasonCategory[];

/**
 * All valid categories including legacy WP03 categories for backward-compatible display & validation.
 */
export const ALL_DISPUTE_REASON_CATEGORIES = [
  ...DISPUTE_REASON_CATEGORIES,
  "delivery_quality",
  "payment_disagreement",
  "unresponsive_party",
] as const satisfies readonly DisputeReasonCategory[];

export const ACTIVE_DISPUTE_STATUSES: ReadonlySet<DisputeStatus> = new Set([
  "submitted",
  "open",
  "awaiting_response",
  "under_review",
  "awaiting_evidence",
  "appealed",
]);

export const CLOSED_APPEALABLE_DISPUTE_STATUSES: ReadonlySet<DisputeStatus> =
  new Set([
    "resolved",
    "resolved_resume",
    "resolved_cancelled",
    "resolved_completed",
    "dismissed",
  ]);

export const DISPUTE_MIN_SUMMARY_LENGTH = 10;
export const DISPUTE_MAX_SUMMARY_LENGTH = 2000;
export const DISPUTE_MIN_RESPONSE_LENGTH = 5;
export const DISPUTE_MIN_APPEAL_LENGTH = 15;

export const DISPUTE_ERROR_CODES = {
  SUPABASE_NOT_CONFIGURED: "DISPUTE_SUPABASE_NOT_CONFIGURED",
  UNAUTHORIZED: "DISPUTE_UNAUTHORIZED",
  FORBIDDEN: "DISPUTE_FORBIDDEN",
  VALIDATION_ERROR: "DISPUTE_VALIDATION_ERROR",
  NOT_FOUND: "DISPUTE_NOT_FOUND",
  REQUEST_NOT_ELIGIBLE: "DISPUTE_REQUEST_NOT_ELIGIBLE",
  DISPUTE_ALREADY_OPEN: "DISPUTE_ALREADY_OPEN",
  APPEAL_NOT_ELIGIBLE: "DISPUTE_APPEAL_NOT_ELIGIBLE",
  APPEAL_WINDOW_EXPIRED: "DISPUTE_APPEAL_WINDOW_EXPIRED",
  APPEAL_ALREADY_SUBMITTED: "DISPUTE_APPEAL_ALREADY_SUBMITTED",
  EVIDENCE_INVALID: "DISPUTE_EVIDENCE_INVALID",
  EVIDENCE_LIMIT_REACHED: "DISPUTE_EVIDENCE_LIMIT_REACHED",
  SAVE_FAILED: "DISPUTE_SAVE_FAILED",
  MIGRATION_REQUIRED: "DISPUTE_MIGRATION_REQUIRED",
} as const;
