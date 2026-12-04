import type {
  SafetyReportCategory,
  SafetyReportTargetType,
} from "@/types/dispute";

export const SAFETY_REPORT_CATEGORIES = [
  "fraud_or_impersonation",
  "harassment",
  "misleading_service",
  "prohibited_conduct",
  "spam_or_abuse",
  "other",
] as const satisfies readonly SafetyReportCategory[];

export const SAFETY_REPORT_TARGET_TYPES = [
  "provider_profile",
  "service",
  "user",
  "platform_safety",
] as const satisfies readonly SafetyReportTargetType[];

export const SAFETY_REPORT_MIN_DESC_LENGTH = 15;
export const SAFETY_REPORT_MAX_DESC_LENGTH = 2000;

export const SAFETY_REPORT_ERROR_CODES = {
  UNAUTHORIZED: "SAFETY_REPORT_UNAUTHORIZED",
  VALIDATION_ERROR: "SAFETY_REPORT_VALIDATION_ERROR",
  RATE_LIMIT_EXCEEDED: "SAFETY_REPORT_RATE_LIMIT_EXCEEDED",
  DUPLICATE_OPEN_REPORT: "SAFETY_REPORT_DUPLICATE_OPEN_REPORT",
  SELF_REPORT_FORBIDDEN: "SAFETY_REPORT_SELF_REPORT_FORBIDDEN",
  NOT_FOUND: "SAFETY_REPORT_NOT_FOUND",
  MIGRATION_REQUIRED: "SAFETY_REPORT_MIGRATION_REQUIRED",
  SAVE_FAILED: "SAFETY_REPORT_SAVE_FAILED",
} as const;
