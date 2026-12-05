"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Loader2,
  MapPin,
  RotateCcw,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Star,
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
import { Input } from "@/components/ui/input";
import { Heading, Text } from "@/components/ui/typography";
import type { CustomerConversationSummary } from "@/features/ai/customer/schemas";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import { AiMessageMarkdown } from "./ai-message-markdown";
import { AiRecommendationCard } from "./ai-recommendation-card";
import { useCustomerAiChat } from "./use-customer-ai-chat";

export interface CustomerAssistantWorkspaceProps {
  locale: Locale;
  initialQuery?: string;
  isAuthenticated: boolean;
  initialConversations?: readonly CustomerConversationSummary[];
}

/**
 * Full-Page Multi-Domain Conversational AI Assistant Workspace (`/[locale]/assistant`).
 * Powered by the unified `useCustomerAiChat` hook & OpenRouter LLM-first backend.
 */
export function CustomerAssistantWorkspace({
  locale,
  initialQuery = "",
}: CustomerAssistantWorkspaceProps) {
  const tAi = useTranslations("Ai");

  const chatEndRef = React.useRef<HTMLDivElement | null>(null);
  const autoSubmittedInitialRef = React.useRef(false);

  const scrollToLatest = React.useCallback(() => {
    requestAnimationFrame(() => {
      chatEndRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    });
  }, []);

  const {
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
    canRetry,
    sendMessage,
    cancelRequest,
    retryLastTurn,
    handleClearSlot,
    handleStepBack,
    handleNewTopic,
  } = useCustomerAiChat({
    locale,
    sessionPrefix: "ws",
    onScrollToBottom: scrollToLatest,
  });

  const starterExamples = React.useMemo(
    () => [
      tAi("customer.examples.mathTutor"),
      tAi("customer.examples.webDeveloper"),
      tAi("customer.examples.logoDesigner"),
      tAi("customer.examples.generalTech"),
      tAi("customer.examples.generalPhysics"),
      tAi("customer.examples.electrician"),
    ],
    [tAi],
  );

  const liveInputSuggestions = React.useMemo(() => {
    const trimmed = inputValue.trim().toLowerCase();
    if (!trimmed) return [];
    return starterExamples
      .filter(
        (ex) =>
          ex.toLowerCase().includes(trimmed) && ex.toLowerCase() !== trimmed,
      )
      .slice(0, 3);
  }, [inputValue, starterExamples]);

  // Auto-submit `?q=` query on first mount if provided
  React.useEffect(() => {
    const trimmed = initialQuery.trim();
    if (trimmed && !autoSubmittedInitialRef.current) {
      autoSubmittedInitialRef.current = true;
      void sendMessage(trimmed);
    }
  }, [initialQuery, sendMessage]);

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
              onClick={handleNewTopic}
              disabled={phase !== "idle"}
              className="gap-1.5 text-xs"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span>{tAi("customer.newTopicButton")}</span>
            </Button>
          )}
        </div>
      </div>

      {/* Editable Collected Criteria Bar */}
      {hasAnyCollectedSlot && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-brand/25 bg-surface/75 px-3.5 py-2.5 text-xs">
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
                onClick={() => handleClearSlot("subjectOrSpecialty")}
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
                onClick={() => handleClearSlot("deliveryType")}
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
                onClick={() => handleClearSlot("city")}
                aria-label={tAi("customer.removeCriterionAria")}
                className="rounded-full hover:bg-background/60 p-0.5 cursor-pointer"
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
                onClick={() => handleClearSlot("maxBudget")}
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
            <div className="space-y-4 max-h-[480px] overflow-y-auto pe-1">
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
                      "max-w-[88%] sm:max-w-[80%] rounded-2xl px-4 py-3 text-sm leading-relaxed break-words",
                      msg.role === "user"
                        ? "bg-primary text-primary-foreground rounded-te-xs"
                        : "border border-border/80 bg-surface text-foreground rounded-ts-xs",
                    )}
                  >
                    {msg.role === "assistant" ? (
                      <div>
                        <AiMessageMarkdown content={msg.content} />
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

              {(phase === "thinking" || phase === "searching") && (
                <div className="flex items-center justify-between gap-2.5 ps-10 text-xs text-muted-foreground">
                  <div className="flex items-center gap-2.5">
                    <Loader2
                      className="size-4 animate-spin text-brand"
                      aria-hidden="true"
                    />
                    <span>
                      {phase === "searching"
                        ? tAi("states.searching")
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
                    <Square className="size-3 fill-current" aria-hidden="true" />
                    <span>{tAi("common.stop")}</span>
                  </Button>
                </div>
              )}

              <div ref={chatEndRef} />
            </div>
          )}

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
                  <Button asChild variant="ghost" size="sm" className="h-8 gap-1.5 text-xs">
                    <Link href={ROUTES.search}>
                      <Search className="size-3.5" aria-hidden="true" />
                      <span>{tAi("customer.openTraditionalSearch")}</span>
                    </Link>
                  </Button>
                </div>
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
              {phase !== "idle" ? (
                <Button
                  type="button"
                  variant="outline"
                  onClick={cancelRequest}
                  className="h-11 gap-1.5 px-4 shrink-0"
                >
                  <Square className="size-3.5 fill-current" aria-hidden="true" />
                  <span>{tAi("common.stop")}</span>
                </Button>
              ) : (
                <Button
                  type="submit"
                  variant="brand"
                  disabled={!inputValue.trim()}
                  className="h-11 gap-1.5 px-4 shrink-0"
                >
                  <Send className="size-4" aria-hidden="true" />
                  <span className="hidden sm:inline">
                    {tAi("customer.sendButton")}
                  </span>
                </Button>
              )}
            </form>
          </div>
        </CardContent>
      </Card>

      {/* Separated Real Database Results Section */}
      {recommendations && activeSearchId && (
        <section
          data-ai-search-results="true"
          data-search-id={activeSearchId}
          className="space-y-4"
        >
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

            <Button
              asChild
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
            >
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
                  key={`${activeSearchId}-${item.serviceId}`}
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
                    onClick={handleNewTopic}
                  >
                    {tAi("customer.newTopicButton")}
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

      {/* Provider Directory Results Section (when `search_providers` executed) */}
      {!recommendations && providerResults && providerResults.length > 0 && (
        <section data-ai-search-results="true" className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Heading variant="section" as="h2" className="text-lg sm:text-xl">
                {tAi("customer.matchingResultsLabel")}
              </Heading>
              <Badge variant="brand" className="font-numeric">
                {providerResults.length}
              </Badge>
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {providerResults.map((provider) => {
              const headline =
                (locale === "ar"
                  ? provider.headlineAr
                  : provider.headlineEn) ||
                provider.primarySpecialization ||
                provider.headlineAr ||
                "";
              const locationDisplay = [provider.city, provider.area]
                .filter(Boolean)
                .join(" — ");
              return (
                <Card
                  key={provider.id}
                  data-ai-result-card="true"
                  className="border-border/90 bg-card shadow-xs hover:border-brand/45 transition-colors"
                >
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-start gap-3">
                      <Avatar className="size-11 shrink-0 ring-1 ring-border">
                        <AvatarFallback className="bg-brand-subtle text-xs font-semibold text-brand-text">
                          {getProfileInitials(provider.displayName)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate text-sm font-bold text-foreground">
                            {provider.displayName}
                          </span>
                          {provider.isVerified && (
                            <Badge variant="success" className="gap-1 text-[10px]">
                              <CheckCircle2 className="size-3" aria-hidden="true" />
                              <span>{tAi("widget.verifiedLabel")}</span>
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
                      <div className="flex items-center gap-2 text-muted-foreground">
                        {locationDisplay && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="size-3 text-brand" aria-hidden="true" />
                            <span>{locationDisplay}</span>
                          </span>
                        )}
                        {provider.rating !== null && provider.reviewCount > 0 && (
                          <span className="inline-flex items-center gap-0.5 font-numeric text-foreground">
                            <Star
                              className="size-3 fill-current text-brand"
                              aria-hidden="true"
                            />
                            <span>{provider.rating.toFixed(1)}</span>
                            <span className="text-muted-foreground">
                              ({provider.reviewCount})
                            </span>
                          </span>
                        )}
                      </div>
                      <Button asChild variant="brand" size="sm" className="h-8 gap-1 text-xs">
                        <Link href={`${ROUTES.providers}/${provider.slug}`}>
                          <span>{tAi("recommendations.viewProfile")}</span>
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
        </section>
      )}
    </div>
  );
}
