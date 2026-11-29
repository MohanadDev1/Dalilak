"use client";

import * as React from "react";

import { logFrontendError } from "@/lib/errors";

export interface HomepageScrollExperienceProps {
  isRtl: boolean;
  children: React.ReactNode;
}

const STAGE_MEDIA_CONDITIONS = {
  isDesktop:
    "(min-width: 1024px) and (prefers-reduced-motion: no-preference)",
  isCompact:
    "(max-width: 1023px) and (prefers-reduced-motion: no-preference)",
  isReduced: "(prefers-reduced-motion: reduce)",
} as const;

/**
 * Lightweight Homepage Scroll Choreography Wrapper.
 *
 * Lazily imports `@/lib/gsap` ONLY after hydration when `prefers-reduced-motion`
 * is off so GSAP + ScrollTrigger (~137 KB) never blocks initial page load or
 * downloads for reduced-motion visitors.
 */
export function HomepageScrollExperience({
  isRtl,
  children,
}: HomepageScrollExperienceProps) {
  const wrapperRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (
      typeof window === "undefined" ||
      !wrapperRef.current ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    ) {
      return;
    }

    let cancelled = false;
    let revertFn: (() => void) | null = null;

    const init = async () => {
      try {
        const { ensureGsapRegistered, gsap } = await import("@/lib/gsap");
        if (cancelled || !ensureGsapRegistered() || !wrapperRef.current) {
          return;
        }

        const wrapperEl = wrapperRef.current;
        const ctx = gsap.context(() => {
          const mm = gsap.matchMedia();

          mm.add(STAGE_MEDIA_CONDITIONS, (context) => {
            const isDesktop = Boolean(context.conditions?.isDesktop);
            const isCompact = Boolean(context.conditions?.isCompact);
            const isReduced = Boolean(context.conditions?.isReduced);

            if (isReduced || (!isDesktop && !isCompact)) {
              return;
            }

            const heroEl = wrapperEl.querySelector<HTMLElement>(
              '[data-home-chapter="hero"]',
            );
            const heroContentEl = wrapperEl.querySelector<HTMLElement>(
              "[data-gsap-hero-content]",
            );
            if (heroEl && heroContentEl) {
              gsap.fromTo(
                heroContentEl,
                { y: 0, scale: 1, opacity: 1 },
                {
                  y: isDesktop ? -28 : -14,
                  scale: isDesktop ? 0.975 : 0.99,
                  opacity: isDesktop ? 0.48 : 0.72,
                  ease: "none",
                  scrollTrigger: {
                    trigger: heroEl,
                    start: "top top",
                    end: "bottom top",
                    scrub: isDesktop ? 0.35 : 0.2,
                    invalidateOnRefresh: true,
                  },
                },
              );
            }

            const floatingDeckEl = wrapperEl.querySelector<HTMLElement>(
              "[data-gsap-floating-deck]",
            );
            if (floatingDeckEl) {
              gsap.fromTo(
                floatingDeckEl,
                {
                  y: isDesktop ? -16 : -8,
                  scale: isDesktop ? 1.015 : 1,
                },
                {
                  y: 0,
                  scale: 1,
                  ease: "none",
                  scrollTrigger: {
                    trigger: floatingDeckEl,
                    start: "top 86%",
                    end: "top 22%",
                    scrub: isDesktop ? 0.4 : 0.25,
                    invalidateOnRefresh: true,
                  },
                },
              );
            }
          });
        }, wrapperEl);

        revertFn = () => ctx.revert();
      } catch (err) {
        logFrontendError(err, {
          boundaryLevel: "async",
          component: "HomepageScrollExperience.gsap",
        });
      }
    };

    const timerId = window.setTimeout(() => {
      void init();
    }, 0);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
      revertFn?.();
    };
  }, [isRtl]);

  return (
    <div
      ref={wrapperRef}
      data-motion-engine="gsap"
      className="relative"
    >
      <div className="relative z-10">{children}</div>
    </div>
  );
}
