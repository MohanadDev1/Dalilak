"use client";

import * as React from "react";

import { logFrontendError } from "@/lib/errors";
import { cn } from "@/lib/utils";

/**
 * ============================================================================
 * HOMEPAGE CINEMATIC SCROLL CHOREOGRAPHY (T-036, Lazy-Loaded in T-061)
 * ============================================================================
 * Lazily imports `@/lib/gsap` ONLY after first paint when the device has
 * `prefers-reduced-motion: no-preference` (keeping ~137 KB of GSAP +
 * ScrollTrigger out of the critical initial Homepage bundle while preserving
 * the exact scroll-linked reveals and desktop scrubbed pathway choreography).
 */

const RESPONSIVE_MEDIA_CONDITIONS = {
  isDesktop:
    "(min-width: 1024px) and (pointer: fine) and (prefers-reduced-motion: no-preference)",
  isCompact:
    "(max-width: 1023px) and (prefers-reduced-motion: no-preference), (pointer: coarse) and (prefers-reduced-motion: no-preference)",
} as const;

function shouldLoadScrollChoreography(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }
  return !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export interface HomeSectionStageProps
  extends React.HTMLAttributes<HTMLElement> {
  isRtl: boolean;
  /** Subtle parallax drift polarity so consecutive sections alternate smoothly. */
  parallaxDirection?: "up" | "down";
}

export function HomeSectionStage({
  children,
  isRtl,
  parallaxDirection = "up",
  className,
  ...props
}: HomeSectionStageProps) {
  const sectionRef = React.useRef<HTMLElement>(null);

  React.useEffect(() => {
    if (!shouldLoadScrollChoreography() || !sectionRef.current) {
      return;
    }

    let cancelled = false;
    let revertFn: (() => void) | null = null;

    const init = async () => {
      const { ensureGsapRegistered, gsap, GSAP_DURATION, GSAP_EASE } =
        await import("@/lib/gsap");
      if (cancelled || !ensureGsapRegistered() || !sectionRef.current) {
        return;
      }

      const scopeEl = sectionRef.current;
      const ctx = gsap.context(() => {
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
      }, scopeEl);

      revertFn = () => ctx.revert();
    };

    const timerId = window.setTimeout(() => {
      void init().catch((err) => {
        logFrontendError(err, {
          boundaryLevel: "async",
          component: "HomeScrollChoreography.gsap",
        });
      });
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      revertFn?.();
    };
  }, [isRtl, parallaxDirection]);

  return (
    <section
      ref={sectionRef}
      data-motion-engine="gsap"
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

export function HomeWorkflowStory({
  children,
  isRtl,
  className,
  ...props
}: HomeWorkflowStoryProps) {
  const sectionRef = React.useRef<HTMLElement>(null);

  React.useEffect(() => {
    if (!shouldLoadScrollChoreography() || !sectionRef.current) {
      return;
    }

    let cancelled = false;
    let revertFn: (() => void) | null = null;

    const init = async () => {
      const { ensureGsapRegistered, gsap, GSAP_DURATION, GSAP_EASE } =
        await import("@/lib/gsap");
      if (cancelled || !ensureGsapRegistered() || !sectionRef.current) {
        return;
      }

      const scopeEl = sectionRef.current;
      const ctx = gsap.context(() => {
        const mm = gsap.matchMedia();

        mm.add(RESPONSIVE_MEDIA_CONDITIONS, (context) => {
          const isDesktop = Boolean(context.conditions?.isDesktop);
          const isCompact = Boolean(context.conditions?.isCompact);
          if (!isDesktop && !isCompact) {
            return;
          }

          const directionSign = isRtl ? 1 : -1;

          const header = scopeEl.querySelector("[data-gsap-header]");
          if (header) {
            gsap.fromTo(
              header,
              { opacity: 0.92, y: isDesktop ? 16 : 10 },
              {
                opacity: 1,
                y: 0,
                duration: isDesktop
                  ? GSAP_DURATION.cinematic * 0.88
                  : GSAP_DURATION.slow,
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
                duration: isDesktop
                  ? GSAP_DURATION.cinematic * 0.9
                  : GSAP_DURATION.slow,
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
      }, scopeEl);

      revertFn = () => ctx.revert();
    };

    const timerId = window.setTimeout(() => {
      void init().catch((err) => {
        logFrontendError(err, {
          boundaryLevel: "async",
          component: "HomeScrollChoreography.gsap",
        });
      });
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      revertFn?.();
    };
  }, [isRtl]);

  return (
    <section
      ref={sectionRef}
      data-motion-engine="gsap"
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

export function HomeCtaShowcase({
  children,
  isRtl,
  className,
  ...props
}: HomeCtaShowcaseProps) {
  const sectionRef = React.useRef<HTMLElement>(null);

  React.useEffect(() => {
    if (!shouldLoadScrollChoreography() || !sectionRef.current) {
      return;
    }

    let cancelled = false;
    let revertFn: (() => void) | null = null;

    const init = async () => {
      const { ensureGsapRegistered, gsap, GSAP_DURATION, GSAP_EASE } =
        await import("@/lib/gsap");
      if (cancelled || !ensureGsapRegistered() || !sectionRef.current) {
        return;
      }

      const scopeEl = sectionRef.current;
      const ctx = gsap.context(() => {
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
                duration: isDesktop
                  ? GSAP_DURATION.cinematic
                  : GSAP_DURATION.slow,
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
      }, scopeEl);

      revertFn = () => ctx.revert();
    };

    const timerId = window.setTimeout(() => {
      void init().catch((err) => {
        logFrontendError(err, {
          boundaryLevel: "async",
          component: "HomeScrollChoreography.gsap",
        });
      });
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      revertFn?.();
    };
  }, [isRtl]);

  return (
    <section
      ref={sectionRef}
      data-motion-engine="gsap"
      className={cn("relative overflow-x-clip", className)}
      {...props}
    >
      {children}
    </section>
  );
}
