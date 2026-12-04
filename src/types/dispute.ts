/**
 * Shared Request Dispute & Evidence-Preservation Hold Types (WP03).
 *
 * Keeps disputes cleanly modelled alongside the 8-state transaction lifecycle
 * without corrupting `service_requests.status`.
 */

export type DisputeReasonCategory =
  | "delivery_quality"
  | "non_delivery"
  | "payment_disagreement"
  | "unresponsive_party"
  | "other";

export type DisputeStatus =
  | "open"
  | "under_review"
  | "resolved_resume"
  | "resolved_cancelled"
  | "resolved_completed"
  | "dismissed";

export type DisputeResolutionOutcome =
  | "resume_normal_workflow"
  | "admin_cancel_order"
  | "exceptional_complete_order"
  | "dismiss_dispute";

export interface RequestDisputeItem {
  id: string;
  requestId: string;
  openedBy: string;
  openedByName: string | null;
  openedByRole: "customer" | "provider";
  reasonCategory: DisputeReasonCategory;
  summary: string;
  status: DisputeStatus;
  preserveEvidenceHold: boolean;
  resolutionOutcome: DisputeResolutionOutcome | null;
  resolutionNote: string | null;
  resolvedBy: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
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

export interface AdminResolveDisputeInput {
  disputeId: string;
  resolutionOutcome: DisputeResolutionOutcome;
  resolutionNote: string;
  keepEvidenceHold?: boolean;
}

export interface AdminSetEvidenceHoldInput {
  requestId: string;
  hold: boolean;
  reason: string;
}
