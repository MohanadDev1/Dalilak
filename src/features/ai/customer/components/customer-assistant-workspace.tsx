"use client";

import * as React from "react";
import {
  AlertCircle,
  Bot,
  History,
  Loader2,
  MapPin,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  User,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Heading, Text } from "@/components/ui/typography";
import {
  EMPTY_CUSTOMER_SLOTS,
  type CustomerChatResponse,
  type CustomerConversationSummary,
  type CustomerQuickOption,
  type CustomerSearchSlots,
} from "@/features/ai/customer/schemas";
import { postAiEndpoint } from "@/features/ai/lib/ai-client-fetch";
import type { RecommendationEngineResult } from "@/features/ai/recommendations/types";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import { AiRecommendationCard } from "./ai-recommendation-card";

interface ChatMessageItem {
  id: string;
  role: "user" | "assistant";
  content: string;
  quickOptions?: CustomerQuickOption[];
  recommendations?: RecommendationEngineResult | null;
}

interface ConversationSnapshot {
  messages: ChatMessageItem[];
  slots: CustomerSearchSlots;
  recommendations: RecommendationEngineResult | null;
}

export interface CustomerAssistantWorkspaceProps {
  locale: Locale;
  initialQuery?: string;
  isAuthenticated: boolean;
  initialConversations?: readonly CustomerConversationSummary[];
}

/**
 * Mobile-First Conversational AI Customer Assistant Workspace (`/[locale]/assistant`).
 *
 * Capabilities:
 * - Natural-language input with live typing suggestions
 * - Progressive 1-question-at-a-time guided discovery
 * - Editable criteria bar + Step Back + New Search
 * - Real Dalilak DB results via AI Recommendation Engine (exact & near matches)
 * - Saved conversation history for authenticated users (strict RLS owner isolation)
 */
export function CustomerAssistantWorkspace({
  locale,
  initialQuery = "",
  isAuthenticated,
  initialConversations = [],
}: CustomerAssistantWorkspaceProps) {
  const tAi = useTranslations("Ai");

  const [conversationId, setConversationId] = React.useState<string | null>(null);
  const [conversations, setConversations] = React.useState<
    CustomerConversationSummary[]
  >(() => [...initialConversations]);
  const [messages, setMessages] = React.useState<ChatMessageItem[]>([]);
  const [slots, setSlots] = React.useState<CustomerSearchSlots>({
    ...EMPTY_CUSTOMER_SLOTS,
  });
  const [recommendations, setRecommendations] =
    React.useState<RecommendationEngineResult | null>(null);
  const [inputValue, setInputValue] = React.useState("");
  const [phase, setPhase] = React.useState<
    "idle" | "analyzing" | "searching"
  >("idle");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [snapshots, setSnapshots] = React.useState<ConversationSnapshot[]>([]);
  const [showHistory, setShowHistory] = React.useState(false);

  const chatEndRef = React.useRef<HTMLDivElement | null>(null);
  const autoSubmittedInitialRef = React.useRef(false);

  const starterExamples = React.useMemo(
    () => [
      tAi("customer.examples.mathTutor"),
      tAi("customer.examples.logoDesigner"),
      tAi("customer.examples.architect"),
      tAi("customer.examples.webDeveloper"),
      tAi("customer.examples.electrician"),
      tAi("customer.examples.englishCoach"),
    ],
    [tAi],
  );

  const liveInputSuggestions = React.useMemo(() => {
    const trimmed = inputValue.trim().toLowerCase();
    if (!trimmed) return [];
    return starterExamples
      .filter(
        (ex) =>
          ex.toLowerCase().includes(trimmed) &&
          ex.toLowerCase() !== trimmed,
      )
      .slice(0, 3);
  }, [inputValue, starterExamples]);

  const scrollToLatest = React.useCallback(() => {
    requestAnimationFrame(() => {
      chatEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }, []);

  const refreshSavedConversations = React.useCallback(async () => {
    if (!isAuthenticated) return;
    try {
      const res = await fetch("/api/ai/customer/conversations", {
        cache: "no-store",
      });
      if (!res.ok) return;
      const body = (await res.json()) as {
        success?: boolean;
        data?: { conversations?: CustomerConversationSummary[] };
      };
      if (body.success && Array.isArray(body.data?.conversations)) {
        setConversations(body.data.conversations);
      }
    } catch {
      // Ignore sidebar refresh errors
    }
  }, [isAuthenticated]);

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

      setErrorMessage(null);
      setSnapshots((prev) => [
        ...prev.slice(-6),
        { messages, slots, recommendations },
      ]);

      const nextMessages: ChatMessageItem[] =
        !options?.skipUserBubble && trimmed
          ? [
              ...messages,
              {
                id: `user-${Date.now()}`,
                role: "user",
                content: trimmed,
              },
            ]
          : messages;

      setMessages(nextMessages);
      setInputValue("");
      setPhase(
        action === "update_slots" || Boolean(slots.needSummary)
          ? "searching"
          : "analyzing",
      );
      scrollToLatest();

      const res = await postAiEndpoint<CustomerChatResponse>(
        "/api/ai/customer/chat",
        {
          ...(conversationId ? { conversationId } : {}),
          locale,
          message: trimmed,
          action,
          currentSlots: options?.overrideSlots ?? slots,
          history: nextMessages.slice(-8).map((m) => ({
            role: m.role,
            content: m.content,
          })),
        },
        locale,
      );

      setPhase("idle");

      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }

      const data = res.data;
      if (data.conversationId) {
        setConversationId(data.conversationId);
        void refreshSavedConversations();
      }

      setSlots(data.slots);
      if (data.recommendations !== null) {
        setRecommendations(data.recommendations);
      } else if (!data.readyToSearch) {
        setRecommendations(null);
      }

      setMessages((prev) => [
        ...prev,
        {
          id: `assistant-${Date.now()}`,
          role: "assistant",
          content: data.reply,
          quickOptions: data.quickOptions,
          recommendations: data.recommendations,
        },
      ]);
      scrollToLatest();
    },
    [
      conversationId,
      locale,
      messages,
      phase,
      recommendations,
      refreshSavedConversations,
      scrollToLatest,
      slots,
    ],
  );

  // Auto-submit `?q=` query from Homepage Hero or `/search` on first mount
  React.useEffect(() => {
    const trimmed = initialQuery.trim();
    if (trimmed && !autoSubmittedInitialRef.current) {
      autoSubmittedInitialRef.current = true;
      void sendMessage(trimmed);
    }
  }, [initialQuery, sendMessage]);

  const handleEditClearSlot = (
    field: "deliveryType" | "city" | "subjectOrSpecialty" | "maxBudget",
  ) => {
    const patched: CustomerSearchSlots = {
      ...slots,
      ...(field === "deliveryType" ? { deliveryType: null } : {}),
      ...(field === "city" ? { city: null, area: null } : {}),
      ...(field === "subjectOrSpecialty" ? { subjectOrSpecialty: null } : {}),
      ...(field === "maxBudget" ? { maxBudget: null, currencyCode: null } : {}),
    };
    setSlots(patched);
    void sendMessage("", {
      action: "update_slots",
      overrideSlots: patched,
      skipUserBubble: true,
    });
  };

  const handleStepBack = () => {
    const last = snapshots[snapshots.length - 1];
    if (!last) return;
    setSnapshots((prev) => prev.slice(0, -1));
    setMessages(last.messages);
    setSlots(last.slots);
    setRecommendations(last.recommendations);
    setErrorMessage(null);
  };

  const handleResetConversation = () => {
    setConversationId(null);
    setMessages([]);
    setSlots({ ...EMPTY_CUSTOMER_SLOTS });
    setRecommendations(null);
    setSnapshots([]);
    setErrorMessage(null);
    setInputValue("");
  };

  const handleLoadConversation = async (id: string) => {
    setErrorMessage(null);
    setPhase("searching");
    try {
      const res = await fetch(`/api/ai/customer/conversations/${id}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        setPhase("idle");
        return;
      }
      const body = (await res.json()) as {
        success?: boolean;
        data?: {
          conversation: CustomerConversationSummary;
          messages: Array<{ id: string; role: "user" | "assistant"; content: string }>;
        };
      };
      if (body.success && body.data) {
        setConversationId(body.data.conversation.id);
        setSlots(body.data.conversation.extractedCriteria);
        setMessages(body.data.messages);
        setRecommendations(null);
        setSnapshots([]);
        setShowHistory(false);
      }
    } finally {
      setPhase("idle");
    }
  };

  const handleDeleteConversation = async (id: string) => {
    try {
      await fetch(`/api/ai/customer/conversations/${id}`, { method: "DELETE" });
      setConversations((prev) => prev.filter((c) => c.id !== id));
      if (conversationId === id) {
        handleResetConversation();
      }
    } catch {
      // Ignore delete error
    }
  };

  const hasAnyCollectedSlot = Boolean(
    slots.needSummary ||
      slots.subjectOrSpecialty ||
      slots.deliveryType ||
      slots.city ||
      slots.maxBudget,
  );

  const lastAssistantMessage = [...messages]
    .reverse()
    .find((m) => m.role === "assistant");

  return (
    <div className="space-y-5 sm:space-y-6">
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
          {isAuthenticated && conversations.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setShowHistory((prev) => !prev)}
              className="gap-1.5 text-xs"
            >
              <History className="size-3.5" aria-hidden="true" />
              <span>{tAi("customer.historyButton")}</span>
              <Badge variant="secondary" className="text-[10px] font-numeric">
                {conversations.length}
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
              variant="ghost"
              size="sm"
              onClick={handleResetConversation}
              disabled={phase !== "idle"}
              className="gap-1.5 text-xs"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span>{tAi("customer.newSearchButton")}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Optional Saved Conversations Strip (Authenticated users only) */}
      {showHistory && isAuthenticated && conversations.length > 0 && (
        <Card className="border-border/80 bg-surface/60">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">
              {tAi("customer.savedConversationsTitle")}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {conversations.map((conv) => (
              <div
                key={conv.id}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs",
                  conv.id === conversationId
                    ? "border-brand bg-brand-subtle text-brand-text"
                    : "border-border bg-card text-foreground",
                )}
              >
                <button
                  type="button"
                  onClick={() => void handleLoadConversation(conv.id)}
                  className="max-w-[200px] truncate font-medium hover:underline cursor-pointer"
                >
                  {conv.title || tAi("customer.untitledConversation")}
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteConversation(conv.id)}
                  aria-label={tAi("customer.deleteConversationAria")}
                  className="rounded p-0.5 text-muted-foreground hover:text-destructive cursor-pointer"
                >
                  <Trash2 className="size-3" aria-hidden="true" />
                </button>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Editable Collected Criteria Bar */}
      {hasAnyCollectedSlot && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-brand/25 bg-surface/75 px-3.5 py-2.5 text-xs">
          <span className="inline-flex items-center gap-1 font-semibold text-muted-foreground me-1">
            <SlidersHorizontal className="size-3.5 text-brand" aria-hidden="true" />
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
                onClick={() => handleEditClearSlot("subjectOrSpecialty")}
                aria-label={tAi("customer.removeCriterionAria")}
                className="rounded-full hover:bg-background/60 p-0.5 cursor-pointer"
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
                onClick={() => handleEditClearSlot("deliveryType")}
                aria-label={tAi("customer.removeCriterionAria")}
                className="rounded-full hover:bg-background/60 p-0.5 cursor-pointer"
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
                onClick={() => handleEditClearSlot("city")}
                aria-label={tAi("customer.removeCriterionAria")}
                className="rounded-full hover:bg-background/60 p-0.5 cursor-pointer"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </Badge>
          )}

          {slots.maxBudget !== null && (
            <Badge variant="secondary" className="gap-1 text-[11px] font-numeric">
              <span>
                {tAi("customer.budgetChip", {
                  amount: slots.maxBudget.toLocaleString(locale === "ar" ? "ar-YE" : "en-US"),
                  currency: slots.currencyCode ?? "YER",
                })}
              </span>
              <button
                type="button"
                onClick={() => handleEditClearSlot("maxBudget")}
                aria-label={tAi("customer.removeCriterionAria")}
                className="rounded-full hover:bg-background/60 p-0.5 cursor-pointer"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </Badge>
          )}
        </div>
      )}

      {/* Main Chat Container */}
      <Card className="border-border/90 bg-card shadow-xs">
        <CardContent className="p-4 sm:p-6 space-y-5">
          {/* Empty Welcome State */}
          {messages.length === 0 ? (
            <div className="py-6 sm:py-8 text-center space-y-5">
              <div className="mx-auto flex size-13 items-center justify-center rounded-2xl border border-brand/25 bg-brand-subtle text-brand-text">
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

              <div className="flex flex-wrap items-center justify-center gap-2 max-w-2xl mx-auto">
                {starterExamples.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => void sendMessage(example)}
                    className="rounded-full border border-border bg-surface px-3.5 py-2 text-xs font-medium text-foreground transition-colors hover:border-brand/50 hover:bg-brand-subtle/60 hover:text-brand-text cursor-pointer"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            /* Active Conversation Thread */
            <div className="space-y-4 max-h-[420px] overflow-y-auto pe-1">
              {messages.map((msg) => (
                <div
                  key={msg.id}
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
                      "max-w-[85%] sm:max-w-[78%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed",
                      msg.role === "user"
                        ? "bg-primary text-primary-foreground rounded-te-xs"
                        : "border border-border/80 bg-surface text-foreground rounded-ts-xs",
                    )}
                  >
                    <p className="whitespace-pre-line">{msg.content}</p>
                  </div>
                </div>
              ))}

              {/* Active Step Quick Reply Chips */}
              {phase === "idle" &&
                lastAssistantMessage?.quickOptions &&
                lastAssistantMessage.quickOptions.length > 0 && (
                  <div className="flex flex-wrap gap-2 ps-10">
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

              {phase !== "idle" && (
                <div className="flex items-center gap-2.5 ps-10 text-xs text-muted-foreground">
                  <Loader2 className="size-4 animate-spin text-brand" aria-hidden="true" />
                  <span>
                    {phase === "searching"
                      ? tAi("states.searching")
                      : tAi("states.analyzing")}
                  </span>
                </div>
              )}

              <div ref={chatEndRef} />
            </div>
          )}

          {errorMessage && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertTitle>{tAi("states.errorTitle")}</AlertTitle>
              <AlertDescription className="text-xs">
                {errorMessage}
              </AlertDescription>
            </Alert>
          )}

          {/* Chat Input Bar */}
          <div className="space-y-2 border-t border-border/75 pt-4">
            {liveInputSuggestions.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {liveInputSuggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void sendMessage(s)}
                    className="rounded-full border border-border bg-surface/80 px-2.5 py-1 text-[11px] text-muted-foreground hover:border-brand/45 hover:text-brand-text cursor-pointer"
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void sendMessage(inputValue);
              }}
              className="flex items-center gap-2"
            >
              <Input
                type="text"
                value={inputValue}
                onChange={(e) => setInputValue(e.target.value)}
                maxLength={800}
                disabled={phase !== "idle"}
                placeholder={tAi("customer.inputPlaceholder")}
                aria-label={tAi("customer.inputPlaceholder")}
                className="h-11 flex-1"
              />
              <Button
                type="submit"
                variant="brand"
                disabled={phase !== "idle" || !inputValue.trim()}
                className="h-11 gap-1.5 px-4 shrink-0"
              >
                {phase !== "idle" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="size-4" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">{tAi("customer.sendButton")}</span>
              </Button>
            </form>
          </div>
        </CardContent>
      </Card>

      {/* Real Database Results Section */}
      {recommendations && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Heading variant="section" as="h2" className="text-lg sm:text-xl">
                {recommendations.matchStatus === "near"
                  ? tAi("recommendations.nearResultsTitle")
                  : tAi("recommendations.resultsTitle")}
              </Heading>
              <Badge variant="brand" className="font-numeric">
                {recommendations.items.length}
              </Badge>
            </div>

            <Button asChild variant="outline" size="sm" className="gap-1.5 text-xs">
              <Link href={ROUTES.search}>
                <Search className="size-3.5" aria-hidden="true" />
                <span>{tAi("customer.openTraditionalSearch")}</span>
              </Link>
            </Button>
          </div>

          {recommendations.notice && (
            <Alert
              variant={
                recommendations.matchStatus === "no_results"
                  ? "info"
                  : "warning"
              }
            >
              <AlertDescription className="text-xs sm:text-sm">
                {recommendations.notice}
              </AlertDescription>
            </Alert>
          )}

          {recommendations.items.length > 0 ? (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {recommendations.items.map((item) => (
                <AiRecommendationCard
                  key={item.serviceId}
                  item={item}
                  locale={locale}
                />
              ))}
            </div>
          ) : (
            <Card className="border-dashed bg-surface/50">
              <CardContent className="p-8 text-center space-y-3">
                <Heading variant="subsection" as="h3">
                  {tAi("states.noResultsTitle")}
                </Heading>
                <Text variant="muted" className="text-xs sm:text-sm max-w-md mx-auto">
                  {tAi("states.noResultsDesc")}
                </Text>
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleResetConversation}
                  >
                    {tAi("customer.newSearchButton")}
                  </Button>
                  <Button asChild variant="brand" size="sm">
                    <Link href={ROUTES.categories}>
                      {tAi("customer.browseCategoriesButton")}
                    </Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </section>
      )}
    </div>
  );
}
