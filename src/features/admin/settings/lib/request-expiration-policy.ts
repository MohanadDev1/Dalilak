import { z } from "zod";

import { normalizeRequestStatus } from "@/types/request-status";

/**
 * Single application source of truth for the automatic cancellation policy
 * of unaccepted pending service requests (TASK T-066).
 *
 * Database counterpart: `public.platform_settings` (`key = 'request_auto_cancel_days'`)
 * and `public.get_request_auto_cancel_days()`.
 */
export const REQUEST_AUTO_CANCEL_SETTING_KEY = "request_auto_cancel_days" as const;

export const DEFAULT_REQUEST_AUTO_CANCEL_DAYS = 30;
export const MIN_REQUEST_AUTO_CANCEL_DAYS = 1;
export const MAX_REQUEST_AUTO_CANCEL_DAYS = 365;

export const PRESET_REQUEST_AUTO_CANCEL_DAYS = [3, 7, 14, 30, 60] as const;

export const AUTO_CANCEL_REASON_CODE = "auto_cancelled_unaccepted" as const;

export const SETTINGS_ERROR_CODES = {
  SUPABASE_NOT_CONFIGURED: "SETTINGS_SUPABASE_NOT_CONFIGURED",
  UNAUTHORIZED: "SETTINGS_UNAUTHORIZED",
  FORBIDDEN: "SETTINGS_FORBIDDEN",
  VALIDATION_ERROR: "SETTINGS_VALIDATION_ERROR",
  MIGRATION_REQUIRED: "SETTINGS_MIGRATION_REQUIRED",
  SAVE_FAILED: "SETTINGS_SAVE_FAILED",
  LOAD_FAILED: "SETTINGS_LOAD_FAILED",
} as const;

export interface RequestAutoCancelValidationMessages {
  required: string;
  integer: string;
  min: string;
  max: string;
}

export interface RequestAutoCancelPolicyAuditEntry {
  id: string;
  previousDays: number | null;
  newDays: number;
  changedById: string | null;
  changedByName: string | null;
  createdAt: string;
}

export interface RequestAutoCancelPolicySnapshot {
  settingKey: typeof REQUEST_AUTO_CANCEL_SETTING_KEY;
  expirationDays: number;
  defaultDays: number;
  minDays: number;
  maxDays: number;
  isDefaultFallback: boolean;
  migrationPending: boolean;
  canEdit: boolean;
  updatedAt: string | null;
  updatedByName: string | null;
  cronSecretConfigured: boolean;
  pendingRequestsCount: number;
  currentlyExpiredPendingCount: number;
  auditLogs: RequestAutoCancelPolicyAuditEntry[];
}

export function createRequestAutoCancelSettingSchema(
  messages: RequestAutoCancelValidationMessages,
) {
  return z.object({
    days: z
      .union([z.number(), z.string()])
      .transform((val) => {
        if (typeof val === "number") return val;
        const trimmed = val.trim();
        if (!trimmed) return Number.NaN;
        if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return Number.NaN;
        return Number(trimmed);
      })
      .refine((n) => Number.isFinite(n), { message: messages.required })
      .refine((n) => Number.isInteger(n), { message: messages.integer })
      .refine((n) => n >= MIN_REQUEST_AUTO_CANCEL_DAYS, {
        message: messages.min,
      })
      .refine((n) => n <= MAX_REQUEST_AUTO_CANCEL_DAYS, {
        message: messages.max,
      }),
  });
}

/**
 * Safely extracts an integer `days` value from a `platform_settings.value` JSONB payload.
 * Returns `null` if the payload is missing or outside allowed bounds.
 */
export function parseExpirationDaysFromSettingValue(
  value: unknown,
): number | null {
  if (!value || typeof value !== "object") return null;
  const rawDays = (value as Record<string, unknown>).days;
  const parsed =
    typeof rawDays === "number"
      ? rawDays
      : typeof rawDays === "string" && /^\d+$/.test(rawDays.trim())
        ? Number(rawDays.trim())
        : Number.NaN;

  if (
    !Number.isInteger(parsed) ||
    parsed < MIN_REQUEST_AUTO_CANCEL_DAYS ||
    parsed > MAX_REQUEST_AUTO_CANCEL_DAYS
  ) {
    return null;
  }

  return parsed;
}

/**
 * Computes the UTC ISO cutoff timestamp: any `pending` request with
 * `created_at <= cutoffIso` has exceeded the configured waiting period.
 */
export function computeExpirationCutoffIso(
  expirationDays: number,
  referenceNow: Date = new Date(),
): string {
  const safeDays = Math.min(
    MAX_REQUEST_AUTO_CANCEL_DAYS,
    Math.max(MIN_REQUEST_AUTO_CANCEL_DAYS, Math.trunc(expirationDays)),
  );
  const cutoffMs = referenceNow.getTime() - safeDays * 24 * 60 * 60 * 1000;
  return new Date(cutoffMs).toISOString();
}

/**
 * Pure domain eligibility check matching the SQL predicate in
 * `public.cancel_expired_pending_service_requests`.
 *
 * Only requests still in `pending` status whose `created_at` is at or before
 * the expiration cutoff are eligible for automatic cancellation.
 */
export function isRequestEligibleForAutoCancellation(
  request: { status: string; created_at: string },
  expirationDays: number,
  referenceNow: Date = new Date(),
): boolean {
  if (normalizeRequestStatus(request.status) !== "pending") {
    return false;
  }

  const createdAtMs = Date.parse(request.created_at);
  if (Number.isNaN(createdAtMs)) {
    return false;
  }

  const cutoffMs = Date.parse(
    computeExpirationCutoffIso(expirationDays, referenceNow),
  );
  return createdAtMs <= cutoffMs;
}
