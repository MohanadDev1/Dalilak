import type {
  DisputeAppealStatus,
  DisputeCaseEntryItem,
  DisputeCaseEvidenceItem,
  DisputePriority,
  DisputeReasonCategory,
  DisputeResolutionOutcome,
  DisputeStatus,
  SafetyReportResolutionAction,
  SafetyReportStatus,
  SafetyReportSummaryItem,
} from "@/types/dispute";

export interface AdminDisputeQueueItem {
  id: string;
  caseNumber: string;
  requestId: string;
  requestStatus: string;
  serviceTitleAr: string | null;
  serviceTitleEn: string | null;
  customerName: string | null;
  providerName: string | null;
  openedByRole: "customer" | "provider";
  reasonCategory: DisputeReasonCategory;
  status: DisputeStatus;
  priority: DisputePriority;
  appealStatus: DisputeAppealStatus;
  assignedAdminId: string | null;
  assignedAdminName: string | null;
  adminHandlingDeadlineAt: string | null;
  adminHandlingOverdueAt: string | null;
  evidenceCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminDisputesQueueResult {
  items: AdminDisputeQueueItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminSafetyReportsQueueResult {
  items: SafetyReportSummaryItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdminDisputeCommunicationEvidenceItem {
  id: string;
  senderRole: "customer" | "provider";
  senderName: string | null;
  body: string;
  createdAt: string;
}

export interface AdminDisputeCaseDetail {
  dispute: {
    id: string;
    caseNumber: string;
    requestId: string;
    openedBy: string;
    openedByRole: "customer" | "provider";
    reasonCategory: DisputeReasonCategory;
    summary: string;
    status: DisputeStatus;
    priority: DisputePriority;
    preserveEvidenceHold: boolean;
    assignedAdminId: string | null;
    assignedAdminName: string | null;
    findingsSummary: string | null;
    resolutionOutcome: DisputeResolutionOutcome | null;
    resolutionNote: string | null;
    participantVisibleReason: string | null;
    resolvedBy: string | null;
    resolvedByName: string | null;
    resolvedAt: string | null;
    appealEligibleUntil: string | null;
    appealedAt: string | null;
    appealReason: string | null;
    appealStatus: DisputeAppealStatus;
    appealReviewerId: string | null;
    appealReviewerName: string | null;
    appealDecisionNote: string | null;
    appealDecidedAt: string | null;
    adminHandlingDeadlineAt: string | null;
    adminHandlingOverdueAt: string | null;
    retentionReleaseAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  order: {
    id: string;
    status: string;
    serviceTitleAr: string | null;
    serviceTitleEn: string | null;
    customerId: string;
    customerName: string | null;
    providerId: string;
    providerUserId: string | null;
    providerName: string | null;
    hasActiveDispute: boolean;
    evidencePreservationHold: boolean;
    agreedAmount: number | null;
    agreedCurrency: string | null;
    paymentTiming: string | null;
    upfrontRequiredAmount: number | null;
    agreementStatus: string | null;
    agreementIsFree: boolean;
    currentStageType: string | null;
    stageDeadlineAt: string | null;
    deadlinePausedAt: string | null;
    deadlineRemainingSeconds: number | null;
    createdAt: string;
  };
  timeline: Array<{
    id: string;
    previousStatus: string | null;
    newStatus: string;
    reasonCode: string | null;
    note: string | null;
    createdAt: string;
  }>;
  paymentReceipts: Array<{
    id: string;
    transferredAmount: number;
    currencyCode: string;
    transferChannelName: string;
    transferReference: string | null;
    status: string;
    rejectionReason: string | null;
    createdAt: string;
    reviewedAt: string | null;
  }>;
  deliveries: Array<{
    id: string;
    versionNumber: number;
    summary: string | null;
    reviewStatus: string;
    revisionReason: string | null;
    createdAt: string;
    reviewedAt: string | null;
  }>;
  entries: DisputeCaseEntryItem[];
  evidence: DisputeCaseEvidenceItem[];
  communicationEvidence: AdminDisputeCommunicationEvidenceItem[];
}

export interface AdminManageDisputeInput {
  disputeId: string;
  action:
    | "assign"
    | "set_priority"
    | "request_evidence"
    | "request_response"
    | "add_internal_note"
    | "mark_under_review";
  priority?: DisputePriority;
  assignedAdminId?: string | null;
  note?: string | null;
}

export interface AdminDecideAppealInput {
  disputeId: string;
  appealDecision: "upheld" | "overturned";
  decisionNote: string;
  confirmSoleReviewer?: boolean;
}

export interface AdminManageSafetyReportInput {
  reportId: string;
  status: Exclude<SafetyReportStatus, "submitted">;
  resolutionAction?: SafetyReportResolutionAction | null;
  findingsSummary?: string | null;
  participantVisibleReason?: string | null;
  internalNote?: string | null;
}
