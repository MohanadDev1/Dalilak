"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowRight,
  Bot,
  CheckCircle2,
  History,
  Loader2,
  MapPin,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
  Trash2,
  Undo2,
  User,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import type { CustomerConversationSummary } from "@/features/ai/customer/schemas";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import { AiMessageMarkdown } from "./ai-message-markdown";
import { AiRecommendationCard } from "./ai-recommendation-card";
import {
  deduplicateProviderResults,
  deduplicateRecommendationItems,
  resolveActiveRecommendationMessageIds,
  shouldAutoSubmitInitialQuery,
} from "./assistant-continuity";
import {
  useCustomerAiChat,
  type SavedConversationDetailPayload,
} from "./use-customer-ai-chat";

export interface CustomerAssistantWorkspaceProps {
  locale: Locale;
  initialQuery?: string;
  isAuthenticated: boolean;
  accountScope?: string | null;
  initialConversations?: readonly CustomerConversationSummary[];
}

const NEAR_BOTTOM_THRESHOLD_PX = 96;

/**
 * Full-Page Multi-Domain Conversational AI Assistant Workspace (`/[locale]/assistant`).
 *
 * UX07 guarantees:
 * - Preserves active conversation state seamlessly when switching to/from
 *   `FloatingAiChatbotWidget` with strict per-account isolation.
 * - Prevents duplicate `?q=` submissions or unintended API calls on navigation.
 * - Exposes existing authorized `savedConversations` ONLY when present (no new persistence).
 * - Renders real service/provider recommendations naturally inline inside the
 *   active assistant turn with zero duplicate cards.
 * - Comfortable responsive chat surface, multiline composer, clear streaming/stop/retry/error
 *   states, smart scrolling, and mobile keyboard awareness.
 */
export function CustomerAssistantWorkspace({
  locale,
  initialQuery = "",
  isAuthenticated,
  accountScope = null,
  initialConversations = [],
}: CustomerAssistantWorkspaceProps) {
  const tAi = useTranslations("Ai");

  const scrollContainerRef = React.useRef<HTMLDivElement | null>(null);
  const chatEndRef = React.useRef<HTMLDivElement | null>(null);
  const composerRef = React.useRef<HTMLTextAreaElement | null>(null);
  const historyToggleRef = React.useRef<HTMLButtonElement | null>(null);
  const isNearBottomRef = React.useRef(true);
  const consumedInitialQueriesRef = React.useRef<Set<string>>(new Set());

  const [showJumpToLatest, setShowJumpToLatest] = React.useState(false);
  const [savedConversations, setSavedConversations] = React.useState<
    CustomerConversationSummary[]
  >(() => (isAuthenticated ? [...initialConversations] : []));
  const [isHistoryOpen, setIsHistoryOpen] = React.useState(false);
  const [loadingConversationId, setLoadingConversationId] = React.useState<
    string | null
  >(null);
  const [deletingConversationId, setDeletingConversationId] = React.useState<
    string | null
  >(null);
  const [historyError, setHistoryError] = React.useState<string | null>(null);

  // Enforce account isolation for saved conversations list when auth changes
  React.useEffect(() => {
    if (!isAuthenticated) {
      setSavedConversations([]);
      setIsHistoryOpen(false);
      setHistoryError(null);
      return;
    }
    setSavedConversations([...initialConversations]);
  }, [initialConversations, isAuthenticated]);

  const scrollToLatest = React.useCallback((force = false) => {
    if (!force && !isNearBottomRef.current) {
      setShowJumpToLatest(true);
      return;
    }
    requestAnimationFrame(() => {
      const container = scrollContainerRef.current;
      if (container) {
        container.scrollTo({
          top: container.scrollHeight,
          behavior: force ? "smooth" : "auto",
        });
      } else {
        chatEndRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      }
      isNearBottomRef.current = true;
      setShowJumpToLatest(false);
    });
  }, []);

  const {
    isHydrated,
    context,
    activeSearchId,
    messages,
    slots,
    snapshots,
    inputValue,
    setInputValue,
    lastConsumedInitialQuery,
    markInitialQueryConsumed,
    phase,
    errorMessage,
    dismissError,
    canRetry,
    sendMessage,
    cancelRequest,
    retryLastTurn,
    handleClearSlot,
    handleStepBack,
    handleNewTopic,
    prepareForNavigation,
    loadSavedConversation,
  } = useCustomerAiChat({
    locale,
    sessionPrefix: "ws",
    accountScope,
    onScrollToBottom: scrollToLatest,
  });

  const starterExamples = React.useMemo(
    () => [
      tAi("customer.examples.mathTutor"),
      tAi("customer.examples.webDeveloper"),
      tAi("customer.examples.logoDesigner"),
      tAi("customer.examples.generalTech"),
    ],
    [tAi],
  );

  // Auto-resize multiline composer cleanly
  React.useEffect(() => {
    const el = composerRef.current;
    if (!el) return;
    el.style.height = "0px";
    const nextHeight = Math.min(Math.max(el.scrollHeight, 44), 132);
    el.style.height = `${nextHeight}px`;
  }, [inputValue]);

  // Safely auto-submit a new `?q=` query ONCE after continuity hydration,
  // never duplicating messages on refresh, back/forward, or widget handoff.
  React.useEffect(() => {
    if (!isHydrated) return;
    const trimmed = initialQuery.trim();
    if (!trimmed) return;
    if (consumedInitialQueriesRef.current.has(trimmed)) return;

    const shouldSubmit = shouldAutoSubmitInitialQuery({
      initialQuery: trimmed,
      messages,
      lastConsumedInitialQuery,
      phase,
      isHydrated,
    });

    consumedInitialQueriesRef.current.add(trimmed);
    if (shouldSubmit) {
      markInitialQueryConsumed(trimmed);
      void sendMessage(trimmed);
    }
  }, [
    initialQuery,
    isHydrated,
    lastConsumedInitialQuery,
    markInitialQueryConsumed,
    messages,
    phase,
    sendMessage,
  ]);

  // Keep latest message visible on mobile when visualViewport shrinks for virtual keyboard
  React.useEffect(() => {
    if (typeof window === "undefined" || !window.visualViewport) return;
    const vv = window.visualViewport;
    const onViewportResize = () => {
      if (
        document.activeElement === composerRef.current &&
        isNearBottomRef.current
      ) {
        scrollToLatest(false);
      }
    };
    vv.addEventListener("resize", onViewportResize);
    return () => {
      vv.removeEventListener("resize", onViewportResize);
    };
  }, [scrollToLatest]);

  // Close saved-conversations drawer on Escape and return focus cleanly
  React.useEffect(() => {
    if (!isHistoryOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsHistoryOpen(false);
        requestAnimationFrame(() => {
          historyToggleRef.current?.focus({ preventScroll: true });
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isHistoryOpen]);

  const handleThreadScroll = React.useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const distanceFromBottom =
      container.scrollHeight - container.scrollTop - container.clientHeight;
    const nearBottom = distanceFromBottom <= NEAR_BOTTOM_THRESHOLD_PX;
    isNearBottomRef.current = nearBottom;
    setShowJumpToLatest(
      !nearBottom && container.scrollHeight > container.clientHeight + 80,
    );
  }, []);

  const handleSubmitMessage = React.useCallback(() => {
    if (phase !== "idle" || !inputValue.trim()) return;
    void sendMessage(inputValue);
  }, [inputValue, phase, sendMessage]);

  const handleComposerKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (
        event.key === "Enter" &&
        !event.shiftKey &&
        !event.nativeEvent.isComposing
      ) {
        event.preventDefault();
        handleSubmitMessage();
      }
    },
    [handleSubmitMessage],
  );

  const handleResetTopic = React.useCallback(() => {
    handleNewTopic();
    setShowJumpToLatest(false);
    isNearBottomRef.current = true;
    requestAnimationFrame(() => {
      composerRef.current?.focus({ preventScroll: true });
    });
  }, [handleNewTopic]);

  const handleOpenSavedConversation = React.useCallback(
    async (conversationId: string) => {
      if (!isAuthenticated || loadingConversationId || phase !== "idle") return;
      setLoadingConversationId(conversationId);
      setHistoryError(null);

      try {
        const res = await fetch(
          `/api/ai/customer/conversations/${encodeURIComponent(conversationId)}`,
          {
            method: "GET",
            cache: "no-store",
          },
        );
        const body = (await res.json()) as {
          success?: boolean;
          data?: SavedConversationDetailPayload;
          error?: { message?: string };
        };

        if (!res.ok || !body.success || !body.data) {
          setHistoryError(
            body.error?.message ?? tAi("states.savedConversationError"),
          );
          return;
        }

        loadSavedConversation(body.data);
        setIsHistoryOpen(false);
      } catch {
        setHistoryError(tAi("states.savedConversationError"));
      } finally {
        setLoadingConversationId(null);
      }
    },
    [
      isAuthenticated,
      loadSavedConversation,
      loadingConversationId,
      phase,
      tAi,
    ],
  );

  const handleDeleteSavedConversation = React.useCallback(
    async (conversationId: string) => {
      if (!isAuthenticated || deletingConversationId) return;
      setDeletingConversationId(conversationId);
      setHistoryError(null);

      try {
        const res = await fetch(
          `/api/ai/customer/conversations/${encodeURIComponent(conversationId)}`,
          {
            method: "DELETE",
            cache: "no-store",
          },
        );
        const body = (await res.json()) as {
          success?: boolean;
          data?: { deleted?: boolean };
        };

        if (res.ok && body.success && body.data?.deleted) {
          setSavedConversations((prev) =>
            prev.filter((item) => item.id !== conversationId),
          );
        }
      } catch {
        setHistoryError(tAi("states.savedConversationError"));
      } finally {
        setDeletingConversationId(null);
      }
    },
    [deletingConversationId, isAuthenticated, tAi],
  );

  const isServiceMode =
    context?.activeMode === "service_discovery" ||
    context?.activeMode === "service_comparison";

  const hasAnyCollectedSlot =
    isServiceMode &&
    Boolean(
      slots.needSummary ||
        slots.subjectOrSpecialty ||
        slots.deliveryType ||
        slots.city ||
        slots.maxBudget !== null,
    );

  const lastAssistantMessage = [...messages]
    .reverse()
    .find((m) => m.role === "assistant");

  const { activeServiceMessageId, activeProviderMessageId } =
    resolveActiveRecommendationMessageIds(messages, activeSearchId);

  const hasAuthorizedSavedConversations =
    isAuthenticated && savedConversations.length > 0;

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* Header Band */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1.5">
          <Badge
            variant="secondary"
            className="gap-1.5 border border-brand/25 bg-brand-subtle/80 text-xs text-brand-text"
          >
            <Sparkles className="size-3.5" aria-hidden="true" />
            <span>{tAi("customer.badge")}</span>
          </Badge>
          <Heading variant="page" as="h1" className="text-xl sm:text-3xl">
            {tAi("customer.title")}
          </Heading>
          <Text variant="muted" className="max-w-2xl text-xs sm:text-sm">
            {tAi("customer.subtitle")}
          </Text>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasAuthorizedSavedConversations && (
            <Button
              ref={historyToggleRef}
              type="button"
              variant={isHistoryOpen ? "secondary" : "outline"}
              size="sm"
              onClick={() => setIsHistoryOpen((prev) => !prev)}
              aria-expanded={isHistoryOpen}
              className="gap-1.5 text-xs"
            >
              <History className="size-3.5" aria-hidden="true" />
              <span>{tAi("customer.historyButton")}</span>
              <Badge
                variant="brand"
                className="px-1.5 py-0 text-[10px] font-numeric"
              >
                {savedConversations.length}
              </Badge>
            </Button>
          )}

          {snapshots.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleStepBack}
              disabled={phase !== "idle"}
              className="gap-1.5 text-xs"
            >
              <Undo2 className="size-3.5" aria-hidden="true" />
              <span>{tAi("customer.stepBackButton")}</span>
            </Button>
          )}

          {messages.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleResetTopic}
              disabled={phase !== "idle"}
              className="gap-1.5 text-xs"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span>{tAi("customer.newTopicButton")}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Authorized Saved Conversations Panel (exposed only when backed by real server records) */}
      {hasAuthorizedSavedConversations && isHistoryOpen && (
        <Card
          data-ai-saved-conversations="true"
          className="border-brand/25 bg-surface/65 shadow-xs"
        >
          <CardContent className="p-3.5 sm:p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History
                  className="size-4 text-brand"
                  aria-hidden="true"
                />
                <Heading variant="subsection" as="h2" className="text-sm">
                  {tAi("customer.savedConversationsTitle")}
                </Heading>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => setIsHistoryOpen(false)}
                aria-label={tAi("common.collapse")}
                className="size-7 text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            </div>

            {historyError && (
              <Alert variant="destructive" className="py-2">
                <AlertCircle className="size-3.5" aria-hidden="true" />
                <AlertDescription className="text-xs">
                  {historyError}
                </AlertDescription>
              </Alert>
            )}

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {savedConversations.map((conv) => {
                const isLoading = loadingConversationId === conv.id;
                const isDeleting = deletingConversationId === conv.id;
                return (
                  <div
                    key={conv.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-border/80 bg-card px-3 py-2 text-xs transition-colors hover:border-brand/45"
                  >
                    <button
                      type="button"
                      disabled={isLoading || isDeleting || phase !== "idle"}
                      onClick={() => void handleOpenSavedConversation(conv.id)}
                      className="min-w-0 flex-1 text-start cursor-pointer disabled:opacity-50"
                    >
                      <p className="truncate font-medium text-foreground">
                        {conv.title || tAi("customer.untitledConversation")}
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        {isLoading
                          ? tAi("states.loadingConversation")
                          : new Date(conv.updatedAt).toLocaleDateString(
                              locale === "ar" ? "ar-YE" : "en-US",
                              {
                                month: "short",
                                day: "numeric",
                              },
                            )}
                      </p>
                    </button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={isLoading || isDeleting}
                      onClick={() =>
                        void handleDeleteSavedConversation(conv.id)
                      }
                      aria-label={tAi("customer.deleteConversationAria")}
                      className="size-7 shrink-0 text-muted-foreground hover:text-destructive"
                    >
                      {isDeleting ? (
                        <Loader2
                          className="size-3.5 animate-spin"
                          aria-hidden="true"
                        />
                      ) : (
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      )}
                    </Button>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Main Unified Chat Surface */}
      <Card className="overflow-hidden border-border/90 bg-card shadow-xs">
        <CardContent className="flex flex-col p-0">
          {/* Active Editable Criteria Strip */}
          {hasAnyCollectedSlot && (
            <div className="flex flex-wrap items-center gap-2 border-b border-border/75 bg-surface/70 px-4 py-2.5 text-xs">
              <span className="inline-flex items-center gap-1 font-semibold text-muted-foreground me-1">
                <SlidersHorizontal
                  className="size-3.5 text-brand"
                  aria-hidden="true"
                />
                <span>{tAi("customer.criteriaLabel")}</span>
              </span>

              {slots.needSummary && (
                <Badge variant="brand" className="text-[11px]">
                  {slots.needSummary}
                </Badge>
              )}

              {slots.subjectOrSpecialty && (
                <Badge variant="secondary" className="gap-1 text-[11px]">
                  <span>{slots.subjectOrSpecialty}</span>
                  <button
                    type="button"
                    disabled={phase !== "idle"}
                    onClick={() => handleClearSlot("subjectOrSpecialty")}
                    aria-label={tAi("customer.removeCriterionAria")}
                    className="rounded-full hover:bg-background/60 p-0.5 cursor-pointer disabled:opacity-40"
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                </Badge>
              )}

              {slots.deliveryType && (
                <Badge variant="secondary" className="gap-1 text-[11px]">
                  <span>{tAi(`delivery.${slots.deliveryType}`)}</span>
                  <button
                    type="button"
                    disabled={phase !== "idle"}
                    onClick={() => handleClearSlot("deliveryType")}
                    aria-label={tAi("customer.removeCriterionAria")}
                    className="rounded-full hover:bg-background/60 p-0.5 cursor-pointer disabled:opacity-40"
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                </Badge>
              )}

              {slots.city && slots.deliveryType !== "remote" && (
                <Badge variant="secondary" className="gap-1 text-[11px]">
                  <MapPin className="size-3" aria-hidden="true" />
                  <span>{slots.city}</span>
                  <button
                    type="button"
                    disabled={phase !== "idle"}
                    onClick={() => handleClearSlot("city")}
                    aria-label={tAi("customer.removeCriterionAria")}
                    className="rounded-full hover:bg-background/60 p-0.5 cursor-pointer disabled:opacity-40"
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                </Badge>
              )}

              {slots.maxBudget !== null && (
                <Badge
                  variant="secondary"
                  className="gap-1 text-[11px] font-numeric"
                >
                  <span>
                    {tAi("customer.budgetChip", {
                      amount: slots.maxBudget.toLocaleString(
                        locale === "ar" ? "ar-YE" : "en-US",
                      ),
                      currency: slots.currencyCode ?? "YER",
                    })}
                  </span>
                  <button
                    type="button"
                    disabled={phase !== "idle"}
                    onClick={() => handleClearSlot("maxBudget")}
                    aria-label={tAi("customer.removeCriterionAria")}
                    className="rounded-full hover:bg-background/60 p-0.5 cursor-pointer disabled:opacity-40"
                  >
                    <X className="size-3" aria-hidden="true" />
                  </button>
                </Badge>
              )}
            </div>
          )}

          {/* Comfortable Scrollable Conversation Viewport */}
          <div className="relative">
            <div
              ref={scrollContainerRef}
              onScroll={handleThreadScroll}
              data-ai-workspace-thread="true"
              className="min-h-[340px] max-h-[min(68dvh,720px)] overflow-y-auto overscroll-contain p-4 sm:p-6 space-y-5"
            >
              {messages.length === 0 ? (
                <div className="py-6 sm:py-10 text-center space-y-5">
                  <div className="mx-auto flex size-13 items-center justify-center rounded-2xl border border-brand/25 bg-brand-subtle text-brand-text shadow-2xs">
                    <Bot className="size-6" aria-hidden="true" />
                  </div>
                  <div className="space-y-1.5 max-w-lg mx-auto">
                    <Heading variant="subsection" as="h2">
                      {tAi("customer.welcomeHeading")}
                    </Heading>
                    <Text variant="muted" className="text-xs sm:text-sm">
                      {tAi("customer.welcomeDescription")}
                    </Text>
                  </div>

                  <div className="space-y-2.5 max-w-2xl mx-auto">
                    <p className="text-xs font-medium text-muted-foreground">
                      {tAi("customer.tryAskingLabel")}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {starterExamples.map((example) => (
                        <button
                          key={example}
                          type="button"
                          disabled={phase !== "idle"}
                          onClick={() => void sendMessage(example)}
                          className="rounded-full border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground transition-colors hover:border-brand/50 hover:bg-brand-subtle/60 hover:text-brand-text cursor-pointer disabled:opacity-50"
                        >
                          {example}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                messages.map((msg) => {
                  const isActiveServiceMessage =
                    msg.id === activeServiceMessageId &&
                    Boolean(msg.recommendations);
                  const dedupedServiceItems = isActiveServiceMessage
                    ? deduplicateRecommendationItems(msg.recommendations?.items)
                    : [];

                  const isActiveProviderMessage =
                    !isActiveServiceMessage &&
                    msg.id === activeProviderMessageId;
                  const dedupedProviders = isActiveProviderMessage
                    ? deduplicateProviderResults(msg.providerResults)
                    : [];

                  return (
                    <div key={msg.id} className="space-y-3.5">
                      <div
                        className={cn(
                          "flex items-start gap-2.5",
                          msg.role === "user" ? "flex-row-reverse" : "flex-row",
                        )}
                      >
                        <div
                          className={cn(
                            "flex size-8 shrink-0 items-center justify-center rounded-full border",
                            msg.role === "user"
                              ? "border-primary/30 bg-primary text-primary-foreground"
                              : "border-brand/30 bg-brand-subtle text-brand-text",
                          )}
                        >
                          {msg.role === "user" ? (
                            <User className="size-4" aria-hidden="true" />
                          ) : (
                            <Bot className="size-4" aria-hidden="true" />
                          )}
                        </div>

                        <div
                          className={cn(
                            "max-w-[88%] sm:max-w-[80%] rounded-2xl px-4 py-3 text-sm leading-relaxed break-words",
                            msg.role === "user"
                              ? "bg-primary text-primary-foreground rounded-te-xs"
                              : "border border-border/80 bg-surface text-foreground rounded-ts-xs",
                          )}
                        >
                          {msg.role === "assistant" ? (
                            <div>
                              <AiMessageMarkdown
                                content={msg.content}
                                onLinkClick={prepareForNavigation}
                              />
                              {msg.isStreaming && (
                                <span
                                  aria-hidden="true"
                                  className="inline-block h-4 w-1.5 ms-1 align-middle rounded-xs bg-brand animate-pulse"
                                />
                              )}
                            </div>
                          ) : (
                            <p className="whitespace-pre-line">{msg.content}</p>
                          )}
                        </div>
                      </div>

                      {/* Natural In-Conversation Service Recommendations (single deduplicated block) */}
                      {isActiveServiceMessage && msg.recommendations && (
                        <div
                          data-ai-search-results="true"
                          data-search-id={msg.searchId ?? ""}
                          className="space-y-3.5 ps-0 sm:ps-10 pt-1"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <Heading
                                variant="subsection"
                                as="h2"
                                className="text-sm sm:text-base"
                              >
                                {msg.recommendations.matchStatus === "near"
                                  ? tAi("recommendations.nearResultsTitle")
                                  : tAi("recommendations.resultsTitle")}
                              </Heading>
                              <Badge variant="brand" className="font-numeric">
                                {dedupedServiceItems.length}
                              </Badge>
                            </div>

                            <Button
                              asChild
                              variant="outline"
                              size="sm"
                              className="h-8 gap-1.5 text-xs"
                            >
                              <Link
                                href={ROUTES.search}
                                onClick={prepareForNavigation}
                              >
                                <Search
                                  className="size-3.5"
                                  aria-hidden="true"
                                />
                                <span>
                                  {tAi("customer.openTraditionalSearch")}
                                </span>
                              </Link>
                            </Button>
                          </div>

                          {msg.recommendations.notice && (
                            <Alert
                              variant={
                                msg.recommendations.matchStatus === "no_results"
                                  ? "info"
                                  : "warning"
                              }
                            >
                              <AlertDescription className="text-xs sm:text-sm">
                                {msg.recommendations.notice}
                              </AlertDescription>
                            </Alert>
                          )}

                          {dedupedServiceItems.length > 0 ? (
                            <div
                              className="grid gap-3.5 md:grid-cols-2"
                              onClickCapture={(event) => {
                                const target = event.target as HTMLElement | null;
                                if (target?.closest("a")) {
                                  prepareForNavigation();
                                }
                              }}
                            >
                              {dedupedServiceItems.map((item) => (
                                <div
                                  key={`${msg.searchId}-${item.serviceId}`}
                                  data-ai-result-card="true"
                                  data-service-id={item.serviceId}
                                >
                                  <AiRecommendationCard
                                    item={item}
                                    locale={locale}
                                  />
                                </div>
                              ))}
                            </div>
                          ) : (
                            <Card className="border-dashed bg-surface/50">
                              <CardContent className="p-6 text-center space-y-3">
                                <Heading variant="subsection" as="h3">
                                  {tAi("states.noResultsTitle")}
                                </Heading>
                                <Text
                                  variant="muted"
                                  className="text-xs sm:text-sm max-w-md mx-auto"
                                >
                                  {tAi("states.noResultsDesc")}
                                </Text>
                                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={handleResetTopic}
                                  >
                                    {tAi("customer.newTopicButton")}
                                  </Button>
                                  <Button asChild variant="brand" size="sm">
                                    <Link
                                      href={ROUTES.categories}
                                      onClick={prepareForNavigation}
                                    >
                                      {tAi("customer.browseCategoriesButton")}
                                    </Link>
                                  </Button>
                                </div>
                              </CardContent>
                            </Card>
                          )}
                        </div>
                      )}

                      {/* Natural In-Conversation Provider Directory Results (single deduplicated block) */}
                      {isActiveProviderMessage &&
                        dedupedProviders.length > 0 && (
                          <div
                            data-ai-search-results="true"
                            className="space-y-3.5 ps-0 sm:ps-10 pt-1"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <Heading
                                  variant="subsection"
                                  as="h2"
                                  className="text-sm sm:text-base"
                                >
                                  {tAi("customer.matchingResultsLabel")}
                                </Heading>
                                <Badge variant="brand" className="font-numeric">
                                  {dedupedProviders.length}
                                </Badge>
                              </div>
                            </div>

                            <div className="grid gap-3.5 md:grid-cols-2">
                              {dedupedProviders.map((provider) => {
                                const headline =
                                  (locale === "ar"
                                    ? provider.headlineAr
                                    : provider.headlineEn) ||
                                  provider.primarySpecialization ||
                                  provider.headlineAr ||
                                  "";
                                const locationDisplay = [
                                  provider.city,
                                  provider.area,
                                ]
                                  .filter(Boolean)
                                  .join(" — ");

                                return (
                                  <Card
                                    key={provider.id}
                                    data-ai-result-card="true"
                                    data-provider-id={provider.id}
                                    className="border-border/90 bg-card shadow-xs hover:border-brand/45 transition-colors"
                                  >
                                    <CardContent className="p-4 space-y-3">
                                      <div className="flex items-start gap-3">
                                        <Avatar className="size-11 shrink-0 ring-1 ring-border">
                                          <AvatarFallback className="bg-brand-subtle text-xs font-semibold text-brand-text">
                                            {getProfileInitials(
                                              provider.displayName,
                                            )}
                                          </AvatarFallback>
                                        </Avatar>
                                        <div className="min-w-0 flex-1 space-y-1">
                                          <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="truncate text-sm font-bold text-foreground">
                                              {provider.displayName}
                                            </span>
                                            {provider.isVerified && (
                                              <Badge
                                                variant="success"
                                                className="gap-1 text-[10px]"
                                              >
                                                <CheckCircle2
                                                  className="size-3"
                                                  aria-hidden="true"
                                                />
                                                <span>
                                                  {tAi("widget.verifiedLabel")}
                                                </span>
                                              </Badge>
                                            )}
                                          </div>
                                          {headline && (
                                            <p className="line-clamp-2 text-xs text-muted-foreground">
                                              {headline}
                                            </p>
                                          )}
                                        </div>
                                      </div>

                                      <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-3 text-xs">
                                        <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                                          {locationDisplay && (
                                            <span className="inline-flex items-center gap-1">
                                              <MapPin
                                                className="size-3 text-brand"
                                                aria-hidden="true"
                                              />
                                              <span>{locationDisplay}</span>
                                            </span>
                                          )}
                                          {provider.rating !== null &&
                                            provider.reviewCount > 0 && (
                                              <span className="inline-flex items-center gap-0.5 font-numeric text-foreground">
                                                <Star
                                                  className="size-3 fill-current text-brand"
                                                  aria-hidden="true"
                                                />
                                                <span>
                                                  {provider.rating.toFixed(1)}
                                                </span>
                                                <span className="text-muted-foreground">
                                                  ({provider.reviewCount})
                                                </span>
                                              </span>
                                            )}
                                        </div>
                                        <Button
                                          asChild
                                          variant="brand"
                                          size="sm"
                                          className="h-8 gap-1 text-xs shrink-0"
                                        >
                                          <Link
                                            href={`${ROUTES.providers}/${provider.slug}`}
                                            onClick={prepareForNavigation}
                                          >
                                            <span>
                                              {tAi(
                                                "recommendations.viewProfile",
                                              )}
                                            </span>
                                            <ArrowRight
                                              className="size-3 rtl:rotate-180"
                                              aria-hidden="true"
                                            />
                                          </Link>
                                        </Button>
                                      </div>
                                    </CardContent>
                                  </Card>
                                );
                              })}
                            </div>
                          </div>
                        )}
                    </div>
                  );
                })
              )}

              {/* Active Step Quick Reply Chips */}
              {phase === "idle" &&
                lastAssistantMessage?.quickOptions &&
                lastAssistantMessage.quickOptions.length > 0 && (
                  <div className="flex flex-wrap gap-2 ps-0 sm:ps-10">
                    {lastAssistantMessage.quickOptions.map((opt) => (
                      <Button
                        key={`${opt.label}-${opt.value}`}
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => void sendMessage(opt.value)}
                        className="rounded-full border-brand/35 bg-card hover:bg-brand-subtle hover:text-brand-text text-xs"
                      >
                        {opt.label}
                      </Button>
                    ))}
                  </div>
                )}

              {/* Honest Live Phase Indicator across Thinking / Searching / Streaming */}
              {phase !== "idle" && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-center justify-between gap-2.5 ps-0 sm:ps-10 text-xs text-muted-foreground"
                >
                  <div className="flex items-center gap-2.5">
                    <Loader2
                      className="size-4 animate-spin text-brand"
                      aria-hidden="true"
                    />
                    <span>
                      {phase === "searching"
                        ? tAi("states.searching")
                        : phase === "streaming"
                          ? tAi("states.streaming")
                          : tAi("states.thinking")}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={cancelRequest}
                    className="h-7 gap-1 px-2.5 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <Square
                      className="size-3 fill-current"
                      aria-hidden="true"
                    />
                    <span>{tAi("common.stop")}</span>
                  </Button>
                </div>
              )}

              {/* Recoverable Error Alert */}
              {errorMessage && (
                <Alert variant="destructive">
                  <AlertCircle className="size-4" aria-hidden="true" />
                  <AlertTitle>{tAi("states.errorTitle")}</AlertTitle>
                  <AlertDescription className="space-y-2.5 text-xs">
                    <p>{errorMessage}</p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {canRetry && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={retryLastTurn}
                          className="h-8 text-xs"
                        >
                          {tAi("common.retry")}
                        </Button>
                      )}
                      <Button
                        asChild
                        variant="ghost"
                        size="sm"
                        className="h-8 gap-1.5 text-xs"
                      >
                        <Link
                          href={ROUTES.search}
                          onClick={prepareForNavigation}
                        >
                          <Search className="size-3.5" aria-hidden="true" />
                          <span>{tAi("customer.openTraditionalSearch")}</span>
                        </Link>
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={dismissError}
                        className="h-8 text-xs"
                      >
                        {tAi("common.dismiss")}
                      </Button>
                    </div>
                  </AlertDescription>
                </Alert>
              )}

              <div ref={chatEndRef} />
            </div>

            {showJumpToLatest && messages.length > 0 && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => scrollToLatest(true)}
                className="absolute bottom-3 start-1/2 -translate-x-1/2 rtl:translate-x-1/2 h-8 gap-1.5 rounded-full border border-border/90 bg-card/95 px-3 text-xs shadow-md backdrop-blur-xs"
              >
                <ArrowDown className="size-3.5" aria-hidden="true" />
                <span>{tAi("customer.jumpToLatest")}</span>
              </Button>
            )}
          </div>

          {/* Sticky Responsive Message Composer */}
          <div className="border-t border-border/80 bg-surface/75 p-3.5 sm:px-6 sm:py-4 space-y-1.5">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSubmitMessage();
              }}
              className="flex items-end gap-2"
            >
              <textarea
                ref={composerRef}
                rows={1}
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                onFocus={() => {
                  if (messages.length > 0) {
                    setTimeout(() => scrollToLatest(false), 180);
                  }
                }}
                maxLength={800}
                disabled={phase !== "idle"}
                placeholder={tAi("customer.inputPlaceholder")}
                aria-label={tAi("customer.inputPlaceholder")}
                className="min-h-11 max-h-[132px] flex-1 resize-none rounded-xl border border-input bg-card px-3.5 py-2.5 text-base sm:text-sm leading-5 text-foreground shadow-2xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:border-primary disabled:cursor-not-allowed disabled:opacity-60"
              />
              {phase !== "idle" ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={cancelRequest}
                  className="h-11 gap-1.5 px-4 shrink-0 rounded-xl"
                >
                  <Square
                    className="size-3.5 fill-current"
                    aria-hidden="true"
                  />
                  <span>{tAi("common.stop")}</span>
                </Button>
              ) : (
                <Button
                  type="submit"
                  variant="brand"
                  disabled={!inputValue.trim()}
                  className="h-11 gap-1.5 px-4 shrink-0 rounded-xl"
                >
                  <Send className="size-4" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {tAi("customer.sendButton")}
                  </span>
                </Button>
              )}
            </form>

            <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-muted-foreground">
              <span className="hidden sm:inline">
                {tAi("customer.composerHint")}
              </span>
              {inputValue.length >= 650 && (
                <span className="ms-auto font-numeric">
                  {inputValue.length}/800
                </span>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
