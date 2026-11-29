"use client";

import * as React from "react";

import {
  classifyClientError,
  initClientErrorMonitoring,
  logFrontendError,
} from "@/lib/errors";
import { stopNavigationProgress } from "@/lib/navigation-progress";

/**
 * Lightweight root client runtime observer mounted once in `LocaleLayout`.
 *
 * Responsibilities:
 * - Observes uncaught runtime errors and unhandled promise rejections that occur
 *   outside React Error Boundaries (e.g. timers, event handlers, chunk loads) and
 *   records privacy-safe structured diagnostic logs for developers.
 * - Releases any active top navigation progress bar on unhandled async failures
 *   so users are never left in a perpetual loading indicator.
 *
 * IMPORTANT:
 * - Never calls `event.preventDefault()` to hide or mask bugs — real errors
 *   continue to be handled at their proper boundaries and remain visible in dev tools.
 */
export function ClientErrorObserver() {
  React.useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    initClientErrorMonitoring();

    const handleWindowError = (event: ErrorEvent) => {
      // Ignore benign ResizeObserver browser loop notifications
      if (
        typeof event.message === "string" &&
        event.message.includes("ResizeObserver loop")
      ) {
        return;
      }

      const candidate =
        event.error ?? new Error(event.message || "Unhandled window error");

      logFrontendError(candidate, {
        boundaryLevel: "window",
        component: "window.error",
        extra: {
          lineno: event.lineno || undefined,
          colno: event.colno || undefined,
        },
      });

      const classified = classifyClientError(candidate);
      if (classified.kind === "chunk_load" || classified.kind === "network") {
        stopNavigationProgress();
      }
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;

      // Ignore intentional AbortController cancellations
      if (reason instanceof DOMException && reason.name === "AbortError") {
        return;
      }

      logFrontendError(reason, {
        boundaryLevel: "window",
        component: "window.unhandledrejection",
      });

      stopNavigationProgress();
    };

    window.addEventListener("error", handleWindowError);
    window.addEventListener("unhandledrejection", handleUnhandledRejection);

    return () => {
      window.removeEventListener("error", handleWindowError);
      window.removeEventListener(
        "unhandledrejection",
        handleUnhandledRejection,
      );
    };
  }, []);

  return null;
}
