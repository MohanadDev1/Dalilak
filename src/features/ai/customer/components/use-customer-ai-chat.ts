"use client";

import * as React from "react";

import {
  EMPTY_CUSTOMER_SLOTS,
  type ConversationContextState,
  type CustomerChatResponse,
  type CustomerConversationSummary,
  type CustomerSearchSlots,
} from "@/features/ai/customer/schemas";
import { postStreamingCustomerChat } from "@/features/ai/lib/ai-client-fetch";
import type { RecommendationEngineResult } from "@/features/ai/recommendations/types";
import type { Locale } from "@/types";
import {
  clearAssistantContinuityState,
  deduplicateProviderResults,
  deduplicateRecommendationResult,
  hasActiveConversationContent,
  loadAssistantContinuityState,
  resolveAccountScope,
  sanitizeMessagesForContinuity,
  saveAssistantContinuityState,
  subscribeAssistantContinuity,
  type ChatStateSnapshot,
  type UnifiedChatMessage,
} from "./assistant-continuity";

export type { UnifiedChatMessage };

export interface SavedConversationDetailPayload {
  conversation: CustomerConversationSummary;
  messages: Array<{
    id: string;
    role: "user" | "assistant";
    content: string;
    createdAt?: string;
  }>;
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
 * - Seamless in-tab conversation continuity across `FloatingAiChatbotWidget` <-> `/assistant`
 *   using ephemeral `sessionStorage` + reactive memory sync (zero extra persistent storage).
 * - Strict account isolation via hashed `accountScope` (immediately purges state on sign-out
 *   or account switch so conversations never leak between accounts).
 * - Synchronous in-flight guard preventing duplicate submissions and unintended API requests.
 * - Honest phase transitions (`thinking` -> `searching` -> `streaming`), cancellation, and retry.
 * - Deduplicated service and provider recommendation cards.
 */
export function useCustomerAiChat(params: {
  locale: Locale;
  sessionPrefix?: string;
  accountScope?: string | null;
  onScrollToBottom?: (force?: boolean) => void;
}) {
  const {
    locale,
    sessionPrefix = "ai",
    accountScope = null,
    onScrollToBottom,
  } = params;

  const resolvedAccountScope = React.useMemo(
    () => resolveAccountScope(accountScope),
    [accountScope],
  );

  const instanceIdRef = React.useRef<string>(
    `${sessionPrefix}-${Math.random().toString(36).slice(2, 10)}`,
  );
  const prevAccountScopeRef = React.useRef<string | null>(null);
  const suppressNextPersistRef = React.useRef(false);
  const inFlightRef = React.useRef(false);
  const abortRef = React.useRef<AbortController | null>(null);

  const [isHydrated, setIsHydrated] = React.useState(false);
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
  const [lastConsumedInitialQuery, setLastConsumedInitialQuery] =
    React.useState<string | null>(null);
  const [phase, setPhase] = React.useState<
    "idle" | "thinking" | "searching" | "streaming"
  >("idle");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [lastFailedTurn, setLastFailedTurn] =
    React.useState<PendingTurnArgs | null>(null);

  const latestStateRef = React.useRef({
    locale,
    resolvedAccountScope,
    sessionId,
    context,
    activeSearchId,
    messages,
    slots,
    recommendations,
    providerResults,
    snapshots,
    inputValue,
    lastConsumedInitialQuery,
    phase,
  });

  latestStateRef.current = {
    locale,
    resolvedAccountScope,
    sessionId,
    context,
    activeSearchId,
    messages,
    slots,
    recommendations,
    providerResults,
    snapshots,
    inputValue,
    lastConsumedInitialQuery,
    phase,
  };

  const resetLocalState = React.useCallback(
    (preserveConsumedInitialQuery = false) => {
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
      if (!preserveConsumedInitialQuery) {
        setLastConsumedInitialQuery(null);
      }
    },
    [sessionPrefix],
  );

  // Hydrate active conversation on mount & enforce strict isolation on account changes
  React.useEffect(() => {
    const previousScope = prevAccountScopeRef.current;
    prevAccountScopeRef.current = resolvedAccountScope;

    if (previousScope !== null && previousScope !== resolvedAccountScope) {
      abortRef.current?.abort();
      abortRef.current = null;
      inFlightRef.current = false;
      suppressNextPersistRef.current = true;
      clearAssistantContinuityState({ sourceId: instanceIdRef.current });
      resetLocalState(false);
      setIsHydrated(true);
      return;
    }

    const restored = loadAssistantContinuityState(resolvedAccountScope);
    if (restored) {
      suppressNextPersistRef.current = true;
      setSessionId(restored.sessionId);
      setContext(restored.context);
      setActiveSearchId(restored.activeSearchId);
      setMessages(restored.messages);
      setSlots(restored.slots);
      setRecommendations(restored.recommendations);
      setProviderResults(restored.providerResults);
      setSnapshots(restored.snapshots);
      setInputValue(restored.inputValue);
      setLastConsumedInitialQuery(restored.lastConsumedInitialQuery);
    }

    setIsHydrated(true);
  }, [resetLocalState, resolvedAccountScope]);

  // Keep mounted widget & workspace instances synchronized within the same tab
  React.useEffect(() => {
    const unsubscribe = subscribeAssistantContinuity((snapshot, sourceId) => {
      if (sourceId === instanceIdRef.current) return;
      if (inFlightRef.current) return;

      if (!snapshot) {
        suppressNextPersistRef.current = true;
        resetLocalState(false);
        return;
      }

      if (snapshot.accountScope !== resolvedAccountScope) {
        return;
      }

      suppressNextPersistRef.current = true;
      setSessionId(snapshot.sessionId);
      setContext(snapshot.context);
      setActiveSearchId(snapshot.activeSearchId);
      setMessages(snapshot.messages);
      setSlots(snapshot.slots);
      setRecommendations(snapshot.recommendations);
      setProviderResults(snapshot.providerResults);
      setSnapshots(snapshot.snapshots);
      setInputValue(snapshot.inputValue);
      setLastConsumedInitialQuery(snapshot.lastConsumedInitialQuery);
      setErrorMessage(null);
      setLastFailedTurn(null);
    });

    return unsubscribe;
  }, [resetLocalState, resolvedAccountScope]);

  // Persist idle state changes into tab-scoped continuity storage (no extra persistence)
  React.useEffect(() => {
    if (!isHydrated) return;
    if (phase !== "idle") return;

    if (suppressNextPersistRef.current) {
      suppressNextPersistRef.current = false;
      return;
    }

    const hasContent = hasActiveConversationContent({
      messages,
      inputValue,
      slots,
      recommendations,
      providerResults,
    });

    if (!hasContent && !lastConsumedInitialQuery) {
      return;
    }

    saveAssistantContinuityState(
      {
        accountScope: resolvedAccountScope,
        locale,
        sessionId,
        context,
        activeSearchId,
        messages,
        slots,
        recommendations,
        providerResults,
        snapshots,
        inputValue,
        lastConsumedInitialQuery,
      },
      { sourceId: instanceIdRef.current },
    );
  }, [
    activeSearchId,
    context,
    inputValue,
    isHydrated,
    lastConsumedInitialQuery,
    locale,
    messages,
    phase,
    providerResults,
    recommendations,
    resolvedAccountScope,
    sessionId,
    slots,
    snapshots,
  ]);

  // Cleanly abort any in-flight request on unmount
  React.useEffect(() => {
    return () => {
      abortRef.current?.abort();
      abortRef.current = null;
      inFlightRef.current = false;
    };
  }, []);

  /**
   * Flushes active conversation state synchronously before navigating between
   * `FloatingAiChatbotWidget` and `/assistant`, cleanly finalizing any partial
   * stream without triggering duplicate or unintended API requests.
   */
  const prepareForNavigation = React.useCallback(() => {
    const current = latestStateRef.current;

    if (inFlightRef.current && abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
      inFlightRef.current = false;
      setPhase("idle");
    }

    const finalizedMessages = sanitizeMessagesForContinuity(current.messages);
    const hasContent = hasActiveConversationContent({
      messages: finalizedMessages,
      inputValue: current.inputValue,
      slots: current.slots,
      recommendations: current.recommendations,
      providerResults: current.providerResults,
    });

    if (!hasContent && !current.lastConsumedInitialQuery) {
      return;
    }

    saveAssistantContinuityState(
      {
        accountScope: current.resolvedAccountScope,
        locale: current.locale,
        sessionId: current.sessionId,
        context: current.context,
        activeSearchId: current.activeSearchId,
        messages: finalizedMessages,
        slots: current.slots,
        recommendations: current.recommendations,
        providerResults: current.providerResults,
        snapshots: current.snapshots,
        inputValue: current.inputValue,
        lastConsumedInitialQuery: current.lastConsumedInitialQuery,
      },
      { sourceId: instanceIdRef.current },
    );
  }, []);

  const markInitialQueryConsumed = React.useCallback((query: string) => {
    const normalized = query.trim();
    if (!normalized) return;
    setLastConsumedInitialQuery(normalized);
  }, []);

  const dismissError = React.useCallback(() => {
    setErrorMessage(null);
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
      if (inFlightRef.current || phase !== "idle") return;

      inFlightRef.current = true;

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
      onScrollToBottom?.(true);

      const controller = new AbortController();
      abortRef.current = controller;

      try {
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
            onScrollToBottom?.(false);
          },
        });

        abortRef.current = null;
        inFlightRef.current = false;
        setPhase("idle");

        if (!res.success) {
          if (res.cancelled) {
            if (streamedTextSoFar.trim()) {
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === streamingId ? { ...m, isStreaming: false } : m,
                ),
              );
            } else {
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

          if (streamedTextSoFar) {
            setMessages((prev) => prev.filter((m) => m.id !== streamingId));
          }
          setErrorMessage(res.error.message);
          setLastFailedTurn({
            rawText,
            options: { ...options, skipUserBubble: true },
          });
          onScrollToBottom?.(true);
          return;
        }

        const data = res.data;
        const dedupedRecommendations = deduplicateRecommendationResult(
          data.recommendations,
        );
        const dedupedProviders = deduplicateProviderResults(
          data.providerResults,
        );
        const normalizedProviders =
          dedupedProviders.length > 0 ? dedupedProviders : null;

        setSessionId(data.sessionId);
        setContext(data.context);
        setSlots(data.slots);

        if (dedupedRecommendations && data.searchId) {
          setActiveSearchId(data.searchId);
          setRecommendations(dedupedRecommendations);
          setProviderResults(null);
        } else if (normalizedProviders) {
          setActiveSearchId(null);
          setRecommendations(null);
          setProviderResults(normalizedProviders);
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
            recommendations: dedupedRecommendations,
            providerResults: dedupedRecommendations
              ? null
              : normalizedProviders,
          };

          const alreadyExists = cleanedPrev.some((m) => m.id === streamingId);
          if (alreadyExists) {
            return cleanedPrev.map((m) =>
              m.id === streamingId ? finalizedMessage : m,
            );
          }

          return [...cleanedPrev, finalizedMessage];
        });
        onScrollToBottom?.(false);
      } catch {
        abortRef.current = null;
        inFlightRef.current = false;
        setPhase("idle");
      }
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
    if (!lastFailedTurn || inFlightRef.current || phase !== "idle") return;
    void sendMessage(lastFailedTurn.rawText, lastFailedTurn.options);
  }, [lastFailedTurn, phase, sendMessage]);

  const handleClearSlot = React.useCallback(
    (field: "deliveryType" | "city" | "subjectOrSpecialty" | "maxBudget") => {
      if (inFlightRef.current || phase !== "idle") return;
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
    [phase, sendMessage, slots],
  );

  const handleStepBack = React.useCallback(() => {
    const prevSnap = snapshots[snapshots.length - 1];
    if (!prevSnap || inFlightRef.current || phase !== "idle") return;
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
    abortRef.current = null;
    inFlightRef.current = false;
    suppressNextPersistRef.current = true;
    clearAssistantContinuityState({ sourceId: instanceIdRef.current });
    resetLocalState(false);
  }, [resetLocalState]);

  const loadSavedConversation = React.useCallback(
    (detail: SavedConversationDetailPayload) => {
      abortRef.current?.abort();
      abortRef.current = null;
      inFlightRef.current = false;
      setSessionId(detail.conversation.id);
      setContext(null);
      setActiveSearchId(null);
      setRecommendations(null);
      setProviderResults(null);
      setSnapshots([]);
      setErrorMessage(null);
      setLastFailedTurn(null);
      setInputValue("");
      setPhase("idle");
      setSlots({
        ...EMPTY_CUSTOMER_SLOTS,
        ...(detail.conversation.extractedCriteria ?? {}),
      });
      setMessages(
        sanitizeMessagesForContinuity(
          detail.messages.map((m) => ({
            id: m.id,
            role: m.role,
            content: m.content,
            isStreaming: false,
          })),
        ),
      );
      onScrollToBottom?.(true);
    },
    [onScrollToBottom],
  );

  return {
    isHydrated,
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
    lastConsumedInitialQuery,
    markInitialQueryConsumed,
    phase,
    errorMessage,
    dismissError,
    canRetry: Boolean(lastFailedTurn && phase === "idle"),
    sendMessage,
    cancelRequest,
    retryLastTurn,
    handleClearSlot,
    handleStepBack,
    handleNewTopic,
    prepareForNavigation,
    loadSavedConversation,
  };
}
