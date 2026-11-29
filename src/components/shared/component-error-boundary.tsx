"use client";

import * as React from "react";
import { CloudOff, RefreshCw, RotateCcw, WifiOff } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { HexIconBadge } from "@/components/shared/geometric/hex-surface";
import { Button } from "@/components/ui/button";
import {
  classifyClientError,
  logFrontendError,
  type AppErrorKind,
} from "@/lib/errors";
import { useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

export type ComponentErrorVariant = "inline" | "card" | "section";

export interface ComponentErrorBoundaryProps {
  children: React.ReactNode;
  /** Logical component identifier for sanitized developer logs. */
  componentName: string;
  /** Visual size tailored to the failed component's footprint. */
  variant?: ComponentErrorVariant;
  /** Optional localized fallback title fitting this specific component. */
  title?: string;
  /** Optional localized fallback description fitting this specific component. */
  description?: string;
  /** Optional async data-refetch or recovery callback invoked before remounting children. */
  onRetry?: () => void | Promise<void>;
  /** Values whose change automatically resets a captured error state (e.g. route/query). */
  resetKeys?: readonly unknown[];
  /** Maximum consecutive remount retries before offering a calm non-looping state. */
  maxRetries?: number;
  className?: string;
}

interface InnerBoundaryProps {
  children: React.ReactNode;
  componentName: string;
  variant: ComponentErrorVariant;
  locale: Locale;
  copy: {
    title: string;
    description: string;
    networkError: string;
    chunkLoadDescription: string;
    retryButton: string;
    retryingButton: string;
    retryFailedNotice: string;
    reloadPageButton: string;
  };
  onRetry?: () => void | Promise<void>;
  resetKeys?: readonly unknown[];
  maxRetries: number;
  className?: string;
}

interface InnerBoundaryState {
  hasError: boolean;
  errorKind: AppErrorKind;
  attemptKey: number;
  retryCount: number;
  isRetrying: boolean;
  retryExhausted: boolean;
}

function areResetKeysEqual(
  prev?: readonly unknown[],
  next?: readonly unknown[],
): boolean {
  if (prev === next) return true;
  if (!prev || !next || prev.length !== next.length) return false;
  for (let i = 0; i < prev.length; i += 1) {
    if (!Object.is(prev[i], next[i])) {
      return false;
    }
  }
  return true;
}

class ComponentErrorBoundaryCore extends React.Component<
  InnerBoundaryProps,
  InnerBoundaryState
> {
  private retryTimer: number | null = null;
  private isUnmounted = false;

  constructor(props: InnerBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorKind: "unexpected",
      attemptKey: 0,
      retryCount: 0,
      isRetrying: false,
      retryExhausted: false,
    };
  }

  static getDerivedStateFromError(error: unknown): Partial<InnerBoundaryState> {
    const classified = classifyClientError(error);
    return {
      hasError: true,
      errorKind: classified.kind,
      isRetrying: false,
    };
  }

  override componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    logFrontendError(error, {
      boundaryLevel: "component",
      component: this.props.componentName,
      extra: {
        retryCount: this.state.retryCount,
        hasComponentStack: Boolean(errorInfo.componentStack),
      },
    });

    if (this.state.retryCount >= this.props.maxRetries) {
      this.setState({ retryExhausted: true });
    }
  }

  override componentDidUpdate(prevProps: InnerBoundaryProps): void {
    if (
      this.state.hasError &&
      !areResetKeysEqual(prevProps.resetKeys, this.props.resetKeys)
    ) {
      this.setState((prev) => ({
        hasError: false,
        errorKind: "unexpected",
        attemptKey: prev.attemptKey + 1,
        retryCount: 0,
        isRetrying: false,
        retryExhausted: false,
      }));
    }
  }

  override componentWillUnmount(): void {
    this.isUnmounted = true;
    if (this.retryTimer !== null) {
      window.clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private handleRetry = async (): Promise<void> => {
    if (this.state.isRetrying) return;

    const nextRetryCount = this.state.retryCount + 1;
    this.setState({ isRetrying: true });

    try {
      if (this.props.onRetry) {
        await this.props.onRetry();
      }
    } catch (retryErr) {
      logFrontendError(retryErr, {
        boundaryLevel: "async",
        component: this.props.componentName,
        action: "componentRetry",
      });
    }

    if (this.isUnmounted) return;

    // Brief controlled delay prevents rapid synchronous error loops while giving visual loading feedback
    this.retryTimer = window.setTimeout(() => {
      if (this.isUnmounted) return;
      this.setState((prev) => ({
        hasError: false,
        attemptKey: prev.attemptKey + 1,
        retryCount: nextRetryCount,
        isRetrying: false,
        retryExhausted: nextRetryCount > this.props.maxRetries,
      }));
    }, 180);
  };

  private handleReload = (): void => {
    if (typeof window !== "undefined") {
      window.location.reload();
    }
  };

  override render(): React.ReactNode {
    if (!this.state.hasError) {
      return (
        <React.Fragment key={this.state.attemptKey}>
          {this.props.children}
        </React.Fragment>
      );
    }

    const { variant, copy, componentName, className } = this.props;
    const { errorKind, isRetrying, retryExhausted } = this.state;
    const isNetwork = errorKind === "network";
    const isChunk = errorKind === "chunk_load";
    const StatusIcon = isNetwork ? WifiOff : isChunk ? RefreshCw : CloudOff;

    const resolvedDescription = isNetwork
      ? copy.networkError
      : isChunk
        ? copy.chunkLoadDescription
        : copy.description;

    // 1. Inline variant — ultra-compact control fallback (header icons, dropdowns, triggers)
    if (variant === "inline") {
      return (
        <div
          role="status"
          data-component-error={componentName}
          data-error-variant="inline"
          className={cn(
            "inline-flex items-center gap-2 rounded-xl border border-brand/25 bg-surface/90 px-2.5 py-1.5 text-xs text-muted-foreground shadow-2xs",
            className,
          )}
        >
          <StatusIcon className="size-3.5 shrink-0 text-brand" aria-hidden="true" />
          <span className="max-w-[140px] truncate">{copy.title}</span>
          {!retryExhausted ? (
            <button
              type="button"
              disabled={isRetrying}
              onClick={() => void this.handleRetry()}
              aria-label={copy.retryButton}
              className="inline-flex size-6 shrink-0 items-center justify-center rounded-lg border border-brand/30 bg-brand-subtle/80 text-brand-text transition-colors hover:bg-brand-subtle disabled:opacity-60 cursor-pointer"
            >
              <RotateCcw
                className={cn("size-3", isRetrying && "animate-spin")}
                aria-hidden="true"
              />
            </button>
          ) : null}
        </div>
      );
    }

    // 2. Card variant — compact card-sized containment (cards, widgets, panels)
    if (variant === "card") {
      return (
        <div
          role="alert"
          data-component-error={componentName}
          data-error-variant="card"
          className={cn(
            "flex flex-col items-start justify-between gap-3 rounded-2xl border border-brand/22 bg-card/95 p-4 shadow-[var(--shadow-xs)] sm:p-5 dark:border-brand/28",
            className,
          )}
        >
          <div className="flex items-start gap-3">
            <HexIconBadge size="sm" variant="subtle">
              <StatusIcon className="size-4" aria-hidden="true" />
            </HexIconBadge>
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-semibold text-foreground">
                {copy.title}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {retryExhausted ? copy.retryFailedNotice : resolvedDescription}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!retryExhausted && !isChunk ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                isLoading={isRetrying}
                disabled={isRetrying}
                onClick={() => void this.handleRetry()}
                className="min-h-8 text-xs"
              >
                {!isRetrying && (
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                )}
                <span>
                  {isRetrying ? copy.retryingButton : copy.retryButton}
                </span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={this.handleReload}
                className="min-h-8 text-xs"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                <span>{copy.reloadPageButton}</span>
              </Button>
            )}
          </div>
        </div>
      );
    }

    // 3. Section variant — balanced containment for homepage & page sections
    return (
      <div
        role="alert"
        data-component-error={componentName}
        data-error-variant="section"
        className={cn(
          "mx-auto my-4 w-full max-w-4xl rounded-2xl border border-brand/22 bg-surface/75 px-5 py-7 text-center shadow-[var(--shadow-xs)] sm:px-8 sm:py-9 dark:border-brand/28 dark:bg-card/85",
          className,
        )}
      >
        <div className="mx-auto flex max-w-md flex-col items-center space-y-3.5">
          <HexIconBadge size="md" variant="subtle" layered>
            <StatusIcon className="size-5" aria-hidden="true" />
          </HexIconBadge>

          <div className="space-y-1">
            <h3 className="text-sm font-bold text-foreground sm:text-base">
              {copy.title}
            </h3>
            <p className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
              {retryExhausted ? copy.retryFailedNotice : resolvedDescription}
            </p>
          </div>

          <div className="pt-1">
            {!retryExhausted && !isChunk ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                isLoading={isRetrying}
                disabled={isRetrying}
                onClick={() => void this.handleRetry()}
                className="min-h-9"
              >
                {!isRetrying && (
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                )}
                <span>
                  {isRetrying ? copy.retryingButton : copy.retryButton}
                </span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={this.handleReload}
                className="min-h-9"
              >
                <RefreshCw className="size-3.5" aria-hidden="true" />
                <span>{copy.reloadPageButton}</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }
}

/**
 * Isolated React Error Boundary for independent UI widgets, cards, and sections.
 * Keeps the rest of the page responsive when a single component throws during render.
 */
export function ComponentErrorBoundary({
  children,
  componentName,
  variant = "card",
  title,
  description,
  onRetry,
  resetKeys,
  maxRetries = 2,
  className,
}: ComponentErrorBoundaryProps) {
  const tErrors = useTranslations("Errors");
  const rawLocale = useLocale();
  const locale: Locale = rawLocale === "en" ? "en" : "ar";

  const defaultTitle =
    variant === "inline"
      ? tErrors("inlineLoadTitle")
      : variant === "section"
        ? tErrors("sectionLoadTitle")
        : tErrors("componentLoadTitle");

  const defaultDescription =
    variant === "section"
      ? tErrors("sectionLoadDescription")
      : tErrors("componentLoadDescription");

  const copy = React.useMemo(
    () => ({
      title: title ?? defaultTitle,
      description: description ?? defaultDescription,
      networkError: tErrors("networkError"),
      chunkLoadDescription: tErrors("chunkLoadDescription"),
      retryButton: tErrors("retryButton"),
      retryingButton: tErrors("retryingButton"),
      retryFailedNotice: tErrors("retryFailedNotice"),
      reloadPageButton: tErrors("reloadPageButton"),
    }),
    [title, description, defaultTitle, defaultDescription, tErrors],
  );

  return (
    <ComponentErrorBoundaryCore
      componentName={componentName}
      variant={variant}
      locale={locale}
      copy={copy}
      onRetry={onRetry}
      resetKeys={resetKeys}
      maxRetries={maxRetries}
      className={className}
    >
      {children}
    </ComponentErrorBoundaryCore>
  );
}

/**
 * Convenience section-level Error Boundary for Server-Component sections
 * (e.g. homepage bands, search results, portfolio/reviews panels) that calls
 * `router.refresh()` when the user clicks Retry so server data is re-fetched
 * in addition to remounting the failed subtree.
 */
export function RefreshableSectionBoundary({
  children,
  componentName,
  sectionKey,
  variant = "section",
  className,
}: {
  children: React.ReactNode;
  componentName: string;
  /** Key under `Errors.sections.*` for a tailored section title. */
  sectionKey?:
    | "homeShowcase"
    | "homeCategories"
    | "homeProviders"
    | "homeHowItWorks"
    | "homeDynamic"
    | "servicesList"
    | "providersList"
    | "searchResults"
    | "categoriesNav"
    | "portfolio"
    | "reviews"
    | "dashboard"
    | "notifications"
    | "paymentPanel"
    | "requestTimeline";
  variant?: ComponentErrorVariant;
  className?: string;
}) {
  const tErrors = useTranslations("Errors");
  const router = useRouter();

  const handleRetry = React.useCallback(() => {
    React.startTransition(() => {
      try {
        router.refresh();
      } catch {
        // Fallback to local boundary remount
      }
    });
  }, [router]);

  return (
    <ComponentErrorBoundary
      componentName={componentName}
      variant={variant}
      title={sectionKey ? tErrors(`sections.${sectionKey}`) : undefined}
      onRetry={handleRetry}
      className={className}
    >
      {children}
    </ComponentErrorBoundary>
  );
}
