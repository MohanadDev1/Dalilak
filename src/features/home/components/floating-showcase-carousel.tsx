"use client";

import * as React from "react";
import Image from "next/image";
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  MapPin,
  Sparkles,
  Star,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Container } from "@/components/layout/container";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/typography";
import type { HomeShowcaseCardItem } from "@/features/home/actions/home-actions";
import { formatServicePrice } from "@/features/services/utils";
import { getProfileInitials } from "@/features/users/utils";
import { usePrefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import { safeMatchMedia, subscribeMediaQuery } from "@/lib/browser/media-query";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import { shouldBypassImageOptimization } from "@/lib/utils/image";
import type { Locale } from "@/types";

export interface FloatingShowcaseCarouselProps {
  items: readonly HomeShowcaseCardItem[];
  locale: Locale;
  /** Renders with balanced standalone section spacing and header instead of hero overlap. */
  standalone?: boolean;
}

// Continuous luxury glide speed in cards per second on desktop (~7.4s per card)
const AUTO_GLIDE_SPEED = 0.135;
// Calm centered dwell interval on compact mobile viewports before silky spring advance
const MOBILE_SPRING_INTERVAL_MS = 4600;
// Post-interaction pause before continuous glide gently accelerates again
const INTERACTION_DWELL_MS = 2600;
// Critically damped spring constants for silky manual / swipe settling (zero bounce overshoot)
const SPRING_STIFFNESS = 76;
const SPRING_DAMPING = 17.5;
const DRAG_ACTIVATION_PX = 8;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function getContinuousSignedOffset(
  index: number,
  position: number,
  total: number,
): number {
  if (total <= 1) return 0;
  if (total === 2) {
    return index - position;
  }
  let diff = (((index - position) % total) + total) % total;
  if (diff > total / 2) {
    diff -= total;
  }
  return diff;
}

function normalizeIndex(position: number, total: number): number {
  if (total <= 1) return 0;
  if (total === 2) return clamp(Math.round(position), 0, 1);
  return ((Math.round(position) % total) + total) % total;
}

interface CardVisualTransform {
  transform: string;
  opacity: number;
  zIndex: number;
  isVisible: boolean;
  isInteractive: boolean;
}

function computeCardTransform(
  offset: number,
  total: number,
  isRtl: boolean,
  isCompactViewport: boolean,
): CardVisualTransform {
  const absD = Math.abs(offset);
  const visualD = isRtl ? -offset : offset;

  if (isCompactViewport) {
    const txPercent = visualD * 102;
    const scale = Math.max(0.86, 1 - absD * 0.085);
    const tyPx = Math.min(18, absD * 12);
    const fadeStart = 0.85;
    const fadeEnd = Math.min(1.42, total >= 3 ? total / 2 - 0.04 : 1.42);
    const opacity =
      absD <= fadeStart
        ? 1 - absD * 0.42
        : 0.64 * (1 - smoothstep(fadeStart, fadeEnd, absD));
    const isVisible = opacity > 0.015;
    return {
      transform: `translate3d(${txPercent.toFixed(2)}%, ${tyPx.toFixed(1)}px, 0) scale(${scale.toFixed(4)})`,
      opacity,
      zIndex: absD < 0.5 ? 30 : 15,
      isVisible,
      isInteractive: absD < 0.65 && isVisible,
    };
  }

  // Desktop overlapping 3D perspective ribbon
  const spacing = total === 2 ? 56 : 78;
  const txPercent = visualD * spacing;
  const scale = Math.max(0.76, 1 - absD * 0.095);
  const tyPx = Math.min(34, absD * absD * 13 + absD * 6);
  const rotY = clamp(-visualD * 5, -9, 9);

  // Fade completely to 0 BEFORE wrap boundary so looping cards never flash across screen
  const fadeEnd = total >= 3 ? Math.min(1.88, total / 2 - 0.04) : 1.88;
  const opacity =
    absD <= 1
      ? 1 - absD * 0.16
      : 0.84 * (1 - smoothstep(1, fadeEnd, absD));

  const isVisible = opacity > 0.012;
  const zIndex = absD < 0.5 ? 30 : absD < 1.45 ? 20 : 10;

  return {
    transform: `translate3d(${txPercent.toFixed(2)}%, ${tyPx.toFixed(1)}px, 0) scale(${scale.toFixed(4)}) rotateY(${rotY.toFixed(2)}deg)`,
    opacity,
    zIndex,
    isVisible,
    isInteractive: absD <= 1.3 && opacity > 0.18,
  };
}

/**
 * Fluid 60fps Floating Showcase Carousel.
 *
 * Motion & Performance Architecture:
 * - Drives a continuous virtual track position (`positionRef`) inside a single
 *   `requestAnimationFrame` loop that writes pure GPU-composited `translate3d`,
 *   `scale`, `rotateY`, and `opacity` directly to persistent card nodes — zero
 *   React re-renders per frame, zero mount/unmount popping, and preloaded images.
 * - Glides slowly and continuously across Dalilak's real Supabase services,
 *   verified specialists, and portfolio items; smoothly decelerates to rest on
 *   hover/focus/pause, supports 1:1 pointer & touch drag with inertial spring
 *   settling, and settles smoothly with critically damped springs on manual clicks.
 * - Outer `[data-gsap-floating-deck]` stays solely owned by GSAP ScrollTrigger.
 */
export function FloatingShowcaseCarousel({
  items,
  locale,
  standalone = false,
}: FloatingShowcaseCarouselProps) {
  const tShowcase = useTranslations("Home.showcase");
  const prefersReducedMotion = usePrefersReducedMotion();
  const isRtl = locale === "ar";
  const total = items.length;

  const [activeIndex, setActiveIndex] = React.useState(0);

  const sectionRef = React.useRef<HTMLElement | null>(null);
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const cardElsRef = React.useRef<Array<HTMLDivElement | null>>([]);
  const wakeEngineRef = React.useRef<(() => void) | null>(null);

  // Fluid motion refs (zero React re-renders during 60fps gliding & dragging)
  const positionRef = React.useRef(0);
  const springVelocityRef = React.useRef(0);
  const cruiseVelocityRef = React.useRef(0);
  const targetRef = React.useRef<number | null>(null);
  const dwellUntilRef = React.useRef(0);
  const activeIndexRef = React.useRef(0);

  const isHoveredRef = React.useRef(false);
  const isFocusedRef = React.useRef(false);
  const isTabVisibleRef = React.useRef(true);
  const isInViewportRef = React.useRef(true);
  const isCompactRef = React.useRef(false);
  const prefersReducedRef = React.useRef(prefersReducedMotion);

  // Pointer/touch 1:1 drag scrubbing refs
  const dragSessionRef = React.useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startPos: number;
    lastX: number;
    lastTime: number;
    velocityCardsPerSec: number;
    active: boolean;
  } | null>(null);
  const suppressClickUntilRef = React.useRef(0);

  React.useEffect(() => {
    prefersReducedRef.current = prefersReducedMotion;
    wakeEngineRef.current?.();
  }, [prefersReducedMotion]);

  const applyCardTransforms = React.useCallback(
    (pos: number) => {
      const compact = isCompactRef.current;
      for (let i = 0; i < total; i += 1) {
        const el = cardElsRef.current[i];
        if (!el) continue;
        const offset = getContinuousSignedOffset(i, pos, total);
        const visual = computeCardTransform(offset, total, isRtl, compact);
        el.style.transform = visual.transform;
        el.style.opacity = visual.opacity.toFixed(3);
        el.style.zIndex = String(visual.zIndex);
        el.style.visibility = visual.isVisible ? "visible" : "hidden";
        el.style.pointerEvents = visual.isInteractive ? "auto" : "none";
        el.style.willChange = visual.isVisible ? "transform, opacity" : "auto";
      }

      const nearest = normalizeIndex(pos, total);
      if (nearest !== activeIndexRef.current) {
        activeIndexRef.current = nearest;
        setActiveIndex(nearest);
      }
    },
    [isRtl, total],
  );

  // Keep viewport compact breakpoint in sync
  React.useEffect(() => {
    const mq = safeMatchMedia("(max-width: 767px)");
    if (!mq) return;
    const sync = () => {
      isCompactRef.current = mq.matches;
      applyCardTransforms(positionRef.current);
      wakeEngineRef.current?.();
    };
    sync();
    return subscribeMediaQuery(mq, sync);
  }, [applyCardTransforms]);

  // Pause animation loop cleanly when tab is hidden and wake on return
  React.useEffect(() => {
    if (typeof document === "undefined") return;
    const syncVisibility = () => {
      isTabVisibleRef.current = document.visibilityState === "visible";
      if (isTabVisibleRef.current) {
        wakeEngineRef.current?.();
      }
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => document.removeEventListener("visibilitychange", syncVisibility);
  }, []);

  // Pause animation work completely when carousel scrolls offscreen and wake on entry
  React.useEffect(() => {
    const node = sectionRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const nextVisible = entries.some((entry) => entry.isIntersecting);
        isInViewportRef.current = nextVisible;
        if (nextVisible) {
          wakeEngineRef.current?.();
        }
      },
      { threshold: 0.01, rootMargin: "120px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // On-demand spring / continuous glide 60fps engine (0 rAF work when idle, hidden, offscreen, or dwelling)
  React.useEffect(() => {
    if (total <= 1) {
      applyCardTransforms(0);
      return;
    }

    let rafId = 0;
    let wakeTimerId: number | null = null;
    let lastTs = performance.now();

    const clearWakeTimer = () => {
      if (wakeTimerId !== null) {
        window.clearTimeout(wakeTimerId);
        wakeTimerId = null;
      }
    };

    const scheduleWakeIn = (delayMs: number) => {
      clearWakeTimer();
      wakeTimerId = window.setTimeout(() => {
        wakeTimerId = null;
        startLoop();
      }, Math.max(16, delayMs));
    };

    const stopLoop = () => {
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };

    const startLoop = () => {
      if (rafId !== 0) return;
      if (!isTabVisibleRef.current || !isInViewportRef.current) return;
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const tick = (now: number) => {
      rafId = 0;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      if (!isTabVisibleRef.current || !isInViewportRef.current) {
        return;
      }

      const drag = dragSessionRef.current;
      if (drag && drag.active) {
        clearWakeTimer();
        applyCardTransforms(positionRef.current);
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      // Mode 1: Critically damped spring settling to an explicit manual/drag target
      if (targetRef.current !== null) {
        clearWakeTimer();
        const target =
          total === 2 ? clamp(targetRef.current, 0, 1) : targetRef.current;
        if (prefersReducedRef.current) {
          positionRef.current = target;
          springVelocityRef.current = 0;
          targetRef.current = null;
          applyCardTransforms(positionRef.current);
          return;
        }

        const displacement = target - positionRef.current;
        const accel =
          displacement * SPRING_STIFFNESS -
          springVelocityRef.current * SPRING_DAMPING;
        springVelocityRef.current += accel * dt;
        positionRef.current += springVelocityRef.current * dt;

        if (
          Math.abs(displacement) < 0.0015 &&
          Math.abs(springVelocityRef.current) < 0.008
        ) {
          positionRef.current = target;
          springVelocityRef.current = 0;
          targetRef.current = null;
          applyCardTransforms(positionRef.current);
          if (total >= 3 && !prefersReducedRef.current) {
            if (isCompactRef.current) {
              scheduleWakeIn(MOBILE_SPRING_INTERVAL_MS);
            } else {
              scheduleWakeIn(Math.max(16, dwellUntilRef.current - now));
            }
          }
          return;
        }

        applyCardTransforms(positionRef.current);
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      const isBlockedByUser =
        total < 3 ||
        prefersReducedRef.current ||
        isHoveredRef.current ||
        isFocusedRef.current;

      const canAutoAdvance = !isBlockedByUser && now >= dwellUntilRef.current;

      // Mode 2a (Mobile < 768px): Stay crisply centered with ZERO rAF ticks during dwell,
      // then wake once via setTimeout to spring-glide to the next card.
      if (isCompactRef.current) {
        cruiseVelocityRef.current = 0;
        const nearestInt = Math.round(positionRef.current);
        if (Math.abs(positionRef.current - nearestInt) > 0.002) {
          targetRef.current = nearestInt;
          rafId = window.requestAnimationFrame(tick);
          return;
        }
        if (canAutoAdvance) {
          targetRef.current = nearestInt + 1;
          rafId = window.requestAnimationFrame(tick);
        } else if (!isBlockedByUser) {
          scheduleWakeIn(dwellUntilRef.current - now);
        }
        return;
      }

      // Mode 2b (Desktop >= 768px): Slow continuous luxury horizontal flow with silky ease-in/ease-out
      const desiredSpeed = canAutoAdvance ? AUTO_GLIDE_SPEED : 0;
      const easeRate = 1 - Math.exp(-dt * 5.2);
      cruiseVelocityRef.current +=
        (desiredSpeed - cruiseVelocityRef.current) * easeRate;

      if (Math.abs(cruiseVelocityRef.current) > 0.00025) {
        positionRef.current += cruiseVelocityRef.current * dt;
        // Keep floating point bounded cleanly around [0, total)
        if (
          positionRef.current >= total * 10 ||
          positionRef.current < -total * 10
        ) {
          positionRef.current =
            ((positionRef.current % total) + total) % total;
        }
        applyCardTransforms(positionRef.current);
        rafId = window.requestAnimationFrame(tick);
      } else {
        cruiseVelocityRef.current = 0;
        // Completely stop rAF while settled; schedule a single wake if waiting for post-interaction dwell
        if (!isBlockedByUser && dwellUntilRef.current > now) {
          scheduleWakeIn(dwellUntilRef.current - now);
        }
      }
    };

    wakeEngineRef.current = () => {
      clearWakeTimer();
      startLoop();
    };

    applyCardTransforms(positionRef.current);
    if (isCompactRef.current && total >= 3 && !prefersReducedRef.current) {
      scheduleWakeIn(MOBILE_SPRING_INTERVAL_MS);
    } else if (!prefersReducedRef.current && total >= 3) {
      startLoop();
    }

    return () => {
      wakeEngineRef.current = null;
      clearWakeTimer();
      stopLoop();
    };
  }, [applyCardTransforms, total]);

  const springToTarget = React.useCallback(
    (nextTarget: number) => {
      if (total <= 1) return;
      cruiseVelocityRef.current = 0;
      dwellUntilRef.current = performance.now() + INTERACTION_DWELL_MS;
      targetRef.current = total === 2 ? clamp(nextTarget, 0, 1) : nextTarget;
      wakeEngineRef.current?.();
    },
    [total],
  );

  const goNext = React.useCallback(() => {
    if (total <= 1) return;
    if (total === 2) {
      const current = targetRef.current ?? Math.round(positionRef.current);
      springToTarget(current >= 1 ? 0 : 1);
      return;
    }
    const base = targetRef.current ?? Math.round(positionRef.current);
    springToTarget(base + 1);
  }, [springToTarget, total]);

  const goPrev = React.useCallback(() => {
    if (total <= 1) return;
    if (total === 2) {
      const current = targetRef.current ?? Math.round(positionRef.current);
      springToTarget(current <= 0 ? 1 : 0);
      return;
    }
    const base = targetRef.current ?? Math.round(positionRef.current);
    springToTarget(base - 1);
  }, [springToTarget, total]);

  const goToIndex = React.useCallback(
    (idx: number) => {
      if (total <= 1) return;
      if (total === 2) {
        springToTarget(idx);
        return;
      }
      const diff = getContinuousSignedOffset(idx, positionRef.current, total);
      springToTarget(positionRef.current + diff);
    },
    [springToTarget, total],
  );

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (total <= 1) return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        if (isRtl) goPrev();
        else goNext();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (isRtl) goNext();
        else goPrev();
      }
    },
    [goNext, goPrev, isRtl, total],
  );

  const handlePointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (total <= 1) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;

      // Cancel any running spring smoothly so dragging takes immediate 1:1 control
      targetRef.current = null;
      springVelocityRef.current = 0;
      cruiseVelocityRef.current = 0;

      dragSessionRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        startPos: positionRef.current,
        lastX: event.clientX,
        lastTime: performance.now(),
        velocityCardsPerSec: 0,
        active: false,
      };
    },
    [total],
  );

  const handlePointerMove = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragSessionRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;

      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;

      if (!drag.active) {
        if (Math.abs(dx) < DRAG_ACTIVATION_PX) return;
        if (Math.abs(dy) > Math.abs(dx)) {
          // Vertical scroll gesture — release immediately so page scrolls naturally
          dragSessionRef.current = null;
          return;
        }
        drag.active = true;
        try {
          event.currentTarget.setPointerCapture(event.pointerId);
        } catch {
          // Ignore pointer capture errors on synthetic events
        }
      }

      const stageWidth = stageRef.current?.clientWidth || 420;
      const pxPerCard = isCompactRef.current
        ? Math.max(240, stageWidth * 0.86)
        : Math.min(360, Math.max(260, stageWidth * 0.34));
      const directionSign = isRtl ? 1 : -1;

      const now = performance.now();
      const stepDt = Math.max(0.008, (now - drag.lastTime) / 1000);
      const stepCards = ((event.clientX - drag.lastX) * directionSign) / pxPerCard;
      drag.velocityCardsPerSec =
        drag.velocityCardsPerSec * 0.4 + (stepCards / stepDt) * 0.6;
      drag.lastX = event.clientX;
      drag.lastTime = now;

      let nextPos = drag.startPos + (dx * directionSign) / pxPerCard;
      if (total === 2) {
        nextPos = clamp(nextPos, -0.18, 1.18);
      }
      positionRef.current = nextPos;
      applyCardTransforms(nextPos);
    },
    [applyCardTransforms, isRtl, total],
  );

  const finishDrag = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const drag = dragSessionRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      dragSessionRef.current = null;

      if (!drag.active) return;

      suppressClickUntilRef.current = performance.now() + 260;
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        // Ignore release errors
      }

      const throwProjection = clamp(drag.velocityCardsPerSec * 0.22, -1.15, 1.15);
      const snappedTarget = Math.round(positionRef.current + throwProjection);
      springVelocityRef.current = clamp(drag.velocityCardsPerSec * 0.45, -4, 4);
      springToTarget(snappedTarget);
    },
    [springToTarget],
  );

  const handleClickCapture = React.useCallback(
    (event: React.MouseEvent<HTMLDivElement>) => {
      if (performance.now() < suppressClickUntilRef.current) {
        event.preventDefault();
        event.stopPropagation();
      }
    },
    [],
  );

  if (total === 0) {
    return null;
  }

  const safeActiveIndex = activeIndex % total;

  return (
    <section
      ref={sectionRef}
      data-floating-showcase-section="true"
      aria-labelledby={standalone ? "home-showcase-heading" : undefined}
      className={cn(
        "relative z-20 overflow-x-clip",
        standalone
          ? "py-12 sm:py-16 lg:py-20"
          : "-mt-10 pb-6 sm:-mt-18 sm:pb-12 lg:-mt-22 lg:pb-14",
      )}
    >
      <Container>
        {standalone && (
          <div className="mx-auto mb-8 max-w-2xl text-center sm:mb-10">
            <Heading
              id="home-showcase-heading"
              variant="section"
              as="h2"
              className="text-xl font-bold tracking-tight text-foreground sm:text-2xl lg:text-3xl"
            >
              {tShowcase("regionLabel")}
            </Heading>
          </div>
        )}

        {/* Outer GSAP ScrollTrigger target (GSAP settles overlap into page layout; zero conflict with inner cards) */}
        <div
          data-gsap-floating-deck=""
          className="relative"
        >
          <div
            role="region"
            aria-roledescription="carousel"
            aria-label={tShowcase("regionLabel")}
            tabIndex={0}
            onKeyDown={handleKeyDown}
            onMouseEnter={() => {
              isHoveredRef.current = true;
            }}
            onMouseLeave={() => {
              isHoveredRef.current = false;
              wakeEngineRef.current?.();
            }}
            onFocusCapture={() => {
              isFocusedRef.current = true;
            }}
            onBlurCapture={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                isFocusedRef.current = false;
                wakeEngineRef.current?.();
              }
            }}
            className="relative rounded-3xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
          >
            {/* Atmospheric glass halo cradling the overlapping showcase deck (pure radial gradient) */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 -top-8 bottom-6 rounded-full opacity-50 dark:opacity-65"
              style={{
                backgroundImage:
                  "radial-gradient(ellipse 68% 54% at 50% 40%, color-mix(in srgb, var(--scene-accent-light) 22%, transparent), transparent 72%)",
              }}
            />

            {/* Fluid 60fps Overlapping 3D Perspective Deck (1:1 pointer & touch draggable) */}
            <div
              ref={stageRef}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={finishDrag}
              onPointerCancel={finishDrag}
              onClickCapture={handleClickCapture}
              style={{ perspective: "1200px", touchAction: "pan-y" }}
              className="relative mx-auto flex min-h-[436px] cursor-grab select-none items-center justify-center active:cursor-grabbing sm:min-h-[460px] lg:min-h-[472px] md:[mask-image:linear-gradient(to_right,transparent_0%,black_6%,black_94%,transparent_100%)]"
            >
              {items.map((item, idx) => {
                const isActive = idx === safeActiveIndex;
                const initialOffset = getContinuousSignedOffset(idx, 0, total);
                const initialVisual = computeCardTransform(
                  initialOffset,
                  total,
                  isRtl,
                  false,
                );

                return (
                  <div
                    key={`${item.kind}-${item.id}`}
                    ref={(node) => {
                      cardElsRef.current[idx] = node;
                    }}
                    onClick={
                      !isActive
                        ? () => {
                            if (performance.now() < suppressClickUntilRef.current) {
                              return;
                            }
                            goToIndex(idx);
                          }
                        : undefined
                    }
                    data-showcase-card="true"
                    data-active={isActive ? "true" : "false"}
                    style={{
                      transform: initialVisual.transform,
                      opacity: initialVisual.opacity,
                      zIndex: initialVisual.zIndex,
                      visibility: initialVisual.isVisible ? "visible" : "hidden",
                      pointerEvents: initialVisual.isInteractive ? "auto" : "none",
                      willChange: initialVisual.isVisible
                        ? "transform, opacity"
                        : "auto",
                      backfaceVisibility: "hidden",
                    }}
                    className={cn(
                      "absolute w-full max-w-[336px] sm:max-w-[400px] lg:max-w-[430px]",
                      !isActive && "cursor-pointer",
                    )}
                  >
                    <div
                      className={cn(
                        "transition-transform duration-300 ease-out motion-reduce:transition-none",
                        isActive ? "hover:-translate-y-1" : "hover:scale-[1.02]",
                      )}
                    >
                      <ShowcaseCardSurface
                        item={item}
                        locale={locale}
                        isActive={isActive}
                        tShowcase={tShowcase}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Sleek Glass Carousel Navigation Controls (RTL/LTR aware, keyboard & touch accessible) */}
            {total > 1 ? (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:mt-7">
                <div className="inline-flex items-center gap-2 rounded-full border border-border/80 bg-card/95 px-2.5 py-1.5 shadow-md dark:border-border/70 dark:bg-card/90">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={goPrev}
                    aria-label={tShowcase("previousSlide")}
                    className="size-8 rounded-full"
                  >
                    {isRtl ? (
                      <ChevronRight className="size-4" aria-hidden="true" />
                    ) : (
                      <ChevronLeft className="size-4" aria-hidden="true" />
                    )}
                  </Button>

                  <div
                    role="tablist"
                    aria-label={tShowcase("regionLabel")}
                    className="flex items-center gap-1.5 px-1"
                  >
                    {items.map((item, idx) => {
                      const selected = idx === safeActiveIndex;
                      return (
                        <button
                          key={`dot-${item.kind}-${item.id}`}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          aria-label={tShowcase("goToSlide", { index: idx + 1 })}
                          onClick={() => goToIndex(idx)}
                          className={cn(
                            "h-2 rounded-full transition-[width,background-color,box-shadow] duration-300 ease-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                            selected
                              ? "w-7 bg-brand shadow-[var(--glow-turquoise-sm)]"
                              : "w-2 bg-border hover:bg-brand/55",
                          )}
                        />
                      );
                    })}
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={goNext}
                    aria-label={tShowcase("nextSlide")}
                    className="size-8 rounded-full"
                  >
                    {isRtl ? (
                      <ChevronLeft className="size-4" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="size-4" aria-hidden="true" />
                    )}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </Container>
    </section>
  );
}

interface ShowcaseCoverImageProps {
  src: string | null;
  alt: string;
  fallbackIcon: "service" | "portfolio";
}

function ShowcaseCoverImage({
  src,
  alt,
  fallbackIcon,
}: ShowcaseCoverImageProps) {
  const [hasError, setHasError] = React.useState(false);

  React.useEffect(() => {
    setHasError(false);
  }, [src]);

  if (!src || hasError) {
    return (
      <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-emerald-surface-gradient">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{
            backgroundImage:
              "radial-gradient(ellipse 72% 85% at 75% 25%, color-mix(in srgb, var(--scene-accent-light) 28%, transparent), transparent 70%)",
          }}
        />
        <div className="relative flex size-14 items-center justify-center rounded-2xl border border-brand/25 bg-card/90 shadow-sm">
          {fallbackIcon === "portfolio" ? (
            <FolderKanban className="size-6 text-brand" aria-hidden="true" />
          ) : (
            <Briefcase className="size-6 text-brand" aria-hidden="true" />
          )}
        </div>
      </div>
    );
  }

  return (
    <Image
      src={src}
      alt={alt}
      fill
      sizes="(max-width: 640px) 84vw, 380px"
      unoptimized={shouldBypassImageOptimization(src)}
      draggable={false}
      onError={() => setHasError(true)}
      className="object-cover transition-transform duration-500 ease-out motion-reduce:transition-none group-hover:scale-[1.04]"
    />
  );
}

interface ShowcaseCardSurfaceProps {
  item: HomeShowcaseCardItem;
  locale: Locale;
  isActive: boolean;
  tShowcase: ReturnType<typeof useTranslations<"Home.showcase">>;
}

const ShowcaseCardSurface = React.memo(function ShowcaseCardSurface({
  item,
  locale,
  isActive,
  tShowcase,
}: ShowcaseCardSurfaceProps) {
  const cardShellClass = cn(
    "group relative flex h-[416px] sm:h-[436px] flex-col overflow-hidden rounded-[22px] border transition-[border-color,box-shadow,background-color] duration-300 ease-out",
    isActive
      ? "border-brand/50 bg-card/[0.98] shadow-2xl ring-1 ring-inset ring-brand/20 dark:border-brand/55 dark:bg-card/[0.97]"
      : "border-border/80 bg-card/94 shadow-lg dark:border-border/70 dark:bg-card/88",
  );

  if (item.kind === "service") {
    const title =
      locale === "ar" ? item.titleAr : item.titleEn || item.titleAr;
    const description =
      locale === "ar"
        ? item.descriptionAr
        : item.descriptionEn || item.descriptionAr;
    const categoryName =
      locale === "ar"
        ? item.categoryNameAr || item.categoryNameEn
        : item.categoryNameEn || item.categoryNameAr;
    const formattedPrice = formatServicePrice(
      item.priceAmount,
      item.currencyCode,
      item.pricingUnit,
      locale,
      item.pricingModel,
    );

    return (
      <article className={cardShellClass}>
        {/* Top luminous hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-brand/60 to-transparent"
        />

        {/* Cover Media */}
        <div className="relative h-40 w-full shrink-0 overflow-hidden border-b border-border/70 bg-emerald-surface-gradient sm:h-44">
          <ShowcaseCoverImage
            src={item.coverImageUrl}
            alt={title}
            fallbackIcon="service"
          />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-background/75 via-transparent to-transparent"
          />

          <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
            <Badge
              variant="secondary"
              className="border border-border/70 bg-card/94 text-[11px] font-semibold text-foreground shadow-xs"
            >
              <Briefcase className="size-3 text-brand" aria-hidden="true" />
              <span>{categoryName ?? tShowcase("serviceTag")}</span>
            </Badge>

            {item.providerRating !== null && item.providerReviewCount > 0 ? (
              <Badge
                variant="secondary"
                className="font-numeric border border-brand/25 bg-card/95 text-[11px] font-semibold text-foreground shadow-xs"
              >
                <Star
                  className="size-3 fill-brand text-brand"
                  aria-hidden="true"
                />
                <span>{item.providerRating.toFixed(1)}</span>
              </Badge>
            ) : null}
          </div>
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
          <div className="space-y-2">
            <Heading
              variant="subsection"
              as="h3"
              className="line-clamp-2 text-base font-bold leading-snug text-foreground"
            >
              {title}
            </Heading>
            <Text
              variant="muted"
              className="line-clamp-2 text-xs leading-relaxed sm:text-sm"
            >
              {description}
            </Text>
          </div>

          <div className="space-y-3 pt-3">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <div className="flex min-w-0 items-center gap-2">
                <Avatar size="sm" className="size-7 ring-1 ring-border">
                  {item.providerAvatarUrl ? (
                    <AvatarImage
                      src={item.providerAvatarUrl}
                      alt={item.providerDisplayName}
                    />
                  ) : null}
                  <AvatarFallback className="text-[10px] font-semibold">
                    {getProfileInitials(item.providerDisplayName)}
                  </AvatarFallback>
                </Avatar>
                <span className="truncate font-medium text-foreground">
                  {item.providerDisplayName}
                </span>
                {item.providerIsVerified ? (
                  <CheckCircle2
                    className="size-3.5 shrink-0 text-brand"
                    aria-label={tShowcase("verifiedBadge")}
                  />
                ) : null}
              </div>

              {item.city ? (
                <span className="inline-flex shrink-0 items-center gap-1">
                  <MapPin className="size-3 text-brand" aria-hidden="true" />
                  <span>{item.city}</span>
                </span>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-3">
              <span className="font-numeric text-sm font-bold text-brand-text">
                {formattedPrice}
              </span>

              <Button asChild size="sm" variant="brand" className="h-8 gap-1.5 px-3 text-xs">
                <Link
                  href={`${ROUTES.services}/${item.id}`}
                  tabIndex={isActive ? 0 : -1}
                >
                  <span>{tShowcase("viewService")}</span>
                  <ArrowRight
                    className="size-3.5 rtl:rotate-180"
                    aria-hidden="true"
                  />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </article>
    );
  }

  if (item.kind === "portfolio") {
    const categoryName =
      locale === "ar"
        ? item.categoryNameAr || item.categoryNameEn
        : item.categoryNameEn || item.categoryNameAr;

    return (
      <article className={cardShellClass}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-brand/60 to-transparent"
        />

        <div className="relative h-44 w-full shrink-0 overflow-hidden border-b border-border/70 bg-emerald-surface-gradient sm:h-48">
          <ShowcaseCoverImage
            src={item.imageUrl}
            alt={item.title}
            fallbackIcon="portfolio"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-background/75 via-transparent to-transparent"
          />
          <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
            <Badge
              variant="secondary"
              className="border border-border/70 bg-card/94 text-[11px] font-semibold text-foreground shadow-xs"
            >
              <FolderKanban className="size-3 text-brand" aria-hidden="true" />
              <span>{tShowcase("portfolioTag")}</span>
            </Badge>
            {categoryName ? (
              <Badge
                variant="outline"
                className="border-border/70 bg-card/92 text-[11px] text-foreground"
              >
                {categoryName}
              </Badge>
            ) : null}
          </div>
        </div>

        <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
          <div className="space-y-2">
            <Heading
              variant="subsection"
              as="h3"
              className="line-clamp-2 text-base font-bold leading-snug text-foreground"
            >
              {item.title}
            </Heading>
            {item.description ? (
              <Text
                variant="muted"
                className="line-clamp-2 text-xs leading-relaxed sm:text-sm"
              >
                {item.description}
              </Text>
            ) : null}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-3">
            <div className="flex min-w-0 items-center gap-2">
              <Avatar size="sm" className="size-7 ring-1 ring-border">
                {item.providerAvatarUrl ? (
                  <AvatarImage
                    src={item.providerAvatarUrl}
                    alt={item.providerDisplayName}
                  />
                ) : null}
                <AvatarFallback className="text-[10px] font-semibold">
                  {getProfileInitials(item.providerDisplayName)}
                </AvatarFallback>
              </Avatar>
              <span className="truncate text-xs font-semibold text-foreground">
                {item.providerDisplayName}
              </span>
              {item.providerIsVerified ? (
                <CheckCircle2
                  className="size-3.5 shrink-0 text-brand"
                  aria-label={tShowcase("verifiedBadge")}
                />
              ) : null}
            </div>

            <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 px-3 text-xs">
              <Link
                href={`${ROUTES.providers}/${item.providerSlug}`}
                tabIndex={isActive ? 0 : -1}
              >
                <span>{tShowcase("viewWork")}</span>
                <ArrowRight
                  className="size-3.5 rtl:rotate-180"
                  aria-hidden="true"
                />
              </Link>
            </Button>
          </div>
        </div>
      </article>
    );
  }

  // Provider showcase card
  const headline =
    locale === "ar"
      ? item.headlineAr || item.headlineEn
      : item.headlineEn || item.headlineAr;
  const categoryName =
    locale === "ar"
      ? item.categoryNameAr || item.categoryNameEn
      : item.categoryNameEn || item.categoryNameAr;
  const locationText = [item.city, item.area].filter(Boolean).join(" — ");

  return (
    <article className={cardShellClass}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-brand/60 to-transparent"
      />

      {/* Architectural Petrol Surface Banner */}
      <div className="relative h-24 w-full shrink-0 overflow-hidden border-b border-border/70 bg-emerald-surface-gradient">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              "radial-gradient(ellipse 75% 95% at 85% 20%, color-mix(in srgb, var(--scene-accent-light) 26%, transparent), transparent 68%)",
          }}
        />
        <div className="relative z-10 flex items-center justify-between px-4 pt-3.5">
          <Badge
            variant="secondary"
            className="border border-brand/25 bg-card/94 text-[11px] font-semibold text-brand-text"
          >
            <Sparkles className="size-3 text-brand" aria-hidden="true" />
            <span>{categoryName ?? tShowcase("providerTag")}</span>
          </Badge>

          {item.isAvailable ? (
            <Badge
              variant="brand"
              className="text-[11px] font-medium"
            >
              {tShowcase("availableBadge")}
            </Badge>
          ) : null}
        </div>
      </div>

      {/* Content */}
      <div className="relative flex flex-1 flex-col justify-between p-4 pt-0 sm:p-5 sm:pt-0">
        <div className="space-y-3">
          <div className="-mt-8 flex items-end justify-between gap-3">
            <Avatar
              size="lg"
              className="size-16 border-2 border-card bg-surface shadow-md ring-2 ring-brand/25"
            >
              {item.avatarUrl ? (
                <AvatarImage src={item.avatarUrl} alt={item.displayName} />
              ) : null}
              <AvatarFallback className="text-base font-bold">
                {getProfileInitials(item.displayName)}
              </AvatarFallback>
            </Avatar>

            {item.rating !== null && item.reviewCount > 0 ? (
              <div className="inline-flex items-center gap-1 rounded-full border border-brand/25 bg-brand-subtle/80 px-2.5 py-1 text-xs font-semibold text-brand-text font-numeric">
                <Star className="size-3.5 fill-brand text-brand" aria-hidden="true" />
                <span>{item.rating.toFixed(1)}</span>
                <span className="text-muted-foreground">
                  ({item.reviewCount})
                </span>
              </div>
            ) : null}
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-1.5">
              <Heading
                variant="subsection"
                as="h3"
                className="truncate text-base font-bold text-foreground"
              >
                {item.displayName}
              </Heading>
              {item.isVerified ? (
                <Badge variant="success" className="gap-1 px-1.5 py-0 text-[10px]">
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  <span>{tShowcase("verifiedBadge")}</span>
                </Badge>
              ) : null}
            </div>

            {headline ? (
              <Text
                variant="muted"
                className="line-clamp-2 text-xs leading-relaxed sm:text-sm"
              >
                {headline}
              </Text>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            {locationText ? (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3.5 text-brand" aria-hidden="true" />
                <span>{locationText}</span>
              </span>
            ) : null}
            {item.yearsOfExperience > 0 ? (
              <span className="inline-flex items-center gap-1 font-numeric">
                <Briefcase className="size-3.5 text-brand" aria-hidden="true" />
                <span>
                  {tShowcase("yearsExp", { years: item.yearsOfExperience })}
                </span>
              </span>
            ) : null}
          </div>

          {item.skills.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {item.skills.map((skill) => (
                <span
                  key={skill}
                  className="rounded-md border border-border/80 bg-surface/85 px-2 py-0.5 text-[11px] text-foreground/90"
                >
                  {skill}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end border-t border-border/70 pt-3">
          <Button asChild size="sm" variant="brand" className="h-8 gap-1.5 px-3.5 text-xs">
            <Link
              href={`${ROUTES.providers}/${item.slug}`}
              tabIndex={isActive ? 0 : -1}
            >
              <span>{tShowcase("viewProfile")}</span>
              <ArrowRight
                className="size-3.5 rtl:rotate-180"
                aria-hidden="true"
              />
            </Link>
          </Button>
        </div>
      </div>
    </article>
  );
});
