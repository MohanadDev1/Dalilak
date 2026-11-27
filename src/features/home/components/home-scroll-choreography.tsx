"use client";

import * as React from "react";

import {
  ensureGsapRegistered,
  gsap,
  GSAP_DURATION,
  GSAP_EASE,
  GSAP_ISOLATION_ATTR,
  useGSAP,
} from "@/lib/gsap";
import { cn } from "@/lib/utils";

/**
 * ============================================================================
 * HOMEPAGE CINEMATIC SCROLL CHOREOGRAPHY (T-036)
 * ============================================================================
 * Powered strictly by GSAP + ScrollTrigger (T-032).
 *
 * Engine Isolation Guarantee:
 * - Every container carries `data-motion-engine="gsap"`.
 * - GSAP animates ONLY structural wrappers (`[data-gsap-header]`,
 *   `[data-gsap-card]`, `[data-gsap-step]`, `[data-gsap-divider]`,
 *   `[data-gsap-parallax]`, `[data-gsap-progress-line]`, `[data-gsap-cta-*]`).
 * - Ordinary interactive UI transitions (such as `<HoverLift>` on inner
 *   `CategoryCard`, `ProviderCard`, and workflow cards) remain 100% owned by
 *   Motion for React on descendant nodes — NEVER on the same DOM element.
 * - `gsap.matchMedia()` ensures:
 *   1. Zero animations or hidden states under `prefers-reduced-motion: reduce`.
 *   2. Desktop fine-pointer gets subtle scrubbed parallax & workflow rail scrub.
 *   3. Mobile/touch gets fast, compact vertical reveals with zero scroll lag.
 *   4. Complete automatic cleanup (`mm.revert()`) on unmount or resize.
 */

const RESPONSIVE_MEDIA_CONDITIONS = {
  isDesktop:
    "(min-width: 1024px) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
  isCompact:
    "(max-width: 1023px) and (prefers-reduced-motion: no-preference), (pointer: coarse) and (prefers-reduced-motion: no-preference)",
} as const;

export interface HomeSectionStageProps
  extends React.HTMLAttributes<HTMLElement> {
  isRtl: boolean;
  /** Subtle parallax drift polarity so consecutive sections alternate smoothly. */
  parallaxDirection?: "up" | "down";
}

/**
 * Scroll choreography wrapper for homepage discovery sections
 * (`CategorySection` and `FeaturedProviders`).
 *
 * Targets inside children:
 * - `[data-gsap-divider]`: top emerald luminous hairline trace.
 * - `[data-gsap-header]`: RTL/LTR direction-aware section heading block.
 * - `[data-gsap-card]`: staggered card grid or empty-state wrapper.
 * - `[data-gsap-parallax]`: desktop-only scrubbed ambient emerald light orb.
 */
export function HomeSectionStage({
  children,
  isRtl,
  parallaxDirection = "up",
  className,
  ...props
}: HomeSectionStageProps) {
  const sectionRef = React.useRef<HTMLElement>(null);

  useGSAP(
    () => {
      if (!ensureGsapRegistered() || !sectionRef.current) {
        return;
      }

      const scopeEl = sectionRef.current;
      const mm = gsap.matchMedia();

      mm.add(RESPONSIVE_MEDIA_CONDITIONS, (context) => {
        const isDesktop = Boolean(context.conditions?.isDesktop);
        const isCompact = Boolean(context.conditions?.isCompact);
        if (!isDesktop && !isCompact) {
          return;
        }

        const directionSign = isRtl ? 1 : -1;
        const headerOffsetX = isDesktop ? directionSign * 18 : 0;
        const cardOffsetY = isDesktop ? 22 : 12;
        const revealDuration = isDesktop
          ? GSAP_DURATION.cinematic * 0.9
          : GSAP_DURATION.slow;

        // 1. Hairline emerald transition divider trace
        const divider = scopeEl.querySelector("[data-gsap-divider]");
        if (divider) {
          gsap.fromTo(
            divider,
            { scaleX: 0.35, opacity: 0.65 },
            {
              scaleX: 1,
              opacity: 1,
              duration: GSAP_DURATION.cinematic,
              ease: GSAP_EASE.cinematic,
              clearProps: "transform,opacity",
              scrollTrigger: {
                trigger: scopeEl,
                start: "top 95%",
                once: true,
                fastScrollEnd: true,
              },
            },
          );
        }

        // 2. Direction-aware section header reveal (never traps content at opacity 0)
        const header = scopeEl.querySelector("[data-gsap-header]");
        if (header) {
          gsap.fromTo(
            header,
            { opacity: 0.92, x: headerOffsetX, y: isDesktop ? 14 : 10 },
            {
              opacity: 1,
              x: 0,
              y: 0,
              duration: revealDuration,
              ease: GSAP_EASE.cinematic,
              clearProps: "transform,opacity",
              scrollTrigger: {
                trigger: header,
                start: "top 92%",
                once: true,
                fastScrollEnd: true,
              },
            },
          );
        }

        // 3. Staggered card / empty-state wrapper entrances (always legible even before scroll trigger)
        const cards = scopeEl.querySelectorAll("[data-gsap-card]");
        if (cards.length > 0) {
          gsap.fromTo(
            cards,
            {
              opacity: 0.92,
              y: cardOffsetY,
              scale: isDesktop ? 0.985 : 1,
            },
            {
              opacity: 1,
              y: 0,
              scale: 1,
              duration: revealDuration,
              stagger: isDesktop ? 0.065 : 0.045,
              ease: GSAP_EASE.cinematic,
              clearProps: "transform,opacity",
              scrollTrigger: {
                trigger: cards[0],
                start: "top 92%",
                once: true,
                fastScrollEnd: true,
              },
            },
          );
        }

        // 4. Desktop-only subtle scrubbed parallax on atmospheric emerald glow
        if (isDesktop) {
          const parallaxOrbs = scopeEl.querySelectorAll("[data-gsap-parallax]");
          if (parallaxOrbs.length > 0) {
            const travel = parallaxDirection === "up" ? 30 : -30;
            gsap.fromTo(
              parallaxOrbs,
              { y: travel, opacity: 0.45 },
              {
                y: -travel,
                opacity: 0.85,
                ease: GSAP_EASE.scrub,
                scrollTrigger: {
                  trigger: scopeEl,
                  start: "top bottom",
                  end: "bottom top",
                  scrub: 0.65,
                  invalidateOnRefresh: true,
                },
              },
            );
          }
        }
      });

      return () => {
        mm.revert();
      };
    },
    { scope: sectionRef, dependencies: [isRtl, parallaxDirection] },
  );

  return (
    <section
      ref={sectionRef}
      {...GSAP_ISOLATION_ATTR}
      className={cn("relative overflow-x-clip", className)}
      {...props}
    >
      {children}
    </section>
  );
}

export interface HomeWorkflowStoryProps
  extends React.HTMLAttributes<HTMLElement> {
  isRtl: boolean;
}

/**
 * Scroll-linked narrative storytelling section for `HowItWorks` (4-step flow).
 *
 * Deliberately avoids forced full-screen scroll pinning so users can navigate
 * naturally, while providing a scroll-scrubbed RTL/LTR emerald pathway beam
 * (`01 -> 02 -> 03 -> 04`) and sequential step illumination on desktop.
 *
 * Targets inside children:
 * - `[data-gsap-header]`: centered workflow introduction block.
 * - `[data-gsap-progress-line]`: desktop RTL/LTR scrubbed turquoise connector beam.
 * - `[data-gsap-step]`: 4 sequential step wrappers.
 * - `[data-gsap-step-badge]`: numbered step indicator chips (`01`..`04`).
 * - `[data-gsap-parallax]`: subtle desktop-only ambient emerald lighting drift.
 */
export function HomeWorkflowStory({
  children,
  isRtl,
  className,
  ...props
}: HomeWorkflowStoryProps) {
  const sectionRef = React.useRef<HTMLElement>(null);

  useGSAP(
    () => {
      if (!ensureGsapRegistered() || !sectionRef.current) {
        return;
      }

      const scopeEl = sectionRef.current;
      const mm = gsap.matchMedia();

      mm.add(RESPONSIVE_MEDIA_CONDITIONS, (context) => {
        const isDesktop = Boolean(context.conditions?.isDesktop);
        const isCompact = Boolean(context.conditions?.isCompact);
        if (!isDesktop && !isCompact) {
          return;
        }

        const directionSign = isRtl ? 1 : -1;

        // 1. Workflow section header reveal
        const header = scopeEl.querySelector("[data-gsap-header]");
        if (header) {
          gsap.fromTo(
            header,
            { opacity: 0.92, y: isDesktop ? 16 : 10 },
            {
              opacity: 1,
              y: 0,
              duration: isDesktop ? GSAP_DURATION.cinematic * 0.88 : GSAP_DURATION.slow,
              ease: GSAP_EASE.cinematic,
              clearProps: "transform,opacity",
              scrollTrigger: {
                trigger: header,
                start: "top 92%",
                once: true,
                fastScrollEnd: true,
              },
            },
          );
        }

        // 2. Sequential 4-step workflow cascade in RTL/LTR reading direction
        const steps = scopeEl.querySelectorAll("[data-gsap-step]");
        if (steps.length > 0) {
          gsap.fromTo(
            steps,
            {
              opacity: 0.92,
              y: isDesktop ? 18 : 10,
              x: isDesktop ? directionSign * 14 : 0,
            },
            {
              opacity: 1,
              y: 0,
              x: 0,
              duration: isDesktop ? GSAP_DURATION.cinematic * 0.9 : GSAP_DURATION.slow,
              stagger: isDesktop ? 0.085 : 0.055,
              ease: GSAP_EASE.cinematic,
              clearProps: "transform,opacity",
              scrollTrigger: {
                trigger: steps[0],
                start: "top 92%",
                once: true,
                fastScrollEnd: true,
              },
            },
          );
        }

        // 3. Desktop scroll-scrubbed RTL/LTR luminous emerald pathway rail
        if (isDesktop) {
          const progressLine = scopeEl.querySelector(
            "[data-gsap-progress-line]",
          );
          if (progressLine) {
            gsap.fromTo(
              progressLine,
              {
                scaleX: 0,
                transformOrigin: isRtl ? "right center" : "left center",
              },
              {
                scaleX: 1,
                ease: GSAP_EASE.scrub,
                scrollTrigger: {
                  trigger: scopeEl,
                  start: "top 72%",
                  end: "bottom 60%",
                  scrub: 0.5,
                  invalidateOnRefresh: true,
                },
              },
            );
          }

          // Subtle background lighting sweep across the workflow stage
          const ambientGlow = scopeEl.querySelector("[data-gsap-parallax]");
          if (ambientGlow) {
            gsap.fromTo(
              ambientGlow,
              { xPercent: isRtl ? 14 : -14, opacity: 0.45 },
              {
                xPercent: isRtl ? -14 : 14,
                opacity: 0.85,
                ease: GSAP_EASE.scrub,
                scrollTrigger: {
                  trigger: scopeEl,
                  start: "top bottom",
                  end: "bottom top",
                  scrub: 0.7,
                  invalidateOnRefresh: true,
                },
              },
            );
          }
        }
      });

      return () => {
        mm.revert();
      };
    },
    { scope: sectionRef, dependencies: [isRtl] },
  );

  return (
    <section
      ref={sectionRef}
      {...GSAP_ISOLATION_ATTR}
      className={cn("relative overflow-x-clip", className)}
      {...props}
    >
      {children}
    </section>
  );
}

export interface HomeCtaShowcaseProps
  extends React.HTMLAttributes<HTMLElement> {
  isRtl: boolean;
}

/**
 * Closing homepage finale choreography for `CallToAction`.
 *
 * Targets inside children:
 * - `[data-gsap-cta-panel]`: main emerald closing banner container.
 * - `[data-gsap-cta-beat]`: sequential content beats (copy block -> action group).
 * - `[data-gsap-parallax-a]` & `[data-gsap-parallax-b]`: counter-drifting ambient orbs.
 */
export function HomeCtaShowcase({
  children,
  isRtl,
  className,
  ...props
}: HomeCtaShowcaseProps) {
  const sectionRef = React.useRef<HTMLElement>(null);

  useGSAP(
    () => {
      if (!ensureGsapRegistered() || !sectionRef.current) {
        return;
      }

      const scopeEl = sectionRef.current;
      const mm = gsap.matchMedia();

      mm.add(RESPONSIVE_MEDIA_CONDITIONS, (context) => {
        const isDesktop = Boolean(context.conditions?.isDesktop);
        const isCompact = Boolean(context.conditions?.isCompact);
        if (!isDesktop && !isCompact) {
          return;
        }

        const directionSign = isRtl ? 1 : -1;

        const panel = scopeEl.querySelector("[data-gsap-cta-panel]");
        const beats = scopeEl.querySelectorAll("[data-gsap-cta-beat]");

        const tl = gsap.timeline({
          scrollTrigger: {
            trigger: panel ?? scopeEl,
            start: "top 88%",
            once: true,
            fastScrollEnd: true,
          },
        });

        if (panel) {
          tl.fromTo(
            panel,
            {
              opacity: 0.92,
              y: isDesktop ? 22 : 12,
              scale: isDesktop ? 0.985 : 1,
            },
            {
              opacity: 1,
              y: 0,
              scale: 1,
              duration: isDesktop ? GSAP_DURATION.cinematic : GSAP_DURATION.slow,
              ease: GSAP_EASE.cinematic,
              clearProps: "transform,opacity",
            },
          );
        }

        if (beats.length > 0) {
          tl.fromTo(
            beats,
            {
              opacity: 0.92,
              x: isDesktop ? directionSign * 14 : 0,
              y: 10,
            },
            {
              opacity: 1,
              x: 0,
              y: 0,
              duration: GSAP_DURATION.slow,
              stagger: 0.08,
              ease: GSAP_EASE.standard,
              clearProps: "transform,opacity",
            },
            panel ? "-=0.28" : 0,
          );
        }

        // Desktop-only counter-drifting ambient emerald/turquoise glows
        if (isDesktop) {
          const orbA = scopeEl.querySelector("[data-gsap-parallax-a]");
          const orbB = scopeEl.querySelector("[data-gsap-parallax-b]");

          if (orbA) {
            gsap.fromTo(
              orbA,
              { y: 24 },
              {
                y: -24,
                ease: GSAP_EASE.scrub,
                scrollTrigger: {
                  trigger: scopeEl,
                  start: "top bottom",
                  end: "bottom top",
                  scrub: 0.65,
                  invalidateOnRefresh: true,
                },
              },
            );
          }

          if (orbB) {
            gsap.fromTo(
              orbB,
              { y: -20 },
              {
                y: 20,
                ease: GSAP_EASE.scrub,
                scrollTrigger: {
                  trigger: scopeEl,
                  start: "top bottom",
                  end: "bottom top",
                  scrub: 0.65,
                  invalidateOnRefresh: true,
                },
              },
            );
          }
        }
      });

      return () => {
        mm.revert();
      };
    },
    { scope: sectionRef, dependencies: [isRtl] },
  );

  return (
    <section
      ref={sectionRef}
      {...GSAP_ISOLATION_ATTR}
      className={cn("relative overflow-x-clip", className)}
      {...props}
    >
      {children}
    </section>
  );
}
