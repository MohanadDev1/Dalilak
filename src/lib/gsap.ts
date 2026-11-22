"use client";

import * as React from "react";
import { useGSAP } from "@gsap/react";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

import { MOTION_DURATION } from "@/lib/motion";

/**
 * ============================================================================
 * MASARAK CENTRALIZED GSAP & SCROLLTRIGGER INTEGRATION (T-032)
 * ============================================================================
 * Client-only cinematic scroll choreography layer.
 *
 * Ownership Boundary (Motion vs. GSAP):
 * - Use `src/lib/motion.ts` (Motion for React) for all UI micro-interactions,
 *   buttons, inputs, menus, modals, dropdowns, hover/press, and layout transitions.
 * - Use `src/lib/gsap.ts` (GSAP + ScrollTrigger) ONLY for advanced scroll-driven
 *   sequences: scroll-triggered reveals, justified desktop pinned storytelling,
 *   scroll-linked scrubbed transforms, and sequential cinematic timelines.
 * - NEVER target the same DOM element with both Motion and GSAP. All GSAP-owned
 *   nodes carry `data-motion-engine="gsap"` to enforce clear isolation.
 */

let isGsapRegistered = false;

/**
 * Idempotent client-side registration of GSAP ScrollTrigger and `@gsap/react`.
 * Safe to call repeatedly in React Strict Mode and across client bundles.
 */
export function ensureGsapRegistered(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  if (!isGsapRegistered) {
    gsap.registerPlugin(ScrollTrigger, useGSAP);
    ScrollTrigger.config({
      // Prevent mobile URL bar show/hide from triggering janky scroll recalculations
      ignoreMobileResize: true,
    });
    isGsapRegistered = true;
  }

  return true;
}

// Register immediately on client module evaluation
ensureGsapRegistered();

/* ----------------------------------------------------------------------------
 * 1. TIMING, EASING & MEDIA QUERY STANDARDS (Synchronized with src/lib/motion.ts)
 * -------------------------------------------------------------------------- */

export const GSAP_DURATION = {
  fast: MOTION_DURATION.fast,
  standard: MOTION_DURATION.standard,
  slow: MOTION_DURATION.slow,
  cinematic: MOTION_DURATION.cinematic,
} as const;

export const GSAP_EASE = {
  standard: "power3.out",
  cinematic: "expo.out",
  inOut: "power2.inOut",
  scrub: "none",
} as const;

export const GSAP_MEDIA_QUERIES = {
  /** Only run non-essential motion when OS reduced-motion is NOT enabled */
  motionSafe: "(prefers-reduced-motion: no-preference)",
  /** User explicitly prefers reduced motion */
  reducedMotion: "(prefers-reduced-motion: reduce)",
  /** Pinned storytelling is restricted to desktop fine-pointer devices */
  desktopPinSafe:
    "(min-width: 1024px) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
} as const;

export const GSAP_SCROLL_DEFAULTS = {
  revealStart: "top 86%",
  sequenceStart: "top 82%",
  scrubStart: "top bottom",
  scrubEnd: "bottom top",
} as const;

/**
 * Attribute placed on GSAP-owned elements to enforce isolation from Motion.
 */
export const GSAP_ISOLATION_ATTR = {
  "data-motion-engine": "gsap",
} as const;

/* ----------------------------------------------------------------------------
 * 2. SCOPED REACT HOOK WITH AUTOMATIC REDUCED-MOTION & UNMOUNT CLEANUP
 * -------------------------------------------------------------------------- */

export interface MasarakGsapOptions {
  scope: React.RefObject<HTMLElement | null>;
  dependencies?: readonly unknown[];
  /**
   * When `true` (default), callback runs inside `gsap.matchMedia()` gated by
   * `(prefers-reduced-motion: no-preference)`. All tweens, timelines, and
   * ScrollTrigger instances revert cleanly on unmount or preference change.
   */
  respectReducedMotion?: boolean;
  /**
   * Restrict execution to desktop fine-pointer devices (used for pinned storytelling).
   */
  desktopOnly?: boolean;
}

export type MasarakGsapCallback = (context: {
  gsap: typeof gsap;
  ScrollTrigger: typeof ScrollTrigger;
  scopeElement: HTMLElement;
}) => void;

/**
 * Safe client-side hook wrapping `@gsap/react`'s `useGSAP` with `gsap.matchMedia()`.
 * Guarantees:
 * - Zero SSR side effects.
 * - Full automatic cleanup/revert of every tween, timeline, and ScrollTrigger on unmount.
 * - Automatic OS `prefers-reduced-motion` compliance (clearing inline styles if reduced).
 */
export function useMasarakGsap(
  callback: MasarakGsapCallback,
  {
    scope,
    dependencies = [],
    respectReducedMotion = true,
    desktopOnly = false,
  }: MasarakGsapOptions,
): void {
  useGSAP(
    () => {
      if (!ensureGsapRegistered() || !scope.current) {
        return;
      }

      const scopeElement = scope.current;
      const mm = gsap.matchMedia();

      const query = desktopOnly
        ? GSAP_MEDIA_QUERIES.desktopPinSafe
        : respectReducedMotion
          ? GSAP_MEDIA_QUERIES.motionSafe
          : "all";

      mm.add(query, () => {
        callback({ gsap, ScrollTrigger, scopeElement });
      });

      return () => {
        mm.revert();
      };
    },
    {
      scope,
      dependencies: [...dependencies],
    },
  );
}

/* ----------------------------------------------------------------------------
 * 3. REUSABLE SCROLL CHOREOGRAPHY BUILDERS (4 CORE PATTERNS)
 * -------------------------------------------------------------------------- */

export interface ScrollRevealConfig {
  trigger?: gsap.DOMTarget;
  y?: number;
  x?: number;
  scale?: number;
  duration?: number;
  delay?: number;
  ease?: string;
  start?: string;
  once?: boolean;
}

/**
 * Pattern 1: Scroll-Triggered Reveal
 * Animates GPU-composited `opacity` + `transform` once scrolled into view,
 * using `fastScrollEnd` so touch flings never leave content stuck invisible.
 */
export function createScrollReveal(
  target: gsap.TweenTarget,
  {
    trigger,
    y = 20,
    x = 0,
    scale = 1,
    duration = GSAP_DURATION.cinematic,
    delay = 0,
    ease = GSAP_EASE.cinematic,
    start = GSAP_SCROLL_DEFAULTS.revealStart,
    once = true,
  }: ScrollRevealConfig = {},
): gsap.core.Tween {
  return gsap.fromTo(
    target,
    {
      opacity: 0,
      y,
      x,
      scale,
    },
    {
      opacity: 1,
      y: 0,
      x: 0,
      scale: 1,
      duration,
      delay,
      ease,
      clearProps: "transform,opacity",
      scrollTrigger: {
        trigger: trigger ?? (target as gsap.DOMTarget),
        start,
        once,
        fastScrollEnd: true,
        toggleActions: once ? "play none none none" : "play none none reverse",
      },
    },
  );
}

export interface ScrollLinkedTransformConfig {
  trigger?: gsap.DOMTarget;
  from?: gsap.TweenVars;
  to?: gsap.TweenVars;
  start?: string;
  end?: string;
  scrub?: boolean | number;
}

/**
 * Pattern 2: Scroll-Linked Transformation
 * Ties subtle GPU-composited transforms (e.g. gentle parallax `y` or `scale`)
 * directly to scroll progress without locking or hijacking native scrolling.
 */
export function createScrollLinkedTransform(
  target: gsap.TweenTarget,
  {
    trigger,
    from = { y: 24 },
    to = { y: -24 },
    start = GSAP_SCROLL_DEFAULTS.scrubStart,
    end = GSAP_SCROLL_DEFAULTS.scrubEnd,
    scrub = 0.6,
  }: ScrollLinkedTransformConfig = {},
): gsap.core.Tween {
  return gsap.fromTo(target, from, {
    ...to,
    ease: GSAP_EASE.scrub,
    scrollTrigger: {
      trigger: trigger ?? (target as gsap.DOMTarget),
      start,
      end,
      scrub,
      invalidateOnRefresh: true,
    },
  });
}

export interface CinematicSequenceConfig {
  trigger: gsap.DOMTarget;
  stepSelector?: string;
  y?: number;
  stagger?: number;
  duration?: number;
  ease?: string;
  start?: string;
  once?: boolean;
}

/**
 * Pattern 3: Sequential Cinematic Transitions
 * Coordinates a multi-step timeline across child elements (`[data-gsap-step]`
 * by default) as a section enters view.
 */
export function createCinematicSequence(
  scopeElement: HTMLElement,
  {
    trigger,
    stepSelector = "[data-gsap-step]",
    y = 22,
    stagger = 0.1,
    duration = GSAP_DURATION.cinematic,
    ease = GSAP_EASE.cinematic,
    start = GSAP_SCROLL_DEFAULTS.sequenceStart,
    once = true,
  }: CinematicSequenceConfig,
): gsap.core.Timeline {
  const steps = scopeElement.querySelectorAll(stepSelector);

  const timeline = gsap.timeline({
    defaults: {
      duration,
      ease,
    },
    scrollTrigger: {
      trigger,
      start,
      once,
      fastScrollEnd: true,
      toggleActions: once ? "play none none none" : "play none none reverse",
    },
  });

  if (steps.length > 0) {
    timeline.fromTo(
      steps,
      {
        opacity: 0,
        y,
      },
      {
        opacity: 1,
        y: 0,
        stagger,
        clearProps: "transform,opacity",
      },
    );
  }

  return timeline;
}

export interface PinnedStoryConfig {
  trigger: gsap.DOMTarget;
  /** Keep pin travel distance restrained so scroll never feels trapped */
  end?: string;
  scrub?: boolean | number;
  anticipatePin?: number;
  onBuildTimeline?: (timeline: gsap.core.Timeline) => void;
}

/**
 * Pattern 4: Justified Pinned Storytelling Section (Desktop Fine-Pointer Only)
 * Must be invoked inside `useMasarakGsap(..., { desktopOnly: true })` so touch
 * devices, small viewports (<1024px), and reduced-motion users always retain
 * natural, unpinned vertical scrolling.
 */
export function createPinnedStorySequence({
  trigger,
  end = "+=65%",
  scrub = 0.6,
  anticipatePin = 1,
  onBuildTimeline,
}: PinnedStoryConfig): gsap.core.Timeline {
  const timeline = gsap.timeline({
    defaults: { ease: GSAP_EASE.inOut },
    scrollTrigger: {
      trigger,
      start: "top top",
      end,
      pin: true,
      pinSpacing: true,
      scrub,
      anticipatePin,
      invalidateOnRefresh: true,
    },
  });

  onBuildTimeline?.(timeline);
  return timeline;
}

export { gsap, ScrollTrigger, useGSAP };
