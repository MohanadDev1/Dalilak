"use client";

import * as React from "react";
import {
  CloudOff,
  Home,
  LogIn,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Wifi,
  WifiOff,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Container } from "@/components/layout/container";
import { HexIconBadge } from "@/components/shared/geometric/hex-surface";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/typography";
import { ROUTES } from "@/lib/constants";
import {
  classifyClientError,
  logFrontendError,
} from "@/lib/errors";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import { stopNavigationProgress } from "@/lib/navigation-progress";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

const MAX_SOFT_RETRIES = 2;
const RETRY_WINDOW_MS = 30_000;

interface RetryTrackerEntry {
  count: number;
  lastAttemptAt: number;
}

const routeRetryTracker = new Map<string, RetryTrackerEntry>();

function readRetryCount(key: string): number {
  const entry = routeRetryTracker.get(key);
  if (!entry) return 0;
  if (Date.now() - entry.lastAttemptAt > RETRY_WINDOW_MS) {
    routeRetryTracker.delete(key);
    return 0;
  }
  return entry.count;
}

function recordRetryAttempt(key: string): number {
  const nextCount = readRetryCount(key) + 1;
  routeRetryTracker.set(key, {
    count: nextCount,
    lastAttemptAt: Date.now(),
  });
  return nextCount;
}

export interface RouteErrorBoundaryProps {
  /** Thrown route error provided by Next.js App Router `error.tsx`. */
  error?: Error & { digest?: string };
  /** Next.js App Router segment reset callback. */
  reset: () => void;
  /** Logical route segment name for safe developer diagnostics. */
  routeContext?: string;
  /** Optional contextual page title overriding the default localized title. */
  title?: string;
  /** Optional contextual page description overriding the default localized copy. */
  description?: string;
  /** Primary secondary navigation target (defaults to Dalilak homepage). */
  fallbackHref?: string;
  /** Label for the optional contextual navigation target. */
  fallbackLabel?: string;
  /** Whether to wrap the card inside `<Container as="div">`. */
  contained?: boolean;
  className?: string;
}

/**
 * Branded, Mobile-First Dalilak Route-Level Error & Recovery UI.
 *
 * Design & Engineering Guarantees:
 * - Strictly relies on `BASE_CLIENT_NAMESPACES` (`Errors`, `Common`, `Navigation`)
 *   so it can NEVER fail with `MISSING_MESSAGE` inside nested route segments.
 * - Never exposes technical messages, stack traces, or Next.js error strings.
 * - Logs sanitized diagnostic metadata once per error instance for developers.
 * - Performs genuine soft recovery (`router.refresh()` + `reset()`) with
 *   loading/disabled state and anti-loop retry capping before offering a full reload.
 * - Uses `<Container as="div">` so it never creates a nested `<main>` landmark.
 */
export function RouteErrorBoundary({
  error,
  reset,
  routeContext = "route",
  title,
  description,
  fallbackHref,
  fallbackLabel,
  contained = true,
  className,
}: RouteErrorBoundaryProps) {
  const tErrors = useTranslations("Errors");
  const router = useRouter();
  const pathname = usePathname();
  const rawLocale = useLocale();
  const locale: Locale = rawLocale === "en" ? "en" : "ar";

  const classified = React.useMemo(
    () => classifyClientError(error),
    [error],
  );

  const retrySignature = React.useMemo(
    () => `${pathname}|${routeContext}|${classified.kind}`,
    [pathname, routeContext, classified.kind],
  );

  const [isRetrying, setIsRetrying] = React.useState(false);
  const [retryCount, setRetryCount] = React.useState(() =>
    readRetryCount(retrySignature),
  );
  const [isOffline, setIsOffline] = React.useState(false);
  const [connectionRestored, setConnectionRestored] = React.useState(false);

  const hasLoggedRef = React.useRef<unknown>(null);
  const retryTimerRef = React.useRef<number | null>(null);

  // Stop any dangling navigation progress bar & log sanitized diagnostics once
  React.useEffect(() => {
    stopNavigationProgress();

    if (error && hasLoggedRef.current !== error) {
      hasLoggedRef.current = error;
      logFrontendError(error, {
        boundaryLevel: "route",
        component: routeContext,
        route: pathname,
      });
    }
  }, [error, routeContext, pathname]);

  // Live connectivity feedback for network-induced route errors
  React.useEffect(() => {
    if (typeof window === "undefined") return;

    const initialOffline =
      typeof navigator !== "undefined" && navigator.onLine === false;
    setIsOffline(initialOffline);

    const handleOffline = () => {
      setIsOffline(true);
      setConnectionRestored(false);
    };

    const handleOnline = () => {
      setIsOffline(false);
      setConnectionRestored(true);
    };

    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, []);

  React.useEffect(() => {
    return () => {
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
    };
  }, []);

  const hasExhaustedSoftRetries = retryCount >= MAX_SOFT_RETRIES;
  const shouldRecommendReload =
    hasExhaustedSoftRetries || classified.requiresReload;

  const isNetworkFailure = classified.kind === "network" || isOffline;

  const resolvedTitle = React.useMemo(() => {
    if (title) return title;
    if (classified.kind === "chunk_load") {
      return tErrors("chunkLoadTitle");
    }
    return tErrors("pageLoadTitle");
  }, [title, classified.kind, tErrors]);

  const resolvedDescription = React.useMemo(() => {
    if (isNetworkFailure) {
      return tErrors("networkError");
    }
    if (description) return description;
    switch (classified.kind) {
      case "timeout":
        return tErrors("timeoutError");
      case "session_expired":
        return tErrors("sessionExpiredError");
      case "forbidden":
        return tErrors("forbiddenError");
      case "not_found":
        return tErrors("notFoundError");
      case "chunk_load":
        return tErrors("chunkLoadDescription");
      case "server":
        return tErrors("serverError");
      default:
        return tErrors("pageLoadDescription");
    }
  }, [isNetworkFailure, description, classified.kind, tErrors]);

  const StatusIcon = React.useMemo(() => {
    if (isNetworkFailure) return WifiOff;
    if (classified.kind === "session_expired" || classified.kind === "forbidden") {
      return ShieldAlert;
    }
    if (classified.kind === "chunk_load") return RefreshCw;
    return CloudOff;
  }, [isNetworkFailure, classified.kind]);

  const handleSoftRetry = () => {
    if (isRetrying) return;
    setIsRetrying(true);
    setConnectionRestored(false);

    const nextCount = recordRetryAttempt(retrySignature);
    setRetryCount(nextCount);

    // Refresh Server Components data AND re-render the client segment together
    retryTimerRef.current = window.setTimeout(() => {
      React.startTransition(() => {
        try {
          router.refresh();
        } catch {
          // Proceed directly to local boundary reset if router refresh fails
        }
        reset();
      });
      // Release busy state if the boundary remains mounted after an immediate re-throw
      retryTimerRef.current = window.setTimeout(() => {
        setIsRetrying(false);
      }, 650);
    }, 180);
  };

  const handleFullReload = () => {
    if (typeof window === "undefined") return;
    setIsRetrying(true);
    routeRetryTracker.delete(retrySignature);
    window.location.reload();
  };

  const showContextualLink =
    Boolean(fallbackHref) && fallbackHref !== ROUTES.home;

  const panel = (
    <div
      role="alert"
      aria-live="assertive"
      data-error-boundary="route"
      data-error-kind={classified.kind}
      data-locale={locale}
      className={cn(
        "relative mx-auto w-full max-w-lg overflow-hidden rounded-2xl border border-brand/25 bg-card/98 p-6 text-center shadow-[var(--shadow-md)] sm:p-8 dark:border-brand/30 dark:bg-card/95",
        className,
      )}
    >
      {/* Subtle top Dalilak Petrol specular hairline */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-brand/50 to-transparent"
      />

      <div className="relative z-10 flex flex-col items-center space-y-5">
        <HexIconBadge size="xl" variant="subtle" layered>
          <StatusIcon className="size-6 sm:size-7" aria-hidden="true" />
        </HexIconBadge>

        <div className="space-y-2">
          <Heading
            variant="subsection"
            as="h1"
            className="text-lg font-bold text-foreground sm:text-xl"
          >
            {resolvedTitle}
          </Heading>
          <Text
            variant="muted"
            className="mx-auto max-w-md text-sm leading-relaxed"
          >
            {resolvedDescription}
          </Text>
        </div>

        {/* Live connectivity / repeated-retry guidance */}
        {connectionRestored ? (
          <div className="inline-flex items-center gap-2 rounded-xl border border-brand/30 bg-brand-subtle/75 px-3.5 py-2 text-xs font-medium text-brand-text">
            <Wifi className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{tErrors("onlineRestoredNotice")}</span>
          </div>
        ) : hasExhaustedSoftRetries ? (
          <p className="max-w-md rounded-xl border border-border/80 bg-surface/80 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
            {tErrors("retryFailedNotice")}
          </p>
        ) : null}

        {/* Touch-friendly Mobile-First Action Buttons */}
        <div className="flex w-full flex-col items-stretch justify-center gap-2.5 pt-1 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
          {classified.requiresReauth ? (
            <Button asChild size="default" className="min-h-10 sm:min-w-[148px]">
              <Link href={ROUTES.auth.login}>
                <LogIn className="size-4" aria-hidden="true" />
                <span>{tErrors("signInAgainButton")}</span>
              </Link>
            </Button>
          ) : shouldRecommendReload ? (
            <Button
              type="button"
              size="default"
              isLoading={isRetrying}
              disabled={isRetrying}
              onClick={handleFullReload}
              className="min-h-10 sm:min-w-[148px]"
            >
              {!isRetrying && (
                <RefreshCw className="size-4" aria-hidden="true" />
              )}
              <span>
                {isRetrying
                  ? tErrors("retryingButton")
                  : tErrors("reloadPageButton")}
              </span>
            </Button>
          ) : (
            <Button
              type="button"
              size="default"
              isLoading={isRetrying}
              disabled={isRetrying}
              onClick={handleSoftRetry}
              className="min-h-10 sm:min-w-[148px]"
            >
              {!isRetrying && (
                <RotateCcw className="size-4" aria-hidden="true" />
              )}
              <span>
                {isRetrying
                  ? tErrors("retryingButton")
                  : tErrors("retryButton")}
              </span>
            </Button>
          )}

          {showContextualLink && fallbackHref ? (
            <Button
              asChild
              variant="outline"
              size="default"
              className="min-h-10"
            >
              <Link href={fallbackHref}>
                <span>{fallbackLabel ?? tErrors("backToHomeButton")}</span>
              </Link>
            </Button>
          ) : null}

          <Button
            asChild
            variant={showContextualLink ? "ghost" : "outline"}
            size="default"
            className="min-h-10 sm:min-w-[148px]"
          >
            <Link href={ROUTES.home}>
              <Home className="size-4" aria-hidden="true" />
              <span>{tErrors("backToHomeButton")}</span>
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );

  if (!contained) {
    return <div className="px-4 py-10 sm:py-14">{panel}</div>;
  }

  return (
    <Container as="div" className="py-10 sm:py-16 lg:py-20">
      {panel}
    </Container>
  );
}
