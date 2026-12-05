import type {
  AllowedReceiptMimeType,
  ConfigurablePaymentTimingOption,
  PaymentCurrencyCode,
  PaymentTimingOption,
  ProviderPaymentMethodType,
} from "./types";

export const PAYMENT_RECEIPTS_BUCKET = "payment-receipts";

/**
 * Maximum file size per transfer receipt upload: 5 MB (1 file per transfer submission).
 */
export const MAX_RECEIPT_FILE_BYTES = 5 * 1024 * 1024;

/**
 * Short-lived signed URL TTL (seconds) for private receipt viewing.
 */
export const RECEIPT_SIGNED_URL_TTL_SECONDS = 300;

/**
 * Maximum active/total receiving methods per provider to keep checkout clean.
 */
export const MAX_PROVIDER_PAYMENT_METHODS = 12;

export const ALLOWED_RECEIPT_MIME_TYPES: readonly AllowedReceiptMimeType[] = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
] as const;

export const RECEIPT_MIME_TO_EXTENSION: Readonly<
  Record<AllowedReceiptMimeType, string>
> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
} as const;

export const PROVIDER_PAYMENT_METHOD_TYPES = [
  "kuraimi",
  "yemeni_bank",
  "exchange_company",
  "local_network",
] as const satisfies readonly ProviderPaymentMethodType[];

export const PAYMENT_CURRENCIES = [
  "YER",
  "SAR",
  "USD",
] as const satisfies readonly PaymentCurrencyCode[];

export const PAYMENT_TIMING_OPTIONS = [
  "agreed_with_provider",
  "upfront_full",
  "partial_deposit",
  "upon_completion",
  "free_service",
  "not_required_yet",
] as const satisfies readonly PaymentTimingOption[];

export const CONFIGURABLE_PAYMENT_TIMING_OPTIONS = [
  "upfront_full",
  "partial_deposit",
  "upon_completion",
  "free_service",
] as const satisfies readonly ConfigurablePaymentTimingOption[];

export const PAYMENT_ERROR_CODES = {
  SUPABASE_NOT_CONFIGURED: "PAYMENT_SUPABASE_NOT_CONFIGURED",
  UNAUTHORIZED: "PAYMENT_UNAUTHORIZED",
  FORBIDDEN: "PAYMENT_FORBIDDEN",
  VALIDATION_ERROR: "PAYMENT_VALIDATION_ERROR",
  NOT_FOUND: "PAYMENT_NOT_FOUND",
  LIMIT_REACHED: "PAYMENT_METHOD_LIMIT_REACHED",
  REQUEST_NOT_ELIGIBLE: "PAYMENT_REQUEST_NOT_ELIGIBLE",
  INVALID_FILE_TYPE: "PAYMENT_INVALID_FILE_TYPE",
  FILE_TOO_LARGE: "PAYMENT_FILE_TOO_LARGE",
  UPLOAD_FAILED: "PAYMENT_UPLOAD_FAILED",
  ALREADY_REVIEWED: "PAYMENT_RECEIPT_ALREADY_REVIEWED",
  SAVE_FAILED: "PAYMENT_SAVE_FAILED",
  AGREEMENT_ALREADY_APPROVED: "PAYMENT_AGREEMENT_ALREADY_APPROVED",
  AGREEMENT_NOT_PROPOSED: "PAYMENT_AGREEMENT_NOT_PROPOSED",
  AGREEMENT_NOT_APPROVED: "PAYMENT_AGREEMENT_NOT_APPROVED",
  AGREEMENT_VERSION_MISMATCH: "PAYMENT_AGREEMENT_VERSION_MISMATCH",
  CONFIRMED_RECEIPT_EXISTS: "PAYMENT_CONFIRMED_RECEIPT_EXISTS",
  INVALID_DEPOSIT_AMOUNT: "PAYMENT_INVALID_DEPOSIT_AMOUNT",
  DUPLICATE_TRANSFER_REFERENCE: "PAYMENT_DUPLICATE_TRANSFER_REFERENCE",
  PENDING_RECEIPT_EXISTS: "PAYMENT_PENDING_RECEIPT_EXISTS",
  PAYMENT_ALREADY_SATISFIED: "PAYMENT_ALREADY_SATISFIED",
  FREE_SERVICE_NO_RECEIPT: "PAYMENT_FREE_SERVICE_NO_RECEIPT",
  REMOTE_PAYMENT_METHOD_REQUIRED: "PAYMENT_REMOTE_METHOD_REQUIRED",
  INVALID_ACCOUNT_FORMAT: "PAYMENT_INVALID_ACCOUNT_FORMAT",
  TRANSFER_CONFIRMATION_REQUIRED: "PAYMENT_TRANSFER_CONFIRMATION_REQUIRED",
  STAGED_RECEIPT_MISSING: "PAYMENT_STAGED_RECEIPT_MISSING",
  MIGRATION_REQUIRED: "PAYMENT_MIGRATION_REQUIRED",
} as const;
