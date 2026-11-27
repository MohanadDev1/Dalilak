/**
 * Shared Local Transfer Payment & Receipt Verification Types (Task T-050).
 */

export type ProviderPaymentMethodType =
  | "kuraimi"
  | "yemeni_bank"
  | "exchange_company"
  | "local_network";

export type PaymentCurrencyCode = "YER" | "SAR" | "USD";

export type PaymentTimingOption =
  | "agreed_with_provider"
  | "upfront_full"
  | "partial_deposit"
  | "upon_completion"
  | "not_required_yet";

export type PaymentReceiptStatus =
  | "pending_review"
  | "confirmed"
  | "rejected";

/**
 * Independent request-level payment status (Requirement ثالثاً.6 & خامساً.2).
 * Completely decoupled from `service_requests.status`.
 */
export type OverallRequestPaymentStatus =
  | "not_uploaded"
  | "pending_review"
  | "confirmed"
  | "rejected";

export type AllowedReceiptMimeType =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "application/pdf";

export type PaymentAuditActionType =
  | "receipt_uploaded"
  | "payment_confirmed"
  | "receipt_rejected";

export interface ProviderPaymentMethodItem {
  id: string;
  providerId: string;
  methodType: ProviderPaymentMethodType;
  providerName: string;
  beneficiaryName: string;
  accountIdentifier: string;
  accountLabel: string | null;
  currencyCode: PaymentCurrencyCode;
  instructions: string | null;
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface UpsertProviderPaymentMethodInput {
  id?: string;
  methodType: ProviderPaymentMethodType;
  providerName: string;
  beneficiaryName: string;
  accountIdentifier: string;
  accountLabel?: string | null;
  currencyCode: PaymentCurrencyCode;
  instructions?: string | null;
  isActive?: boolean;
}

export interface RequestPaymentTerms {
  agreedAmount: number | null;
  agreedCurrency: PaymentCurrencyCode;
  paymentTiming: PaymentTimingOption;
  paymentTermsNote: string | null;
}

export interface UpdateRequestPaymentTermsInput {
  requestId: string;
  agreedAmount: number | null;
  agreedCurrency: PaymentCurrencyCode;
  paymentTiming: PaymentTimingOption;
  paymentTermsNote?: string | null;
}

export interface PaymentReceiptItem {
  id: string;
  requestId: string;
  customerId: string;
  providerId: string;
  paymentMethodId: string | null;
  uploadedBy: string;
  uploadedByName: string | null;
  transferredAmount: number;
  currencyCode: PaymentCurrencyCode;
  transferChannelName: string;
  transferReference: string | null;
  transferDate: string;
  senderName: string;
  customerNote: string | null;
  receiptFileName: string;
  receiptMimeType: AllowedReceiptMimeType;
  receiptFileSize: number;
  status: PaymentReceiptStatus;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  rejectionReason: string | null;
  providerReviewNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentReceiptAuditLogItem {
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

export interface RequestPaymentCoordinationData {
  requestId: string;
  overallPaymentStatus: OverallRequestPaymentStatus;
  terms: RequestPaymentTerms;
  availableMethods: readonly ProviderPaymentMethodItem[];
  receipts: readonly PaymentReceiptItem[];
  auditLogs: readonly PaymentReceiptAuditLogItem[];
  confirmedTotalsByCurrency: Readonly<Record<string, number>>;
  pendingReceiptsCount: number;
  confirmedReceiptsCount: number;
  rejectedReceiptsCount: number;
}

export interface ReviewPaymentReceiptInput {
  receiptId: string;
  decision: "confirmed" | "rejected";
  rejectionReason?: string | null;
  providerReviewNote?: string | null;
}
