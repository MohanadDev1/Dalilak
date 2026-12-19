"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import {
  getCurrentAuthUser,
  resolveActiveMutationUser,
} from "@/features/authentication/queries";
import { evaluateUserTrustCapabilityServer } from "@/features/trust/server/enforcement-guard";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR06AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { checkRateLimit } from "@/lib/security/rate-limit";
import { createSupabaseServerClient } from "@/lib/supabase";
import type { ActionResult, Database, Locale } from "@/types";
import type {
  OrderChatCursor,
  OrderChatInitialData,
  OrderChatMessage,
  OrderChatPageResult,
  OrderChatReadState,
  SendOrderChatMessageInput,
  SendOrderChatMessageResult,
} from "@/types/chat";
import {
  normalizeRequestStatus,
  type RequestStatus,
} from "@/types/request-status";
import {
  ORDER_CHAT_ERROR_CODES,
  ORDER_CHAT_MAX_MESSAGES_PER_ORDER,
  ORDER_CHAT_PAGE_SIZE,
  ORDER_CHAT_RATE_LIMITS,
} from "./constants";
import {
  countUnreadMessages,
  getOrderChatPageSchema,
  isOrderChatOpenStatus,
  markOrderChatReadSchema,
  sendOrderChatMessageSchema,
} from "./schemas";

interface RawRequestMessageRow {
  id: string;
  request_id: string;
  sender_id: string;
  body: string;
  client_message_id: string | null;
  created_at: string;
}

interface RawReadStateRow {
  request_id: string;
  user_id: string;
  last_read_message_id: string | null;
  last_read_at: string;
}

interface RawSendMessageRpcResult {
  id: string;
  request_id: string;
  sender_id: string;
  body: string;
  client_message_id: string | null;
  created_at: string;
  total_messages_count: number;
  deduplicated: boolean;
}

interface ParticipantCheckResult {
  authorized: boolean;
  requestStatus: RequestStatus;
  isOpen: boolean;
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function isMissingChatSchemaError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "42P01" ||
    error.code === "42703" ||
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function")) ||
    Boolean(
      error.message?.includes("relation") &&
        error.message?.includes("does not exist"),
    )
  );
}

function mapMessageRow(row: RawRequestMessageRow): OrderChatMessage {
  return {
    id: row.id,
    requestId: row.request_id,
    senderId: row.sender_id,
    body: row.body,
    clientMessageId: row.client_message_id,
    createdAt: row.created_at,
    deliveryState: "sent",
  };
}

function mapReadStateRow(row: RawReadStateRow): OrderChatReadState {
  return {
    requestId: row.request_id,
    userId: row.user_id,
    lastReadMessageId: row.last_read_message_id,
    lastReadAt: row.last_read_at,
  };
}

/**
 * Verifies that `userId` is strictly the customer owner OR assigned provider
 * of `requestId` (ZERO admin read bypass).
 */
async function verifyOrderChatParticipant(
  supabase: SupabaseClient<Database>,
  requestId: string,
  userId: string,
): Promise<ParticipantCheckResult | null> {
  const { data: reqRow, error: reqError } = await supabase
    .from("service_requests")
    .select("id, customer_id, provider_id, status")
    .eq("id", requestId)
    .maybeSingle<{
      id: string;
      customer_id: string;
      provider_id: string;
      status: string;
    }>();

  if (reqError || !reqRow) {
    return null;
  }

  const requestStatus = normalizeRequestStatus(reqRow.status);
  const isOpen = isOrderChatOpenStatus(requestStatus);

  if (reqRow.customer_id === userId) {
    return { authorized: true, requestStatus, isOpen };
  }

  const { data: providerRow } = await supabase
    .from("provider_profiles")
    .select("id, user_id")
    .eq("id", reqRow.provider_id)
    .maybeSingle<{ id: string; user_id: string }>();

  if (providerRow?.user_id === userId) {
    return { authorized: true, requestStatus, isOpen };
  }

  return { authorized: false, requestStatus, isOpen };
}

/**
 * Loads one keyset-paginated slice of messages + read states for an open order.
 * Never returns message data for closed/terminal orders or non-participants.
 */
async function fetchOrderChatPageInternal(
  supabase: SupabaseClient<Database>,
  requestId: string,
  userId: string,
  requestStatus: RequestStatus,
  before: OrderChatCursor | null,
  limit: number,
): Promise<{
  available: boolean;
  page: OrderChatPageResult;
}> {
  const isOpen = isOrderChatOpenStatus(requestStatus);

  if (!isOpen) {
    return {
      available: true,
      page: {
        requestId,
        requestStatus,
        isOpen: false,
        messages: [],
        totalCount: 0,
        hasMore: false,
        oldestCursor: null,
        ownReadState: null,
        counterpartyReadState: null,
      },
    };
  }

  let messagesQuery = supabase
    .from("request_messages")
    .select("id, request_id, sender_id, body, client_message_id, created_at")
    .eq("request_id", requestId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit + 1);

  if (before) {
    messagesQuery = messagesQuery.or(
      `created_at.lt.${before.createdAt},and(created_at.eq.${before.createdAt},id.lt.${before.id})`,
    );
  }

  const [messagesRes, countRes, readStatesRes] = await Promise.all([
    messagesQuery,
    supabase
      .from("request_messages")
      .select("id", { count: "exact", head: true })
      .eq("request_id", requestId),
    supabase
      .from("request_chat_read_states")
      .select("request_id, user_id, last_read_message_id, last_read_at")
      .eq("request_id", requestId),
  ]);

  if (
    isMissingChatSchemaError(messagesRes.error) ||
    isMissingChatSchemaError(countRes.error) ||
    isMissingChatSchemaError(readStatesRes.error)
  ) {
    return {
      available: false,
      page: {
        requestId,
        requestStatus,
        isOpen,
        messages: [],
        totalCount: 0,
        hasMore: false,
        oldestCursor: null,
        ownReadState: null,
        counterpartyReadState: null,
      },
    };
  }

  const rawRows = (messagesRes.data ?? []) as RawRequestMessageRow[];
  const hasMore = rawRows.length > limit;
  const pageSliceDesc = hasMore ? rawRows.slice(0, limit) : rawRows;
  const chronological = [...pageSliceDesc].reverse().map(mapMessageRow);

  const oldest = chronological[0] ?? null;
  const oldestCursor: OrderChatCursor | null = oldest
    ? { createdAt: oldest.createdAt, id: oldest.id }
    : null;

  const rawReadStates = (readStatesRes.data ?? []) as RawReadStateRow[];
  let ownReadState: OrderChatReadState | null = null;
  let counterpartyReadState: OrderChatReadState | null = null;

  for (const rs of rawReadStates) {
    const mapped = mapReadStateRow(rs);
    if (mapped.userId === userId) {
      ownReadState = mapped;
    } else {
      counterpartyReadState = mapped;
    }
  }

  return {
    available: true,
    page: {
      requestId,
      requestStatus,
      isOpen: true,
      messages: chronological,
      totalCount: countRes.count ?? chronological.length,
      hasMore,
      oldestCursor,
      ownReadState,
      counterpartyReadState,
    },
  };
}

/**
 * Server-side SSR loader used by `getCustomerRequestById` and
 * `getProviderRequestById`. Strictly scoped to active order participants
 * (never grants admin access).
 */
export async function getOrderChatInitialData(
  requestId: string,
): Promise<OrderChatInitialData | null> {
  if (!requestId) {
    return null;
  }

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    const user = token ? await getCurrentAuthUser() : null;
    if (!token || !user) {
      return null;
    }

    const res = await laravelFetch<OrderChatPageResult>(
      `/api/v1/requests/${encodeURIComponent(requestId.trim())}/chat/messages?limit=${ORDER_CHAT_PAGE_SIZE}`,
      {
        method: "GET",
        bearerToken: token,
      },
    );
    if (!res.ok) {
      return null;
    }

    const page = res.data;
    return {
      requestId: page.requestId,
      requestStatus: page.requestStatus,
      currentUserId: user.id,
      isOpen: page.isOpen,
      isAvailable: true,
      messages: page.messages.map((m) => ({ ...m, deliveryState: "sent" })),
      totalCount: page.totalCount,
      maxMessages: ORDER_CHAT_MAX_MESSAGES_PER_ORDER,
      hasMore: page.hasMore,
      oldestCursor: page.oldestCursor,
      ownReadState: page.ownReadState,
      counterpartyReadState: page.counterpartyReadState,
      unreadCount: page.isOpen
        ? countUnreadMessages(page.messages, user.id, page.ownReadState)
        : 0,
    };
  }

  if (!isSupabaseConfigured()) {
    return null;
  }

  try {
    const user = await getCurrentAuthUser();
    if (!user) {
      return null;
    }

    const supabase = await createSupabaseServerClient();

    // Enforce active account status before reading private chat
    const { data: profileRow } = await supabase
      .from("profiles")
      .select("account_status")
      .eq("id", user.id)
      .maybeSingle<{ account_status: string }>();

    if (!profileRow || profileRow.account_status !== "active") {
      return null;
    }

    const participant = await verifyOrderChatParticipant(
      supabase,
      requestId,
      user.id,
    );

    if (!participant || !participant.authorized) {
      return null;
    }

    const { available, page } = await fetchOrderChatPageInternal(
      supabase,
      requestId,
      user.id,
      participant.requestStatus,
      null,
      ORDER_CHAT_PAGE_SIZE,
    );

    return {
      requestId: page.requestId,
      requestStatus: page.requestStatus,
      currentUserId: user.id,
      isOpen: page.isOpen,
      isAvailable: available,
      messages: page.messages,
      totalCount: page.totalCount,
      maxMessages: ORDER_CHAT_MAX_MESSAGES_PER_ORDER,
      hasMore: page.hasMore,
      oldestCursor: page.oldestCursor,
      ownReadState: page.ownReadState,
      counterpartyReadState: page.counterpartyReadState,
      unreadCount: page.isOpen
        ? countUnreadMessages(page.messages, user.id, page.ownReadState)
        : 0,
    };
  } catch {
    return null;
  }
}

/**
 * Batch unread counts loader for Customer and Provider request list views
 * (avoids N+1 queries; gracefully returns empty map if Migration 050 is pending).
 */
export async function getOrderChatUnreadCountsMap(
  supabase: SupabaseClient<Database> | null,
  requestIds: string[],
): Promise<Map<string, number>> {
  const result = new Map<string, number>();
  if (requestIds.length === 0) {
    return result;
  }

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return result;
    }

    const res = await laravelFetch<{ counts: Record<string, number> }>(
      "/api/v1/chat/unread-counts",
      {
        method: "POST",
        bearerToken: token,
        body: { requestIds },
      },
    );

    if (res.ok && res.data?.counts) {
      for (const [reqId, cnt] of Object.entries(res.data.counts)) {
        if (typeof cnt === "number") {
          result.set(reqId, Math.max(0, cnt));
        }
      }
    }
    return result;
  }

  if (!supabase) {
    return result;
  }

  try {
    const { data, error } = await supabase.rpc("get_order_chat_unread_counts", {
      p_request_ids: requestIds,
    });

    if (error || !data) {
      return result;
    }

    for (const row of data as Array<{
      request_id: string;
      unread_count: number;
    }>) {
      if (row.request_id && typeof row.unread_count === "number") {
        result.set(row.request_id, Math.max(0, row.unread_count));
      }
    }
  } catch {
    // Graceful fallback when migration 050 has not yet been applied
  }

  return result;
}

/**
 * Server Action: fetches an older page of messages (cursor pagination) or
 * performs a reconnect resync (when `before` is omitted).
 */
export async function getOrderChatMessagesPageAction(
  input: {
    requestId: string;
    before?: OrderChatCursor | null;
    limit?: number;
  },
  locale: Locale = DEFAULT_LOCALE,
): Promise<ActionResult<OrderChatPageResult>> {
  const safeLocale = resolveSafeLocale(locale);
  const tChat = await getTranslations({
    locale: safeLocale,
    namespace: "Requests.chat",
  });

  if (isLaravelR06AdapterEnabled()) {
    const parsed = getOrderChatPageSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: ORDER_CHAT_ERROR_CODES.VALIDATION_ERROR,
          message: tChat("feedback.genericError"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: ORDER_CHAT_ERROR_CODES.UNAUTHENTICATED,
          message: tChat("feedback.unauthenticated"),
        },
      };
    }

    const params = new URLSearchParams({
      limit: String(parsed.data.limit),
    });
    if (parsed.data.before) {
      params.set("beforeCreatedAt", parsed.data.before.createdAt);
      params.set("beforeId", parsed.data.before.id);
    }

    const res = await laravelFetch<OrderChatPageResult>(
      `/api/v1/requests/${encodeURIComponent(parsed.data.requestId)}/chat/messages?${params.toString()}`,
      {
        method: "GET",
        bearerToken: token,
        locale: safeLocale,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || ORDER_CHAT_ERROR_CODES.INTERNAL_ERROR,
          message: res.error.message || tChat("feedback.genericError"),
        },
      };
    }

    return {
      success: true,
      data: {
        ...res.data,
        messages: res.data.messages.map((m) => ({
          ...m,
          deliveryState: "sent",
        })),
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: ORDER_CHAT_ERROR_CODES.SCHEMA_UNAVAILABLE,
        message: tChat("feedback.unavailable"),
      },
    };
  }

  const parsed = getOrderChatPageSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ORDER_CHAT_ERROR_CODES.VALIDATION_ERROR,
        message: tChat("feedback.genericError"),
      },
    };
  }

  const activeUser = await resolveActiveMutationUser(
    safeLocale,
    ORDER_CHAT_ERROR_CODES.UNAUTHENTICATED,
    tChat("feedback.unauthenticated"),
  );
  if (!activeUser.ok) {
    return activeUser.result;
  }

  try {
    const supabase = await createSupabaseServerClient();
    const participant = await verifyOrderChatParticipant(
      supabase,
      parsed.data.requestId,
      activeUser.user.id,
    );

    if (!participant) {
      return {
        success: false,
        error: {
          code: ORDER_CHAT_ERROR_CODES.NOT_FOUND,
          message: tChat("feedback.notFound"),
        },
      };
    }

    if (!participant.authorized) {
      return {
        success: false,
        error: {
          code: ORDER_CHAT_ERROR_CODES.FORBIDDEN,
          message: tChat("feedback.forbidden"),
        },
      };
    }

    const { available, page } = await fetchOrderChatPageInternal(
      supabase,
      parsed.data.requestId,
      activeUser.user.id,
      participant.requestStatus,
      parsed.data.before ?? null,
      parsed.data.limit,
    );

    if (!available) {
      return {
        success: false,
        error: {
          code: ORDER_CHAT_ERROR_CODES.SCHEMA_UNAVAILABLE,
          message: tChat("feedback.unavailable"),
        },
      };
    }

    return {
      success: true,
      data: page,
    };
  } catch {
    return {
      success: false,
      error: {
        code: ORDER_CHAT_ERROR_CODES.INTERNAL_ERROR,
        message: tChat("feedback.genericError"),
      },
    };
  }
}

type ChatTranslator = Awaited<ReturnType<typeof getTranslations<"Requests.chat">>>;

function mapChatRpcError(
  error: { code?: string; message?: string } | null | undefined,
  tChat: ChatTranslator,
): { code: string; message: string } {
  const msg = error?.message ?? "";

  if (isMissingChatSchemaError(error)) {
    return {
      code: ORDER_CHAT_ERROR_CODES.SCHEMA_UNAVAILABLE,
      message: tChat("feedback.unavailable"),
    };
  }
  if (msg.includes("ORDER_CHAT_CLOSED")) {
    return {
      code: ORDER_CHAT_ERROR_CODES.ORDER_CHAT_CLOSED,
      message: tChat("feedback.chatClosed"),
    };
  }
  if (msg.includes("CHAT_MESSAGE_LIMIT_REACHED")) {
    return {
      code: ORDER_CHAT_ERROR_CODES.CHAT_MESSAGE_LIMIT_REACHED,
      message: tChat("feedback.limitReached"),
    };
  }
  if (msg.includes("CHAT_RATE_LIMITED")) {
    return {
      code: ORDER_CHAT_ERROR_CODES.CHAT_RATE_LIMITED,
      message: tChat("feedback.rateLimited"),
    };
  }
  if (msg.includes("ACCOUNT_SUSPENDED")) {
    return {
      code: ORDER_CHAT_ERROR_CODES.ACCOUNT_SUSPENDED,
      message: tChat("feedback.accountSuspended"),
    };
  }
  if (msg.includes("UNAUTHENTICATED")) {
    return {
      code: ORDER_CHAT_ERROR_CODES.UNAUTHENTICATED,
      message: tChat("feedback.unauthenticated"),
    };
  }
  if (msg.includes("FORBIDDEN")) {
    return {
      code: ORDER_CHAT_ERROR_CODES.FORBIDDEN,
      message: tChat("feedback.forbidden"),
    };
  }
  if (msg.includes("INVALID_MESSAGE_BODY")) {
    return {
      code: ORDER_CHAT_ERROR_CODES.VALIDATION_ERROR,
      message: tChat("feedback.invalidMessage"),
    };
  }
  if (msg.includes("NOT_FOUND")) {
    return {
      code: ORDER_CHAT_ERROR_CODES.NOT_FOUND,
      message: tChat("feedback.notFound"),
    };
  }

  return {
    code: ORDER_CHAT_ERROR_CODES.INTERNAL_ERROR,
    message: tChat("feedback.sendFailed"),
  };
}

/**
 * Server Action: sends a text-only ephemeral message on an open service
 * request through the atomic `send_order_chat_message` PostgreSQL RPC.
 *
 * Security & privacy guarantees:
 * - Never trusts client sender_id (derived strictly from `auth.uid()` in DB).
 * - Enforces distributed Upstash/memory burst + sustained rate limits.
 * - Never logs message body text to console, Sentry, or error responses.
 */
export async function sendOrderChatMessageAction(
  input: SendOrderChatMessageInput,
  locale: Locale = DEFAULT_LOCALE,
): Promise<ActionResult<SendOrderChatMessageResult>> {
  const safeLocale = resolveSafeLocale(locale);
  const tChat = await getTranslations({
    locale: safeLocale,
    namespace: "Requests.chat",
  });

  if (isLaravelR06AdapterEnabled()) {
    const parsed = sendOrderChatMessageSchema.safeParse(input);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0]?.message;
      const message =
        firstIssue === "MESSAGE_EMPTY"
          ? tChat("feedback.emptyMessage")
          : firstIssue === "MESSAGE_TOO_LONG"
            ? tChat("feedback.messageTooLong")
            : tChat("feedback.invalidMessage");

      return {
        success: false,
        error: {
          code: ORDER_CHAT_ERROR_CODES.VALIDATION_ERROR,
          message,
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: ORDER_CHAT_ERROR_CODES.UNAUTHENTICATED,
          message: tChat("feedback.unauthenticated"),
        },
      };
    }

    const res = await laravelFetch<SendOrderChatMessageResult>(
      `/api/v1/requests/${encodeURIComponent(parsed.data.requestId)}/chat/messages`,
      {
        method: "POST",
        bearerToken: token,
        locale: safeLocale,
        body: {
          body: parsed.data.body,
          clientMessageId: parsed.data.clientMessageId,
        },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || ORDER_CHAT_ERROR_CODES.INTERNAL_ERROR,
          message: res.error.message || tChat("feedback.sendFailed"),
        },
      };
    }

    return {
      success: true,
      data: {
        message: {
          ...res.data.message,
          deliveryState: "sent",
        },
        totalMessagesCount: res.data.totalMessagesCount,
        deduplicated: Boolean(res.data.deduplicated),
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: ORDER_CHAT_ERROR_CODES.SCHEMA_UNAVAILABLE,
        message: tChat("feedback.unavailable"),
      },
    };
  }

  const parsed = sendOrderChatMessageSchema.safeParse(input);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0]?.message;
    const message =
      firstIssue === "MESSAGE_EMPTY"
        ? tChat("feedback.emptyMessage")
        : firstIssue === "MESSAGE_TOO_LONG"
          ? tChat("feedback.messageTooLong")
          : tChat("feedback.invalidMessage");

    return {
      success: false,
      error: {
        code: ORDER_CHAT_ERROR_CODES.VALIDATION_ERROR,
        message,
      },
    };
  }

  const activeUser = await resolveActiveMutationUser(
    safeLocale,
    ORDER_CHAT_ERROR_CODES.UNAUTHENTICATED,
    tChat("feedback.unauthenticated"),
  );
  if (!activeUser.ok) {
    return activeUser.result;
  }

  const userId = activeUser.user.id;
  const { requestId, body, clientMessageId } = parsed.data;

  // Enforce explicit WP06 messaging safety restriction if active
  const msgCap = await evaluateUserTrustCapabilityServer(
    userId,
    "send_message",
  );
  if (!msgCap.allowed) {
    return {
      success: false,
      error: {
        code: ORDER_CHAT_ERROR_CODES.FORBIDDEN,
        message: msgCap.reasonVisible || tChat("feedback.forbidden"),
      },
    };
  }

  // Distributed rate limiting (burst + per-user + per-order)
  const [burstLimit, userMinuteLimit, requestMinuteLimit] = await Promise.all([
    checkRateLimit({
      key: `chat:burst:u:${userId}`,
      limit: ORDER_CHAT_RATE_LIMITS.userBurst.limit,
      windowSeconds: ORDER_CHAT_RATE_LIMITS.userBurst.windowSeconds,
    }),
    checkRateLimit({
      key: `chat:min:u:${userId}`,
      limit: ORDER_CHAT_RATE_LIMITS.userPerMinute.limit,
      windowSeconds: ORDER_CHAT_RATE_LIMITS.userPerMinute.windowSeconds,
    }),
    checkRateLimit({
      key: `chat:min:req:${requestId}`,
      limit: ORDER_CHAT_RATE_LIMITS.requestPerMinute.limit,
      windowSeconds: ORDER_CHAT_RATE_LIMITS.requestPerMinute.windowSeconds,
    }),
  ]);

  if (
    !burstLimit.allowed ||
    !userMinuteLimit.allowed ||
    !requestMinuteLimit.allowed
  ) {
    return {
      success: false,
      error: {
        code: ORDER_CHAT_ERROR_CODES.CHAT_RATE_LIMITED,
        message: tChat("feedback.rateLimited"),
      },
    };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("send_order_chat_message", {
      p_request_id: requestId,
      p_body: body,
      p_client_message_id: clientMessageId,
    });

    if (error || !data) {
      return {
        success: false,
        error: mapChatRpcError(error, tChat),
      };
    }

    const row = data as unknown as RawSendMessageRpcResult;

    return {
      success: true,
      data: {
        message: {
          id: row.id,
          requestId: row.request_id,
          senderId: row.sender_id,
          body: row.body,
          clientMessageId: row.client_message_id,
          createdAt: row.created_at,
          deliveryState: "sent",
        },
        totalMessagesCount:
          typeof row.total_messages_count === "number"
            ? row.total_messages_count
            : 1,
        deduplicated: Boolean(row.deduplicated),
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ORDER_CHAT_ERROR_CODES.INTERNAL_ERROR,
        message: tChat("feedback.sendFailed"),
      },
    };
  }
}

/**
 * Server Action: advances ONLY the authenticated caller's own read cursor
 * for an open order and clears unread chat notifications for that order.
 */
export async function markOrderChatReadAction(
  input: {
    requestId: string;
    lastReadMessageId?: string | null;
  },
  locale: Locale = DEFAULT_LOCALE,
): Promise<ActionResult<{ readState: OrderChatReadState | null; closed: boolean }>> {
  const safeLocale = resolveSafeLocale(locale);
  const tChat = await getTranslations({
    locale: safeLocale,
    namespace: "Requests.chat",
  });

  if (isLaravelR06AdapterEnabled()) {
    const parsed = markOrderChatReadSchema.safeParse(input);
    if (!parsed.success) {
      return {
        success: false,
        error: {
          code: ORDER_CHAT_ERROR_CODES.VALIDATION_ERROR,
          message: tChat("feedback.genericError"),
        },
      };
    }

    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: ORDER_CHAT_ERROR_CODES.UNAUTHENTICATED,
          message: tChat("feedback.unauthenticated"),
        },
      };
    }

    const res = await laravelFetch<{
      readState: OrderChatReadState | null;
      closed: boolean;
    }>(
      `/api/v1/requests/${encodeURIComponent(parsed.data.requestId)}/chat/read`,
      {
        method: "POST",
        bearerToken: token,
        locale: safeLocale,
        body: {
          lastReadMessageId: parsed.data.lastReadMessageId ?? null,
        },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || ORDER_CHAT_ERROR_CODES.INTERNAL_ERROR,
          message: res.error.message || tChat("feedback.genericError"),
        },
      };
    }

    return {
      success: true,
      data: {
        readState: res.data.readState,
        closed: Boolean(res.data.closed),
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: ORDER_CHAT_ERROR_CODES.SCHEMA_UNAVAILABLE,
        message: tChat("feedback.unavailable"),
      },
    };
  }

  const parsed = markOrderChatReadSchema.safeParse(input);
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: ORDER_CHAT_ERROR_CODES.VALIDATION_ERROR,
        message: tChat("feedback.genericError"),
      },
    };
  }

  const activeUser = await resolveActiveMutationUser(
    safeLocale,
    ORDER_CHAT_ERROR_CODES.UNAUTHENTICATED,
    tChat("feedback.unauthenticated"),
  );
  if (!activeUser.ok) {
    return activeUser.result;
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("mark_order_chat_read", {
      p_request_id: parsed.data.requestId,
      p_last_read_message_id: parsed.data.lastReadMessageId ?? null,
    });

    if (error || !data) {
      return {
        success: false,
        error: mapChatRpcError(error, tChat),
      };
    }

    const payload = data as unknown as {
      request_id: string;
      user_id: string;
      last_read_message_id: string | null;
      last_read_at: string | null;
      closed: boolean;
    };

    if (payload.closed) {
      return {
        success: true,
        data: { readState: null, closed: true },
      };
    }

    return {
      success: true,
      data: {
        closed: false,
        readState: payload.last_read_at
          ? {
              requestId: payload.request_id,
              userId: payload.user_id,
              lastReadMessageId: payload.last_read_message_id,
              lastReadAt: payload.last_read_at,
            }
          : null,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: ORDER_CHAT_ERROR_CODES.INTERNAL_ERROR,
        message: tChat("feedback.genericError"),
      },
    };
  }
}
