"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, CheckCircle2, Mail, ShieldCheck, Sparkles } from "lucide-react";

import { MOTION_EASING } from "@/lib/motion";
import { cn } from "@/lib/utils";

export interface ActionLoadingStep {
  label: string;
  state: "done" | "active" | "pending";
}

export interface ActionLoadingBannerProps {
  /** Controls visibility with smooth AnimatePresence entry/exit. */
  active: boolean;
  /** Semantic visual phase icon and accent styling. */
  phase?: "submitting" | "verifying" | "sending" | "redirecting";
  /** Primary localized status headline. */
  title: string;
  /** Optional secondary reassuring message. */
  description?: string;
  /** Optional compact multi-step progress chips. */
  steps?: readonly ActionLoadingStep[];
  className?: string;
}

/**
 * Engaging, lightweight inline action & transition feedback banner.
 * Uses pure GPU-composited Petrol Blue & Silver shimmer and Motion crossfades
 * while strictly honoring `prefers-reduced-motion` and RTL/LTR directionality.
 */
export function ActionLoadingBanner({
  active,
  phase = "submitting",
  title,
  description,
  steps,
  className,
}: ActionLoadingBannerProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());

  const PhaseIcon =
    phase === "redirecting"
      ? CheckCircle2
      : phase === "sending"
        ? Mail
        : phase === "verifying"
          ? ShieldCheck
          : Sparkles;

  return (
    <AnimatePresence initial={false}>
      {active && (
        <motion.div
          key="dalilak-action-banner"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          initial={
            prefersReducedMotion
              ? { opacity: 1 }
              : { opacity: 0, y: -6, scale: 0.99 }
          }
          animate={
            prefersReducedMotion
              ? { opacity: 1 }
              : { opacity: 1, y: 0, scale: 1 }
          }
          exit={
            prefersReducedMotion
              ? { opacity: 0 }
              : { opacity: 0, y: -4, scale: 0.99 }
          }
          transition={{
            duration: prefersReducedMotion ? 0 : 0.22,
            ease: MOTION_EASING.standard,
          }}
          className={cn(
            "relative overflow-hidden rounded-xl border border-brand/30 bg-brand-subtle/60 px-3.5 py-3 shadow-xs ring-1 ring-inset ring-brand/10 backdrop-blur-xs",
            className,
          )}
        >
          {/* Top indeterminate Petrol Blue shimmer track (GPU-composited) */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[2.5px] overflow-hidden bg-brand/15"
          >
            <div className="dalilak-indeterminate-bar h-full w-2/5 rounded-full bg-gradient-to-r rtl:bg-gradient-to-l from-transparent via-brand to-accent" />
          </div>

          <div className="flex items-start gap-3">
            {/* Compact breathing Petrol emblem */}
            <div className="relative mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-brand/30 bg-card/90 text-brand-text shadow-2xs">
              <span
                aria-hidden="true"
                className="dalilak-pulse-ring absolute -inset-0.5 rounded-lg border border-brand/40"
              />
              <PhaseIcon
                className="relative z-10 size-4 text-brand"
                aria-hidden="true"
              />
            </div>

            <div className="min-w-0 flex-1 space-y-1">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={`${phase}:${title}`}
                  initial={
                    prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 4 }
                  }
                  animate={{ opacity: 1, y: 0 }}
                  exit={
                    prefersReducedMotion
                      ? { opacity: 0 }
                      : { opacity: 0, y: -4 }
                  }
                  transition={{
                    duration: prefersReducedMotion ? 0 : 0.16,
                    ease: MOTION_EASING.standard,
                  }}
                  className="space-y-0.5"
                >
                  <p className="text-xs sm:text-[13px] font-semibold leading-snug text-foreground">
                    {title}
                  </p>
                  {description && (
                    <p className="text-[11px] sm:text-xs leading-relaxed text-muted-foreground">
                      {description}
                    </p>
                  )}
                </motion.div>
              </AnimatePresence>

              {steps && steps.length > 0 && (
                <ol className="flex flex-wrap items-center gap-1.5 pt-1.5">
                  {steps.map((step, index) => (
                    <li
                      key={step.label}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] sm:text-[11px] font-medium transition-colors duration-200",
                        step.state === "done"
                          ? "border-brand/35 bg-brand/15 text-brand-text"
                          : step.state === "active"
                            ? "border-brand/50 bg-card text-foreground shadow-2xs"
                            : "border-border/70 bg-surface/60 text-muted-foreground",
                      )}
                    >
                      {step.state === "done" ? (
                        <Check
                          className="size-3 text-brand shrink-0"
                          aria-hidden="true"
                        />
                      ) : step.state === "active" ? (
                        <span
                          aria-hidden="true"
                          className="size-1.5 rounded-full bg-brand animate-pulse motion-reduce:animate-none shrink-0"
                        />
                      ) : (
                        <span
                          dir="ltr"
                          aria-hidden="true"
                          className="font-numeric text-[10px] opacity-70"
                        >
                          {index + 1}
                        </span>
                      )}
                      <span>{step.label}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
