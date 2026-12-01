import { z } from "zod";

import {
  ANNOUNCEMENT_AUDIENCES,
  type AnnouncementAudience,
  type SystemAnnouncementHistoryItem,
  type SystemAnnouncementHistoryResult,
} from "../types";

export const MAX_ANNOUNCEMENT_TITLE_LENGTH = 250;
export const MAX_ANNOUNCEMENT_BODY_LENGTH = 1000;
export const ANNOUNCEMENTS_DEFAULT_PAGE_SIZE = 15;

export const ANNOUNCEMENT_ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  DUPLICATE_ANNOUNCEMENT: "DUPLICATE_ANNOUNCEMENT",
  USER_NOT_FOUND: "USER_NOT_FOUND",
  TARGET_ACCOUNT_INACTIVE: "TARGET_ACCOUNT_INACTIVE",
  MIGRATION_REQUIRED: "MIGRATION_REQUIRED",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  SERVER_ERROR: "SERVER_ERROR",
} as const;

export type AnnouncementErrorCode =
  (typeof ANNOUNCEMENT_ERROR_CODES)[keyof typeof ANNOUNCEMENT_ERROR_CODES];

export const sendSystemAnnouncementSchema = z
  .object({
    titleAr: z.string().trim().min(1).max(MAX_ANNOUNCEMENT_TITLE_LENGTH),
    bodyAr: z.string().trim().min(1).max(MAX_ANNOUNCEMENT_BODY_LENGTH),
    titleEn: z.string().trim().min(1).max(MAX_ANNOUNCEMENT_TITLE_LENGTH),
    bodyEn: z.string().trim().min(1).max(MAX_ANNOUNCEMENT_BODY_LENGTH),
    audience: z.enum(ANNOUNCEMENT_AUDIENCES),
    targetUserId: z
      .string()
      .trim()
      .uuid()
      .nullable()
      .optional()
      .transform((v) => v || null),
    idempotencyKey: z
      .string()
      .trim()
      .max(120)
      .optional()
      .transform((v) => (v && v.length > 0 ? v : undefined)),
  })
  .superRefine((data, ctx) => {
    if (data.audience === "specific_user" && !data.targetUserId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["targetUserId"],
        message: "Target user is required when targeting a specific user.",
      });
    }
    if (data.audience !== "specific_user" && data.targetUserId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["targetUserId"],
        message: "Target user must not be set for broadcast audiences.",
      });
    }
  });

export function parseAnnouncementRpcError(
  message?: string | null,
  pgCode?: string | null,
): AnnouncementErrorCode {
  const upper = String(message ?? "").toUpperCase();
  if (upper.includes("DUPLICATE_ANNOUNCEMENT") || pgCode === "23505") {
    return ANNOUNCEMENT_ERROR_CODES.DUPLICATE_ANNOUNCEMENT;
  }
  if (upper.includes("USER_NOT_FOUND")) {
    return ANNOUNCEMENT_ERROR_CODES.USER_NOT_FOUND;
  }
  if (upper.includes("TARGET_ACCOUNT_INACTIVE")) {
    return ANNOUNCEMENT_ERROR_CODES.TARGET_ACCOUNT_INACTIVE;
  }
  if (upper.includes("VALIDATION_ERROR")) {
    return ANNOUNCEMENT_ERROR_CODES.VALIDATION_ERROR;
  }
  if (
    upper.includes("FORBIDDEN") ||
    upper.includes("UNAUTHORIZED") ||
    pgCode === "42501"
  ) {
    return ANNOUNCEMENT_ERROR_CODES.FORBIDDEN;
  }
  return ANNOUNCEMENT_ERROR_CODES.SERVER_ERROR;
}

function normalizeAudience(raw: unknown): AnnouncementAudience {
  if (raw === "providers" || raw === "specific_user") return raw;
  return "all";
}

export function parseAnnouncementsHistoryPayload(
  raw: unknown,
  page: number,
  pageSize: number,
  canSend: boolean,
): SystemAnnouncementHistoryResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const payload = raw as Record<string, unknown>;
  const rawItems = Array.isArray(payload.items)
    ? (payload.items as Record<string, unknown>[])
    : [];
  const totalCount = Number(payload.total_count ?? 0);
  if (!Number.isFinite(totalCount)) return null;

  const items: SystemAnnouncementHistoryItem[] = rawItems.map((row) => {
    const rawRate = row.read_rate_pct;
    const readRatePct =
      rawRate !== null && rawRate !== undefined && Number.isFinite(Number(rawRate))
        ? Number(rawRate)
        : null;

    return {
      id: String(row.id ?? ""),
      titleAr: String(row.title_ar ?? ""),
      bodyAr: String(row.body_ar ?? ""),
      titleEn: String(row.title_en ?? ""),
      bodyEn: String(row.body_en ?? ""),
      audience: normalizeAudience(row.audience),
      targetUserId: row.target_user_id ? String(row.target_user_id) : null,
      targetUserName: row.target_user_name ? String(row.target_user_name) : null,
      recipientCount: Number(row.recipient_count ?? 0) || 0,
      deliveredCount: Number(row.delivered_count ?? 0) || 0,
      readCount: Number(row.read_count ?? 0) || 0,
      readRatePct,
      createdBy: String(row.created_by ?? ""),
      createdByName: row.created_by_name ? String(row.created_by_name) : null,
      createdAt: String(row.created_at ?? ""),
    };
  });

  return {
    items,
    totalCount: Math.max(0, Math.floor(totalCount)),
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(Math.max(0, totalCount) / pageSize)),
    canSend,
    migrationPending: false,
  };
}
