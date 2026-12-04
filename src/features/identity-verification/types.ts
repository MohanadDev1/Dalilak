import type {
  AllowedIdentityMimeType,
  IdentityDocumentSide,
  IdentityDocumentType,
  IdentityReviewDecision,
  IdentityReviewPriority,
  IdentityReviewQueue,
  IdentityScreeningStatus,
  IdentityVerificationStatus,
} from "./constants";

export type IdentityScreeningMode = "local_only" | "external_ai_vision";

export type IdentityQualityRating = "good" | "acceptable" | "poor" | "unreadable";

export type IdentityConsistencyRating =
  | "consistent"
  | "partial_match"
  | "inconsistent"
  | "unverifiable_locally";

export type IdentitySuggestedNextAction =
  | "quick_human_review"
  | "detailed_human_review"
  | "request_resubmission"
  | "manual_review_after_technical_failure";

export type IdentityFindingSeverity = "info" | "warning" | "attention";

export interface IdentityScreeningFinding {
  code: string;
  severity: IdentityFindingSeverity;
  category:
    | "readability"
    | "image_quality"
    | "document_structure"
    | "missing_sides"
    | "name_consistency"
    | "expiration"
    | "unreadable_fields"
    | "visual_inconsistency"
    | "security";
  summaryEn: string;
  summaryAr: string;
  side?: IdentityDocumentSide;
}

/**
 * Validated structured advisory report produced by local quality checks
 * or (when explicitly approved & enabled) a vision-capable AI model.
 *
 * SECURITY:
 * - Strictly advisory for authorized human reviewers — NEVER definitive proof
 *   of government-issued authenticity and NEVER used for automatic rejection.
 * - NEVER exposed to ordinary providers or public profiles.
 */
export interface IdentityScreeningReport {
  documentQuality: {
    overall: IdentityQualityRating;
    readability: IdentityQualityRating;
    expectedStructureDetected: boolean;
    requiredSidesComplete: boolean;
    sidesChecked: IdentityDocumentSide[];
    missingSides: IdentityDocumentSide[];
  };
  fieldConsistency: {
    nameConsistency: IdentityConsistencyRating;
    documentExpired: "not_expired" | "expired" | "unreadable";
    missingOrUnreadableFields: string[];
    visualInconsistenciesFlagged: boolean;
  };
  screeningFindings: IdentityScreeningFinding[];
  uncertainFields: string[];
  recommendedReviewPriority: IdentityReviewPriority;
  suggestedNextAction: IdentitySuggestedNextAction;
  reviewQueue: IdentityReviewQueue;
  analysisTimestamp: string;
  modelIdentifier: string;
  screeningVersion: string;
  screeningMode: IdentityScreeningMode;
  advisoryDisclaimer: string;
}

export interface ProviderSafeIdentityDocumentSummary {
  documentSide: IdentityDocumentSide;
  fileName: string;
  mimeType: AllowedIdentityMimeType;
  fileSizeBytes: number;
  createdAt: string;
}

/**
 * Strictly sanitized provider-facing identity status view.
 * NEVER contains AI screening scores, internal reviewer notes, reviewer IDs,
 * API errors, or private storage paths.
 */
export interface ProviderOwnIdentityStatus {
  hasProviderProfile: boolean;
  providerId: string | null;
  status: IdentityVerificationStatus;
  verifiedAt: string | null;
  totalVersions: number;
  canSubmit: boolean;
  submission: {
    id: string;
    documentType: IdentityDocumentType;
    submissionVersion: number;
    status: IdentityVerificationStatus;
    submittedAt: string;
    decisionAt: string | null;
    rejectionReason: string | null;
    resubmissionInstructions: string | null;
    documentsPurged: boolean;
    documents: ProviderSafeIdentityDocumentSummary[];
  } | null;
}

export interface AdminIdentityQueueSummary {
  total: number;
  pendingReview: number;
  readyQuickReview: number;
  detailedReview: number;
  resubmissionSuggested: number;
  technicalFailure: number;
  resubmissionRequired: number;
  approved: number;
  rejected: number;
  assignedToMe: number;
}

export interface AdminIdentityReviewerOption {
  id: string;
  fullName: string;
}

export interface AdminIdentityQueueItem {
  id: string;
  providerId: string;
  userId: string;
  providerDisplayName: string;
  providerSlug: string;
  providerCity: string | null;
  providerProfileVerificationStatus: string;
  ownerName: string;
  ownerEmail: string | null;
  ownerAccountStatus: "active" | "suspended";
  documentType: IdentityDocumentType;
  submissionVersion: number;
  status: IdentityVerificationStatus;
  screeningStatus: IdentityScreeningStatus;
  reviewQueue: IdentityReviewQueue;
  reviewPriority: IdentityReviewPriority;
  assignedReviewerId: string | null;
  assignedReviewerName: string | null;
  assignedAt: string | null;
  reviewerId: string | null;
  reviewerName: string | null;
  decision: IdentityReviewDecision | null;
  decisionAt: string | null;
  screeningModel: string | null;
  screeningVersion: string | null;
  screeningCompletedAt: string | null;
  submittedAt: string;
  documentsCount: number;
  legalHold: boolean;
  documentsPurged: boolean;
}

export interface AdminIdentityQueueFilters {
  search?: string;
  status?: "all" | "pending_review" | IdentityVerificationStatus;
  reviewQueue?: "all" | IdentityReviewQueue;
  priority?: "all" | IdentityReviewPriority;
  assignedFilter?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminIdentityQueueResult {
  items: AdminIdentityQueueItem[];
  totalCount: number;
  summary: AdminIdentityQueueSummary;
  reviewers: AdminIdentityReviewerOption[];
  page: number;
  pageSize: number;
  totalPages: number;
}

export interface AdminIdentityDocumentMetadata {
  id: string;
  documentSide: IdentityDocumentSide;
  fileName: string;
  mimeType: AllowedIdentityMimeType;
  fileSizeBytes: number;
  imageWidth: number | null;
  imageHeight: number | null;
  metadataStripped: boolean;
  createdAt: string;
}

export interface AdminIdentityVersionHistoryItem {
  id: string;
  submissionVersion: number;
  documentType: IdentityDocumentType;
  status: IdentityVerificationStatus;
  reviewQueue: IdentityReviewQueue;
  submittedAt: string;
  decision: IdentityReviewDecision | null;
  decisionAt: string | null;
}

export interface AdminIdentityAuditLogItem {
  id: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: "provider" | "reviewer" | "system";
  action: string;
  previousStatus: string | null;
  newStatus: string | null;
  reason: string | null;
  createdAt: string;
}

export interface AdminIdentitySubmissionDetail {
  id: string;
  providerId: string;
  userId: string;
  documentType: IdentityDocumentType;
  submissionVersion: number;
  status: IdentityVerificationStatus;
  screeningStatus: IdentityScreeningStatus;
  reviewQueue: IdentityReviewQueue;
  reviewPriority: IdentityReviewPriority;
  assignedReviewerId: string | null;
  assignedReviewerName: string | null;
  assignedAt: string | null;
  reviewerId: string | null;
  reviewerName: string | null;
  decision: IdentityReviewDecision | null;
  decisionAt: string | null;
  rejectionReason: string | null;
  resubmissionInstructions: string | null;
  internalReviewNotes: string | null;
  screeningReport: IdentityScreeningReport | null;
  screeningModel: string | null;
  screeningVersion: string | null;
  screeningCompletedAt: string | null;
  submittedAt: string;
  retentionDeleteAfter: string | null;
  legalHold: boolean;
  legalHoldReason: string | null;
  documentsPurged: boolean;
  provider: {
    id: string;
    userId: string;
    displayName: string;
    slug: string;
    city: string | null;
    area: string | null;
    profileVerificationStatus: string;
    identityVerificationStatus: IdentityVerificationStatus;
    identityVerifiedAt: string | null;
    ownerName: string;
    ownerEmail: string | null;
    ownerAccountStatus: "active" | "suspended";
  };
  documents: AdminIdentityDocumentMetadata[];
  versions: AdminIdentityVersionHistoryItem[];
  auditLogs: AdminIdentityAuditLogItem[];
  latestJob: {
    id: string;
    status: string;
    screeningMode: IdentityScreeningMode;
    attemptCount: number;
    maxAttempts: number;
    lastErrorCode: string | null;
    completedAt: string | null;
    createdAt: string;
  } | null;
}

export interface AdminDecideIdentityInput {
  submissionId: string;
  decision: IdentityReviewDecision;
  expectedVersion: number;
  rejectionReason?: string | null;
  resubmissionInstructions?: string | null;
  internalNotes?: string | null;
}

export interface AdminDecideIdentityResult {
  submissionId: string;
  providerId: string;
  previousStatus: IdentityVerificationStatus;
  status: IdentityVerificationStatus;
  decision: IdentityReviewDecision;
  reviewerId: string;
  decisionAt: string;
  retentionDeleteAfter: string | null;
  notificationId: string | null;
  auditLogId: string | null;
}
