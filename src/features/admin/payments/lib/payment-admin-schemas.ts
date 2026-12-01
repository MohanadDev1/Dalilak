import { z } from "zod";

import {
  PAYMENT_CURRENCIES,
  RECEIPT_SIGNED_URL_TTL_SECONDS,
} from "@/features/payments/constants";
import type { PaymentCurrencyCode, PaymentReceiptStatus } from "@/types/payment";
import type {
  AdminPaymentCurrencyFilter,
  AdminPaymentStatusFilter,
  AdminPaymentTriageFlags,
} from "../types";

export const ADMIN_PAYMENTS_PAGE_SIZE = 20;

/**
 * Pending receipts unreviewed by the provider for 48+ hours are flagged for
 * administrative dispute triage.
 */
export const PAYMENT_OVERDUE_THRESHOLD_HOURS = 48;

/**
 * Two or more rejected receipts on the same service request trigger a repeated
 * rejection dispute-triage alert for support review.
 */
export const PAYMENT_REPEATED_REJECTION_THRESHOLD = 2;

/**
 * Strictly 5-minute (300-second) TTL for private `payment-receipts` Signed URLs.
 */
export const ADMIN_RECEIPT_SIGNED_URL_TTL_SECONDS =
  RECEIPT_SIGNED_URL_TTL_SECONDS;

export const ADMIN_PAYMENT_RECEIPT_STATUSES = [
  "pending_review",
  "confirmed",
  "rejected",
] as const satisfies readonly PaymentReceiptStatus[];

export const ADMIN_PAYMENTS_ERROR_CODES = {
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  NOT_FOUND: "NOT_FOUND",
  PREVIEW_FAILED: "PREVIEW_FAILED",
  OPERATION_FAILED: "OPERATION_FAILED",
} as const;

export type AdminPaymentErrorCode =
  (typeof ADMIN_PAYMENTS_ERROR_CODES)[keyof typeof ADMIN_PAYMENTS_ERROR_CODES];

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export const adminPaymentReceiptUuidSchema = z
  .string()
  .trim()
  .regex(UUID_REGEX, "Invalid receipt ID");

export const adminPaymentListFilterSchema = z.object({
  search: z.string().trim().max(120).optional(),
  status: z
    .enum(["all", "pending_review", "confirmed", "rejected"])
    .default("all"),
  currency: z.enum(["all", ...PAYMENT_CURRENCIES]).default("all"),
  overdueOnly: z.boolean().default(false),
  dateFrom: z
    .string()
    .trim()
    .refine((v) => v === "" || ISO_DATE_REGEX.test(v), "Invalid start date")
    .optional(),
  dateTo: z
    .string()
    .trim()
    .refine((v) => v === "" || ISO_DATE_REGEX.test(v), "Invalid end date")
    .optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(ADMIN_PAYMENTS_PAGE_SIZE),
});

export function normalizePaymentStatusFilter(
  raw?: string | null,
): AdminPaymentStatusFilter {
  if (raw === "pending_review" || raw === "confirmed" || raw === "rejected") {
    return raw;
  }
  return "all";
}

export function normalizePaymentCurrencyFilter(
  raw?: string | null,
): AdminPaymentCurrencyFilter {
  const upper = typeof raw === "string" ? raw.trim().toUpperCase() : "";
  if (upper === "YER" || upper === "SAR" || upper === "USD") {
    return upper as PaymentCurrencyCode;
  }
  return "all";
}

export function normalizePaymentDateFilter(raw?: string | null): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  return ISO_DATE_REGEX.test(trimmed) ? trimmed : "";
}

/**
 * Computes elapsed pending hours and whether a receipt has exceeded the 48-hour
 * pending review threshold. Confirmed and rejected receipts are never overdue.
 */
export function computeReceiptPendingAge(
  status: PaymentReceiptStatus,
  createdAtIso: string,
  nowMs: number = Date.now(),
): { pendingHours: number; isOverdue48h: boolean } {
  if (status !== "pending_review") {
    return { pendingHours: 0, isOverdue48h: false };
  }

  const createdMs = Date.parse(createdAtIso);
  if (!Number.isFinite(createdMs)) {
    return { pendingHours: 0, isOverdue48h: false };
  }

  const elapsedHours = Math.max(0, (nowMs - createdMs) / (1000 * 60 * 60));
  const pendingHours = Math.floor(elapsedHours);
  return {
    pendingHours,
    isOverdue48h: elapsedHours >= PAYMENT_OVERDUE_THRESHOLD_HOURS,
  };
}

/**
 * Evaluates administrative dispute-triage alerts for a transfer receipt:
 * - Overdue (> 48h still in `pending_review`)
 * - Repeated rejections (>= 2 rejected receipts on the same service request)
 */
export function evaluateReceiptDisputeTriage(params: {
  status: PaymentReceiptStatus;
  createdAt: string;
  requestRejectedReceiptsCount: number;
  nowMs?: number;
}): AdminPaymentTriageFlags {
  const { pendingHours, isOverdue48h } = computeReceiptPendingAge(
    params.status,
    params.createdAt,
    params.nowMs,
  );
  const rejectedCount = Math.max(
    0,
    Math.floor(params.requestRejectedReceiptsCount),
  );
  const hasRepeatedRejections =
    rejectedCount >= PAYMENT_REPEATED_REJECTION_THRESHOLD;

  let severity: "none" | "warning" | "high" = "none";
  if (isOverdue48h && hasRepeatedRejections) {
    severity = "high";
  } else if (
    isOverdue48h &&
    pendingHours >= PAYMENT_OVERDUE_THRESHOLD_HOURS * 2
  ) {
    severity = "high";
  } else if (isOverdue48h || hasRepeatedRejections) {
    severity = "warning";
  }

  return {
    isOverdue48h,
    pendingHours,
    requestRejectedReceiptsCount: rejectedCount,
    hasRepeatedRejections,
    severity,
  };
}

/**
 * Masks private financial account identifiers (e.g. bank/Kuraimi account number)
 * so administrative oversight displays only the trailing 4 characters.
 */
export function maskAccountIdentifier(
  raw: string | null | undefined,
): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length <= 4) {
    return "••••";
  }
  return `••••${trimmed.slice(-4)}`;
}
