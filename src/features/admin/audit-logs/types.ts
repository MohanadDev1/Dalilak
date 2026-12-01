export const ADMIN_AUDIT_ENTITY_TYPES = [
  "user",
  "admin_role",
  "provider",
  "qualification",
  "category",
  "subcategory",
  "service",
  "service_request",
  "review",
  "payment_receipt",
  "platform_setting",
  "location",
  "announcement",
] as const;

export type AdminAuditEntityType = (typeof ADMIN_AUDIT_ENTITY_TYPES)[number];

export interface AdminAuditLogRecord {
  id: string;
  adminId: string;
  adminName: string | null;
  adminEmail: string | null;
  entityType: string;
  entityId: string;
  actionType: string;
  previousData: Record<string, unknown> | null;
  newData: Record<string, unknown> | null;
  reason: string | null;
  createdAt: string;
  targetHref: string | null;
}

export interface AdminAuditActorOption {
  id: string;
  fullName: string | null;
}

export interface AdminAuditListFilters {
  adminId?: string;
  actionType?: string;
  entityType?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface AdminAuditListResult {
  items: AdminAuditLogRecord[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  actors: AdminAuditActorOption[];
  actionTypes: string[];
  canInspectPayloads: boolean;
}

export interface ExportAdminAuditCsvResult {
  filename: string;
  csvContent: string;
  rowCount: number;
  truncated: boolean;
}
