import type { RequestStatus } from "./request-status";

/**
 * Ephemeral Real-Time Order Chat Types (WP-02).
 *
 * Strictly scoped 1:1 to a single `service_requests` row between its customer
 * owner and assigned provider. Text-only in v1 and hard-deleted atomically
 * when the order reaches any terminal status (`completed`, `rejected`, `cancelled`).
 */

export type OrderChatConnectionStatus =
  | "idle"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "closed"
  | "unavailable";

export type OrderChatDeliveryState = "sending" | "sent" | "failed";

export interface OrderChatMessage {
  id: string;
  requestId: string;
  senderId: string;
  body: string;
  clientMessageId: string | null;
  createdAt: string;
  /** Client-only optimistic delivery state (never persisted to DB). */
  deliveryState?: OrderChatDeliveryState;
  /** Client-only transient error label for failed optimistic sends. */
  errorMessage?: string | null;
}

export interface OrderChatReadState {
  requestId: string;
  userId: string;
  lastReadMessageId: string | null;
  lastReadAt: string;
}

export interface OrderChatCursor {
  createdAt: string;
  id: string;
}

export interface OrderChatInitialData {
  requestId: string;
  requestStatus: RequestStatus;
  currentUserId: string;
  isOpen: boolean;
  isAvailable: boolean;
  messages: OrderChatMessage[];
  totalCount: number;
  maxMessages: number;
  hasMore: boolean;
  oldestCursor: OrderChatCursor | null;
  ownReadState: OrderChatReadState | null;
  counterpartyReadState: OrderChatReadState | null;
  unreadCount: number;
}

export interface OrderChatPageResult {
  requestId: string;
  requestStatus: RequestStatus;
  isOpen: boolean;
  messages: OrderChatMessage[];
  totalCount: number;
  hasMore: boolean;
  oldestCursor: OrderChatCursor | null;
  ownReadState: OrderChatReadState | null;
  counterpartyReadState: OrderChatReadState | null;
}

export interface SendOrderChatMessageInput {
  requestId: string;
  body: string;
  clientMessageId: string;
}

export interface SendOrderChatMessageResult {
  message: OrderChatMessage;
  totalMessagesCount: number;
  deduplicated: boolean;
}
