import type { RequestStatus } from "@/types/request-status";

/**
 * Ephemeral Real-Time Order Chat Constants (WP-02).
 *
 * Strictly text-only, low-consumption guardrails enforced across UI,
 * Server Actions (Upstash distributed rate limit), and PostgreSQL RPCs.
 */

export const ORDER_CHAT_MIN_MESSAGE_LENGTH = 1;
export const ORDER_CHAT_MAX_MESSAGE_LENGTH = 2_000;
export const ORDER_CHAT_PAGE_SIZE = 30;
export const ORDER_CHAT_MAX_MESSAGES_PER_ORDER = 500;
export const ORDER_CHAT_SOFT_WARNING_THRESHOLD = 450;

export const ORDER_CHAT_RATE_LIMITS = {
  /** Short burst guard per authenticated user */
  userBurst: { limit: 6, windowSeconds: 10 },
  /** Sustained rate limit per authenticated user */
  userPerMinute: { limit: 25, windowSeconds: 60 },
  /** Per-order combined send guard */
  requestPerMinute: { limit: 40, windowSeconds: 60 },
} as const;

export const ORDER_CHAT_OPEN_STATUSES: readonly RequestStatus[] = [
  "pending",
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
] as const;

export const ORDER_CHAT_CLOSED_STATUSES: readonly RequestStatus[] = [
  "completed",
  "rejected",
  "cancelled",
] as const;

export const ORDER_CHAT_ERROR_CODES = {
  UNAUTHENTICATED: "UNAUTHENTICATED",
  ACCOUNT_SUSPENDED: "ACCOUNT_SUSPENDED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  ORDER_CHAT_CLOSED: "ORDER_CHAT_CLOSED",
  CHAT_MESSAGE_LIMIT_REACHED: "CHAT_MESSAGE_LIMIT_REACHED",
  CHAT_RATE_LIMITED: "CHAT_RATE_LIMITED",
  SCHEMA_UNAVAILABLE: "SCHEMA_UNAVAILABLE",
  INTERNAL_ERROR: "INTERNAL_ERROR",
} as const;

export type OrderChatErrorCode =
  (typeof ORDER_CHAT_ERROR_CODES)[keyof typeof ORDER_CHAT_ERROR_CODES];
