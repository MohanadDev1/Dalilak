"use client";

import * as React from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bot,
  BotMessageSquare,
  CheckCircle2,
  Flame,
  Globe,
  Loader2,
  MapPin,
  Maximize2,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Square,
  Star,
  Undo2,
  User,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CustomerChatResponse } from "@/features/ai/customer/schemas";
import type { RankedRecommendationItem } from "@/features/ai/recommendations/types";
import { formatServicePrice } from "@/features/services/utils";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link, usePathname } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import { AiMessageMarkdown } from "./ai-message-markdown";
import { useCustomerAiChat } from "./use-customer-ai-chat";

export interface FloatingAiChatbotWidgetProps {
  locale: Locale;
}

function CompactChatResultCard({
  item,
  locale,
  onNavigate,
}: {
  item: RankedRecommendationItem;
  locale: Locale;
  onNavigate: () => void;
}) {
  const tAi = useTranslations("Ai");
  const title = locale === "ar" ? item.titleAr : item.titleEn || item.titleAr;
  const formattedPrice = formatServicePrice(
    item.priceAmount,
    item.currencyCode,
    item.pricingUnit,
    locale,
    item.pricingModel,
  );
  const locationDisplay = [item.city, item.area].filter(Boolean).join(" — ");
  const initials = getProfileInitials(item.provider.displayName);

  return (
    <div
      data-ai-result-card="true"
      data-service-id={item.serviceId}
      className="rounded-xl border border-border/90 bg-card p-3 space-y-2.5 shadow-2xs transition-colors hover:border-brand/45"
    >
      <div className="flex items-start gap-2.5">
        <Avatar size="sm" className="size-9 shrink-0 ring-1 ring-border">
          {item.provider.avatarUrl ? (
            <AvatarImage
              src={item.provider.avatarUrl}
              alt={item.provider.displayName}
            />
          ) : null}
          <AvatarFallback className="bg-brand-subtle text-[11px] font-semibold text-brand-text">
            {initials}
          </AvatarFallback>
        </Avatar>

        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1">
            <span className="truncate text-xs font-semibold text-foreground">
              {item.provider.displayName}
            </span>
            {item.provider.isVerified && (
              <Badge
                variant="success"
                className="gap-0.5 px-1.5 py-0 text-[9px]"
              >
                <CheckCircle2 className="size-2.5" aria-hidden="true" />
                <span>{tAi("widget.verifiedLabel")}</span>
              </Badge>
            )}
            {item.hasHighDemandBadge && (
              <Badge variant="brand" className="gap-0.5 px-1.5 py-0 text-[9px]">
                <Flame className="size-2.5" aria-hidden="true" />
                <span>{tAi("recommendations.highDemandBadge")}</span>
              </Badge>
            )}
          </div>

          <p className="line-clamp-1 text-xs font-medium text-brand-text">
            {title}
          </p>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-muted-foreground">
            <span className="inline-flex items-center gap-0.5">
              <Globe className="size-2.5 text-brand" aria-hidden="true" />
              <span>{tAi(`delivery.${item.deliveryType}`)}</span>
            </span>
            {locationDisplay && (
              <span className="inline-flex items-center gap-0.5">
                <MapPin className="size-2.5 text-brand" aria-hidden="true" />
                <span className="truncate max-w-[115px]">{locationDisplay}</span>
              </span>
            )}
            {item.averageRating !== null && item.reviewCount > 0 && (
              <span className="inline-flex items-center gap-0.5 font-numeric text-foreground">
                <Star
                  className="size-2.5 fill-current text-brand"
                  aria-hidden="true"
                />
                <span>{item.averageRating.toFixed(1)}</span>
                <span className="text-muted-foreground">
                  ({item.reviewCount})
                </span>
              </span>
            )}
          </div>
        </div>
      </div>

      {item.matchTier === "near" && item.differences.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 rounded-md border border-warning/35 bg-warning-subtle/50 px-2 py-1 text-[10px]">
          <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
          <span>{tAi("recommendations.nearMatchLabel")}</span>
          {item.differences.map((diff) => (
            <Badge
              key={diff}
              variant="outline"
              className="px-1 py-0 text-[9px]"
            >
              {tAi(`recommendations.differences.${diff}`)}
            </Badge>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-2">
        <span className="font-numeric text-xs font-bold text-brand-text truncate">
          {formattedPrice}
        </span>

        <div className="flex items-center gap-1 shrink-0">
          <Button
            asChild
            variant="outline"
            size="sm"
            className="h-7 px-2 text-[10px]"
          >
            <Link
              href={`${ROUTES.providers}/${item.provider.slug}`}
              onClick={onNavigate}
            >
              {tAi("recommendations.viewProfile")}
            </Link>
          </Button>
          <Button
            asChild
            variant="brand"
            size="sm"
            className="h-7 gap-1 px-2 text-[10px]"
          >
            <Link
              href={`${ROUTES.services}/${item.serviceId}`}
              onClick={onNavigate}
            >
              <span>{tAi("recommendations.viewService")}</span>
              <ArrowRight
                className="size-2.5 rtl:rotate-180"
                aria-hidden="true"
              />
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}

function CompactProviderDirectoryCard({
  provider,
  locale,
  onNavigate,
}: {
  provider: NonNullable<CustomerChatResponse["providerResults"]>[number];
  locale: Locale;
  onNavigate: () => void;
}) {
  const tAi = useTranslations("Ai");
  const initials = getProfileInitials(provider.displayName);
  const headline =
    (locale === "ar" ? provider.headlineAr : provider.headlineEn) ||
    provider.primarySpecialization ||
    provider.headlineAr ||
    "";
  const locationDisplay = [provider.city, provider.area]
    .filter(Boolean)
    .join(" — ");

  return (
    <div
      data-ai-result-card="true"
      className="rounded-xl border border-border/90 bg-card p-3 space-y-2 shadow-2xs transition-colors hover:border-brand/45"
    >
      <div className="flex items-start gap-2.5">
        <Avatar size="sm" className="size-9 shrink-0 ring-1 ring-border">
          <AvatarFallback className="bg-brand-subtle text-[11px] font-semibold text-brand-text">
            {initials}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-1">
            <span className="truncate text-xs font-semibold text-foreground">
              {provider.displayName}
            </span>
            {provider.isVerified && (
              <Badge
                variant="success"
                className="gap-0.5 px-1.5 py-0 text-[9px]"
              >
                <CheckCircle2 className="size-2.5" aria-hidden="true" />
                <span>{tAi("widget.verifiedLabel")}</span>
              </Badge>
            )}
          </div>
          {headline && (
            <p className="line-clamp-1 text-xs font-medium text-brand-text">
              {headline}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-muted-foreground">
            {locationDisplay && (
              <span className="inline-flex items-center gap-0.5">
                <MapPin className="size-2.5 text-brand" aria-hidden="true" />
                <span className="truncate max-w-[115px]">{locationDisplay}</span>
              </span>
            )}
            {provider.rating !== null && provider.reviewCount > 0 && (
              <span className="inline-flex items-center gap-0.5 font-numeric text-foreground">
                <Star
                  className="size-2.5 fill-current text-brand"
                  aria-hidden="true"
                />
                <span>{provider.rating.toFixed(1)}</span>
                <span className="text-muted-foreground">
                  ({provider.reviewCount})
                </span>
              </span>
            )}
          </div>
        </div>
        <Button
          asChild
          variant="brand"
          size="sm"
          className="h-7 gap-1 px-2.5 text-[10px] shrink-0"
        >
          <Link
            href={`${ROUTES.providers}/${provider.slug}`}
            onClick={onNavigate}
          >
            <span>{tAi("recommendations.viewProfile")}</span>
            <ArrowRight
              className="size-2.5 rtl:rotate-180"
              aria-hidden="true"
            />
          </Link>
        </Button>
      </div>
    </div>
  );
}

/**
 * Floating Dalilak AI Chatbot Icon & Multi-Domain Popup Window.
 * Powered by the unified `useCustomerAiChat` hook & OpenRouter LLM-first backend.
 */
export function FloatingAiChatbotWidget({
  locale,
}: FloatingAiChatbotWidgetProps) {
  const pathname = usePathname();
  const tAi = useTranslations("Ai");

  const [isOpen, setIsOpen] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const endRef = React.useRef<HTMLDivElement | null>(null);

  const scrollToBottom = React.useCallback(() => {
    requestAnimationFrame(() => {
      endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    });
  }, []);

  const {
    context,
    activeSearchId,
    messages,
    slots,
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
    sessionPrefix: "widget",
    onScrollToBottom: scrollToBottom,
  });

  const starterExamples = React.useMemo(
    () => [
      tAi("customer.examples.mathTutor"),
      tAi("customer.examples.webDeveloper"),
      tAi("customer.examples.generalTech"),
      tAi("customer.examples.generalPhysics"),
    ],
    [tAi],
  );

  // Close popup on Escape & auto-focus input on open
  React.useEffect(() => {
    if (!isOpen) return;
    const focusTimer = setTimeout(() => {
      inputRef.current?.focus();
    }, 120);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen]);

  // Hide the floating launcher when already on the full-page `/assistant` view
  if (pathname === ROUTES.assistant) {
    return null;
  }

  const onResetAndFocus = () => {
    handleNewTopic();
    inputRef.current?.focus();
  };

  const isServiceMode =
    context?.activeMode === "service_discovery" ||
    context?.activeMode === "service_comparison";

  const hasCollectedSlots =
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

  const hasMobileBottomNav =
    pathname.startsWith("/customer") ||
    pathname.startsWith("/profile") ||
    pathname.startsWith("/account") ||
    pathname.startsWith("/provider") ||
    pathname.startsWith("/workspace");

  return (
    <div
      className={cn(
        "fixed end-4 sm:end-6 z-50 flex flex-col items-end gap-3",
        hasMobileBottomNav ? "bottom-20 md:bottom-6" : "bottom-4 sm:bottom-6",
      )}
    >
      {isOpen && (
        <section
          role="dialog"
          aria-modal="false"
          aria-label={tAi("customer.badge")}
          data-ai-chatbot-dialog="true"
          className="flex flex-col overflow-hidden rounded-2xl border border-brand/35 bg-card shadow-2xl ring-1 ring-brand/15 w-[calc(100vw-2rem)] sm:w-[420px] h-[min(600px,calc(100dvh-6.5rem))] animate-in fade-in slide-in-from-bottom-3 duration-200 motion-reduce:animate-none"
        >
          {/* Popup Header */}
          <div className="flex items-center justify-between gap-2 border-b border-border/80 bg-surface/90 px-4 py-3 backdrop-blur-md">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-xs">
                <BotMessageSquare className="size-5" aria-hidden="true" />
                <span
                  aria-hidden="true"
                  className="absolute -bottom-0.5 -end-0.5 size-2.5 rounded-full bg-brand ring-2 ring-surface"
                />
              </div>
              <div className="min-w-0">
                <h2 className="truncate text-sm font-bold text-foreground">
                  {tAi("customer.badge")}
                </h2>
                <p className="truncate text-[11px] text-muted-foreground">
                  {tAi("common.aiBadge")}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {snapshots.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={handleStepBack}
                  disabled={phase !== "idle"}
                  aria-label={tAi("customer.stepBackButton")}
                  title={tAi("customer.stepBackButton")}
                  className="size-8 text-muted-foreground hover:text-foreground"
                >
                  <Undo2 className="size-3.5" aria-hidden="true" />
                </Button>
              )}

              {messages.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={onResetAndFocus}
                  disabled={phase !== "idle"}
                  aria-label={tAi("customer.newTopicButton")}
                  title={tAi("customer.newTopicButton")}
                  className="size-8 text-muted-foreground hover:text-foreground"
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                </Button>
              )}

              <Button
                asChild
                variant="ghost"
                size="icon-sm"
                aria-label={tAi("widget.expandLabel")}
                title={tAi("widget.expandLabel")}
                className="size-8 text-muted-foreground hover:text-foreground"
              >
                <Link href={ROUTES.assistant} onClick={() => setIsOpen(false)}>
                  <Maximize2 className="size-3.5" aria-hidden="true" />
                </Link>
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => setIsOpen(false)}
                aria-label={tAi("widget.closeLabel")}
                className="size-8 text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </div>
          </div>

          {/* Active Editable Criteria Strip */}
          {hasCollectedSlots && (
            <div className="flex flex-wrap items-center gap-1.5 border-b border-border/70 bg-surface/55 px-3 py-2 text-[11px]">
              {slots.needSummary && (
                <Badge variant="brand" className="text-[10px]">
                  {slots.needSummary}
                </Badge>
              )}
              {slots.subjectOrSpecialty && (
                <Badge variant="secondary" className="gap-1 text-[10px]">
                  <span>{slots.subjectOrSpecialty}</span>
                  <button
                    type="button"
                    onClick={() => handleClearSlot("subjectOrSpecialty")}
                    aria-label={tAi("customer.removeCriterionAria")}
                    className="cursor-pointer hover:text-destructive"
                  >
                    <X className="size-2.5" aria-hidden="true" />
                  </button>
                </Badge>
              )}
              {slots.deliveryType && (
                <Badge variant="secondary" className="gap-1 text-[10px]">
                  <span>{tAi(`delivery.${slots.deliveryType}`)}</span>
                  <button
                    type="button"
                    onClick={() => handleClearSlot("deliveryType")}
                    aria-label={tAi("customer.removeCriterionAria")}
                    className="cursor-pointer hover:text-destructive"
                  >
                    <X className="size-2.5" aria-hidden="true" />
                  </button>
                </Badge>
              )}
              {slots.city && slots.deliveryType !== "remote" && (
                <Badge variant="secondary" className="gap-1 text-[10px]">
                  <MapPin className="size-2.5" aria-hidden="true" />
                  <span>{slots.city}</span>
                  <button
                    type="button"
                    onClick={() => handleClearSlot("city")}
                    aria-label={tAi("customer.removeCriterionAria")}
                    className="cursor-pointer hover:text-destructive"
                  >
                    <X className="size-2.5" aria-hidden="true" />
                  </button>
                </Badge>
              )}
            </div>
          )}

          {/* Scrollable Chat Thread */}
          <div className="flex-1 overflow-y-auto overscroll-contain p-3.5 space-y-3.5">
            {messages.length === 0 ? (
              <div className="py-4 text-center space-y-4">
                <div className="mx-auto flex size-12 items-center justify-center rounded-2xl border border-brand/25 bg-brand-subtle text-brand-text">
                  <Sparkles className="size-5" aria-hidden="true" />
                </div>
                <div className="space-y-1 px-2">
                  <p className="text-sm font-semibold text-foreground">
                    {tAi("customer.welcomeHeading")}
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {tAi("customer.welcomeDescription")}
                  </p>
                </div>

                <div className="flex flex-wrap justify-center gap-1.5 px-1">
                  {starterExamples.map((example) => (
                    <button
                      key={example}
                      type="button"
                      onClick={() => void sendMessage(example)}
                      className="rounded-full border border-border bg-surface px-3 py-1.5 text-[11px] font-medium text-foreground transition-colors hover:border-brand/50 hover:bg-brand-subtle/60 hover:text-brand-text cursor-pointer"
                    >
                      {example}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const showActiveCards =
                  Boolean(activeSearchId) &&
                  msg.searchId === activeSearchId &&
                  Boolean(msg.recommendations) &&
                  (msg.recommendations?.items.length ?? 0) > 0;
                const showProviderCards =
                  Boolean(msg.providerResults) &&
                  (msg.providerResults?.length ?? 0) > 0;

                return (
                  <div key={msg.id} className="space-y-2.5">
                    <div
                      className={cn(
                        "flex items-start gap-2",
                        msg.role === "user" ? "flex-row-reverse" : "flex-row",
                      )}
                    >
                      <div
                        className={cn(
                          "flex size-7 shrink-0 items-center justify-center rounded-full border",
                          msg.role === "user"
                            ? "border-primary/30 bg-primary text-primary-foreground"
                            : "border-brand/30 bg-brand-subtle text-brand-text",
                        )}
                      >
                        {msg.role === "user" ? (
                          <User className="size-3.5" aria-hidden="true" />
                        ) : (
                          <Bot className="size-3.5" aria-hidden="true" />
                        )}
                      </div>

                      <div
                        className={cn(
                          "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-[13px] leading-relaxed break-words",
                          msg.role === "user"
                            ? "bg-primary text-primary-foreground rounded-te-xs"
                            : "border border-border/80 bg-surface text-foreground rounded-ts-xs",
                        )}
                      >
                        {msg.role === "assistant" ? (
                          <div>
                            <AiMessageMarkdown
                              content={msg.content}
                              onLinkClick={() => setIsOpen(false)}
                            />
                            {msg.isStreaming && (
                              <span
                                aria-hidden="true"
                                className="inline-block h-3.5 w-1.5 ms-1 align-middle rounded-xs bg-brand animate-pulse"
                              />
                            )}
                          </div>
                        ) : (
                          <p className="whitespace-pre-line">{msg.content}</p>
                        )}
                      </div>
                    </div>

                    {showActiveCards && msg.recommendations && (
                      <div
                        data-ai-search-results="true"
                        data-search-id={msg.searchId ?? ""}
                        className="space-y-2 ps-9 pt-0.5"
                      >
                        <p className="text-[11px] font-semibold text-muted-foreground">
                          {tAi("customer.matchingResultsLabel")}
                        </p>
                        {msg.recommendations.items.slice(0, 4).map((item) => (
                          <CompactChatResultCard
                            key={`${msg.searchId}-${item.serviceId}`}
                            item={item}
                            locale={locale}
                            onNavigate={() => setIsOpen(false)}
                          />
                        ))}
                      </div>
                    )}

                    {showProviderCards && msg.providerResults && (
                      <div
                        data-ai-search-results="true"
                        className="space-y-2 ps-9 pt-0.5"
                      >
                        <p className="text-[11px] font-semibold text-muted-foreground">
                          {tAi("customer.matchingResultsLabel")}
                        </p>
                        {msg.providerResults.slice(0, 4).map((prov) => (
                          <CompactProviderDirectoryCard
                            key={prov.id}
                            provider={prov}
                            locale={locale}
                            onNavigate={() => setIsOpen(false)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {/* Quick Reply Chips */}
            {phase === "idle" &&
              lastAssistantMessage?.quickOptions &&
              lastAssistantMessage.quickOptions.length > 0 && (
                <div className="flex flex-wrap gap-1.5 ps-9">
                  {lastAssistantMessage.quickOptions.map((opt) => (
                    <Button
                      key={`${opt.label}-${opt.value}`}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void sendMessage(opt.value)}
                      className="h-7 rounded-full border-brand/35 bg-card px-3 text-[11px] hover:bg-brand-subtle hover:text-brand-text"
                    >
                      {opt.label}
                    </Button>
                  ))}
                </div>
              )}

            {(phase === "thinking" || phase === "searching") && (
              <div className="flex items-center justify-between gap-2 ps-9 text-xs text-muted-foreground">
                <div className="flex items-center gap-2">
                  <Loader2
                    className="size-3.5 animate-spin text-brand"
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
                  className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <Square className="size-2.5 fill-current" aria-hidden="true" />
                  <span>{tAi("common.stop")}</span>
                </Button>
              </div>
            )}

            {errorMessage && (
              <Alert variant="destructive" className="py-2.5 space-y-2">
                <AlertCircle className="size-4" aria-hidden="true" />
                <AlertDescription className="space-y-2 text-xs">
                  <p>{errorMessage}</p>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {canRetry && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={retryLastTurn}
                        className="h-7 px-2.5 text-[11px]"
                      >
                        {tAi("common.retry")}
                      </Button>
                    )}
                    <Button
                      asChild
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1 px-2.5 text-[11px]"
                    >
                      <Link
                        href={ROUTES.search}
                        onClick={() => setIsOpen(false)}
                      >
                        <Search className="size-3" aria-hidden="true" />
                        <span>{tAi("customer.openTraditionalSearch")}</span>
                      </Link>
                    </Button>
                  </div>
                </AlertDescription>
              </Alert>
            )}

            <div ref={endRef} />
          </div>

          {/* Bottom Message Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(inputValue);
            }}
            className="flex items-center gap-2 border-t border-border/80 bg-surface/85 p-3"
          >
            <Input
              ref={inputRef}
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              maxLength={800}
              disabled={phase !== "idle"}
              placeholder={tAi("customer.inputPlaceholder")}
              aria-label={tAi("customer.inputPlaceholder")}
              className="h-10 flex-1 bg-card text-xs sm:text-sm"
            />
            {phase !== "idle" ? (
              <Button
                type="button"
                variant="outline"
                size="icon"
                onClick={cancelRequest}
                aria-label={tAi("common.stop")}
                title={tAi("common.stop")}
                className="size-10 shrink-0 rounded-xl"
              >
                <Square className="size-3.5 fill-current" aria-hidden="true" />
              </Button>
            ) : (
              <Button
                type="submit"
                variant="brand"
                size="icon"
                disabled={!inputValue.trim()}
                aria-label={tAi("customer.sendButton")}
                className="size-10 shrink-0 rounded-xl"
              >
                <Send className="size-4" aria-hidden="true" />
              </Button>
            )}
          </form>
        </section>
      )}

      {/* Floating Chatbot Icon Launcher Button */}
      <button
        type="button"
        data-ai-chatbot-launcher="true"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-expanded={isOpen}
        aria-label={
          isOpen ? tAi("widget.closeLabel") : tAi("widget.openLabel")
        }
        title={tAi("widget.buttonTooltip")}
        className={cn(
          "group relative flex size-14 sm:size-15 items-center justify-center rounded-full border border-brand/45 bg-primary text-primary-foreground shadow-xl ring-4 ring-brand/15 transition-all duration-200 hover:scale-105 hover:bg-primary-hover hover:shadow-2xl active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer motion-reduce:transform-none",
        )}
      >
        {isOpen ? (
          <X className="size-6" aria-hidden="true" />
        ) : (
          <>
            <BotMessageSquare className="size-7" aria-hidden="true" />
            <span
              aria-hidden="true"
              className="absolute -top-0.5 -end-0.5 flex size-4.5 items-center justify-center rounded-full border border-card bg-brand text-brand-foreground shadow-xs"
            >
              <Sparkles className="size-2.5" />
            </span>
          </>
        )}
      </button>
    </div>
  );
}
