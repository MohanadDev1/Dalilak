/**
 * Request Status & History Types (Task T-019 + WP-01 Secure Order Lifecycle).
 *
 * Defines the explicit 8-state service order lifecycle, strict role-scoped
 * transition rules (providers can NEVER self-complete orders), and immutable
 * status history audit trail records.
 */

export type RequestStatus =
  | "pending"
  | "accepted"
  | "rejected"
  | "in_progress"
  | "delivered"
  | "revision_requested"
  | "completed"
  | "cancelled";

export type RequestActorRole = "customer" | "provider";

export type RequestStatusHistoryActorType =
  | "customer"
  | "provider"
  | "admin"
  | "system";

export type RequestStatusHistoryReasonCode =
  | "auto_cancelled_unaccepted"
  | "admin_force_cancelled"
  | "delivery_submitted"
  | "revision_requested"
  | "customer_confirmed_delivery"
  | "dispute_resolved_cancelled"
  | "dispute_resolved_completed";

export const ALL_REQUEST_STATUSES: readonly RequestStatus[] = [
  "pending",
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
  "completed",
  "rejected",
  "cancelled",
] as const;

export const ACTIVE_REQUEST_STATUSES: readonly RequestStatus[] = [
  "pending",
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
] as const;

export const TERMINAL_REQUEST_STATUSES: readonly RequestStatus[] = [
  "rejected",
  "completed",
  "cancelled",
] as const;

export interface RequestStatusActorSummary {
  id: string | null;
  full_name: string | null;
  avatar_url?: string | null;
  role?: RequestStatusHistoryActorType;
}

export interface RequestStatusHistoryItem {
  id: string;
  request_id: string;
  previous_status: RequestStatus | null;
  new_status: RequestStatus;
  changed_by: string | null;
  actor_type?: RequestStatusHistoryActorType | null;
  reason_code?: RequestStatusHistoryReasonCode | string | null;
  reason?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: string;
  actor?: RequestStatusActorSummary | null;
}

export interface UpdateRequestStatusInput {
  request_id: string;
  new_status: RequestStatus;
}

/**
 * Role-scoped transition matrix for the WP-01 secure service order lifecycle.
 *
 * Critical Security Invariants:
 * - Providers can NEVER transition directly to `completed` (not from `accepted`,
 *   not from `in_progress`, not from `delivered`, not from `revision_requested`).
 * - Only the customer owner can confirm delivery (`delivered -> completed`) or
 *   request revisions (`delivered -> revision_requested`).
 * - All post-acceptance transitions are additionally enforced by PostgreSQL
 *   triggers, RLS policies, and atomic `SECURITY DEFINER` RPCs.
 */
export const CUSTOMER_STATUS_TRANSITIONS: Readonly<
  Record<RequestStatus, readonly RequestStatus[]>
> = {
  pending: ["cancelled"],
  accepted: [],
  rejected: [],
  in_progress: [],
  delivered: ["revision_requested", "completed"],
  revision_requested: [],
  completed: [],
  cancelled: [],
} as const;

export const PROVIDER_STATUS_TRANSITIONS: Readonly<
  Record<RequestStatus, readonly RequestStatus[]>
> = {
  pending: ["accepted", "rejected"],
  accepted: ["in_progress"],
  in_progress: ["delivered"],
  delivered: [],
  revision_requested: ["in_progress"],
  rejected: [],
  completed: [],
  cancelled: [],
} as const;

/**
 * Normalizes raw database status strings (handling legacy 'declined' -> 'rejected').
 */
export function normalizeRequestStatus(rawStatus: string): RequestStatus {
  if (rawStatus === "declined") {
    return "rejected";
  }
  if ((ALL_REQUEST_STATUSES as readonly string[]).includes(rawStatus)) {
    return rawStatus as RequestStatus;
  }
  return "pending";
}

/**
 * Returns the list of valid next statuses for a given current status and actor role.
 */
export function getAllowedStatusTransitions(
  currentStatus: RequestStatus,
  actorRole: RequestActorRole,
): readonly RequestStatus[] {
  const normalized = normalizeRequestStatus(currentStatus);
  return actorRole === "customer"
    ? CUSTOMER_STATUS_TRANSITIONS[normalized]
    : PROVIDER_STATUS_TRANSITIONS[normalized];
}

/**
 * Checks whether transitioning from `currentStatus` to `targetStatus` is permitted for `actorRole`.
 */
export function canTransitionRequestStatus(
  currentStatus: RequestStatus,
  targetStatus: RequestStatus,
  actorRole: RequestActorRole,
): boolean {
  const allowed = getAllowedStatusTransitions(currentStatus, actorRole);
  return allowed.includes(targetStatus);
}

/**
 * Checks whether a status is terminal (no further transitions possible).
 */
export function isTerminalRequestStatus(status: RequestStatus): boolean {
  return TERMINAL_REQUEST_STATUSES.includes(normalizeRequestStatus(status));
}
