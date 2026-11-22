"use client";

import * as React from "react";

import {
  createCinematicSequence,
  createPinnedStorySequence,
  createScrollLinkedTransform,
  createScrollReveal,
  GSAP_DURATION,
  GSAP_EASE,
  GSAP_ISOLATION_ATTR,
  GSAP_SCROLL_DEFAULTS,
  useMasarakGsap,
  type CinematicSequenceConfig,
  type PinnedStoryConfig,
  type ScrollLinkedTransformConfig,
  type ScrollRevealConfig,
} from "@/lib/gsap";
import { cn } from "@/lib/utils";

/**
 * ============================================================================
 * REUSABLE GSAP + SCROLLTRIGGER CHOREOGRAPHY COMPONENTS (T-032)
 * ============================================================================
 * Strictly isolated from Motion for React (`data-motion-engine="gsap"`).
 * Do NOT wrap these directly on the same DOM node as `<FadeIn>`, `<HoverLift>`,
 * or other `motion.*` primitives to prevent conflicting inline transform/opacity.
 */

export interface ScrollRevealProps
  extends React.HTMLAttributes<HTMLDivElement>,
    Omit<ScrollRevealConfig, "trigger"> {}

/**
 * 1. Scroll-Triggered Reveal (`<ScrollReveal>`)
 * Reveals a block once when scrolled into view using GPU-composited transform
 * and opacity. Automatically bypassed under `prefers-reduced-motion: reduce`.
 */
export function ScrollReveal({
  children,
  y = 20,
  x = 0,
  scale = 1,
  duration = GSAP_DURATION.cinematic,
  delay = 0,
  ease = GSAP_EASE.cinematic,
  start = GSAP_SCROLL_DEFAULTS.revealStart,
  once = true,
  className,
  ...props
}: ScrollRevealProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);

  useMasarakGsap(
    ({ scopeElement }) => {
      createScrollReveal(scopeElement, {
        trigger: scopeElement,
        y,
        x,
        scale,
        duration,
        delay,
        ease,
        start,
        once,
      });
    },
    {
      scope: containerRef,
      dependencies: [y, x, scale, duration, delay, ease, start, once],
    },
  );

  return (
    <div
      ref={containerRef}
      {...GSAP_ISOLATION_ATTR}
      className={cn("motion-reduce-visible", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export interface ScrollTransformProps
  extends React.HTMLAttributes<HTMLDivElement>,
    Omit<ScrollLinkedTransformConfig, "trigger"> {}

const DEFAULT_SCROLL_FROM: gsap.TweenVars = { y: 20 };
const DEFAULT_SCROLL_TO: gsap.TweenVars = { y: -20 };

/**
 * 2. Scroll-Linked Transformation (`<ScrollTransform>`)
 * Scrubs subtle GPU-composited transforms (`y`, `scale`, `opacity`) smoothly
 * along scroll progress without hijacking touch or native momentum scrolling.
 */
export function ScrollTransform({
  children,
  from = DEFAULT_SCROLL_FROM,
  to = DEFAULT_SCROLL_TO,
  start = GSAP_SCROLL_DEFAULTS.scrubStart,
  end = GSAP_SCROLL_DEFAULTS.scrubEnd,
  scrub = 0.6,
  className,
  ...props
}: ScrollTransformProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);
  const targetRef = React.useRef<HTMLDivElement>(null);
  const fromKey = JSON.stringify(from);
  const toKey = JSON.stringify(to);

  useMasarakGsap(
    ({ scopeElement }) => {
      if (!targetRef.current) return;
      createScrollLinkedTransform(targetRef.current, {
        trigger: scopeElement,
        from,
        to,
        start,
        end,
        scrub,
      });
    },
    {
      scope: containerRef,
      dependencies: [fromKey, toKey, start, end, scrub],
    },
  );

  return (
    <div ref={containerRef} {...GSAP_ISOLATION_ATTR} className={className} {...props}>
      <div ref={targetRef} className="motion-reduce-visible">
        {children}
      </div>
    </div>
  );
}

export interface CinematicSequenceProps
  extends React.HTMLAttributes<HTMLDivElement>,
    Omit<CinematicSequenceConfig, "trigger"> {}

/**
 * 3. Sequential Cinematic Transitions (`<CinematicSequence>`)
 * Orchestrates a multi-step timeline over descendant elements tagged with
 * `data-gsap-step` (or a custom `stepSelector`) when scrolled into view.
 */
export function CinematicSequence({
  children,
  stepSelector = "[data-gsap-step]",
  y = 22,
  stagger = 0.1,
  duration = GSAP_DURATION.cinematic,
  ease = GSAP_EASE.cinematic,
  start = GSAP_SCROLL_DEFAULTS.sequenceStart,
  once = true,
  className,
  ...props
}: CinematicSequenceProps) {
  const containerRef = React.useRef<HTMLDivElement>(null);

  useMasarakGsap(
    ({ scopeElement }) => {
      createCinematicSequence(scopeElement, {
        trigger: scopeElement,
        stepSelector,
        y,
        stagger,
        duration,
        ease,
        start,
        once,
      });
    },
    {
      scope: containerRef,
      dependencies: [stepSelector, y, stagger, duration, ease, start, once],
    },
  );

  return (
    <div
      ref={containerRef}
      {...GSAP_ISOLATION_ATTR}
      className={cn("motion-reduce-visible", className)}
      {...props}
    >
      {children}
    </div>
  );
}

export interface PinnedStorySectionProps
  extends React.HTMLAttributes<HTMLElement>,
    Omit<PinnedStoryConfig, "trigger"> {
  stepSelector?: string;
}

/**
 * 4. Pinned Storytelling Section (`<PinnedStorySection>`)
 * Use sparingly and only when narrative progression genuinely benefits from pinning.
 *
 * Touch & Accessibility Guarantees:
 * - Only activates pinning on desktop fine-pointer devices (`>=1024px`, `pointer: fine`)
 *   when `prefers-reduced-motion: no-preference`.
 * - Automatically degrades to normal, unpinned vertical scrolling on mobile, tablets,
 *   touch devices, and reduced-motion environments.
 * - Restrained default scroll travel (`+=65%`) avoids fatiguing long scroll locks.
 */
export function PinnedStorySection({
  children,
  end = "+=65%",
  scrub = 0.6,
  anticipatePin = 1,
  stepSelector = "[data-gsap-story-step]",
  onBuildTimeline,
  className,
  ...props
}: PinnedStorySectionProps) {
  const sectionRef = React.useRef<HTMLElement>(null);
  const onBuildTimelineRef = React.useRef(onBuildTimeline);
  onBuildTimelineRef.current = onBuildTimeline;

  useMasarakGsap(
    ({ scopeElement }) => {
      createPinnedStorySequence({
        trigger: scopeElement,
        end,
        scrub,
        anticipatePin,
        onBuildTimeline: (timeline) => {
          if (onBuildTimelineRef.current) {
            onBuildTimelineRef.current(timeline);
            return;
          }

          const steps = scopeElement.querySelectorAll(stepSelector);
          if (steps.length > 0) {
            timeline.fromTo(
              steps,
              { opacity: 0.25, y: 16 },
              {
                opacity: 1,
                y: 0,
                stagger: 0.25,
                clearProps: "transform,opacity",
              },
            );
          }
        },
      });
    },
    {
      scope: sectionRef,
      desktopOnly: true,
      dependencies: [end, scrub, anticipatePin, stepSelector],
    },
  );

  return (
    <section
      ref={sectionRef}
      {...GSAP_ISOLATION_ATTR}
      className={cn("relative motion-reduce-visible", className)}
      {...props}
    >
      {children}
    </section>
  );
}
