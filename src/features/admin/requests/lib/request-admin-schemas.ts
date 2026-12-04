import { z } from "zod";

import type {
  FinancialAgreementStatus,
  OverallRequestPaymentStatus,
  PaymentCurrencyCode,
  PaymentGateBlockReason,
  PaymentReceiptStatus,
  PaymentTimingOption,
  RequestPaymentGateSnapshot,
} from "@/features/payments/types";
import type {
  DisputeReasonCategory,
  DisputeResolutionOutcome,
  DisputeStatus,
  ProviderDeliveryPreference,
  ProviderVerificationStatus,
  RequestDisputeItem,
  ServicePricingModel,
  ServicePublicationStatus,
} from "@/types";
import type {
  AdminRequestAuditEntry,
  AdminRequestDetail,
  AdminRequestExpiryState,
  AdminRequestHistoryActorType,
  AdminRequestHistoryEntry,
  AdminRequestListItem,
  AdminRequestListResult,
  AdminRequestPaymentReceipt,
  AdminRequestStatus,
} from "../types";

export const ADMIN_REQUESTS_DEFAULT_PAGE_SIZE = 20;
export const ADMIN_REQUESTS_MAX_PAGE_SIZE = 100;
export const MIN_ADMIN_FORCE_CANCEL_REASON_LENGTH = 5;
export const MAX_ADMIN_FORCE_CANCEL_REASON_LENGTH = 500;
export const MIN_ADMIN_DISPUTE_NOTE_LENGTH = 10;
export const MAX_ADMIN_DISPUTE_NOTE_LENGTH = 2000;
export const MIN_ADMIN_EVIDENCE_HOLD_REASON_LENGTH = 10;
export const MAX_ADMIN_EVIDENCE_HOLD_REASON_LENGTH = 1000;

export const ADMIN_REQUESTS_ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  REASON_REQUIRED: "REASON_REQUIRED",
  NOT_FOUND: "NOT_FOUND",
  ALREADY_CANCELLED: "ALREADY_CANCELLED",
  TERMINAL_STATUS_FORBIDDEN: "TERMINAL_STATUS_FORBIDDEN",
  CONCURRENT_STATE_CHANGE: "CONCURRENT_STATE_CHANGE",
  DISPUTE_ALREADY_RESOLVED: "DISPUTE_ALREADY_RESOLVED",
  CONFLICT_OF_INTEREST: "CONFLICT_OF_INTEREST",
  ACTIVE_DISPUTE_REQUIRES_HOLD: "ACTIVE_DISPUTE_REQUIRES_HOLD",
  PAYMENT_GATE_BLOCKED: "PAYMENT_GATE_BLOCKED",
  DELIVERY_NOT_FOUND: "DELIVERY_NOT_FOUND",
  INVALID_STATUS_TRANSITION: "INVALID_STATUS_TRANSITION",
  MIGRATION_REQUIRED: "MIGRATION_REQUIRED",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  QUERY_FAILED: "QUERY_FAILED",
  ACTION_FAILED: "ACTION_FAILED",
} as const;

export type AdminRequestErrorCode =
  (typeof ADMIN_REQUESTS_ERROR_CODES)[keyof typeof ADMIN_REQUESTS_ERROR_CODES];

export const adminRequestUuidSchema = z.string().trim().uuid();

const optionalUuidSchema = z.preprocess(
  (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
  z.string().trim().uuid().optional(),
);

const optionalIsoDateSchema = z.preprocess(
  (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
  z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
);

export const adminRequestListFilterSchema = z.object({
  search: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined)),
  status: z
    .enum([
      "all",
      "pending",
      "accepted",
      "in_progress",
      "delivered",
      "revision_requested",
      "completed",
      "rejected",
      "cancelled",
    ])
    .optional()
    .default("all"),
  expiryState: z
    .enum(["all", "overdue", "expiring_soon"])
    .optional()
    .default("all"),
  customerId: optionalUuidSchema,
  providerId: optionalUuidSchema,
  dateFrom: optionalIsoDateSchema,
  dateTo: optionalIsoDateSchema,
  page: z.coerce.number().int().min(1).max(1000).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(ADMIN_REQUESTS_MAX_PAGE_SIZE)
    .optional()
    .default(ADMIN_REQUESTS_DEFAULT_PAGE_SIZE),
});

export interface AdminRequestValidationMessages {
  invalidId: string;
  reasonRequired: string;
  reasonMinLength: string;
  reasonMaxLength: string;
}

export function createAdminForceCancelSchema(
  messages: AdminRequestValidationMessages,
) {
  return z.object({
    requestId: z.string().trim().uuid(messages.invalidId),
    reason: z
      .string()
      .trim()
      .min(1, messages.reasonRequired)
      .min(MIN_ADMIN_FORCE_CANCEL_REASON_LENGTH, messages.reasonMinLength)
      .max(MAX_ADMIN_FORCE_CANCEL_REASON_LENGTH, messages.reasonMaxLength),
  });
}

export interface AdminDisputeValidationMessages {
  invalidId: string;
  noteRequired: string;
  noteMinLength: string;
  noteMaxLength: string;
}

export function createAdminResolveDisputeSchema(
  messages: AdminDisputeValidationMessages,
) {
  return z.object({
    disputeId: z.string().trim().uuid(messages.invalidId),
    resolutionOutcome: z.enum([
      "resume_normal_workflow",
      "admin_cancel_order",
      "exceptional_complete_order",
      "dismiss_dispute",
    ]),
    resolutionNote: z
      .string()
      .trim()
      .min(1, messages.noteRequired)
      .min(MIN_ADMIN_DISPUTE_NOTE_LENGTH, messages.noteMinLength)
      .max(MAX_ADMIN_DISPUTE_NOTE_LENGTH, messages.noteMaxLength),
    keepEvidenceHold: z.boolean().optional().default(false),
  });
}

export function createAdminEvidenceHoldSchema(
  messages: AdminDisputeValidationMessages,
) {
  return z.object({
    requestId: z.string().trim().uuid(messages.invalidId),
    hold: z.boolean(),
    reason: z
      .string()
      .trim()
      .min(1, messages.noteRequired)
      .min(MIN_ADMIN_EVIDENCE_HOLD_REASON_LENGTH, messages.noteMinLength)
      .max(MAX_ADMIN_EVIDENCE_HOLD_REASON_LENGTH, messages.noteMaxLength),
  });
}

/**
 * Normalizes any DB request status (including legacy `'declined'`) into the
 * canonical 6-value lifecycle union.
 */
export function normalizeAdminRequestStatus(
  status: string | null | undefined,
): AdminRequestStatus {
  const s = String(status ?? "")
    .trim()
    .toLowerCase();
  if (s === "accepted") return "accepted";
  if (s === "in_progress") return "in_progress";
  if (s === "delivered") return "delivered";
  if (s === "revision_requested") return "revision_requested";
  if (s === "completed") return "completed";
  if (s === "rejected" || s === "declined") return "rejected";
  if (s === "cancelled") return "cancelled";
  return "pending";
}

/**
 * Pure domain guard defining which request statuses permit Admin Force Cancel.
 * Terminal statuses (`completed`, `rejected`, `cancelled`) are strictly forbidden.
 */
export function canAdminForceCancelStatus(
  status: string | null | undefined,
): boolean {
  const normalized = normalizeAdminRequestStatus(status);
  return (
    normalized === "pending" ||
    normalized === "accepted" ||
    normalized === "in_progress" ||
    normalized === "delivered" ||
    normalized === "revision_requested"
  );
}

/**
 * Computes warning threshold (hours) and expiry classification for a pending
 * request relative to the configured `request_auto_cancel_days` policy.
 * Matches SQL `admin_list_service_requests` and `admin_get_request_detail`.
 */
export function computeWarningHoursForPolicy(autoCancelDays: number): number {
  const safeDays = Math.max(1, Math.min(365, Math.floor(autoCancelDays || 30)));
  return Math.min(72, Math.max(24, Math.floor((safeDays * 24) / 4)));
}

export function computePendingExpiryState(input: {
  status: string;
  createdAt: string;
  autoCancelDays: number;
  nowMs?: number;
}): {
  expiryState: AdminRequestExpiryState;
  autoCancelAt: string | null;
  warningHours: number;
} {
  const warningHours = computeWarningHoursForPolicy(input.autoCancelDays);
  if (normalizeAdminRequestStatus(input.status) !== "pending") {
    return { expiryState: "none", autoCancelAt: null, warningHours };
  }

  const createdMs = new Date(input.createdAt).getTime();
  if (!Number.isFinite(createdMs)) {
    return { expiryState: "within_window", autoCancelAt: null, warningHours };
  }

  const safeDays = Math.max(1, Math.min(365, Math.floor(input.autoCancelDays || 30)));
  const expiresMs = createdMs + safeDays * 24 * 60 * 60 * 1000;
  const nowMs = input.nowMs ?? Date.now();
  const autoCancelAt = new Date(expiresMs).toISOString();

  if (expiresMs <= nowMs) {
    return { expiryState: "overdue", autoCancelAt, warningHours };
  }
  if (expiresMs <= nowMs + warningHours * 60 * 60 * 1000) {
    return { expiryState: "expiring_soon", autoCancelAt, warningHours };
  }
  return { expiryState: "within_window", autoCancelAt, warningHours };
}

export interface ParsedAdminRequestRpcError {
  code: AdminRequestErrorCode;
  statusName?: string;
}

/**
 * Maps deterministic PostgreSQL RPC errors into safe domain error codes
 * without exposing raw SQL statements or internal schema details.
 */
export function parseAdminRequestRpcError(
  rawMessage: string | null | undefined,
): ParsedAdminRequestRpcError {
  const msg = String(rawMessage ?? "");

  const terminalMatch = msg.match(/TERMINAL_STATUS_FORBIDDEN:([a-z_]+)/i);
  if (terminalMatch) {
    return {
      code: ADMIN_REQUESTS_ERROR_CODES.TERMINAL_STATUS_FORBIDDEN,
      statusName: terminalMatch[1],
    };
  }

  if (msg.includes("ALREADY_CANCELLED:")) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.ALREADY_CANCELLED };
  }
  if (msg.includes("CONCURRENT_STATE_CHANGE:")) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.CONCURRENT_STATE_CHANGE };
  }
  if (msg.includes("DISPUTE_ALREADY_RESOLVED:")) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.DISPUTE_ALREADY_RESOLVED };
  }
  if (msg.includes("CONFLICT_OF_INTEREST:")) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.CONFLICT_OF_INTEREST };
  }
  if (msg.includes("ACTIVE_DISPUTE_REQUIRES_HOLD:")) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.ACTIVE_DISPUTE_REQUIRES_HOLD };
  }
  if (msg.includes("PAYMENT_GATE_BLOCKED:")) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.PAYMENT_GATE_BLOCKED };
  }
  if (
    msg.includes("DELIVERY_NOT_FOUND:") ||
    msg.includes("DELIVERY_NOT_PENDING_REVIEW:")
  ) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.DELIVERY_NOT_FOUND };
  }
  if (msg.includes("INVALID_STATUS_TRANSITION:")) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.INVALID_STATUS_TRANSITION };
  }
  if (msg.includes("FORBIDDEN:")) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.FORBIDDEN };
  }
  if (msg.includes("NOT_FOUND:")) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.NOT_FOUND };
  }
  if (msg.includes("REASON_REQUIRED:")) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.REASON_REQUIRED };
  }
  if (msg.includes("VALIDATION_ERROR:")) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.VALIDATION_ERROR };
  }
  if (msg.includes("Cannot transition request out of terminal status")) {
    return { code: ADMIN_REQUESTS_ERROR_CODES.TERMINAL_STATUS_FORBIDDEN };
  }

  return { code: ADMIN_REQUESTS_ERROR_CODES.ACTION_FAILED };
}

// ============================================================================
// Safe RPC Payload Mappers
// ============================================================================

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function asNumber(value: unknown, fallback = 0): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function parseDeliveryType(value: unknown): ProviderDeliveryPreference {
  if (value === "in_person" || value === "remote" || value === "both") {
    return value;
  }
  return "in_person";
}

function parseVerificationStatus(value: unknown): ProviderVerificationStatus {
  if (
    value === "unverified" ||
    value === "pending" ||
    value === "verified" ||
    value === "rejected"
  ) {
    return value;
  }
  return "unverified";
}

function parsePaymentTiming(value: unknown): PaymentTimingOption {
  if (
    value === "agreed_with_provider" ||
    value === "upfront_full" ||
    value === "partial_deposit" ||
    value === "upon_completion" ||
    value === "free_service" ||
    value === "not_required_yet"
  ) {
    return value;
  }
  return "agreed_with_provider";
}

function parseOverallPaymentStatus(
  value: unknown,
): OverallRequestPaymentStatus {
  if (
    value === "not_uploaded" ||
    value === "pending_review" ||
    value === "confirmed" ||
    value === "rejected"
  ) {
    return value;
  }
  return "not_uploaded";
}

function parseReceiptStatus(value: unknown): PaymentReceiptStatus {
  if (value === "confirmed" || value === "rejected") {
    return value;
  }
  return "pending_review";
}

function parseExpiryState(value: unknown): AdminRequestExpiryState {
  if (
    value === "none" ||
    value === "within_window" ||
    value === "expiring_soon" ||
    value === "overdue"
  ) {
    return value;
  }
  return "none";
}

function parseActorType(value: unknown): AdminRequestHistoryActorType {
  if (
    value === "customer" ||
    value === "provider" ||
    value === "admin" ||
    value === "system"
  ) {
    return value;
  }
  return "customer";
}

function parsePricingModel(value: unknown): ServicePricingModel | undefined {
  if (
    value === "fixed" ||
    value === "starting_at" ||
    value === "hourly" ||
    value === "custom_quote"
  ) {
    return value;
  }
  return undefined;
}

function parseServiceStatus(
  value: unknown,
): ServicePublicationStatus | undefined {
  if (value === "published" || value === "draft" || value === "inactive") {
    return value;
  }
  return undefined;
}

function parseAgreementStatus(value: unknown): FinancialAgreementStatus {
  if (value === "proposed" || value === "approved") return value;
  return "not_set";
}

function parseCurrencyCode(value: unknown): PaymentCurrencyCode {
  if (value === "SAR" || value === "USD") return value;
  return "YER";
}

function parsePaymentGateBlockReason(
  value: unknown,
): PaymentGateBlockReason | null {
  if (
    value === "agreement_not_configured" ||
    value === "agreement_pending_customer_approval" ||
    value === "missing_agreed_amount" ||
    value === "invalid_deposit_configuration" ||
    value === "upfront_payment_required" ||
    value === "deposit_payment_required" ||
    value === "full_payment_required"
  ) {
    return value;
  }
  return null;
}

function parsePaymentGateSnapshot(
  raw: unknown,
): RequestPaymentGateSnapshot | null {
  const rec = asRecord(raw);
  if (!rec) return null;

  return {
    agreementStatus: parseAgreementStatus(rec.agreement_status),
    agreementVersion: asNumber(rec.agreement_version, 0),
    agreementIsFree: asBoolean(rec.agreement_is_free, false),
    agreementLocked: asBoolean(rec.agreement_locked, false),
    paymentTiming: parsePaymentTiming(rec.payment_timing),
    agreedCurrency: parseCurrencyCode(rec.agreed_currency),
    totalAgreedAmount: asNullableNumber(rec.total_agreed_amount),
    upfrontRequiredAmount: asNumber(rec.upfront_required_amount, 0),
    confirmedAmount: asNumber(rec.confirmed_amount, 0),
    pendingReviewAmount: asNumber(rec.pending_review_amount, 0),
    remainingAmount: asNullableNumber(rec.remaining_amount),
    remainingBeforeStart: asNullableNumber(rec.remaining_before_start),
    mismatchedCurrencyConfirmedCount: asNumber(
      rec.mismatched_currency_confirmed_count,
      0,
    ),
    canStartExecution: asBoolean(rec.can_start_execution, false),
    startBlockReason: parsePaymentGateBlockReason(rec.start_block_reason),
    canCompleteOrder: asBoolean(rec.can_complete_order, false),
    completeBlockReason: parsePaymentGateBlockReason(rec.complete_block_reason),
  };
}

function parseDisputeCategory(value: unknown): DisputeReasonCategory {
  if (
    value === "delivery_quality" ||
    value === "non_delivery" ||
    value === "payment_disagreement" ||
    value === "unresponsive_party" ||
    value === "other"
  ) {
    return value;
  }
  return "other";
}

function parseDisputeStatus(value: unknown): DisputeStatus {
  if (
    value === "open" ||
    value === "under_review" ||
    value === "resolved_resume" ||
    value === "resolved_cancelled" ||
    value === "resolved_completed" ||
    value === "dismissed"
  ) {
    return value;
  }
  return "open";
}

function parseDisputeResolutionOutcome(
  value: unknown,
): DisputeResolutionOutcome | null {
  if (
    value === "resume_normal_workflow" ||
    value === "admin_cancel_order" ||
    value === "exceptional_complete_order" ||
    value === "dismiss_dispute"
  ) {
    return value;
  }
  return null;
}

function parseDisputeItems(raw: unknown): RequestDisputeItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map(asRecord)
    .filter(
      (d): d is Record<string, unknown> =>
        d !== null && typeof d.id === "string",
    )
    .map((d) => ({
      id: asString(d.id),
      requestId: asString(d.request_id),
      openedBy: asString(d.opened_by),
      openedByName: asNullableString(d.opened_by_name),
      openedByRole: d.opened_by_role === "provider" ? "provider" : "customer",
      reasonCategory: parseDisputeCategory(d.reason_category),
      summary: asString(d.summary),
      status: parseDisputeStatus(d.status),
      preserveEvidenceHold: asBoolean(d.preserve_evidence_hold, true),
      resolutionOutcome: parseDisputeResolutionOutcome(d.resolution_outcome),
      resolutionNote: asNullableString(d.resolution_note),
      resolvedBy: asNullableString(d.resolved_by),
      resolvedByName: asNullableString(d.resolved_by_name),
      resolvedAt: asNullableString(d.resolved_at),
      createdAt: asString(d.created_at),
      updatedAt: asString(d.updated_at),
    }));
}

function mapListItem(raw: unknown): AdminRequestListItem | null {
  const rec = asRecord(raw);
  if (!rec || typeof rec.id !== "string") return null;

  const customerRec = asRecord(rec.customer);
  const providerRec = asRecord(rec.provider);
  const serviceRec = asRecord(rec.service);
  const status = normalizeAdminRequestStatus(asString(rec.status));

  return {
    id: rec.id,
    status,
    deliveryType: parseDeliveryType(rec.delivery_type),
    location: asNullableString(rec.location),
    description: asString(rec.description),
    agreedAmount: asNullableNumber(rec.agreed_amount),
    agreedCurrency: asString(rec.agreed_currency, "YER"),
    paymentTiming: parsePaymentTiming(rec.payment_timing),
    agreementStatus: parseAgreementStatus(rec.agreement_status),
    paymentStatus: parseOverallPaymentStatus(rec.payment_status),
    receiptsCount: asNumber(rec.receipts_count, 0),
    pendingReceiptsCount: asNumber(rec.pending_receipts_count, 0),
    deliveriesCount: asNumber(rec.deliveries_count, 0),
    disputesCount: asNumber(rec.disputes_count, 0),
    hasActiveDispute: asBoolean(rec.has_active_dispute, false),
    evidencePreservationHold: asBoolean(rec.evidence_preservation_hold, false),
    createdAt: asString(rec.created_at),
    updatedAt: asString(rec.updated_at),
    autoCancelAt: asNullableString(rec.auto_cancel_at),
    expiryState: parseExpiryState(rec.expiry_state),
    canForceCancel: asBoolean(
      rec.can_force_cancel,
      canAdminForceCancelStatus(status),
    ),
    customer: {
      id: asString(customerRec?.id),
      fullName: asString(customerRec?.full_name),
      email: asNullableString(customerRec?.email),
      avatarUrl: asNullableString(customerRec?.avatar_url),
      accountStatus:
        customerRec?.account_status === "suspended" ? "suspended" : "active",
    },
    provider: {
      id: asString(providerRec?.id),
      userId: asString(providerRec?.user_id),
      displayName: asString(providerRec?.display_name),
      slug: asString(providerRec?.slug),
      verificationStatus: parseVerificationStatus(
        providerRec?.verification_status,
      ),
      avatarUrl: asNullableString(providerRec?.avatar_url),
    },
    service: {
      id: asString(serviceRec?.id),
      slug: asString(serviceRec?.slug),
      titleAr: asString(serviceRec?.title_ar),
      titleEn: asNullableString(serviceRec?.title_en),
    },
  };
}

export function parseAdminRequestListRpcPayload(
  payload: unknown,
  page: number,
  pageSize: number,
): AdminRequestListResult | null {
  const root = asRecord(payload);
  if (!root || !Array.isArray(root.items)) return null;

  const items = root.items
    .map(mapListItem)
    .filter((item): item is AdminRequestListItem => item !== null);

  const totalCount = Math.max(0, asNumber(root.total_count, items.length));
  const safePageSize = Math.max(1, pageSize);
  const totalPages = Math.max(1, Math.ceil(totalCount / safePageSize));
  const statsRec = asRecord(root.stats);
  const optionsRec = asRecord(root.filter_options);

  const customers = Array.isArray(optionsRec?.customers)
    ? optionsRec.customers
        .map(asRecord)
        .filter((r): r is Record<string, unknown> => r !== null && typeof r.id === "string")
        .map((r) => ({
          id: asString(r.id),
          fullName: asString(r.full_name),
          email: asNullableString(r.email),
        }))
    : [];

  const providers = Array.isArray(optionsRec?.providers)
    ? optionsRec.providers
        .map(asRecord)
        .filter((r): r is Record<string, unknown> => r !== null && typeof r.id === "string")
        .map((r) => ({
          id: asString(r.id),
          displayName: asString(r.display_name),
        }))
    : [];

  const autoCancelDays = asNumber(root.auto_cancel_days, 30);
  const warningHours = asNumber(
    root.warning_hours,
    computeWarningHoursForPolicy(autoCancelDays),
  );

  return {
    items,
    totalCount,
    page,
    pageSize: safePageSize,
    totalPages,
    autoCancelDays,
    warningHours,
    stats: {
      total: asNumber(statsRec?.total, totalCount),
      pending: asNumber(statsRec?.pending, 0),
      accepted: asNumber(statsRec?.accepted, 0),
      inProgress: asNumber(statsRec?.in_progress, 0),
      delivered: asNumber(statsRec?.delivered, 0),
      revisionRequested: asNumber(statsRec?.revision_requested, 0),
      completed: asNumber(statsRec?.completed, 0),
      rejected: asNumber(statsRec?.rejected, 0),
      cancelled: asNumber(statsRec?.cancelled, 0),
      activeDisputes: asNumber(statsRec?.active_disputes, 0),
      evidenceHolds: asNumber(statsRec?.evidence_holds, 0),
      overduePending: asNumber(statsRec?.overdue_pending, 0),
      expiringSoonPending: asNumber(statsRec?.expiring_soon_pending, 0),
    },
    filterOptions: {
      customers,
      providers,
    },
  };
}

export function parseAdminRequestDetailRpcPayload(
  payload: unknown,
): AdminRequestDetail | null {
  const rec = asRecord(payload);
  if (!rec || typeof rec.id !== "string") return null;

  const customerRec = asRecord(rec.customer);
  const providerRec = asRecord(rec.provider);
  const serviceRec = asRecord(rec.service);
  const paymentRec = asRecord(rec.payment);
  const status = normalizeAdminRequestStatus(asString(rec.status));

  const receipts: AdminRequestPaymentReceipt[] = Array.isArray(
    paymentRec?.receipts,
  )
    ? paymentRec.receipts
        .map(asRecord)
        .filter((r): r is Record<string, unknown> => r !== null && typeof r.id === "string")
        .map((r) => ({
          id: asString(r.id),
          senderName: asString(r.sender_name),
          transferChannelName: asString(r.transfer_channel_name),
          transferredAmount: asNumber(r.transferred_amount, 0),
          currencyCode: asString(r.currency_code, "YER"),
          transferReference: asNullableString(r.transfer_reference),
          transferDate: asString(r.transfer_date),
          customerNote: asNullableString(r.customer_note),
          customerTransferConfirmedAt: asNullableString(
            r.customer_transfer_confirmed_at,
          ),
          receiptFileName: asString(r.receipt_file_name),
          receiptMimeType: asString(r.receipt_mime_type),
          receiptFileSize: asNumber(r.receipt_file_size, 0),
          status: parseReceiptStatus(r.status),
          reviewedAt: asNullableString(r.reviewed_at),
          reviewerName: asNullableString(r.reviewer_name),
          providerReviewNote: asNullableString(r.provider_review_note),
          rejectionReason: asNullableString(r.rejection_reason),
          createdAt: asString(r.created_at),
        }))
    : [];

  const history: AdminRequestHistoryEntry[] = Array.isArray(rec.history)
    ? rec.history
        .map(asRecord)
        .filter((r): r is Record<string, unknown> => r !== null && typeof r.id === "string")
        .map((r) => ({
          id: asString(r.id),
          previousStatus: r.previous_status
            ? normalizeAdminRequestStatus(asString(r.previous_status))
            : null,
          newStatus: normalizeAdminRequestStatus(asString(r.new_status)),
          actorType: parseActorType(r.actor_type),
          changedBy: asNullableString(r.changed_by),
          actorName: asNullableString(r.actor_name),
          reasonCode: asNullableString(r.reason_code),
          reason: asNullableString(r.reason),
          metadata: asRecord(r.metadata),
          createdAt: asString(r.created_at),
        }))
    : [];

  const auditLogs: AdminRequestAuditEntry[] = Array.isArray(rec.audit_logs)
    ? rec.audit_logs
        .map(asRecord)
        .filter((r): r is Record<string, unknown> => r !== null && typeof r.id === "string")
        .map((r) => ({
          id: asString(r.id),
          actionType: asString(r.action_type),
          reason: asNullableString(r.reason),
          previousData: asRecord(r.previous_data),
          newData: asRecord(r.new_data),
          adminId: asString(r.admin_id),
          adminName: asString(r.admin_name, "Admin"),
          createdAt: asString(r.created_at),
        }))
    : [];

  const autoCancelDays = asNumber(rec.auto_cancel_days, 30);
  const warningHours = asNumber(
    rec.warning_hours,
    computeWarningHoursForPolicy(autoCancelDays),
  );

  return {
    id: rec.id,
    status,
    description: asString(rec.description),
    location: asNullableString(rec.location),
    deliveryType: parseDeliveryType(rec.delivery_type),
    createdAt: asString(rec.created_at),
    updatedAt: asString(rec.updated_at),
    completedAt: asNullableString(rec.completed_at),
    completedBy: asNullableString(rec.completed_by),
    completedByName: asNullableString(rec.completed_by_name),
    hasActiveDispute: asBoolean(rec.has_active_dispute, false),
    evidencePreservationHold: asBoolean(rec.evidence_preservation_hold, false),
    activeDisputeId: asNullableString(rec.active_dispute_id),
    autoCancelDays,
    warningHours,
    autoCancelAt: asNullableString(rec.auto_cancel_at),
    expiryState: parseExpiryState(rec.expiry_state),
    canForceCancel: asBoolean(
      rec.can_force_cancel,
      canAdminForceCancelStatus(status),
    ),
    customer: {
      id: asString(customerRec?.id),
      fullName: asString(customerRec?.full_name),
      email: asNullableString(customerRec?.email),
      avatarUrl: asNullableString(customerRec?.avatar_url),
      accountStatus:
        customerRec?.account_status === "suspended" ? "suspended" : "active",
      city: asNullableString(customerRec?.city),
    },
    provider: {
      id: asString(providerRec?.id),
      userId: asString(providerRec?.user_id),
      displayName: asString(providerRec?.display_name),
      slug: asString(providerRec?.slug),
      verificationStatus: parseVerificationStatus(
        providerRec?.verification_status,
      ),
      isPublished: asBoolean(providerRec?.is_published, false),
      avatarUrl: asNullableString(providerRec?.avatar_url),
      accountStatus:
        providerRec?.account_status === "suspended" ? "suspended" : "active",
      city: asNullableString(providerRec?.city),
    },
    service: {
      id: asString(serviceRec?.id),
      slug: asString(serviceRec?.slug),
      titleAr: asString(serviceRec?.title_ar),
      titleEn: asNullableString(serviceRec?.title_en),
      pricingModel: parsePricingModel(serviceRec?.pricing_model),
      priceAmount: asNullableNumber(serviceRec?.price_amount),
      currencyCode: asString(serviceRec?.currency_code, "YER"),
      pricingUnit: asNullableString(serviceRec?.pricing_unit),
      status: parseServiceStatus(serviceRec?.status),
      categoryNameAr: asNullableString(serviceRec?.category_name_ar),
      categoryNameEn: asNullableString(serviceRec?.category_name_en),
    },
    payment: {
      agreedAmount: asNullableNumber(paymentRec?.agreed_amount),
      agreedCurrency: asString(paymentRec?.agreed_currency, "YER"),
      paymentTiming: parsePaymentTiming(paymentRec?.payment_timing),
      upfrontRequiredAmount: asNumber(paymentRec?.upfront_required_amount, 0),
      agreementStatus:
        paymentRec?.agreement_status === "proposed" ||
        paymentRec?.agreement_status === "approved"
          ? paymentRec.agreement_status
          : "not_set",
      agreementVersion: asNumber(paymentRec?.agreement_version, 0),
      agreementIsFree: asBoolean(paymentRec?.agreement_is_free, false),
      agreementApprovedAt: asNullableString(paymentRec?.agreement_approved_at),
      paymentTermsNote: asNullableString(paymentRec?.payment_terms_note),
      overallStatus: parseOverallPaymentStatus(paymentRec?.overall_status),
      paymentGate: parsePaymentGateSnapshot(paymentRec?.payment_gate),
      receipts,
    },
    deliveries: Array.isArray(rec.deliveries)
      ? rec.deliveries
          .map(asRecord)
          .filter(
            (d): d is Record<string, unknown> =>
              d !== null && typeof d.id === "string",
          )
          .map((d) => ({
            id: asString(d.id),
            versionNumber: asNumber(d.version_number, 1),
            deliveryMode:
              d.delivery_mode === "digital_files" ||
              d.delivery_mode === "external_links" ||
              d.delivery_mode === "in_person_proof" ||
              d.delivery_mode === "mixed"
                ? d.delivery_mode
                : "mixed",
            summary: asString(d.summary),
            completionProofNote: asNullableString(d.completion_proof_note),
            externalLinks: Array.isArray(d.external_links)
              ? d.external_links
                  .map(asRecord)
                  .filter(
                    (l): l is Record<string, unknown> =>
                      l !== null && typeof l.url === "string",
                  )
                  .map((l) => ({
                    label: asString(l.label, asString(l.url)),
                    url: asString(l.url),
                  }))
              : [],
            reviewStatus:
              d.review_status === "revision_requested" ||
              d.review_status === "accepted"
                ? d.review_status
                : "pending_review",
            customerFeedback: asNullableString(d.customer_feedback),
            submittedByName: asNullableString(d.submitted_by_name),
            reviewedByName: asNullableString(d.reviewed_by_name),
            reviewedAt: asNullableString(d.reviewed_at),
            createdAt: asString(d.created_at),
            files: Array.isArray(d.files)
              ? d.files
                  .map(asRecord)
                  .filter(
                    (f): f is Record<string, unknown> =>
                      f !== null && typeof f.id === "string",
                  )
                  .map((f) => ({
                    id: asString(f.id),
                    fileName: asString(f.file_name),
                    mimeType: asString(f.mime_type),
                    fileSize: asNumber(f.file_size, 0),
                    createdAt: asString(f.created_at),
                  }))
              : [],
          }))
      : [],
    disputes: parseDisputeItems(rec.disputes),
    history,
    canReadAudit: asBoolean(rec.can_read_audit, false),
    auditLogs,
  };
}
