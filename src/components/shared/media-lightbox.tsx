"use client";

import * as React from "react";
import Image from "next/image";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, ExternalLink, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/typography";
import {
  MOTION_DURATION,
  MOTION_EASING,
  REDUCED_MOTION_TRANSITION,
} from "@/lib/motion";
import { cn } from "@/lib/utils";
import { trapFocusOnTab } from "@/lib/utils/focus-trap";
import { shouldBypassImageOptimization } from "@/lib/utils/image";

export interface MediaLightboxItem {
  id: string;
  imageUrl: string;
  title: string;
  description?: string | null;
  metaLabel?: string | null;
  externalHref?: string | null;
  externalLabel?: string | null;
}

export interface MediaLightboxProps {
  items: readonly MediaLightboxItem[];
  activeIndex: number | null;
  onActiveIndexChange: (nextIndex: number | null) => void;
  isRtl?: boolean;
  labels: {
    close: string;
    previous: string;
    next: string;
    counter?: (current: number, total: number) => string;
  };
}

/**
 * Accessible emerald media & portfolio gallery lightbox (T-039).
 *
 * - Displays unmodified uploaded images cleanly (`object-contain`) with zero
 *   distortion or distracting 3D overlays.
 * - Uses shared Motion presets for smooth backdrop fade, modal entry/exit,
 *   and directional RTL/LTR image transitions.
 * - Full keyboard navigation (`Escape`, RTL-aware `ArrowLeft`/`ArrowRight`),
 *   focus trapping, and focus restoration to the invoking trigger.
 */
export function MediaLightbox({
  items,
  activeIndex,
  onActiveIndexChange,
  isRtl = false,
  labels,
}: MediaLightboxProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [isClient, setIsClient] = React.useState(false);
  const [direction, setDirection] = React.useState<1 | -1>(1);
  const dialogRef = React.useRef<HTMLDivElement | null>(null);
  const closeButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = React.useRef<HTMLElement | null>(null);

  const isOpen =
    activeIndex !== null && activeIndex >= 0 && activeIndex < items.length;
  const currentItem = isOpen ? items[activeIndex] : null;
  const hasMultiple = items.length > 1;

  React.useEffect(() => {
    if (isOpen && !isClient) {
      setIsClient(true);
    }
  }, [isOpen, isClient]);

  const handleClose = React.useCallback(() => {
    onActiveIndexChange(null);
  }, [onActiveIndexChange]);

  const handleStep = React.useCallback(
    (delta: 1 | -1) => {
      if (activeIndex === null || items.length <= 1) return;
      setDirection(delta);
      const next = (activeIndex + delta + items.length) % items.length;
      onActiveIndexChange(next);
    },
    [activeIndex, items.length, onActiveIndexChange],
  );

  // Capture & restore focus cleanly across open/close
  React.useEffect(() => {
    if (isOpen) {
      previousFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;

      const frame = window.requestAnimationFrame(() => {
        closeButtonRef.current?.focus();
      });
      return () => {
        window.cancelAnimationFrame(frame);
      };
    }

    if (previousFocusRef.current) {
      const target = previousFocusRef.current;
      previousFocusRef.current = null;
      window.requestAnimationFrame(() => {
        target.focus();
      });
    }
  }, [isOpen]);

  // Keyboard navigation (Escape, Tab focus trap, ArrowLeft/ArrowRight respecting RTL)
  React.useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        trapFocusOnTab(dialogRef.current, event);
      } else if (event.key === "Escape") {
        event.preventDefault();
        handleClose();
      } else if (event.key === "ArrowRight" && hasMultiple) {
        event.preventDefault();
        handleStep(isRtl ? -1 : 1);
      } else if (event.key === "ArrowLeft" && hasMultiple) {
        event.preventDefault();
        handleStep(isRtl ? 1 : -1);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, hasMultiple, isRtl, handleClose, handleStep]);

  if (!isClient) {
    return null;
  }

  const slideOffset = isRtl ? -direction * 24 : direction * 24;

  return createPortal(
    <AnimatePresence>
      {isOpen && currentItem ? (
        <div
          dir={isRtl ? "rtl" : "ltr"}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6"
        >
          {/* Backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={
              prefersReducedMotion
                ? REDUCED_MOTION_TRANSITION
                : { duration: MOTION_DURATION.fast, ease: MOTION_EASING.standard }
            }
            onClick={handleClose}
            aria-hidden="true"
            className="fixed inset-0 bg-overlay/85 backdrop-blur-md"
          />

          {/* Lightbox Dialog Container */}
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={currentItem.title}
            initial={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.96, y: 8 }
            }
            animate={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 1, scale: 1, y: 0 }
            }
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.97, y: 6 }
            }
            transition={
              prefersReducedMotion
                ? REDUCED_MOTION_TRANSITION
                : {
                    duration: MOTION_DURATION.standard,
                    ease: MOTION_EASING.standard,
                  }
            }
            className="relative z-10 flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-brand/30 bg-card/98 text-card-foreground shadow-2xl"
          >
            {/* Top Bar: Counter + Close Control */}
            <div className="flex items-center justify-between gap-3 border-b border-border/80 bg-surface/65 px-4 py-3 sm:px-5">
              <div className="flex min-w-0 items-center gap-2.5">
                {hasMultiple && labels.counter && activeIndex !== null ? (
                  <span className="font-numeric inline-flex shrink-0 items-center rounded-full border border-brand/30 bg-brand-subtle/80 px-2.5 py-0.5 text-xs font-semibold text-brand-text">
                    {labels.counter(activeIndex + 1, items.length)}
                  </span>
                ) : null}
                <h2 className="truncate text-sm sm:text-base font-semibold text-foreground">
                  {currentItem.title}
                </h2>
              </div>

              <button
                ref={closeButtonRef}
                type="button"
                onClick={handleClose}
                aria-label={labels.close}
                className="inline-flex size-9 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-card/80 text-muted-foreground transition-colors hover:border-brand/45 hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer"
              >
                <X className="size-4.5" aria-hidden="true" />
              </button>
            </div>

            {/* Unmodified Uploaded Image Stage */}
            <div className="relative flex min-h-[240px] flex-1 items-center justify-center overflow-hidden bg-background/90 p-3 sm:p-5">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={currentItem.id}
                  initial={
                    prefersReducedMotion
                      ? { opacity: 0 }
                      : { opacity: 0, x: slideOffset }
                  }
                  animate={{ opacity: 1, x: 0 }}
                  exit={
                    prefersReducedMotion
                      ? { opacity: 0 }
                      : { opacity: 0, x: -slideOffset }
                  }
                  transition={
                    prefersReducedMotion
                      ? REDUCED_MOTION_TRANSITION
                      : {
                          duration: MOTION_DURATION.standard,
                          ease: MOTION_EASING.standard,
                        }
                  }
                  className="relative flex h-[62dvh] w-full items-center justify-center"
                >
                  <Image
                    src={currentItem.imageUrl}
                    alt={currentItem.title}
                    fill
                    sizes="(max-width: 768px) 95vw, 85vw"
                    unoptimized={shouldBypassImageOptimization(
                      currentItem.imageUrl,
                    )}
                    className="rounded-lg object-contain drop-shadow-lg"
                  />
                </motion.div>
              </AnimatePresence>

              {/* Previous / Next Gallery Controls */}
              {hasMultiple ? (
                <>
                  <button
                    type="button"
                    onClick={() => handleStep(-1)}
                    aria-label={labels.previous}
                    className={cn(
                      "absolute start-3 top-1/2 -translate-y-1/2 inline-flex size-10 items-center justify-center rounded-full border border-border/80 bg-card/90 text-foreground shadow-md backdrop-blur-sm transition-colors hover:border-brand/50 hover:bg-brand-subtle hover:text-brand-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                    )}
                  >
                    <ChevronLeft
                      className="size-5 rtl:rotate-180"
                      aria-hidden="true"
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStep(1)}
                    aria-label={labels.next}
                    className={cn(
                      "absolute end-3 top-1/2 -translate-y-1/2 inline-flex size-10 items-center justify-center rounded-full border border-border/80 bg-card/90 text-foreground shadow-md backdrop-blur-sm transition-colors hover:border-brand/50 hover:bg-brand-subtle hover:text-brand-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                    )}
                  >
                    <ChevronRight
                      className="size-5 rtl:rotate-180"
                      aria-hidden="true"
                    />
                  </button>
                </>
              ) : null}
            </div>

            {/* Project Details & External Link Footer */}
            {(currentItem.description ||
              currentItem.metaLabel ||
              currentItem.externalHref) && (
              <div
                data-lenis-prevent=""
                className="max-h-40 overflow-y-auto border-t border-border/80 bg-surface/55 px-4 py-3.5 sm:px-5 space-y-2"
              >
                {currentItem.description ? (
                  <Text className="text-xs sm:text-sm leading-relaxed text-foreground/95 whitespace-pre-line">
                    {currentItem.description}
                  </Text>
                ) : null}

                {(currentItem.metaLabel || currentItem.externalHref) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {currentItem.metaLabel ? (
                      <span className="text-xs text-muted-foreground">
                        {currentItem.metaLabel}
                      </span>
                    ) : (
                      <span />
                    )}

                    {currentItem.externalHref && currentItem.externalLabel ? (
                      <Button asChild size="sm" variant="outline" className="gap-1.5">
                        <a
                          href={currentItem.externalHref}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <span>{currentItem.externalLabel}</span>
                          <ExternalLink className="size-3.5" aria-hidden="true" />
                        </a>
                      </Button>
                    ) : null}
                  </div>
                )}
              </div>
            )}
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}
