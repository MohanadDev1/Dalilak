import {
  normalizeRequestStatus,
  type RequestStatusHistoryActorType,
  type RequestStatusHistoryItem,
} from "@/types/request-status";

export interface RawStatusHistoryRow {
  id: string;
  request_id: string;
  previous_status: string | null;
  new_status: string;
  changed_by: string | null;
  actor_type?: string | null;
  reason_code?: string | null;
  reason?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
}

export const STATUS_HISTORY_EXTENDED_COLUMNS =
  "id, request_id, previous_status, new_status, changed_by, actor_type, reason_code, reason, metadata, created_at";

export const STATUS_HISTORY_LEGACY_COLUMNS =
  "id, request_id, previous_status, new_status, changed_by, created_at";

export function isUndefinedColumnError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "42703" ||
    Boolean(error.message?.includes("does not exist")) ||
    Boolean(error.message?.includes("Could not find the"))
  );
}

function normalizeHistoryActorType(
  rawActorType: string | null | undefined,
  changedBy: string | null,
  customerId: string,
): RequestStatusHistoryActorType {
  if (
    rawActorType === "customer" ||
    rawActorType === "provider" ||
    rawActorType === "admin" ||
    rawActorType === "system"
  ) {
    return rawActorType;
  }

  if (changedBy === null) {
    return "system";
  }

  return changedBy === customerId ? "customer" : "provider";
}

export function mapRawStatusHistoryRows(
  rows: readonly RawStatusHistoryRow[],
  customerId: string,
  actorMap: ReadonlyMap<
    string,
    { id: string; full_name: string | null; avatar_url: string | null }
  >,
): RequestStatusHistoryItem[] {
  return rows.map((row) => {
    const actorType = normalizeHistoryActorType(
      row.actor_type,
      row.changed_by,
      customerId,
    );
    const actorProfile = row.changed_by
      ? actorMap.get(row.changed_by)
      : undefined;

    return {
      id: row.id,
      request_id: row.request_id,
      previous_status: row.previous_status
        ? normalizeRequestStatus(row.previous_status)
        : null,
      new_status: normalizeRequestStatus(row.new_status),
      changed_by: row.changed_by,
      actor_type: actorType,
      reason_code: row.reason_code ?? null,
      reason: row.reason ?? null,
      metadata:
        row.metadata && typeof row.metadata === "object" ? row.metadata : null,
      created_at: row.created_at,
      actor: {
        id: row.changed_by,
        full_name:
          actorType === "system" ? null : (actorProfile?.full_name ?? null),
        avatar_url:
          actorType === "system" ? null : (actorProfile?.avatar_url ?? null),
        role: actorType,
      },
    };
  });
}
