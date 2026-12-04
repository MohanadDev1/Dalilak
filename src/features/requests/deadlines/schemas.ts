import { z } from "zod";

export const MIN_EXTENSION_REASON_LENGTH = 5;
export const MAX_EXTENSION_REASON_LENGTH = 1000;
export const MIN_EXTENSION_HOURS = 1;
export const MAX_EXTENSION_HOURS_HARD_CAP = 720;

export const DEADLINE_ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  NOT_FOUND: "NOT_FOUND",
  DISPUTE_HOLD_ACTIVE: "DISPUTE_HOLD_ACTIVE",
  STAGE_NOT_EXTENDABLE: "STAGE_NOT_EXTENDABLE",
  EXTENSION_LIMIT_REACHED: "EXTENSION_LIMIT_REACHED",
  EXTENSION_ALREADY_PENDING: "EXTENSION_ALREADY_PENDING",
  EXTENSION_ALREADY_REVIEWED: "EXTENSION_ALREADY_REVIEWED",
  SELF_APPROVAL_FORBIDDEN: "SELF_APPROVAL_FORBIDDEN",
  STAGE_CHANGED: "STAGE_CHANGED",
  MIGRATION_REQUIRED: "MIGRATION_REQUIRED",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  ACTION_FAILED: "ACTION_FAILED",
} as const;

export type DeadlineErrorCode =
  (typeof DEADLINE_ERROR_CODES)[keyof typeof DEADLINE_ERROR_CODES];

export const requestStageDeadlineExtensionSchema = z.object({
  requestId: z.string().trim().uuid(),
  extensionHours: z.coerce
    .number()
    .int()
    .min(MIN_EXTENSION_HOURS)
    .max(MAX_EXTENSION_HOURS_HARD_CAP),
  reason: z
    .string()
    .trim()
    .min(MIN_EXTENSION_REASON_LENGTH)
    .max(MAX_EXTENSION_REASON_LENGTH),
});

export const respondStageDeadlineExtensionSchema = z.object({
  extensionId: z.string().trim().uuid(),
  decision: z.enum(["approved", "rejected"]),
  reviewNote: z
    .string()
    .trim()
    .max(MAX_EXTENSION_REASON_LENGTH)
    .optional()
    .nullable()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
});
