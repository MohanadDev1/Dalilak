import type {
  DeliveryExternalLink,
  DeliveryMode,
  DeliveryReviewStatus,
  RequestDisputeItem,
} from "@/types";
import type {
  AllowedReceiptMimeType,
  FinancialAgreementStatus,
  PaymentAuditActionType,
  PaymentCurrencyCode,
  PaymentReceiptStatus,
  PaymentTimingOption,
  ProviderPaymentMethodType,
  RequestPaymentGateSnapshot,
} from "@/types/payment";

export type AdminPaymentStatusFilter = "all" | PaymentReceiptStatus;

export type AdminPaymentCurrencyFilter = "all" | PaymentCurrencyCode;

export interface AdminPaymentCustomerSummary {
  id: string;
  fullName: string;
  email: string | null;
  accountStatus: "active" | "suspended";
}

export interface AdminPaymentProviderSummary {
  id: string;
  userId: string;
  displayName: string;
  slug: string;
  verificationStatus: "unverified" | "pending" | "verified" | "rejected";
}

/**
 * Minimized payment method metadata for administrative oversight.
 * Never exposes full raw financial account numbers in list views; detail views
 * receive only a masked suffix (`maskedAccountIdentifier`).
 */
export interface AdminPaymentMethodSummary {
  id: string;
  methodType: ProviderPaymentMethodType;
  providerName: string;
  accountLabel: string | null;
  maskedAccountIdentifier: string | null;
  currencyCode: PaymentCurrencyCode;
  isActive: boolean;
}

export interface AdminPaymentRequestSummary {
  id: string;
  status: string;
  agreedAmount: number | null;
  agreedCurrency: PaymentCurrencyCode;
  paymentTiming: PaymentTimingOption;
  upfrontRequiredAmount?: number;
  agreementStatus?: FinancialAgreementStatus;
  agreementVersion?: number;
  agreementIsFree?: boolean;
  agreementApprovedAt?: string | null;
  completedAt?: string | null;
  hasActiveDispute?: boolean;
  evidencePreservationHold?: boolean;
  currentDeliveryId?: string | null;
  paymentGate?: RequestPaymentGateSnapshot | null;
  serviceId: string | null;
  serviceTitleAr: string | null;
  serviceTitleEn: string | null;
}

export interface AdminPaymentDeliveryFile {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  createdAt: string;
}

export interface AdminPaymentDeliverySummary {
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
  files: AdminPaymentDeliveryFile[];
}

export interface AdminPaymentStatusHistoryEntry {
  id: string;
  previousStatus: string | null;
  newStatus: string;
  actorType: "customer" | "provider" | "admin" | "system";
  actorName: string | null;
  reasonCode: string | null;
  reason: string | null;
  createdAt: string;
}

export interface AdminPaymentTriageFlags {
  isOverdue48h: boolean;
  pendingHours: number;
  requestRejectedReceiptsCount: number;
  hasRepeatedRejections: boolean;
  severity: "none" | "warning" | "high";
}

export interface AdminPaymentReceiptListItem {
  id: string;
  requestId: string;
  transferredAmount: number;
  currencyCode: PaymentCurrencyCode;
  transferChannelName: string;
  transferReference: string | null;
  transferDate: string;
  senderName: string;
  receiptFileName: string;
  receiptMimeType: AllowedReceiptMimeType;
  receiptFileSize: number;
  status: PaymentReceiptStatus;
  reviewedAt: string | null;
  rejectionReason: string | null;
  createdAt: string;
  updatedAt: string;
  customer: AdminPaymentCustomerSummary;
  provider: AdminPaymentProviderSummary;
  paymentMethod: AdminPaymentMethodSummary | null;
  request: AdminPaymentRequestSummary | null;
  triage: AdminPaymentTriageFlags;
}

export interface AdminPaymentStats {
  total: number;
  pendingReview: number;
  confirmed: number;
  rejected: number;
  overdue48h: number;
}

export interface AdminPaymentListFilters {
  search?: string;
  status?: AdminPaymentStatusFilter;
  currency?: AdminPaymentCurrencyFilter;
  overdueOnly?: boolean;
  dateFrom?: string;
  dateTo?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminPaymentListResult {
  items: AdminPaymentReceiptListItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  stats: AdminPaymentStats;
}

export interface AdminPaymentAuditLogEntry {
  id: string;
  receiptId: string;
  requestId: string;
  actorId: string;
  actorName: string | null;
  actorRole: "customer" | "provider" | "admin";
  action: PaymentAuditActionType;
  previousStatus: PaymentReceiptStatus | null;
  newStatus: PaymentReceiptStatus;
  reason: string | null;
  amountSnapshot: number;
  currencySnapshot: PaymentCurrencyCode;
  createdAt: string;
}

export interface AdminPaymentSiblingReceiptSummary {
  id: string;
  transferredAmount: number;
  currencyCode: PaymentCurrencyCode;
  transferChannelName: string;
  transferReference: string | null;
  status: PaymentReceiptStatus;
  rejectionReason: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface AdminPaymentReceiptDetail {
  id: string;
  requestId: string;
  transferredAmount: number;
  currencyCode: PaymentCurrencyCode;
  transferChannelName: string;
  transferReference: string | null;
  transferDate: string;
  senderName: string;
  customerNote: string | null;
  customerTransferConfirmedAt?: string | null;
  receiptFileName: string;
  receiptMimeType: AllowedReceiptMimeType;
  receiptFileSize: number;
  status: PaymentReceiptStatus;
  uploadedBy: string;
  uploadedByName: string | null;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  providerReviewNote: string | null;
  createdAt: string;
  updatedAt: string;
  customer: AdminPaymentCustomerSummary;
  provider: AdminPaymentProviderSummary;
  paymentMethod: AdminPaymentMethodSummary | null;
  request: AdminPaymentRequestSummary | null;
  triage: AdminPaymentTriageFlags;
  siblingReceipts: AdminPaymentSiblingReceiptSummary[];
  deliveries: AdminPaymentDeliverySummary[];
  disputes: RequestDisputeItem[];
  statusHistory: AdminPaymentStatusHistoryEntry[];
  auditLogs: AdminPaymentAuditLogEntry[];
}

export interface AdminPaymentSignedUrlResult {
  signedUrl: string;
  mimeType: AllowedReceiptMimeType;
  fileName: string;
  expiresInSeconds: number;
}
