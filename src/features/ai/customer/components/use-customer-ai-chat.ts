"use client";

import * as React from "react";

import {
  EMPTY_CUSTOMER_SLOTS,
  type ConversationContextState,
  type CustomerChatResponse,
  type CustomerIntentType,
  type CustomerQuickOption,
  type CustomerSearchSlots,
} from "@/features/ai/customer/schemas";
import { postStreamingCustomerChat } from "@/features/ai/lib/ai-client-fetch";
import type { RecommendationEngineResult } from "@/features/ai/recommendations/types";
import type { Locale } from "@/types";

export interface UnifiedChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  isStreaming?: boolean;
  intent?: CustomerIntentType;
  searchId?: string | null;
  quickOptions?: CustomerQuickOption[];
  recommendations?: RecommendationEngineResult | null;
  providerResults?: CustomerChatResponse["providerResults"];
}

interface ChatStateSnapshot {
  messages: UnifiedChatMessage[];
  slots: CustomerSearchSlots;
  context: ConversationContextState | null;
  activeSearchId: string | null;
  recommendations: RecommendationEngineResult | null;
  providerResults: CustomerChatResponse["providerResults"];
}

interface PendingTurnArgs {
  rawText: string;
  options?: {
    action?: "message" | "update_slots";
    overrideSlots?: CustomerSearchSlots;
    skipUserBubble?: boolean;
  };
}

function createClientSessionId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Shared Conversational State Hook powering BOTH `FloatingAiChatbotWidget` and
 * `CustomerAssistantWorkspace` across desktop, mobile, Arabic (RTL), and English (LTR).
 *
 * Guarantees:
 * - Single authoritative backend (`/api/ai/customer/chat`) with genuine token-by-token streaming.
 * - Honest phase transitions: starts in `thinking`, switches to `searching` ONLY when the
 *   server actually executes a marketplace tool, and transitions to `streaming` as soon as
 *   real LLM text deltas begin arriving.
 * - Full cancellation (`AbortController`) and safe retry after transient errors.
 * - Immediate clearing of outdated marketplace cards upon topic changes.
 */
export function useCustomerAiChat(params: {
  locale: Locale;
  sessionPrefix?: string;
  onScrollToBottom?: () => void;
}) {
  const { locale, sessionPrefix = "ai", onScrollToBottom } = params;

  const [sessionId, setSessionId] = React.useState<string>(() =>
    createClientSessionId(sessionPrefix),
  );
  const [context, setContext] =
    React.useState<ConversationContextState | null>(null);
  const [activeSearchId, setActiveSearchId] = React.useState<string | null>(
    null,
  );
  const [messages, setMessages] = React.useState<UnifiedChatMessage[]>([]);
  const [slots, setSlots] = React.useState<CustomerSearchSlots>({
    ...EMPTY_CUSTOMER_SLOTS,
  });
  const [recommendations, setRecommendations] =
    React.useState<RecommendationEngineResult | null>(null);
  const [providerResults, setProviderResults] =
    React.useState<CustomerChatResponse["providerResults"]>(null);
  const [snapshots, setSnapshots] = React.useState<ChatStateSnapshot[]>([]);
  const [inputValue, setInputValue] = React.useState("");
  const [phase, setPhase] = React.useState<
    "idle" | "thinking" | "searching" | "streaming"
  >("idle");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [lastFailedTurn, setLastFailedTurn] =
    React.useState<PendingTurnArgs | null>(null);

  const abortRef = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const sendMessage = React.useCallback(
    async (
      rawText: string,
      options?: {
        action?: "message" | "update_slots";
        overrideSlots?: CustomerSearchSlots;
        skipUserBubble?: boolean;
      },
    ) => {
      const action = options?.action ?? "message";
      const trimmed = rawText.trim();
      if (action === "message" && !trimmed) return;
      if (phase !== "idle") return;

      const snapshotBeforeTurn: ChatStateSnapshot = {
        messages,
        slots,
        context,
        activeSearchId,
        recommendations,
        providerResults,
      };

      setErrorMessage(null);
      setLastFailedTurn(null);
      setSnapshots((prev) => [...prev.slice(-6), snapshotBeforeTurn]);

      const nextMessages: UnifiedChatMessage[] =
        !options?.skipUserBubble && trimmed
          ? [
              ...messages,
              {
                id: `u-${Date.now()}`,
                role: "user",
                content: trimmed,
              },
            ]
          : messages;

      const streamingId = `a-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      let streamedTextSoFar = "";

      setMessages(nextMessages);
      setInputValue("");
      setPhase(action === "update_slots" ? "searching" : "thinking");
      onScrollToBottom?.();

      const controller = new AbortController();
      abortRef.current = controller;

      const res = await postStreamingCustomerChat<CustomerChatResponse>({
        payload: {
          sessionId,
          locale,
          message: trimmed,
          action,
          currentSlots: options?.overrideSlots ?? slots,
          ...(context ? { context } : {}),
          history: nextMessages.slice(-10).map((m) => ({
            role: m.role,
            content: m.content,
          })),
        },
        locale,
        signal: controller.signal,
        onStatus: (st) => {
          if (st.phase === "searching") {
            // If a model emitted any preliminary text before invoking a tool, clear it cleanly
            if (streamedTextSoFar) {
              streamedTextSoFar = "";
              setMessages((prev) => prev.filter((m) => m.id !== streamingId));
            }
            setPhase("searching");
          } else if (!streamedTextSoFar) {
            setPhase("thinking");
          }
        },
        onDelta: (chunk) => {
          streamedTextSoFar += chunk;
          setPhase("streaming");
          const currentText = streamedTextSoFar;
          setMessages((prev) => {
            const exists = prev.some((m) => m.id === streamingId);
            if (exists) {
              return prev.map((m) =>
                m.id === streamingId
                  ? { ...m, content: currentText, isStreaming: true }
                  : m,
              );
            }
            return [
              ...prev,
              {
                id: streamingId,
                role: "assistant",
                content: currentText,
                isStreaming: true,
              },
            ];
          });
          onScrollToBottom?.();
        },
      });

      abortRef.current = null;
      setPhase("idle");

      if (!res.success) {
        if (res.cancelled) {
          if (streamedTextSoFar.trim()) {
            // Keep the partial streamed reply cleanly finalized when stopped mid-stream
            setMessages((prev) =>
              prev.map((m) =>
                m.id === streamingId ? { ...m, isStreaming: false } : m,
              ),
            );
          } else {
            // Cancelled before any tokens arrived -> restore prior state & put text back in input
            setMessages(snapshotBeforeTurn.messages);
            setSlots(snapshotBeforeTurn.slots);
            setContext(snapshotBeforeTurn.context);
            setActiveSearchId(snapshotBeforeTurn.activeSearchId);
            setRecommendations(snapshotBeforeTurn.recommendations);
            setProviderResults(snapshotBeforeTurn.providerResults);
            setSnapshots((prev) => prev.slice(0, -1));
            if (!options?.skipUserBubble && trimmed) {
              setInputValue(trimmed);
            }
          }
          return;
        }

        // Remove any incomplete streaming bubble on error
        if (streamedTextSoFar) {
          setMessages((prev) => prev.filter((m) => m.id !== streamingId));
        }
        setErrorMessage(res.error.message);
        setLastFailedTurn({
          rawText,
          options: { ...options, skipUserBubble: true },
        });
        onScrollToBottom?.();
        return;
      }

      const data = res.data;
      setSessionId(data.sessionId);
      setContext(data.context);
      setSlots(data.slots);

      if (data.recommendations && data.searchId) {
        setActiveSearchId(data.searchId);
        setRecommendations(data.recommendations);
        setProviderResults(null);
      } else if (data.providerResults && data.providerResults.length > 0) {
        setActiveSearchId(null);
        setRecommendations(null);
        setProviderResults(data.providerResults);
      } else if (data.clearPreviousResults || !data.searchId) {
        setActiveSearchId(null);
        setRecommendations(null);
        setProviderResults(null);
      }

      setMessages((prev) => {
        const cleanedPrev = data.clearPreviousResults
          ? prev.map((m) =>
              m.id !== streamingId && (m.recommendations || m.providerResults)
                ? {
                    ...m,
                    recommendations: null,
                    providerResults: null,
                    searchId: null,
                  }
                : m,
            )
          : prev;

        const finalizedMessage: UnifiedChatMessage = {
          id: streamingId,
          role: "assistant",
          content: data.reply,
          isStreaming: false,
          intent: data.intent,
          searchId: data.searchId,
          quickOptions: data.quickOptions,
          recommendations: data.recommendations,
          providerResults: data.providerResults ?? null,
        };

        const alreadyExists = cleanedPrev.some((m) => m.id === streamingId);
        if (alreadyExists) {
          return cleanedPrev.map((m) =>
            m.id === streamingId ? finalizedMessage : m,
          );
        }

        return [...cleanedPrev, finalizedMessage];
      });
      onScrollToBottom?.();
    },
    [
      activeSearchId,
      context,
      locale,
      messages,
      onScrollToBottom,
      phase,
      providerResults,
      recommendations,
      sessionId,
      slots,
    ],
  );

  const cancelRequest = React.useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const retryLastTurn = React.useCallback(() => {
    if (!lastFailedTurn || phase !== "idle") return;
    void sendMessage(lastFailedTurn.rawText, lastFailedTurn.options);
  }, [lastFailedTurn, phase, sendMessage]);

  const handleClearSlot = React.useCallback(
    (field: "deliveryType" | "city" | "subjectOrSpecialty" | "maxBudget") => {
      const patched: CustomerSearchSlots = {
        ...slots,
        ...(field === "deliveryType" ? { deliveryType: null } : {}),
        ...(field === "city" ? { city: null, area: null } : {}),
        ...(field === "subjectOrSpecialty" ? { subjectOrSpecialty: null } : {}),
        ...(field === "maxBudget"
          ? { maxBudget: null, currencyCode: null }
          : {}),
      };
      setSlots(patched);
      void sendMessage("", {
        action: "update_slots",
        overrideSlots: patched,
        skipUserBubble: true,
      });
    },
    [sendMessage, slots],
  );

  const handleStepBack = React.useCallback(() => {
    const prevSnap = snapshots[snapshots.length - 1];
    if (!prevSnap || phase !== "idle") return;
    setSnapshots((prev) => prev.slice(0, -1));
    setMessages(prevSnap.messages);
    setSlots(prevSnap.slots);
    setContext(prevSnap.context);
    setActiveSearchId(prevSnap.activeSearchId);
    setRecommendations(prevSnap.recommendations);
    setProviderResults(prevSnap.providerResults);
    setErrorMessage(null);
    setLastFailedTurn(null);
  }, [phase, snapshots]);

  const handleNewTopic = React.useCallback(() => {
    abortRef.current?.abort();
    setSessionId(createClientSessionId(sessionPrefix));
    setContext(null);
    setActiveSearchId(null);
    setMessages([]);
    setSlots({ ...EMPTY_CUSTOMER_SLOTS });
    setRecommendations(null);
    setProviderResults(null);
    setSnapshots([]);
    setErrorMessage(null);
    setLastFailedTurn(null);
    setInputValue("");
    setPhase("idle");
  }, [sessionPrefix]);

  return {
    sessionId,
    context,
    activeSearchId,
    messages,
    slots,
    recommendations,
    providerResults,
    snapshots,
    inputValue,
    setInputValue,
    phase,
    errorMessage,
    canRetry: Boolean(lastFailedTurn && phase === "idle"),
    sendMessage,
    cancelRequest,
    retryLastTurn,
    handleClearSlot,
    handleStepBack,
    handleNewTopic,
  };
}
