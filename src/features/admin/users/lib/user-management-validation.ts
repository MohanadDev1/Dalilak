import { z } from "zod";

import type { AdminUserPageSize } from "@/types";

export const MIN_SUSPENSION_REASON_LENGTH = 10;
export const MAX_SUSPENSION_REASON_LENGTH = 500;
export const MAX_USER_SEARCH_LENGTH = 120;
export const ADMIN_USERS_DEFAULT_PAGE_SIZE: AdminUserPageSize = 20;
export const ADMIN_USERS_MAX_PAGE_SIZE: AdminUserPageSize = 50;
export const ADMIN_USERS_ALLOWED_PAGE_SIZES = [20, 50] as const;

export const USER_MANAGEMENT_ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  NOT_FOUND: "NOT_FOUND",
  SELF_SUSPENSION_NOT_ALLOWED: "SELF_SUSPENSION_NOT_ALLOWED",
  NO_STATUS_CHANGE: "NO_STATUS_CHANGE",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  SERVER_ERROR: "SERVER_ERROR",
} as const;

export const uuidParamSchema = z.string().trim().uuid();

export function normalizeAdminUsersPageSize(raw?: string | number): AdminUserPageSize {
  const num = Number(raw);
  return num === 50 ? 50 : 20;
}

export const adminUserListFilterSchema = z.object({
  search: z
    .string()
    .trim()
    .max(MAX_USER_SEARCH_LENGTH)
    .optional()
    .default(""),
  status: z.enum(["all", "active", "suspended"]).optional().default("all"),
  role: z
    .enum(["all", "user", "moderator", "admin"])
    .optional()
    .default("all"),
  accountType: z
    .enum(["all", "customers", "providers"])
    .optional()
    .default("all"),
  verificationStatus: z
    .enum(["all", "pending", "verified", "unverified", "rejected"])
    .optional()
    .default("all"),
  adminRole: z
    .enum(["all", "any_admin", "none", "super_admin", "admin", "support_admin"])
    .optional()
    .default("all"),
  sortBy: z
    .enum(["created_desc", "created_asc", "name_asc", "last_sign_in_desc"])
    .optional()
    .default("created_desc"),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(ADMIN_USERS_MAX_PAGE_SIZE)
    .optional()
    .default(ADMIN_USERS_DEFAULT_PAGE_SIZE),
});

export interface UserStatusValidationMessages {
  invalidUserId: string;
  invalidStatus: string;
  reasonRequired: string;
  reasonMinLength: string;
  reasonMaxLength: string;
}

export function createUpdateUserStatusSchema(
  messages?: Partial<UserStatusValidationMessages>,
) {
  return z
    .object({
      targetUserId: z
        .string()
        .trim()
        .uuid(messages?.invalidUserId ?? "Invalid user identifier."),
      newStatus: z.enum(["active", "suspended"], {
        errorMap: () => ({
          message: messages?.invalidStatus ?? "Invalid account status.",
        }),
      }),
      reason: z
        .string()
        .trim()
        .max(
          MAX_SUSPENSION_REASON_LENGTH,
          messages?.reasonMaxLength ??
            `Reason cannot exceed ${MAX_SUSPENSION_REASON_LENGTH} characters.`,
        )
        .optional()
        .transform((val) => (val && val.length > 0 ? val : undefined)),
    })
    .superRefine((data, ctx) => {
      if (data.newStatus === "suspended") {
        const len = data.reason?.length ?? 0;
        if (len === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["reason"],
            message:
              messages?.reasonRequired ??
              `A suspension reason of at least ${MIN_SUSPENSION_REASON_LENGTH} characters is required.`,
          });
        } else if (len < MIN_SUSPENSION_REASON_LENGTH) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["reason"],
            message:
              messages?.reasonMinLength ??
              `Suspension reason must be at least ${MIN_SUSPENSION_REASON_LENGTH} characters.`,
          });
        }
      }
    });
}

export const updateUserAccountStatusSchema = createUpdateUserStatusSchema();

export type AdminUserListFilterValues = z.infer<
  typeof adminUserListFilterSchema
>;
export type UpdateUserAccountStatusValues = z.infer<
  typeof updateUserAccountStatusSchema
>;
