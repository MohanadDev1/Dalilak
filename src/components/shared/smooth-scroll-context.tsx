"use client";

import * as React from "react";
import type Lenis from "lenis";

export interface SmoothScrollContextValue {
  /** Active Lenis instance, or `null` when native scrolling is active (non-home routes, touch-only, or reduced motion). */
  lenis: Lenis | null;
  /** Whether Lenis smooth wheel interpolation is currently active. */
  isEnabled: boolean;
  /** Accessible scroll helper honoring Lenis when active and native scroll otherwise. */
  scrollTo: (
    target: number | string | HTMLElement,
    options?: { offset?: number; immediate?: boolean },
  ) => void;
}

export const SmoothScrollContext =
  React.createContext<SmoothScrollContextValue>({
    lenis: null,
    isEnabled: false,
    scrollTo: () => {},
  });

/**
 * Lightweight context hook with zero runtime dependency on `lenis` or `gsap`.
 * Safe to call on routes where `SmoothScrollProvider` is not mounted.
 */
export function useSmoothScroll(): SmoothScrollContextValue {
  return React.useContext(SmoothScrollContext);
}
