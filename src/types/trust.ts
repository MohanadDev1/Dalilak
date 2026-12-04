/**
 * Shared Marketplace Trust Engine, Transaction Success Metrics,
 * Append-Only Violation Ledger & Progressive Enforcement Types (WP06).
 *
 * Strictly separates unrelated trust dimensions:
 * 1. Identity verification status (never implies service quality guarantee)
 * 2. Transaction success rate (authoritative finalized orders, min sample size = 10)
 * 3. Customer rating & review count
 * 4. Confirmed transaction count
 * 5. Proven misconduct points (append-only ledger, approved only, never raw reports/AI)
 * 6. Active account restrictions (user-scoped so mode switching cannot evade)
 */

export type TrustViolationCategory =
  | "proven_payment_evidence_fraud"
  | "proven_delivery_fraud"
  | "confirmed_harassment_or_abuse"
  | "confirmed_impersonation"
  | "confirmed_transaction_manipulation"
  | "repeated_intentional_non_delivery"
  | "proven_reporting_or_dispute_abuse";

export type TrustViolationSeverity = "low" | "medium" | "high" | "critical";

export type TrustRoleContext = "customer" | "provider" | "both";

export type TrustLedgerEntryKind = "violation" | "reversal";

export type TrustApprovalStatus = "approved" | "pending_approval" | "rejected";

export type TrustAppealStatus = "none" | "pending" | "upheld" | "overturned";

export type TrustStandingTier =
  | "normal"
  | "formal_warning"
  | "targeted_restriction"
  | "transaction_restriction"
  | "temporary_suspension"
  | "elevated_review";

export type TrustRestrictionType =
  | "formal_warning"
  | "restrict_new_requests"
  | "restrict_accept_orders"
  | "restrict_create_services"
  | "restrict_publish_services"
  | "restrict_new_transactions"
  | "restrict_messaging"
  | "temporary_suspension"
  | "elevated_review_hold";

export type TrustCapability =
  | "create_service_request"
  | "accept_order"
  | "create_service"
  | "publish_service"
  | "initiate_transaction"
  | "send_message";

export interface PublicProviderTrustMetrics {
  providerId: string;
  successfulCount: number;
  providerFailureCount: number;
  eligibleFinalizedCount: number;
  successRatePercent: number | null;
  minSampleSize: number;
  hasSufficientSample: boolean;
  calculationPeriod: string;
  identityVerificationStatus: string;
}

export interface TrustEnforcementThresholds {
  normalMax: number;
  warningMax: number;
  targetedRestrictionMax: number;
  transactionRestrictionMax: number;
  temporarySuspensionMax: number;
  elevatedReviewMin: number;
}

export interface TrustViolationPolicyEntry {
  severity: TrustViolationSeverity;
  points: number;
  expirationDays: number;
  requiresApproval: boolean;
  appealAvailable: boolean;
  applicableRestrictions: readonly TrustRestrictionType[];
}

export interface TrustEnforcementPolicy {
  policyVersion: number;
  minSampleSize: number;
  successRateWindowDays: number | null;
  appealWindowDays: number;
  thresholds: TrustEnforcementThresholds;
  restrictionDurationsDays: {
    targetedRestriction: number;
    transactionRestriction: number;
    temporarySuspension: number;
  };
  violationCatalog: Record<TrustViolationCategory, TrustViolationPolicyEntry>;
}

export interface UserTrustViolationItem {
  id: string;
  caseCode: string;
  entryKind: TrustLedgerEntryKind;
  reversesEntryId: string | null;
  roleContext: TrustRoleContext;
  violationCategory: TrustViolationCategory;
  severity: TrustViolationSeverity;
  points: number;
  policyVersion: number;
  participantVisibleReason: string;
  effectiveAt: string;
  expiresAt: string | null;
  appealStatus: TrustAppealStatus;
  appealEligibleUntil: string | null;
  appealDecisionNote: string | null;
  appealDecidedAt: string | null;
}

export interface UserTrustRestrictionItem {
  id: string;
  restrictionType: TrustRestrictionType;
  roleScope: TrustRoleContext;
  source: "progressive_engine" | "manual_admin";
  reasonVisible: string;
  isActive: boolean;
  startsAt: string;
  expiresAt: string | null;
  liftedAt: string | null;
}

export interface UserTrustCenterData {
  accountStatus: string;
  activePoints: number;
  thresholds: {
    normal_max?: number;
    warning_max?: number;
    targeted_restriction_max?: number;
    transaction_restriction_max?: number;
    temporary_suspension_max?: number;
    elevated_review_min?: number;
  };
  policyVersion: number;
  violations: readonly UserTrustViolationItem[];
  restrictions: readonly UserTrustRestrictionItem[];
  providerMetrics: {
    successfulCount: number;
    eligibleFinalizedCount: number;
    successRatePercent: number | null;
    minSampleSize: number;
    hasSufficientSample: boolean;
    calculationPeriod: string;
    identityVerificationStatus: string;
  } | null;
}

export interface TrustCapabilityEvaluation {
  allowed: boolean;
  reasonCode?: string;
  restrictionId?: string;
  restrictionType?: TrustRestrictionType;
  roleScope?: TrustRoleContext;
  reasonVisible?: string;
  expiresAt?: string | null;
}

export interface AdminTrustLedgerItem {
  id: string;
  caseCode: string;
  subjectUserId: string;
  subjectName: string | null;
  roleContext: TrustRoleContext;
  entryKind: TrustLedgerEntryKind;
  reversesEntryId: string | null;
  violationCategory: TrustViolationCategory;
  severity: TrustViolationSeverity;
  points: number;
  policyVersion: number;
  evidenceReference: string;
  findingsSummary: string;
  participantVisibleReason: string;
  decisionMakerId: string;
  decisionMakerName: string | null;
  approvalStatus: TrustApprovalStatus;
  approvedByName: string | null;
  effectiveAt: string;
  expiresAt: string | null;
  appealStatus: TrustAppealStatus;
  appealReason: string | null;
  appealDecisionNote: string | null;
  relatedDisputeId: string | null;
  relatedSafetyReportId: string | null;
  createdAt: string;
}
