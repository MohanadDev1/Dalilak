import type {
  FinancialAgreementStatus,
  OverallRequestPaymentStatus,
  PaymentReceiptStatus,
  PaymentTimingOption,
  RequestPaymentGateSnapshot,
} from "@/features/payments/types";
import type {
  DeliveryExternalLink,
  DeliveryMode,
  DeliveryReviewStatus,
  DisputeResolutionOutcome,
  DisputeStatus,
  ProviderDeliveryPreference,
  ProviderVerificationStatus,
  RequestDisputeItem,
  ServicePricingModel,
  ServicePublicationStatus,
} from "@/types";

export type AdminRequestStatus =
  | "pending"
  | "accepted"
  | "in_progress"
  | "delivered"
  | "revision_requested"
  | "completed"
  | "rejected"
  | "cancelled";

export type AdminRequestStatusFilter = "all" | AdminRequestStatus;

export type AdminRequestExpiryState =
  | "none"
  | "within_window"
  | "expiring_soon"
  | "overdue";

export type AdminRequestExpiryFilter = "all" | "overdue" | "expiring_soon";

export type AdminRequestHistoryActorType =
  | "customer"
  | "provider"
  | "admin"
  | "system";

export interface AdminRequestStats {
  total: number;
  pending: number;
  accepted: number;
  inProgress: number;
  delivered: number;
  revisionRequested: number;
  completed: number;
  rejected: number;
  cancelled: number;
  activeDisputes?: number;
  evidenceHolds?: number;
  overduePending: number;
  expiringSoonPending: number;
}

export interface AdminRequestCustomerSummary {
  id: string;
  fullName: string;
  email: string | null;
  avatarUrl: string | null;
  accountStatus: "active" | "suspended";
  city?: string | null;
}

export interface AdminRequestProviderSummary {
  id: string;
  userId: string;
  displayName: string;
  slug: string;
  verificationStatus: ProviderVerificationStatus;
  avatarUrl: string | null;
  isPublished?: boolean;
  accountStatus?: "active" | "suspended";
  city?: string | null;
}

export interface AdminRequestServiceSummary {
  id: string;
  slug: string;
  titleAr: string;
  titleEn: string | null;
  pricingModel?: ServicePricingModel;
  priceAmount?: number | null;
  currencyCode?: string;
  pricingUnit?: string | null;
  status?: ServicePublicationStatus;
  categoryNameAr?: string | null;
  categoryNameEn?: string | null;
}

export interface AdminRequestListItem {
  id: string;
  status: AdminRequestStatus;
  deliveryType: ProviderDeliveryPreference;
  location: string | null;
  description: string;
  agreedAmount: number | null;
  agreedCurrency: string;
  paymentTiming: PaymentTimingOption;
  agreementStatus?: FinancialAgreementStatus;
  paymentStatus: OverallRequestPaymentStatus;
  receiptsCount: number;
  pendingReceiptsCount: number;
  deliveriesCount?: number;
  disputesCount?: number;
  hasActiveDispute?: boolean;
  evidencePreservationHold?: boolean;
  createdAt: string;
  updatedAt: string;
  autoCancelAt: string | null;
  expiryState: AdminRequestExpiryState;
  canForceCancel: boolean;
  customer: AdminRequestCustomerSummary;
  provider: AdminRequestProviderSummary;
  service: AdminRequestServiceSummary;
}

export interface AdminRequestCustomerFilterOption {
  id: string;
  fullName: string;
  email: string | null;
}

export interface AdminRequestProviderFilterOption {
  id: string;
  displayName: string;
}

export interface AdminRequestFilterOptions {
  customers: AdminRequestCustomerFilterOption[];
  providers: AdminRequestProviderFilterOption[];
}

export interface AdminRequestListFilters {
  search?: string;
  status?: AdminRequestStatusFilter;
  expiryState?: AdminRequestExpiryFilter;
  customerId?: string;
  providerId?: string;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminRequestListResult {
  items: AdminRequestListItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  autoCancelDays: number;
  warningHours: number;
  stats: AdminRequestStats;
  filterOptions: AdminRequestFilterOptions;
}

export interface AdminRequestPaymentReceipt {
  id: string;
  senderName: string;
  transferChannelName: string;
  transferredAmount: number;
  currencyCode: string;
  transferReference: string | null;
  transferDate: string;
  customerNote: string | null;
  customerTransferConfirmedAt?: string | null;
  receiptFileName: string;
  receiptMimeType: string;
  receiptFileSize: number;
  status: PaymentReceiptStatus;
  reviewedAt: string | null;
  reviewerName: string | null;
  providerReviewNote: string | null;
  rejectionReason: string | null;
  createdAt: string;
}

export interface AdminRequestPaymentInfo {
  agreedAmount: number | null;
  agreedCurrency: string;
  paymentTiming: PaymentTimingOption;
  upfrontRequiredAmount?: number;
  agreementStatus?: FinancialAgreementStatus;
  agreementVersion?: number;
  agreementIsFree?: boolean;
  agreementApprovedAt?: string | null;
  paymentTermsNote: string | null;
  overallStatus: OverallRequestPaymentStatus;
  paymentGate?: RequestPaymentGateSnapshot | null;
  receipts: AdminRequestPaymentReceipt[];
}

export interface AdminRequestDeliveryFile {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  createdAt: string;
}

export interface AdminRequestDeliverySummary {
  id: string;
  versionNumber: number;
  deliveryMode: DeliveryMode;
  summary: string;
  completionProofNote: string | null;
  externalLinks: DeliveryExternalLink[];
  reviewStatus: DeliveryReviewStatus;
  customerFeedback: string | null;
  submittedByName: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  createdAt: string;
  files: AdminRequestDeliveryFile[];
}

export interface AdminRequestHistoryEntry {
  id: string;
  previousStatus: AdminRequestStatus | null;
  newStatus: AdminRequestStatus;
  actorType: AdminRequestHistoryActorType;
  changedBy: string | null;
  actorName: string | null;
  reasonCode: string | null;
  reason: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

export interface AdminRequestAuditEntry {
  id: string;
  actionType: string;
  reason: string | null;
  previousData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  adminId: string;
  adminName: string;
  createdAt: string;
}

export interface AdminRequestDetail {
  id: string;
  status: AdminRequestStatus;
  description: string;
  location: string | null;
  deliveryType: ProviderDeliveryPreference;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  completedBy?: string | null;
  completedByName?: string | null;
  hasActiveDispute?: boolean;
  evidencePreservationHold?: boolean;
  activeDisputeId?: string | null;
  autoCancelDays: number;
  warningHours: number;
  autoCancelAt: string | null;
  expiryState: AdminRequestExpiryState;
  canForceCancel: boolean;
  customer: AdminRequestCustomerSummary;
  provider: AdminRequestProviderSummary;
  service: AdminRequestServiceSummary;
  payment: AdminRequestPaymentInfo;
  deliveries?: AdminRequestDeliverySummary[];
  disputes?: RequestDisputeItem[];
  history: AdminRequestHistoryEntry[];
  canReadAudit: boolean;
  auditLogs: AdminRequestAuditEntry[];
}

export interface AdminForceCancelRequestInput {
  requestId: string;
  reason: string;
}

export interface AdminForceCancelRequestResult {
  requestId: string;
  previousStatus: AdminRequestStatus;
  status: "cancelled";
  actorType: "admin";
  historyEntryId: string | null;
  auditLogId: string | null;
}

export interface AdminResolveDisputeResult {
  disputeId: string;
  requestId: string;
  disputeStatus: DisputeStatus;
  resolutionOutcome: DisputeResolutionOutcome;
  orderStatus: AdminRequestStatus;
  evidencePreservationHold: boolean;
  auditLogId: string | null;
}

export interface AdminSetEvidenceHoldResult {
  requestId: string;
  evidencePreservationHold: boolean;
  auditLogId: string | null;
}
