"use client";

import * as React from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  Check,
  CheckCheck,
  Loader2,
  Lock,
  MessageSquare,
  RefreshCw,
  Send,
  ShieldCheck,
  Trash2,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { getProfileInitials } from "@/features/users/utils";
import {
  getLaravelReverbPublicConfig,
  isSupabaseConfigured,
  type LaravelReverbPublicConfig,
} from "@/lib/env";
import { useRouter } from "@/lib/i18n/navigation";
import { getLaravelEchoClient } from "@/lib/laravel/echo-client";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type {
  OrderChatConnectionStatus,
  OrderChatCursor,
  OrderChatInitialData,
  OrderChatMessage,
  OrderChatReadState,
} from "@/types/chat";
import type { RequestActorRole, RequestStatus } from "@/types/request-status";
import { RequestStatusBadge } from "../../components/request-status-badge";
import {
  getOrderChatMessagesPageAction,
  markOrderChatReadAction,
  sendOrderChatMessageAction,
} from "../actions";
import {
  ORDER_CHAT_ERROR_CODES,
  ORDER_CHAT_MAX_MESSAGE_LENGTH,
  ORDER_CHAT_MAX_MESSAGES_PER_ORDER,
  ORDER_CHAT_PAGE_SIZE,
  ORDER_CHAT_SOFT_WARNING_THRESHOLD,
} from "../constants";
import {
  countUnreadMessages,
  createClientMessageId,
  dedupeAndSortChatMessages,
  isMessageSeenByCounterparty,
  isOrderChatOpenStatus,
  normalizeOrderChatBody,
  segmentChatMessageText,
} from "../schemas";

export interface OrderChatPanelProps {
  requestId: string;
  requestStatus: RequestStatus;
  role: RequestActorRole;
  serviceTitle: string;
  counterpartyName: string;
  counterpartyAvatar?: string | null;
  initialData?: OrderChatInitialData | null;
  hasActiveDispute?: boolean;
  evidencePreservationHold?: boolean;
  standalone?: boolean;
  locale?: Locale;
  reverbConfig?: LaravelReverbPublicConfig | null;
  onOrderClosed?: (nextStatus?: RequestStatus) => void;
}

interface RealtimeMessagePayload {
  id?: unknown;
  request_id?: unknown;
  sender_id?: unknown;
  body?: unknown;
  client_message_id?: unknown;
  created_at?: unknown;
}

interface RealtimeReadStatePayload {
  request_id?: unknown;
  user_id?: unknown;
  last_read_message_id?: unknown;
  last_read_at?: unknown;
}

function formatMessageTime(isoDate: string, locale: Locale): string {
  try {
    const parsed = new Date(isoDate);
    if (Number.isNaN(parsed.getTime())) {
      return "";
    }
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      hour: "numeric",
      minute: "2-digit",
      month: "short",
      day: "numeric",
    }).format(parsed);
  } catch {
    return "";
  }
}

function parseRealtimeMessage(
  raw: RealtimeMessagePayload,
  expectedRequestId: string,
): OrderChatMessage | null {
  if (
    typeof raw.id !== "string" ||
    typeof raw.request_id !== "string" ||
    raw.request_id !== expectedRequestId ||
    typeof raw.sender_id !== "string" ||
    typeof raw.body !== "string" ||
    typeof raw.created_at !== "string"
  ) {
    return null;
  }

  return {
    id: raw.id,
    requestId: raw.request_id,
    senderId: raw.sender_id,
    body: raw.body,
    clientMessageId:
      typeof raw.client_message_id === "string" ? raw.client_message_id : null,
    createdAt: raw.created_at,
    deliveryState: "sent",
  };
}

function parseRealtimeReadState(
  raw: RealtimeReadStatePayload,
  expectedRequestId: string,
): OrderChatReadState | null {
  if (
    typeof raw.request_id !== "string" ||
    raw.request_id !== expectedRequestId ||
    typeof raw.user_id !== "string" ||
    typeof raw.last_read_at !== "string"
  ) {
    return null;
  }

  return {
    requestId: raw.request_id,
    userId: raw.user_id,
    lastReadMessageId:
      typeof raw.last_read_message_id === "string"
        ? raw.last_read_message_id
        : null,
    lastReadAt: raw.last_read_at,
  };
}

function SafeMessageBody({ body, isOwn }: { body: string; isOwn: boolean }) {
  const segments = React.useMemo(() => segmentChatMessageText(body), [body]);

  return (
    <p className="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap break-words">
      {segments.map((segment, index) => {
        if (segment.type === "link" && segment.href) {
          return (
            <a
              key={`${segment.href}-${index}`}
              href={segment.href}
              target="_blank"
              rel="noopener noreferrer nofollow ugc"
              dir="ltr"
              className={cn(
                "underline underline-offset-2 break-all transition-opacity hover:opacity-85",
                isOwn ? "text-primary-foreground" : "text-primary",
              )}
            >
              {segment.value}
            </a>
          );
        }
        return <React.Fragment key={index}>{segment.value}</React.Fragment>;
      })}
    </p>
  );
}

export function OrderChatPanel({
  requestId,
  requestStatus,
  role,
  serviceTitle,
  counterpartyName,
  counterpartyAvatar,
  initialData,
  hasActiveDispute = false,
  evidencePreservationHold = false,
  standalone = false,
  locale = "ar",
  reverbConfig = null,
  onOrderClosed,
}: OrderChatPanelProps) {
  const tChat = useTranslations("Requests.chat");
  const router = useRouter();

  const initialOpen = isOrderChatOpenStatus(requestStatus);
  const currentUserId = initialData?.currentUserId ?? "";
  const maxMessages =
    initialData?.maxMessages ?? ORDER_CHAT_MAX_MESSAGES_PER_ORDER;

  const [isClosed, setIsClosed] = React.useState<boolean>(!initialOpen);
  const [isAvailable, setIsAvailable] = React.useState<boolean>(
    initialData ? initialData.isAvailable : true,
  );
  const [messages, setMessages] = React.useState<OrderChatMessage[]>(() =>
    initialOpen && initialData?.isAvailable
      ? dedupeAndSortChatMessages(initialData.messages)
      : [],
  );
  const [totalCount, setTotalCount] = React.useState<number>(
    initialOpen && initialData?.isAvailable ? initialData.totalCount : 0,
  );
  const [hasMore, setHasMore] = React.useState<boolean>(
    initialOpen && initialData?.isAvailable ? initialData.hasMore : false,
  );
  const [oldestCursor, setOldestCursor] =
    React.useState<OrderChatCursor | null>(
      initialOpen && initialData?.isAvailable
        ? initialData.oldestCursor
        : null,
    );
  const [ownReadState, setOwnReadState] =
    React.useState<OrderChatReadState | null>(
      initialOpen && initialData?.isAvailable
        ? initialData.ownReadState
        : null,
    );
  const [counterpartyReadState, setCounterpartyReadState] =
    React.useState<OrderChatReadState | null>(
      initialOpen && initialData?.isAvailable
        ? initialData.counterpartyReadState
        : null,
    );
  const [connectionStatus, setConnectionStatus] =
    React.useState<OrderChatConnectionStatus>(
      !initialOpen
        ? "closed"
        : initialData?.isAvailable === false
          ? "unavailable"
          : "connecting",
    );

  const [draft, setDraft] = React.useState("");
  const [isSending, setIsSending] = React.useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = React.useState(false);
  const [isResyncing, setIsResyncing] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [hasNewMessagesBelow, setHasNewMessagesBelow] = React.useState(false);

  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const composerTextareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const sendLockRef = React.useRef<boolean>(false);
  const isNearBottomRef = React.useRef<boolean>(true);
  const lastResyncAtRef = React.useRef<number>(0);
  const lastMarkedReadIdRef = React.useRef<string | null>(
    initialData?.ownReadState?.lastReadMessageId ?? null,
  );
  const hadConnectedOnceRef = React.useRef<boolean>(false);
  const previousDisconnectedRef = React.useRef<boolean>(false);
  const didInitialScrollRef = React.useRef<boolean>(false);

  // Capture initial first-unread counterparty message ID so a clear Unread divider stays visible during the visit
  const [initialUnreadAnchorId] = React.useState<string | null>(() => {
    if (!initialOpen || !initialData?.isAvailable || !currentUserId) return null;
    const sorted = dedupeAndSortChatMessages(initialData.messages);
    const readState = initialData.ownReadState;
    const lastReadTime = readState?.lastReadAt
      ? Date.parse(readState.lastReadAt)
      : NaN;
    const firstUnread = sorted.find((m) => {
      if (m.senderId === currentUserId) return false;
      if (!readState) return true;
      if (readState.lastReadMessageId === m.id) return false;
      const msgTime = Date.parse(m.createdAt);
      if (Number.isFinite(lastReadTime) && Number.isFinite(msgTime)) {
        return msgTime > lastReadTime;
      }
      return false;
    });
    return firstUnread?.id ?? null;
  });

  /**
   * Immediately purges ALL ephemeral chat messages and state from browser RAM.
   * Never stores messages in localStorage, sessionStorage, or URL state.
   */
  const wipeInMemoryChatState = React.useCallback(
    (nextStatus?: RequestStatus) => {
      setIsClosed(true);
      setConnectionStatus("closed");
      setMessages([]);
      setTotalCount(0);
      setHasMore(false);
      setOldestCursor(null);
      setOwnReadState(null);
      setCounterpartyReadState(null);
      setDraft("");
      setErrorMessage(null);
      setHasNewMessagesBelow(false);
      if (nextStatus) {
        onOrderClosed?.(nextStatus);
      }
    },
    [onOrderClosed],
  );

  // React immediately when parent RequestDetails status transitions to a terminal state
  React.useEffect(() => {
    if (!isOrderChatOpenStatus(requestStatus)) {
      wipeInMemoryChatState();
    }
  }, [requestStatus, wipeInMemoryChatState]);

  const scrollToBottom = React.useCallback((behavior: ScrollBehavior = "auto") => {
    const container = scrollContainerRef.current;
    if (!container) return;
    container.scrollTo({
      top: container.scrollHeight,
      behavior,
    });
    isNearBottomRef.current = true;
    setHasNewMessagesBelow(false);
  }, []);

  // Scroll to newest messages on initial render of an open chat
  React.useEffect(() => {
    if (!isClosed && messages.length > 0 && !didInitialScrollRef.current) {
      didInitialScrollRef.current = true;
      scrollToBottom("auto");
    }
  }, [isClosed, messages.length, scrollToBottom]);

  // Keep latest messages visible when mobile virtual keyboard resizes visualViewport
  React.useEffect(() => {
    if (isClosed || typeof window === "undefined" || !window.visualViewport) {
      return;
    }
    const vp = window.visualViewport;
    const handleViewportResize = () => {
      if (isNearBottomRef.current) {
        requestAnimationFrame(() => scrollToBottom("auto"));
      }
    };
    vp.addEventListener("resize", handleViewportResize);
    return () => vp.removeEventListener("resize", handleViewportResize);
  }, [isClosed, scrollToBottom]);

  const unreadCount = React.useMemo(() => {
    if (isClosed || !currentUserId) return 0;
    return countUnreadMessages(messages, currentUserId, ownReadState);
  }, [isClosed, currentUserId, messages, ownReadState]);

  const markLatestAsRead = React.useCallback(
    async (latestMessageId: string) => {
      if (isClosed || !isAvailable || !latestMessageId) return;
      if (lastMarkedReadIdRef.current === latestMessageId) return;
      lastMarkedReadIdRef.current = latestMessageId;

      const result = await markOrderChatReadAction(
        { requestId, lastReadMessageId: latestMessageId },
        locale,
      );

      if (!result.success) {
        lastMarkedReadIdRef.current = null;
        if (result.error.code === ORDER_CHAT_ERROR_CODES.ORDER_CHAT_CLOSED) {
          wipeInMemoryChatState();
          router.refresh();
        }
        return;
      }

      if (result.data.closed) {
        wipeInMemoryChatState();
        router.refresh();
        return;
      }

      if (result.data.readState) {
        setOwnReadState(result.data.readState);
      }
    },
    [isAvailable, isClosed, locale, requestId, router, wipeInMemoryChatState],
  );

  // Automatically mark latest counterparty message read when panel is open & user is near bottom
  React.useEffect(() => {
    if (isClosed || !isAvailable || !currentUserId || messages.length === 0) {
      return;
    }
    if (
      typeof document !== "undefined" &&
      document.visibilityState === "hidden"
    ) {
      return;
    }
    const latestCounterpartyMessage = [...messages]
      .reverse()
      .find(
        (m) =>
          m.senderId !== currentUserId &&
          m.deliveryState !== "sending" &&
          m.deliveryState !== "failed",
      );

    if (!latestCounterpartyMessage) return;

    const alreadyRead =
      ownReadState?.lastReadMessageId === latestCounterpartyMessage.id ||
      (ownReadState &&
        Date.parse(ownReadState.lastReadAt) >=
          Date.parse(latestCounterpartyMessage.createdAt));

    if (!alreadyRead && isNearBottomRef.current) {
      void markLatestAsRead(latestCounterpartyMessage.id);
    }
  }, [
    currentUserId,
    isAvailable,
    isClosed,
    markLatestAsRead,
    messages,
    ownReadState,
  ]);

  const resyncLatestMessages = React.useCallback(
    async (force = false) => {
      if (isClosed || !isAvailable) return;
      const now = Date.now();
      if (!force && now - lastResyncAtRef.current < 4_000) {
        return;
      }
      lastResyncAtRef.current = now;
      setIsResyncing(true);

      try {
        const result = await getOrderChatMessagesPageAction(
          { requestId, limit: ORDER_CHAT_PAGE_SIZE },
          locale,
        );

        if (!result.success) {
          if (result.error.code === ORDER_CHAT_ERROR_CODES.SCHEMA_UNAVAILABLE) {
            setIsAvailable(false);
            setConnectionStatus("unavailable");
          } else if (
            result.error.code === ORDER_CHAT_ERROR_CODES.ORDER_CHAT_CLOSED
          ) {
            wipeInMemoryChatState();
            router.refresh();
          } else if (
            result.error.code === ORDER_CHAT_ERROR_CODES.ACCOUNT_SUSPENDED ||
            result.error.code === ORDER_CHAT_ERROR_CODES.UNAUTHENTICATED ||
            result.error.code === ORDER_CHAT_ERROR_CODES.FORBIDDEN
          ) {
            setErrorMessage(result.error.message);
            setConnectionStatus("unavailable");
          }
          return;
        }

        if (!result.data.isOpen) {
          wipeInMemoryChatState(result.data.requestStatus);
          router.refresh();
          return;
        }

        setMessages((prev) => {
          // Keep failed optimistic items so user can still retry or dismiss
          const failedOptimistic = prev.filter(
            (m) => m.deliveryState === "failed",
          );
          return dedupeAndSortChatMessages([
            ...prev.filter((m) => m.deliveryState !== "failed"),
            ...result.data.messages,
            ...failedOptimistic,
          ]);
        });
        setTotalCount(result.data.totalCount);
        setOwnReadState(result.data.ownReadState);
        setCounterpartyReadState(result.data.counterpartyReadState);
        if (result.data.oldestCursor) {
          setOldestCursor((prev) => prev ?? result.data.oldestCursor);
        }
      } finally {
        setIsResyncing(false);
      }
    },
    [isAvailable, isClosed, locale, requestId, router, wipeInMemoryChatState],
  );

  // Realtime subscription strictly scoped to this open order
  // (Laravel Reverb + Echo when NEXT_PUBLIC_REALTIME_DRIVER=reverb; legacy Supabase otherwise)
  React.useEffect(() => {
    if (isClosed || !isAvailable || !currentUserId) {
      return;
    }

    const activeReverbConfig = reverbConfig ?? getLaravelReverbPublicConfig();
    const useReverb = activeReverbConfig !== null;
    if (!useReverb && !isSupabaseConfigured()) {
      return;
    }

    let isActive = true;
    setConnectionStatus("connecting");

    const handleIncomingMessage = (incoming: OrderChatMessage) => {
      if (!isActive) return;
      let isBrandNew = false;
      setMessages((prev) => {
        const exists = prev.some(
          (m) =>
            m.id === incoming.id ||
            (incoming.clientMessageId &&
              m.clientMessageId === incoming.clientMessageId &&
              m.senderId === incoming.senderId),
        );
        isBrandNew = !exists;
        return dedupeAndSortChatMessages([...prev, incoming]);
      });

      if (isBrandNew) {
        setTotalCount((c) => Math.max(c + 1, 1));
      }

      if (incoming.senderId === currentUserId || isNearBottomRef.current) {
        requestAnimationFrame(() => scrollToBottom("smooth"));
      } else {
        setHasNewMessagesBelow(true);
      }

      if (
        incoming.senderId !== currentUserId &&
        isNearBottomRef.current &&
        (typeof document === "undefined" ||
          document.visibilityState === "visible")
      ) {
        void markLatestAsRead(incoming.id);
      }
    };

    const handleIncomingReadState = (parsed: OrderChatReadState) => {
      if (!isActive) return;
      if (parsed.userId === currentUserId) {
        setOwnReadState(parsed);
      } else {
        setCounterpartyReadState(parsed);
      }
    };

    const handleOnline = () => {
      if (!isActive) return;
      void resyncLatestMessages(true);
    };

    const handleVisibilityChange = () => {
      if (!isActive) return;
      if (document.visibilityState === "visible") {
        void resyncLatestMessages(false);
      }
    };

    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    if (useReverb) {
      const echo = getLaravelEchoClient(activeReverbConfig);
      if (!echo) {
        setConnectionStatus("unavailable");
        return () => {
          isActive = false;
          window.removeEventListener("online", handleOnline);
          document.removeEventListener("visibilitychange", handleVisibilityChange);
        };
      }

      const channelName = `order-chat.${requestId}`;
      const channel = echo.private(channelName);

      channel.listen(
        ".OrderMessageSent",
        (payload: {
          requestId?: string;
          message?: {
            id?: string;
            requestId?: string;
            senderId?: string;
            body?: string;
            clientMessageId?: string | null;
            createdAt?: string;
          };
          totalMessagesCount?: number;
        }) => {
          if (!isActive || !payload?.message) return;
          const m = payload.message;
          if (
            typeof m.id !== "string" ||
            typeof m.requestId !== "string" ||
            m.requestId !== requestId ||
            typeof m.senderId !== "string" ||
            typeof m.body !== "string" ||
            typeof m.createdAt !== "string"
          ) {
            return;
          }
          handleIncomingMessage({
            id: m.id,
            requestId: m.requestId,
            senderId: m.senderId,
            body: m.body,
            clientMessageId:
              typeof m.clientMessageId === "string" ? m.clientMessageId : null,
            createdAt: m.createdAt,
            deliveryState: "sent",
          });
          if (typeof payload.totalMessagesCount === "number") {
            setTotalCount(payload.totalMessagesCount);
          }
        },
      );

      channel.listen(
        ".OrderChatReadUpdated",
        (payload: {
          readState?: {
            requestId?: string;
            userId?: string;
            lastReadMessageId?: string | null;
            lastReadAt?: string;
          };
        }) => {
          if (!isActive || !payload?.readState) return;
          const rs = payload.readState;
          if (
            typeof rs.requestId !== "string" ||
            rs.requestId !== requestId ||
            typeof rs.userId !== "string" ||
            typeof rs.lastReadAt !== "string"
          ) {
            return;
          }
          handleIncomingReadState({
            requestId: rs.requestId,
            userId: rs.userId,
            lastReadMessageId:
              typeof rs.lastReadMessageId === "string"
                ? rs.lastReadMessageId
                : null,
            lastReadAt: rs.lastReadAt,
          });
        },
      );

      channel.listen(
        ".OrderChatClosed",
        (payload: { requestId?: string; status?: RequestStatus }) => {
          if (!isActive) return;
          if (payload?.requestId && payload.requestId !== requestId) return;
          wipeInMemoryChatState(payload?.status);
          router.refresh();
        },
      );

      const handleSubscribed = () => {
        if (!isActive) return;
        setConnectionStatus("connected");
        if (hadConnectedOnceRef.current && previousDisconnectedRef.current) {
          previousDisconnectedRef.current = false;
          void resyncLatestMessages(true);
        }
        hadConnectedOnceRef.current = true;
      };

      const handleSubscriptionError = () => {
        if (!isActive) return;
        previousDisconnectedRef.current = true;
        setConnectionStatus("reconnecting");
      };

      channel.subscribed(handleSubscribed);
      channel.error(handleSubscriptionError);

      const pusherConnection = (
        echo.connector as unknown as {
          pusher?: {
            connection?: {
              state?: string;
              bind: (
                event: string,
                cb: (states: { current: string }) => void,
              ) => void;
              unbind: (
                event: string,
                cb: (states: { current: string }) => void,
              ) => void;
            };
          };
        }
      )?.pusher?.connection;

      const handleStateChange = (states: { current: string }) => {
        if (!isActive) return;
        const curr = states?.current;
        if (curr === "connected") {
          setConnectionStatus("connected");
          if (hadConnectedOnceRef.current && previousDisconnectedRef.current) {
            previousDisconnectedRef.current = false;
            void resyncLatestMessages(true);
          }
          hadConnectedOnceRef.current = true;
        } else if (
          curr === "connecting" ||
          curr === "unavailable" ||
          curr === "disconnected" ||
          curr === "failed"
        ) {
          if (hadConnectedOnceRef.current) {
            previousDisconnectedRef.current = true;
            setConnectionStatus("reconnecting");
          } else {
            setConnectionStatus("connecting");
          }
        }
      };

      pusherConnection?.bind("state_change", handleStateChange);
      if (pusherConnection?.state === "connected") {
        setConnectionStatus("connected");
        hadConnectedOnceRef.current = true;
      }

      return () => {
        isActive = false;
        window.removeEventListener("online", handleOnline);
        document.removeEventListener("visibilitychange", handleVisibilityChange);
        pusherConnection?.unbind("state_change", handleStateChange);
        echo.leave(channelName);
      };
    }

    const supabase = createSupabaseBrowserClient();
    const channelName = `order-chat:${requestId}`;

    const channel = supabase
      .channel(channelName)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "request_messages",
          filter: `request_id=eq.${requestId}`,
        },
        (payload) => {
          if (!isActive) return;
          const incoming = parseRealtimeMessage(
            (payload.new ?? {}) as RealtimeMessagePayload,
            requestId,
          );
          if (!incoming) return;
          handleIncomingMessage(incoming);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "request_chat_read_states",
          filter: `request_id=eq.${requestId}`,
        },
        (payload) => {
          if (!isActive) return;
          const parsed = parseRealtimeReadState(
            (payload.new ?? {}) as RealtimeReadStatePayload,
            requestId,
          );
          if (!parsed) return;
          handleIncomingReadState(parsed);
        },
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "request_chat_read_states",
          filter: `request_id=eq.${requestId}`,
        },
        (payload) => {
          if (!isActive) return;
          const parsed = parseRealtimeReadState(
            (payload.new ?? {}) as RealtimeReadStatePayload,
            requestId,
          );
          if (!parsed) return;
          handleIncomingReadState(parsed);
        },
      )
      .subscribe((status) => {
        if (!isActive) return;
        if (status === "SUBSCRIBED") {
          setConnectionStatus("connected");
          if (hadConnectedOnceRef.current && previousDisconnectedRef.current) {
            previousDisconnectedRef.current = false;
            void resyncLatestMessages(true);
          }
          hadConnectedOnceRef.current = true;
        } else if (
          status === "CHANNEL_ERROR" ||
          status === "TIMED_OUT" ||
          status === "CLOSED"
        ) {
          previousDisconnectedRef.current = true;
          setConnectionStatus("reconnecting");
        }
      });

    return () => {
      isActive = false;
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      void supabase.removeChannel(channel);
    };
  }, [
    currentUserId,
    isAvailable,
    isClosed,
    markLatestAsRead,
    requestId,
    resyncLatestMessages,
    reverbConfig,
    router,
    scrollToBottom,
    wipeInMemoryChatState,
  ]);

  const handleScrollViewport = () => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    const nearBottom = distanceFromBottom < 96;
    isNearBottomRef.current = nearBottom;
    if (nearBottom) {
      setHasNewMessagesBelow(false);
    }
  };

  const handleLoadOlder = async () => {
    if (isLoadingOlder || !hasMore || !oldestCursor || isClosed) return;
    const container = scrollContainerRef.current;
    const previousScrollHeight = container?.scrollHeight ?? 0;
    const previousScrollTop = container?.scrollTop ?? 0;

    setIsLoadingOlder(true);
    setErrorMessage(null);

    try {
      const result = await getOrderChatMessagesPageAction(
        {
          requestId,
          before: oldestCursor,
          limit: ORDER_CHAT_PAGE_SIZE,
        },
        locale,
      );

      if (!result.success) {
        if (result.error.code === ORDER_CHAT_ERROR_CODES.ORDER_CHAT_CLOSED) {
          wipeInMemoryChatState();
          router.refresh();
          return;
        }
        setErrorMessage(result.error.message);
        return;
      }

      if (!result.data.isOpen) {
        wipeInMemoryChatState(result.data.requestStatus);
        router.refresh();
        return;
      }

      setMessages((prev) =>
        dedupeAndSortChatMessages([...result.data.messages, ...prev]),
      );
      setHasMore(result.data.hasMore);
      setOldestCursor(result.data.oldestCursor);
      setTotalCount(result.data.totalCount);

      // Preserve reading scroll position when older messages are prepended
      requestAnimationFrame(() => {
        const el = scrollContainerRef.current;
        if (el) {
          const delta = el.scrollHeight - previousScrollHeight;
          el.scrollTop = previousScrollTop + Math.max(0, delta);
        }
      });
    } finally {
      setIsLoadingOlder(false);
    }
  };

  const dispatchMessage = async (
    bodyText: string,
    clientMessageId: string,
  ) => {
    if (
      sendLockRef.current ||
      isClosed ||
      !isAvailable ||
      !currentUserId
    ) {
      return;
    }

    const normalized = normalizeOrderChatBody(bodyText);
    if (!normalized || normalized.length > ORDER_CHAT_MAX_MESSAGE_LENGTH) {
      return;
    }

    sendLockRef.current = true;
    setErrorMessage(null);
    setIsSending(true);

    const optimisticId = `optimistic-${clientMessageId}`;
    const optimisticMessage: OrderChatMessage = {
      id: optimisticId,
      requestId,
      senderId: currentUserId,
      body: normalized,
      clientMessageId,
      createdAt: new Date().toISOString(),
      deliveryState: "sending",
      errorMessage: null,
    };

    setMessages((prev) =>
      dedupeAndSortChatMessages([
        ...prev.filter((m) => m.clientMessageId !== clientMessageId),
        optimisticMessage,
      ]),
    );
    requestAnimationFrame(() => scrollToBottom("smooth"));

    try {
      const result = await sendOrderChatMessageAction(
        {
          requestId,
          body: normalized,
          clientMessageId,
        },
        locale,
      );

      if (!result.success) {
        if (result.error.code === ORDER_CHAT_ERROR_CODES.ORDER_CHAT_CLOSED) {
          wipeInMemoryChatState();
          router.refresh();
          return;
        }

        setErrorMessage(result.error.message);
        setMessages((prev) =>
          prev.map((m) =>
            m.clientMessageId === clientMessageId
              ? {
                  ...m,
                  deliveryState: "failed",
                  errorMessage: result.error.message,
                }
              : m,
          ),
        );
        return;
      }

      setMessages((prev) =>
        dedupeAndSortChatMessages([...prev, result.data.message]),
      );
      setTotalCount(result.data.totalMessagesCount);
      setOwnReadState({
        requestId,
        userId: currentUserId,
        lastReadMessageId: result.data.message.id,
        lastReadAt: result.data.message.createdAt,
      });
    } finally {
      sendLockRef.current = false;
      setIsSending(false);
    }
  };

  const handleSubmit = async (event?: React.FormEvent) => {
    event?.preventDefault();
    if (sendLockRef.current || isSending || isClosed || !isAvailable) return;

    const normalized = normalizeOrderChatBody(draft);
    if (!normalized) {
      setErrorMessage(tChat("feedback.emptyMessage"));
      return;
    }
    if (normalized.length > ORDER_CHAT_MAX_MESSAGE_LENGTH) {
      setErrorMessage(tChat("feedback.messageTooLong"));
      return;
    }
    if (totalCount >= maxMessages) {
      setErrorMessage(tChat("feedback.limitReached"));
      return;
    }

    const clientMessageId = createClientMessageId();
    setDraft("");
    await dispatchMessage(normalized, clientMessageId);
    requestAnimationFrame(() => {
      composerTextareaRef.current?.focus({ preventScroll: true });
    });
  };

  const handleRetryFailedMessage = (failedMsg: OrderChatMessage) => {
    if (isSending || !failedMsg.clientMessageId) return;
    void dispatchMessage(failedMsg.body, failedMsg.clientMessageId);
  };

  const handleDismissFailedMessage = (failedMsg: OrderChatMessage) => {
    setMessages((prev) =>
      prev.filter(
        (m) =>
          !(
            m.deliveryState === "failed" &&
            m.clientMessageId === failedMsg.clientMessageId
          ),
      ),
    );
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void handleSubmit();
    }
  };

  const remainingCapacity = Math.max(0, maxMessages - totalCount);
  const isNearCapacity =
    !isClosed &&
    totalCount >= ORDER_CHAT_SOFT_WARNING_THRESHOLD &&
    totalCount < maxMessages;
  const isAtCapacity = !isClosed && totalCount >= maxMessages;
  const charCount = draft.length;

  const isOpenChatViewport = standalone && !isClosed && isAvailable;

  return (
    <Card
      id="order-chat-panel"
      data-order-chat-panel="true"
      data-chat-state={isClosed ? "closed" : "open"}
      data-chat-standalone={standalone ? "true" : undefined}
      className={cn(
        "scroll-mt-24 min-w-0 overflow-hidden border border-border/85 bg-surface shadow-2xs",
        isOpenChatViewport &&
          "flex flex-col h-[calc(100dvh-14.5rem)] min-h-[380px] max-h-[680px] sm:h-[calc(100dvh-12.5rem)]",
      )}
    >
      {/* Compact Header: Counterparty Identity & Connection Status (No Duplicate Status Badge when standalone) */}
      <CardHeader className="shrink-0 px-3.5 py-3 sm:px-5 sm:py-3.5 border-b border-border/65 bg-card/50">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Avatar size="sm" className="ring-1 ring-border shrink-0">
              {counterpartyAvatar && (
                <AvatarImage src={counterpartyAvatar} alt={counterpartyName} />
              )}
              <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
                {getProfileInitials(counterpartyName)}
              </AvatarFallback>
            </Avatar>

            <div className="min-w-0 flex-1 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-sm font-bold text-foreground flex items-center gap-1.5 min-w-0">
                  <MessageSquare
                    className="size-3.5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    {standalone ? counterpartyName : tChat("panelTitle")}
                  </span>
                </CardTitle>
                {!standalone && (
                  <RequestStatusBadge status={requestStatus} role={role} />
                )}
                {!isClosed && unreadCount > 0 && (
                  <Badge
                    variant="default"
                    className="text-[11px] font-semibold"
                    data-chat-unread-badge="true"
                  >
                    {tChat("unreadBadge", { count: unreadCount })}
                  </Badge>
                )}
              </div>

              {!standalone ? (
                <CardDescription className="text-xs truncate">
                  {role === "customer"
                    ? tChat("counterpartyProvider", {
                        name: counterpartyName,
                        service: serviceTitle,
                      })
                    : tChat("counterpartyCustomer", {
                        name: counterpartyName,
                        service: serviceTitle,
                      })}
                </CardDescription>
              ) : (
                <CardDescription className="text-[11px] truncate">
                  {tChat("panelTitle")}
                </CardDescription>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isClosed ? (
              <Badge
                variant="outline"
                className="gap-1 border-border bg-muted text-muted-foreground text-[11px]"
              >
                <Lock className="size-3" aria-hidden="true" />
                <span>{tChat("connection.closed")}</span>
              </Badge>
            ) : connectionStatus === "connected" ? (
              <Badge
                variant="outline"
                className="gap-1 border-success/40 bg-success-subtle text-success-subtle-foreground text-[11px]"
              >
                <Wifi className="size-3" aria-hidden="true" />
                <span>{tChat("connection.live")}</span>
              </Badge>
            ) : connectionStatus === "reconnecting" || isResyncing ? (
              <Badge
                variant="outline"
                className="gap-1 border-warning/40 bg-warning-subtle text-warning-subtle-foreground text-[11px]"
              >
                <WifiOff className="size-3" aria-hidden="true" />
                <span>{tChat("connection.reconnecting")}</span>
              </Badge>
            ) : connectionStatus === "unavailable" ? (
              <Badge
                variant="outline"
                className="gap-1 border-border bg-muted text-muted-foreground text-[11px]"
              >
                <WifiOff className="size-3" aria-hidden="true" />
                <span>{tChat("connection.unavailable")}</span>
              </Badge>
            ) : (
              <Badge
                variant="outline"
                className="gap-1 border-border bg-muted/60 text-muted-foreground text-[11px]"
              >
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                <span>{tChat("connection.connecting")}</span>
              </Badge>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent
        className={cn(
          isOpenChatViewport
            ? "flex flex-1 min-h-0 flex-col p-0"
            : "px-4 py-4 sm:px-6 sm:py-5 space-y-3.5",
        )}
      >
        {/* Closed / Permanently Deleted (or Preserved Under Evidence Hold) State */}
        {isClosed ? (
          <div
            data-chat-closed-banner="true"
            className="rounded-xl border border-border/80 bg-muted/40 p-4 sm:p-5 text-center space-y-2.5"
          >
            <div className="mx-auto flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
              {hasActiveDispute || evidencePreservationHold ? (
                <Lock className="size-5" aria-hidden="true" />
              ) : (
                <Trash2 className="size-5" aria-hidden="true" />
              )}
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <p className="text-sm font-semibold text-foreground">
                {hasActiveDispute || evidencePreservationHold
                  ? tChat("closedPreservedUnderHoldTitle")
                  : tChat("closedTitle")}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {hasActiveDispute || evidencePreservationHold
                  ? tChat("closedPreservedUnderHoldDesc")
                  : tChat("closedDescription")}
              </p>
              <p className="text-[11px] leading-relaxed text-muted-foreground/85 pt-1">
                {tChat("closedRightsPreservedNote")}
              </p>
            </div>
          </div>
        ) : !isAvailable ? (
          <Alert>
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertDescription className="text-xs leading-relaxed">
              {tChat("feedback.unavailable")}
            </AlertDescription>
          </Alert>
        ) : (
          <>
            {/* Compact Top Notices Area (Retention / Evidence Hold + Capacity / Error) */}
            <div
              className={cn(
                "shrink-0 space-y-2",
                isOpenChatViewport &&
                  "border-b border-border/60 bg-card/30 px-3.5 py-2 sm:px-5",
              )}
            >
              <div className="flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/[0.04] px-3 py-2 text-[11px] sm:text-xs leading-relaxed text-foreground">
                {hasActiveDispute || evidencePreservationHold ? (
                  <Lock
                    className="mt-0.5 size-3.5 shrink-0 text-warning-subtle-foreground"
                    aria-hidden="true"
                  />
                ) : (
                  <ShieldCheck
                    className="mt-0.5 size-3.5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                )}
                <p className="min-w-0 text-muted-foreground">
                  <strong className="font-semibold text-foreground">
                    {hasActiveDispute || evidencePreservationHold
                      ? tChat("openHoldNoticeTitle")
                      : tChat("ephemeralNoticeTitle")}
                    :{" "}
                  </strong>
                  {hasActiveDispute || evidencePreservationHold
                    ? tChat("openHoldNoticeDesc")
                    : tChat("ephemeralNoticeDesc")}
                </p>
              </div>

              {isNearCapacity && (
                <div className="flex items-start gap-2 rounded-lg border border-warning/45 bg-warning-subtle px-3 py-2 text-xs text-foreground">
                  <AlertTriangle
                    className="mt-0.5 size-3.5 shrink-0 text-warning-subtle-foreground"
                    aria-hidden="true"
                  />
                  <span>
                    {tChat("capacityNearWarning", {
                      remaining: remainingCapacity,
                      max: maxMessages,
                    })}
                  </span>
                </div>
              )}

              {isAtCapacity && (
                <Alert variant="destructive" className="py-2">
                  <AlertCircle className="size-4" aria-hidden="true" />
                  <AlertDescription className="text-xs leading-relaxed">
                    {tChat("capacityReachedNotice", { max: maxMessages })}
                  </AlertDescription>
                </Alert>
              )}

              {errorMessage && (
                <Alert variant="destructive" className="py-2">
                  <AlertCircle className="size-4" aria-hidden="true" />
                  <AlertDescription className="text-xs">
                    {errorMessage}
                  </AlertDescription>
                </Alert>
              )}
            </div>

            {/* Message Feed Viewport */}
            <div
              className={cn(
                "relative",
                isOpenChatViewport
                  ? "flex-1 min-h-0 bg-background/70"
                  : "rounded-xl border border-border/75 bg-background/70",
              )}
            >
              <div
                ref={scrollContainerRef}
                onScroll={handleScrollViewport}
                role="log"
                aria-live="polite"
                aria-label={tChat("messagesListAriaLabel")}
                className={cn(
                  "overflow-y-auto overscroll-contain px-3 py-3 sm:px-4 sm:py-4 space-y-2.5",
                  isOpenChatViewport
                    ? "h-full"
                    : "max-h-[380px] sm:max-h-[440px] min-h-[200px]",
                )}
              >
                {/* Load Older Messages Pagination Button */}
                {hasMore && oldestCursor && (
                  <div className="flex justify-center pb-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={isLoadingOlder}
                      onClick={handleLoadOlder}
                      className="h-8 gap-1.5 text-xs"
                    >
                      {isLoadingOlder ? (
                        <Loader2
                          className="size-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <RefreshCw className="size-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {isLoadingOlder
                          ? tChat("loadingOlder")
                          : tChat("loadOlderButton")}
                      </span>
                    </Button>
                  </div>
                )}

                {messages.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 px-4 text-center space-y-2">
                    <div className="flex size-10 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <MessageSquare className="size-5" aria-hidden="true" />
                    </div>
                    <p className="text-xs sm:text-sm font-semibold text-foreground">
                      {tChat("emptyTitle")}
                    </p>
                    <p className="text-xs text-muted-foreground max-w-sm leading-relaxed">
                      {tChat("emptyDescription")}
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isOwn = msg.senderId === currentUserId;
                    const isSeen = isMessageSeenByCounterparty(
                      msg,
                      currentUserId,
                      counterpartyReadState,
                    );
                    const formattedTime = formatMessageTime(
                      msg.createdAt,
                      locale,
                    );
                    const showUnreadDivider =
                      Boolean(initialUnreadAnchorId) &&
                      msg.id === initialUnreadAnchorId;

                    return (
                      <React.Fragment key={msg.clientMessageId ?? msg.id}>
                        {showUnreadDivider && (
                          <div
                            data-chat-unread-divider="true"
                            className="flex items-center gap-2 py-1.5"
                          >
                            <div className="h-px flex-1 bg-primary/30" />
                            <span className="rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-[10px] font-bold text-primary">
                              {tChat("unreadDividerLabel")}
                            </span>
                            <div className="h-px flex-1 bg-primary/30" />
                          </div>
                        )}

                        <div
                          data-message-delivery-state={msg.deliveryState ?? "sent"}
                          className={cn(
                            "flex flex-col max-w-[88%] sm:max-w-[78%]",
                            isOwn ? "ms-auto items-end" : "me-auto items-start",
                            msg.deliveryState === "sending" && "opacity-85",
                          )}
                        >
                          <div
                            className={cn(
                              "rounded-2xl px-3.5 py-2.5 shadow-2xs",
                              isOwn
                                ? "bg-primary text-primary-foreground rounded-ee-sm"
                                : "bg-card border border-border/80 text-foreground rounded-es-sm",
                              msg.deliveryState === "failed" &&
                                "border border-destructive/70 bg-destructive-subtle text-foreground",
                            )}
                          >
                            <SafeMessageBody
                              body={msg.body}
                              isOwn={isOwn && msg.deliveryState !== "failed"}
                            />
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-1.5 px-1 text-[10px] text-muted-foreground">
                            {formattedTime && <span>{formattedTime}</span>}

                            {isOwn && msg.deliveryState === "sending" && (
                              <span className="inline-flex items-center gap-1 text-muted-foreground">
                                <Loader2
                                  className="size-3 animate-spin"
                                  aria-hidden="true"
                                />
                                <span>{tChat("deliveryState.sending")}</span>
                              </span>
                            )}

                            {isOwn &&
                              msg.deliveryState !== "sending" &&
                              msg.deliveryState !== "failed" && (
                                <span
                                  className={cn(
                                    "inline-flex items-center gap-0.5",
                                    isSeen
                                      ? "text-primary font-medium"
                                      : "text-muted-foreground",
                                  )}
                                >
                                  {isSeen ? (
                                    <>
                                      <CheckCheck
                                        className="size-3.5"
                                        aria-hidden="true"
                                      />
                                      <span>{tChat("deliveryState.seen")}</span>
                                    </>
                                  ) : (
                                    <>
                                      <Check
                                        className="size-3"
                                        aria-hidden="true"
                                      />
                                      <span>{tChat("deliveryState.sent")}</span>
                                    </>
                                  )}
                                </span>
                              )}

                            {isOwn && msg.deliveryState === "failed" && (
                              <span className="inline-flex flex-wrap items-center gap-1.5 text-destructive">
                                <span className="font-semibold">
                                  {msg.errorMessage ||
                                    tChat("deliveryState.failed")}
                                </span>
                                <button
                                  type="button"
                                  disabled={isSending}
                                  data-chat-retry-button="true"
                                  onClick={() => handleRetryFailedMessage(msg)}
                                  className="inline-flex items-center gap-0.5 rounded border border-destructive/40 bg-card px-1.5 py-0.5 font-semibold text-destructive hover:bg-destructive/10 disabled:opacity-50"
                                >
                                  <RefreshCw
                                    className="size-3"
                                    aria-hidden="true"
                                  />
                                  <span>{tChat("retryButton")}</span>
                                </button>
                                <button
                                  type="button"
                                  aria-label={tChat("dismissFailedAria")}
                                  data-chat-dismiss-failed="true"
                                  onClick={() => handleDismissFailedMessage(msg)}
                                  className="inline-flex items-center rounded p-0.5 text-muted-foreground hover:text-foreground"
                                >
                                  <X className="size-3" aria-hidden="true" />
                                </button>
                              </span>
                            )}
                          </div>
                        </div>
                      </React.Fragment>
                    );
                  })
                )}
              </div>

              {/* Unread Jump-to-Latest Pill when user scrolled up reading history */}
              {(hasNewMessagesBelow || unreadCount > 0) &&
                hasNewMessagesBelow && (
                  <div className="absolute bottom-3 inset-x-0 flex justify-center pointer-events-none">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => scrollToBottom("smooth")}
                      className="pointer-events-auto h-8 rounded-full shadow-md gap-1.5 text-xs"
                    >
                      <ArrowDown className="size-3.5" aria-hidden="true" />
                      <span>{tChat("jumpToLatest")}</span>
                      {unreadCount > 0 && (
                        <Badge
                          variant="secondary"
                          className="h-4.5 px-1.5 text-[10px] font-bold"
                        >
                          {unreadCount}
                        </Badge>
                      )}
                    </Button>
                  </div>
                )}
            </div>

            {/* Stable Pinned Text-Only Message Composer */}
            <form
              onSubmit={handleSubmit}
              data-chat-composer="true"
              className={cn(
                "shrink-0 space-y-1.5",
                isOpenChatViewport &&
                  "border-t border-border/75 bg-card/95 p-3 sm:px-4 sm:py-3",
              )}
            >
              <div className="flex items-end gap-2">
                <div className="flex-1 min-w-0">
                  <Textarea
                    ref={composerTextareaRef}
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (errorMessage) setErrorMessage(null);
                    }}
                    onFocus={() => {
                      if (isNearBottomRef.current) {
                        window.setTimeout(() => scrollToBottom("smooth"), 120);
                      }
                    }}
                    onKeyDown={handleKeyDown}
                    placeholder={tChat("composerPlaceholder")}
                    rows={1}
                    maxLength={ORDER_CHAT_MAX_MESSAGE_LENGTH}
                    enterKeyHint="send"
                    disabled={isAtCapacity || !isAvailable}
                    aria-label={tChat("composerAriaLabel")}
                    className="min-h-11 max-h-28 resize-none py-2.5 text-base sm:text-sm"
                  />
                </div>

                <Button
                  type="submit"
                  disabled={
                    isSending ||
                    isAtCapacity ||
                    !isAvailable ||
                    normalizeOrderChatBody(draft).length === 0
                  }
                  className="min-h-11 px-3.5 sm:px-4 gap-1.5 shrink-0"
                >
                  {isSending ? (
                    <Loader2
                      className="size-4 animate-spin"
                      aria-hidden="true"
                    />
                  ) : (
                    <Send className="size-4" aria-hidden="true" />
                  )}
                  <span className="hidden xs:inline sm:inline">
                    {tChat("sendButton")}
                  </span>
                </Button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="truncate">{tChat("textOnlyHint")}</span>
                <span
                  className={cn(
                    "font-mono shrink-0",
                    charCount >= ORDER_CHAT_MAX_MESSAGE_LENGTH - 200 &&
                      "text-warning-subtle-foreground font-semibold",
                  )}
                >
                  {charCount} / {ORDER_CHAT_MAX_MESSAGE_LENGTH}
                </span>
              </div>
            </form>
          </>
        )}
      </CardContent>
    </Card>
  );
}
