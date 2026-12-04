/**
 * Shared Transaction Dispute, Case Management, Appeals & General Safety Report Types (WP03 + WP05).
 *
 * Strictly separates:
 * 1. Transaction Disputes (`request_disputes` + `dispute_case_entries` + `dispute_case_evidence`)
 *    between authorized participants on an actual `service_request`.
 * 2. General Safety Reports (`safety_reports` + `safety_report_events`) for platform safety concerns
 *    outside order transactions — NEVER triggering automatic penalties.
 */

export type DisputeReasonCategory =
  | "non_delivery"
  | "incomplete_delivery"
  | "delivery_mismatch"
  | "delivery_quality"
  | "payment_not_received"
  | "payment_evidence_disagreement"
  | "payment_disagreement"
  | "unjustified_delay"
  | "unresponsive_party"
  | "unauthorized_cancellation"
  | "fraud_or_impersonation"
  | "abusive_conduct"
  | "other";

export type DisputeStatus =
  | "submitted"
  | "open"
  | "awaiting_response"
  | "under_review"
  | "awaiting_evidence"
  | "resolved"
  | "resolved_resume"
  | "resolved_cancelled"
  | "resolved_completed"
  | "dismissed"
  | "appealed";

export type DisputePriority = "low" | "normal" | "high" | "urgent";

export type DisputeAppealStatus = "none" | "pending" | "upheld" | "overturned";

export type DisputeResolutionOutcome =
  | "request_additional_evidence"
  | "return_for_revision"
  | "dismiss_dispute"
  | "restore_transaction"
  | "resume_normal_workflow"
  | "admin_cancel_order"
  | "record_confirmed_settlement"
  | "refer_trust_safety"
  | "exceptional_complete_order";

export type DisputeEntryType =
  | "case_opened"
  | "participant_response"
  | "internal_note"
  | "evidence_request"
  | "status_change"
  | "decision"
  | "appeal_request"
  | "appeal_decision";

export type DisputeVisibilityScope = "participants_and_admins" | "admins_only";

export interface DisputeCaseEntryItem {
  id: string;
  disputeId: string;
  authorId: string | null;
  authorName: string | null;
  authorRole: "customer" | "provider" | "admin" | "system";
  entryType: DisputeEntryType;
  visibility: DisputeVisibilityScope;
  body: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface DisputeCaseEvidenceItem {
  id: string;
  disputeId: string;
  requestId: string;
  uploadedBy: string;
  uploaderName: string | null;
  uploaderRole: "customer" | "provider" | "admin";
  fileName: string;
  mimeType: string;
  fileSize: number;
  description: string | null;
  visibility: DisputeVisibilityScope;
  createdAt: string;
}

export interface RequestDisputeItem {
  id: string;
  caseNumber?: string;
  requestId: string;
  openedBy: string;
  openedByName: string | null;
  openedByRole: "customer" | "provider";
  reasonCategory: DisputeReasonCategory;
  summary: string;
  status: DisputeStatus;
  priority?: DisputePriority;
  preserveEvidenceHold: boolean;
  assignedAdminId?: string | null;
  assignedAdminName?: string | null;
  findingsSummary?: string | null;
  resolutionOutcome: DisputeResolutionOutcome | null;
  resolutionNote: string | null;
  participantVisibleReason?: string | null;
  resolvedBy: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  appealEligibleUntil?: string | null;
  appealedAt?: string | null;
  appealReason?: string | null;
  appealStatus?: DisputeAppealStatus;
  appealReviewerId?: string | null;
  appealReviewerName?: string | null;
  appealDecisionNote?: string | null;
  appealDecidedAt?: string | null;
  adminHandlingDeadlineAt?: string | null;
  adminHandlingOverdueAt?: string | null;
  retentionReleaseAt?: string | null;
  entries?: readonly DisputeCaseEntryItem[];
  evidence?: readonly DisputeCaseEvidenceItem[];
  createdAt: string;
  updatedAt: string;
}

export interface RequestDisputesData {
  requestId: string;
  hasActiveDispute: boolean;
  evidencePreservationHold: boolean;
  activeDisputeId: string | null;
  disputes: readonly RequestDisputeItem[];
}

export interface OpenRequestDisputeInput {
  requestId: string;
  reasonCategory: DisputeReasonCategory;
  summary: string;
}

export interface SubmitDisputeResponseInput {
  disputeId: string;
  requestId: string;
  message: string;
}

export interface RequestDisputeAppealInput {
  disputeId: string;
  requestId: string;
  appealReason: string;
}

export interface AdminResolveDisputeInput {
  disputeId: string;
  resolutionOutcome: DisputeResolutionOutcome;
  resolutionNote: string;
  findingsSummary?: string;
  participantVisibleReason?: string;
  keepEvidenceHold?: boolean;
}

export interface AdminSetEvidenceHoldInput {
  requestId: string;
  hold: boolean;
  reason: string;
}

// ---------------------------------------------------------------------------
// Separate General Safety Reports (outside order transactions)
// ---------------------------------------------------------------------------
export type SafetyReportTargetType =
  | "provider_profile"
  | "service"
  | "user"
  | "platform_safety";

export type SafetyReportCategory =
  | "fraud_or_impersonation"
  | "harassment"
  | "misleading_service"
  | "prohibited_conduct"
  | "spam_or_abuse"
  | "other";

export type SafetyReportStatus =
  | "submitted"
  | "under_review"
  | "awaiting_evidence"
  | "resolved"
  | "dismissed";

export type SafetyReportResolutionAction =
  | "no_violation_found"
  | "warning_recorded"
  | "content_flagged_for_review"
  | "referred_to_trust_safety"
  | "dismissed";

export interface SubmitSafetyReportInput {
  targetType: SafetyReportTargetType;
  targetId?: string | null;
  category: SafetyReportCategory;
  description: string;
}

export interface SafetyReportSummaryItem {
  id: string;
  caseNumber: string;
  reporterName: string | null;
  targetType: SafetyReportTargetType;
  targetProviderName: string | null;
  targetServiceTitleAr: string | null;
  targetServiceTitleEn: string | null;
  category: SafetyReportCategory;
  description: string;
  status: SafetyReportStatus;
  priority: DisputePriority;
  assignedAdminId: string | null;
  assignedAdminName: string | null;
  resolutionAction: SafetyReportResolutionAction | null;
  findingsSummary: string | null;
  participantVisibleReason: string | null;
  createdAt: string;
  resolvedAt: string | null;
}
