import { z } from "zod";

import { resolveAuditEntityHref } from "@/features/admin/lib/admin-shell-helpers";
import { CSV_UTF8_BOM, escapeCsvCell } from "@/features/admin/users/lib/admin-user-csv";
import {
  ADMIN_AUDIT_ENTITY_TYPES,
  type AdminAuditActorOption,
  type AdminAuditListResult,
  type AdminAuditLogRecord,
} from "../types";

export const AUDIT_DEFAULT_PAGE_SIZE = 25;
export const AUDIT_MAX_PAGE_SIZE = 50;
export const AUDIT_MAX_CSV_ROWS = 500;

export const AUDIT_LOG_ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  SERVER_ERROR: "SERVER_ERROR",
} as const;

const SENSITIVE_KEY_PATTERN =
  /password|secret|token|hash|salt|private_key|api_key|credential|cookie|session|storage_path|signed_url|authorization|bank_account/i;

/**
 * Recursively strips sensitive or secret-bearing keys from audit JSON snapshots
 * before rendering or exporting so private data can never leak.
 */
export function sanitizeAuditPayload(
  raw: unknown,
  depth = 0,
): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || depth > 5) {
    return null;
  }

  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      continue;
    }
    if (value && typeof value === "object" && !Array.isArray(value)) {
      out[key] = sanitizeAuditPayload(value, depth + 1);
    } else if (Array.isArray(value)) {
      out[key] = value.slice(0, 50).map((entry) =>
        entry && typeof entry === "object" && !Array.isArray(entry)
          ? sanitizeAuditPayload(entry, depth + 1)
          : entry,
      );
    } else {
      out[key] = value;
    }
  }

  return out;
}

const optionalDateSchema = z
  .string()
  .trim()
  .optional()
  .default("")
  .refine((val) => val === "" || /^\d{4}-\d{2}-\d{2}$/.test(val), {
    message: "Invalid date format (expected YYYY-MM-DD).",
  });

export const adminAuditFilterSchema = z.object({
  adminId: z
    .string()
    .trim()
    .optional()
    .default("all")
    .refine(
      (val) =>
        val === "" ||
        val === "all" ||
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          val,
        ),
      { message: "Invalid admin filter." },
    ),
  actionType: z.string().trim().max(80).optional().default("all"),
  entityType: z
    .string()
    .trim()
    .optional()
    .default("all")
    .refine(
      (val) =>
        val === "" ||
        val === "all" ||
        (ADMIN_AUDIT_ENTITY_TYPES as readonly string[]).includes(val),
      { message: "Invalid entity type filter." },
    ),
  dateFrom: optionalDateSchema,
  dateTo: optionalDateSchema,
  search: z.string().trim().max(120).optional().default(""),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(AUDIT_MAX_PAGE_SIZE)
    .optional()
    .default(AUDIT_DEFAULT_PAGE_SIZE),
});

export function parseAdminAuditListRpcPayload(
  raw: unknown,
  page: number,
  pageSize: number,
  canInspectPayloads: boolean,
): AdminAuditListResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const payload = raw as Record<string, unknown>;
  const rawItems = Array.isArray(payload.items)
    ? (payload.items as Record<string, unknown>[])
    : [];
  const totalCount = Number(payload.total_count ?? 0);
  if (!Number.isFinite(totalCount)) return null;

  const items: AdminAuditLogRecord[] = rawItems.map((row) => {
    const entityType = String(row.entity_type ?? "");
    const entityId = String(row.entity_id ?? "");
    return {
      id: String(row.id ?? ""),
      adminId: String(row.admin_id ?? ""),
      adminName: row.admin_name ? String(row.admin_name) : null,
      adminEmail: row.admin_email ? String(row.admin_email) : null,
      entityType,
      entityId,
      actionType: String(row.action_type ?? ""),
      previousData: canInspectPayloads
        ? sanitizeAuditPayload(row.previous_data)
        : null,
      newData: canInspectPayloads ? sanitizeAuditPayload(row.new_data) : null,
      reason: row.reason ? String(row.reason) : null,
      createdAt: String(row.created_at ?? ""),
      targetHref: resolveAuditEntityHref(entityType, entityId),
    };
  });

  const actors: AdminAuditActorOption[] = Array.isArray(payload.actors)
    ? (payload.actors as Record<string, unknown>[])
        .filter((a) => Boolean(a && a.id))
        .map((a) => ({
          id: String(a.id),
          fullName: a.full_name ? String(a.full_name) : null,
        }))
    : [];

  const actionTypes: string[] = Array.isArray(payload.action_types)
    ? payload.action_types.map(String).filter(Boolean)
    : [];

  return {
    items,
    totalCount: Math.max(0, Math.floor(totalCount)),
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(Math.max(0, totalCount) / pageSize)),
    actors,
    actionTypes,
    canInspectPayloads,
  };
}

export interface AuditCsvLabels {
  headers: {
    id: string;
    timestamp: string;
    adminName: string;
    actionType: string;
    entityType: string;
    entityId: string;
    reason: string;
  };
  unknownAdmin: string;
}

/**
 * Exports filtered audit entries as UTF-8 BOM CSV strictly containing safe
 * administrative metadata (zero secrets, zero passwords/tokens, zero PII dumps).
 */
export function serializeAuditLogsToCsv(
  items: readonly AdminAuditLogRecord[],
  labels: AuditCsvLabels,
): string {
  const headerRow = [
    labels.headers.id,
    labels.headers.timestamp,
    labels.headers.adminName,
    labels.headers.actionType,
    labels.headers.entityType,
    labels.headers.entityId,
    labels.headers.reason,
  ]
    .map(escapeCsvCell)
    .join(",");

  const dataRows = items.map((item) =>
    [
      item.id,
      item.createdAt,
      item.adminName ?? labels.unknownAdmin,
      item.actionType,
      item.entityType,
      item.entityId,
      item.reason ?? "",
    ]
      .map(escapeCsvCell)
      .join(","),
  );

  return `${CSV_UTF8_BOM}${[headerRow, ...dataRows].join("\r\n")}`;
}
