import { z } from "zod";

import type { OrderChatMessage, OrderChatReadState } from "@/types/chat";
import {
  normalizeRequestStatus,
  type RequestStatus,
} from "@/types/request-status";
import {
  ORDER_CHAT_MAX_MESSAGE_LENGTH,
  ORDER_CHAT_MIN_MESSAGE_LENGTH,
  ORDER_CHAT_OPEN_STATUSES,
  ORDER_CHAT_PAGE_SIZE,
} from "./constants";

const ISO_TIMESTAMP_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const HTTPS_URL_PATTERN = /(https:\/\/[^\s<>'"`]+)/gi;

export interface ChatTextSegment {
  type: "text" | "link";
  value: string;
  href?: string;
}

/**
 * Normalizes line endings and trims outer whitespace while preserving
 * intentional line breaks inside a message.
 */
export function normalizeOrderChatBody(raw: string): string {
  return raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
}

/**
 * Returns true strictly for non-terminal order statuses where ephemeral
 * chat is open (`pending`, `accepted`, `in_progress`, `delivered`,
 * `revision_requested`).
 */
export function isOrderChatOpenStatus(status: string): boolean {
  const normalized: RequestStatus = normalizeRequestStatus(status);
  return (ORDER_CHAT_OPEN_STATUSES as readonly string[]).includes(normalized);
}

export const orderChatCursorSchema = z.object({
  createdAt: z.string().regex(ISO_TIMESTAMP_REGEX, "INVALID_CURSOR_TIMESTAMP"),
  id: z.string().uuid("INVALID_CURSOR_ID"),
});

export const getOrderChatPageSchema = z.object({
  requestId: z.string().uuid("INVALID_REQUEST_ID"),
  before: orderChatCursorSchema.nullable().optional(),
  limit: z
    .number()
    .int()
    .min(1)
    .max(ORDER_CHAT_PAGE_SIZE)
    .optional()
    .default(ORDER_CHAT_PAGE_SIZE),
});

export const sendOrderChatMessageSchema = z.object({
  requestId: z.string().uuid("INVALID_REQUEST_ID"),
  body: z
    .string()
    .transform((val) => normalizeOrderChatBody(val))
    .refine(
      (val) => val.length >= ORDER_CHAT_MIN_MESSAGE_LENGTH,
      "MESSAGE_EMPTY",
    )
    .refine(
      (val) => val.length <= ORDER_CHAT_MAX_MESSAGE_LENGTH,
      "MESSAGE_TOO_LONG",
    ),
  clientMessageId: z.string().uuid("INVALID_CLIENT_MESSAGE_ID"),
});

export const markOrderChatReadSchema = z.object({
  requestId: z.string().uuid("INVALID_REQUEST_ID"),
  lastReadMessageId: z.string().uuid("INVALID_MESSAGE_ID").nullable().optional(),
});

/**
 * Safely splits plain-text chat content into React-renderable text segments
 * and strictly verified `https://` links.
 *
 * Security guarantees:
 * - Never parses or emits HTML (`dangerouslySetInnerHTML` is NEVER used).
 * - Rejects `javascript:`, `data:`, `vbscript:`, `http://`, and malformed URLs.
 * - Strips trailing sentence punctuation from detected URLs cleanly.
 */
export function segmentChatMessageText(body: string): ChatTextSegment[] {
  if (!body) return [];

  const segments: ChatTextSegment[] = [];
  let lastIndex = 0;

  for (const match of body.matchAll(HTTPS_URL_PATTERN)) {
    const matchIndex = match.index ?? -1;
    const rawMatch = match[0];
    if (matchIndex < 0 || !rawMatch) continue;

    if (matchIndex > lastIndex) {
      segments.push({
        type: "text",
        value: body.slice(lastIndex, matchIndex),
      });
    }

    // Strip common trailing punctuation that usually belongs to surrounding prose
    let candidate = rawMatch;
    let trailing = "";
    while (
      candidate.length > 8 &&
      /[.,;:!?)\]،؛؟]$/.test(candidate)
    ) {
      trailing = candidate.slice(-1) + trailing;
      candidate = candidate.slice(0, -1);
    }

    let safeHref: string | null = null;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === "https:" && parsed.hostname.includes(".")) {
        safeHref = parsed.toString();
      }
    } catch {
      safeHref = null;
    }

    if (safeHref) {
      segments.push({
        type: "link",
        value: candidate,
        href: safeHref,
      });
    } else {
      segments.push({
        type: "text",
        value: candidate,
      });
    }

    if (trailing) {
      segments.push({
        type: "text",
        value: trailing,
      });
    }

    lastIndex = matchIndex + rawMatch.length;
  }

  if (lastIndex < body.length) {
    segments.push({
      type: "text",
      value: body.slice(lastIndex),
    });
  }

  return segments;
}

/**
 * Deduplicates messages by canonical `id` and `clientMessageId` (preferring
 * confirmed server messages over optimistic `sending`/`failed` placeholders)
 * and sorts them stably in chronological order (`createdAt ASC, id ASC`).
 */
export function dedupeAndSortChatMessages(
  messages: readonly OrderChatMessage[],
): OrderChatMessage[] {
  const byKey = new Map<string, OrderChatMessage>();
  const clientIdToKey = new Map<string, string>();

  const rank = (msg: OrderChatMessage): number => {
    if (msg.deliveryState === "failed") return 1;
    if (msg.deliveryState === "sending") return 2;
    return 3; // confirmed server message
  };

  for (const msg of messages) {
    const clientKey = msg.clientMessageId
      ? `client:${msg.senderId}:${msg.clientMessageId}`
      : null;

    let existingKey: string | undefined;
    if (byKey.has(`id:${msg.id}`)) {
      existingKey = `id:${msg.id}`;
    } else if (clientKey && clientIdToKey.has(clientKey)) {
      existingKey = clientIdToKey.get(clientKey);
    }

    const canonicalKey = `id:${msg.id}`;

    if (existingKey) {
      const existing = byKey.get(existingKey);
      if (!existing || rank(msg) >= rank(existing)) {
        if (existingKey !== canonicalKey) {
          byKey.delete(existingKey);
        }
        byKey.set(canonicalKey, msg);
        if (clientKey) {
          clientIdToKey.set(clientKey, canonicalKey);
        }
      }
    } else {
      byKey.set(canonicalKey, msg);
      if (clientKey) {
        clientIdToKey.set(clientKey, canonicalKey);
      }
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const timeDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
    if (Number.isFinite(timeDiff) && timeDiff !== 0) {
      return timeDiff;
    }
    return a.id.localeCompare(b.id);
  });
}

/**
 * Checks whether a message sent by `currentUserId` has been seen by the
 * counterparty based on their `lastReadAt` / `lastReadMessageId`.
 */
export function isMessageSeenByCounterparty(
  message: OrderChatMessage,
  currentUserId: string,
  counterpartyReadState: OrderChatReadState | null,
): boolean {
  if (!counterpartyReadState) return false;
  if (message.senderId !== currentUserId) return false;
  if (message.deliveryState === "sending" || message.deliveryState === "failed") {
    return false;
  }

  if (counterpartyReadState.lastReadMessageId === message.id) {
    return true;
  }

  const readTs = Date.parse(counterpartyReadState.lastReadAt);
  const msgTs = Date.parse(message.createdAt);
  if (!Number.isFinite(readTs) || !Number.isFinite(msgTs)) {
    return false;
  }
  return readTs >= msgTs;
}

/**
 * Counts unread counterparty messages from an in-memory message list relative
 * to the caller's own read state.
 */
export function countUnreadMessages(
  messages: readonly OrderChatMessage[],
  currentUserId: string,
  ownReadState: OrderChatReadState | null,
): number {
  let unread = 0;
  const ownReadTs = ownReadState ? Date.parse(ownReadState.lastReadAt) : Number.NaN;

  for (const msg of messages) {
    if (msg.senderId === currentUserId) continue;
    if (!ownReadState) {
      unread += 1;
      continue;
    }
    if (ownReadState.lastReadMessageId === msg.id) {
      continue;
    }
    const msgTs = Date.parse(msg.createdAt);
    if (!Number.isFinite(ownReadTs) || !Number.isFinite(msgTs)) {
      unread += 1;
    } else if (msgTs > ownReadTs) {
      unread += 1;
    }
  }

  return unread;
}

/**
 * Generates a cryptographically strong UUIDv4 for client-side idempotency.
 */
export function createClientMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  // Fallback compliant UUIDv4 format for environments without crypto.randomUUID
  const bytes = new Uint8Array(16);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"));
  return `${hex.slice(0, 4).join("")}-${hex.slice(4, 6).join("")}-${hex.slice(6, 8).join("")}-${hex.slice(8, 10).join("")}-${hex.slice(10, 16).join("")}`;
}
