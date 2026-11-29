"use client";

import * as React from "react";

import { safeMatchMedia, subscribeMediaQuery } from "@/lib/browser/media-query";

/**
 * Lightweight native `prefers-reduced-motion: reduce` hook without importing
 * the `motion/react` runtime. Safe during SSR and legacy WebViews.
 */
export function usePrefersReducedMotion(): boolean {
  const [prefersReduced, setPrefersReduced] = React.useState(false);

  React.useEffect(() => {
    const mq = safeMatchMedia("(prefers-reduced-motion: reduce)");
    if (!mq) {
      return;
    }

    setPrefersReduced(mq.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReduced(event.matches);
    };

    return subscribeMediaQuery(mq, handleChange);
  }, []);

  return prefersReduced;
}
