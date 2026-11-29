"use client";

import * as React from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";

import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import {
  NAV_PROGRESS_EVENT,
  type NavigationProgressEventDetail,
} from "@/lib/navigation-progress";
import { cn } from "@/lib/utils";

const PILL_DELAY_MS = 260;
const SLOW_NETWORK_THRESHOLD_MS = 3500;
const SAFETY_TIMEOUT_MS = 14000;

function isNavigableInternalAnchor(
  anchor: HTMLAnchorElement,
  event: MouseEvent,
): boolean {
  if (event.defaultPrevented || event.button !== 0) {
    return false;
  }
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
    return false;
  }
  if (
    anchor.target &&
    anchor.target !== "" &&
    anchor.target.toLowerCase() !== "_self"
  ) {
    return false;
  }
  if (anchor.hasAttribute("download")) {
    return false;
  }
  if (anchor.dataset.noProgress === "true") {
    return false;
  }

  const rawHref = anchor.getAttribute("href");
  if (
    !rawHref ||
    rawHref.startsWith("#") ||
    rawHref.startsWith("mailto:") ||
    rawHref.startsWith("tel:") ||
    rawHref.startsWith("javascript:")
  ) {
    return false;
  }

  try {
    const targetUrl = new URL(anchor.href, window.location.href);
    if (targetUrl.origin !== window.location.origin) {
      return false;
    }
    const isSameDocument =
      targetUrl.pathname === window.location.pathname &&
      targetUrl.search === window.location.search;
    if (isSameDocument) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function NavigationProgressInner() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const searchKey = searchParams?.toString() ?? "";
  const routeKey = `${pathname}?${searchKey}`;

  const tCommon = useTranslations("Common");
  const prefersReducedMotion = usePrefersReducedMotion();

  const [isVisible, setIsVisible] = React.useState(false);
  const [isFadingOut, setIsFadingOut] = React.useState(false);
  const [showPill, setShowPill] = React.useState(false);
  const [isSlow, setIsSlow] = React.useState(false);
  const [customLabel, setCustomLabel] = React.useState<string | null>(null);

  const isActiveRef = React.useRef(false);
  const progressRef = React.useRef(0);
  const railRef = React.useRef<HTMLDivElement | null>(null);
  const barRef = React.useRef<HTMLDivElement | null>(null);
  const prevRouteKeyRef = React.useRef(routeKey);
  const trickleTimerRef = React.useRef<number | null>(null);
  const pillTimerRef = React.useRef<number | null>(null);
  const slowTimerRef = React.useRef<number | null>(null);
  const safetyTimerRef = React.useRef<number | null>(null);
  const hideTimerRef = React.useRef<number | null>(null);

  const applyProgressToDom = React.useCallback((nextProgress: number) => {
    progressRef.current = nextProgress;
    if (barRef.current) {
      barRef.current.style.transform = `scaleX(${nextProgress})`;
    }
    if (railRef.current) {
      railRef.current.setAttribute(
        "aria-valuenow",
        String(Math.round(nextProgress * 100)),
      );
    }
  }, []);

  const clearAllTimers = React.useCallback(() => {
    if (trickleTimerRef.current !== null) {
      window.clearInterval(trickleTimerRef.current);
      trickleTimerRef.current = null;
    }
    if (pillTimerRef.current !== null) {
      window.clearTimeout(pillTimerRef.current);
      pillTimerRef.current = null;
    }
    if (slowTimerRef.current !== null) {
      window.clearTimeout(slowTimerRef.current);
      slowTimerRef.current = null;
    }
    if (safetyTimerRef.current !== null) {
      window.clearTimeout(safetyTimerRef.current);
      safetyTimerRef.current = null;
    }
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const finish = React.useCallback(() => {
    clearAllTimers();
    if (!isActiveRef.current) {
      return;
    }
    isActiveRef.current = false;
    applyProgressToDom(1);
    setShowPill(false);
    setIsSlow(false);
    setIsFadingOut(true);

    hideTimerRef.current = window.setTimeout(
      () => {
        setIsVisible(false);
        setIsFadingOut(false);
        applyProgressToDom(0);
        setCustomLabel(null);
      },
      prefersReducedMotion ? 60 : 220,
    );
  }, [applyProgressToDom, clearAllTimers, prefersReducedMotion]);

  const start = React.useCallback(
    (label?: string) => {
      clearAllTimers();
      isActiveRef.current = true;
      setIsFadingOut(false);
      setIsVisible(true);
      setIsSlow(false);

      const initialProgress =
        progressRef.current > 0.18 && progressRef.current < 0.85
          ? progressRef.current
          : 0.18;
      progressRef.current = initialProgress;
      window.requestAnimationFrame(() => {
        applyProgressToDom(progressRef.current);
      });

      if (label) {
        setCustomLabel(label);
        setShowPill(true);
      } else {
        setCustomLabel(null);
        pillTimerRef.current = window.setTimeout(() => {
          if (isActiveRef.current) {
            setShowPill(true);
          }
        }, PILL_DELAY_MS);
      }

      // Update bar transform directly on the DOM ref (zero React re-renders during trickle)
      trickleTimerRef.current = window.setInterval(() => {
        const current = progressRef.current;
        if (current >= 0.88) return;
        const step = current < 0.45 ? 0.09 : current < 0.7 ? 0.045 : 0.015;
        applyProgressToDom(Math.min(0.88, current + step));
      }, 260);

      slowTimerRef.current = window.setTimeout(() => {
        if (isActiveRef.current) {
          setIsSlow(true);
        }
      }, SLOW_NETWORK_THRESHOLD_MS);

      safetyTimerRef.current = window.setTimeout(() => {
        finish();
      }, SAFETY_TIMEOUT_MS);
    },
    [applyProgressToDom, clearAllTimers, finish],
  );

  // Complete progress whenever the destination route commits
  React.useEffect(() => {
    if (prevRouteKeyRef.current !== routeKey) {
      prevRouteKeyRef.current = routeKey;
      finish();
    }
  }, [routeKey, finish]);

  // Listen for imperative start/stop events and internal <a> link clicks
  React.useEffect(() => {
    const handleCustomEvent = (event: Event) => {
      const detail = (event as CustomEvent<NavigationProgressEventDetail>)
        .detail;
      if (!detail) return;
      if (detail.type === "start") {
        start(detail.label);
      } else if (detail.type === "stop") {
        finish();
      }
    };

    const handleDocumentClick = (event: MouseEvent) => {
      const target = event.target as Element | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      if (isNavigableInternalAnchor(anchor, event)) {
        start();
      }
    };

    const handlePopState = () => {
      start();
    };

    window.addEventListener(NAV_PROGRESS_EVENT, handleCustomEvent);
    document.addEventListener("click", handleDocumentClick, { capture: true });
    window.addEventListener("popstate", handlePopState);

    return () => {
      window.removeEventListener(NAV_PROGRESS_EVENT, handleCustomEvent);
      document.removeEventListener("click", handleDocumentClick, {
        capture: true,
      });
      window.removeEventListener("popstate", handlePopState);
      clearAllTimers();
    };
  }, [start, finish, clearAllTimers]);

  const activePillText = isSlow
    ? tCommon("loadingExperience.slowNetworkHint")
    : customLabel || tCommon("loadingExperience.navigating");

  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className="pointer-events-none fixed inset-x-0 top-0 z-[100]"
    >
      {/* Top 3px GPU-composited Petrol Progress Rail (pure CSS, zero motion/react) */}
      {isVisible && (
        <div
          ref={railRef}
          role="progressbar"
          aria-label={tCommon("loadingExperience.progressAriaLabel")}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progressRef.current * 100)}
          className={cn(
            "relative h-[3px] w-full overflow-hidden bg-brand/15 transition-opacity duration-150 motion-reduce:transition-none",
            isFadingOut ? "opacity-0" : "opacity-100",
          )}
        >
          <div
            ref={barRef}
            className="h-full w-full origin-left rtl:origin-right bg-gradient-to-r rtl:bg-gradient-to-l from-primary via-brand to-accent shadow-[0_0_10px_color-mix(in_srgb,var(--brand)_65%,transparent)] transition-transform duration-200 ease-out motion-reduce:transition-none"
            style={{ transform: `scaleX(${progressRef.current})` }}
          />
        </div>
      )}

      {/* Non-blocking Floating Status Pill (shown on redirects or navigations > 260ms) */}
      {isVisible && showPill && (
        <div
          role="status"
          className="mx-auto mt-2.5 flex w-fit max-w-[calc(100vw-2rem)] items-center gap-2.5 rounded-full border border-brand/30 bg-card/95 px-3.5 py-1.5 shadow-lg ring-1 ring-inset ring-brand/10 backdrop-blur-md transition-[opacity,transform] duration-200 motion-reduce:transition-none"
        >
          <span className="relative flex size-2.5 shrink-0 items-center justify-center">
            <span
              aria-hidden="true"
              className="dalilak-pulse-ring absolute inset-0 rounded-full bg-brand/45"
            />
            <span
              aria-hidden="true"
              className="relative size-2 rounded-full bg-brand"
            />
          </span>
          <span className="truncate text-xs font-medium text-foreground">
            {activePillText}
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Global non-blocking route & action progress indicator wrapped in Suspense so
 * static generation across all locale routes remains unaffected.
 */
export function NavigationProgress() {
  return (
    <React.Suspense fallback={null}>
      <NavigationProgressInner />
    </React.Suspense>
  );
}
