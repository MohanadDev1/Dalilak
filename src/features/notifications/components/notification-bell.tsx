"use client";

import * as React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Bell } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui";
import {
  MOTION_DURATION,
  MOTION_EASING,
  REDUCED_MOTION_TRANSITION,
} from "@/lib/motion";
import { cn } from "@/lib/utils";

export interface NotificationBellProps {
  unreadCount: number;
  isOpen?: boolean;
  onClick?: () => void;
  className?: string;
}

export function NotificationBell({
  unreadCount,
  isOpen = false,
  onClick,
  className,
}: NotificationBellProps) {
  const tNotif = useTranslations("Notifications");
  const prefersReducedMotion = Boolean(useReducedMotion());
  const displayCount = unreadCount > 99 ? "99+" : String(unreadCount);

  return (
    <motion.div
      whileTap={prefersReducedMotion ? undefined : { scale: 0.94 }}
      transition={
        prefersReducedMotion
          ? REDUCED_MOTION_TRANSITION
          : { duration: MOTION_DURATION.instant, ease: MOTION_EASING.micro }
      }
      className="inline-flex"
    >
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label={tNotif("bellAriaLabel")}
        aria-expanded={isOpen}
        aria-haspopup="dialog"
        onClick={onClick}
        className={cn(
          "relative inline-flex size-9 items-center justify-center rounded-full border border-transparent p-0 transition-[background-color,border-color,color] duration-150 hover:border-border/80 hover:bg-surface/90",
          isOpen &&
            "border-brand/30 bg-brand-subtle/75 text-brand-text shadow-2xs",
          className,
        )}
      >
        <Bell className="size-4.5" aria-hidden="true" />

        <AnimatePresence initial={false}>
          {unreadCount > 0 && (
            <motion.span
              key="unread-badge"
              initial={
                prefersReducedMotion
                  ? { opacity: 1 }
                  : { opacity: 0, scale: 0.65 }
              }
              animate={{ opacity: 1, scale: 1 }}
              exit={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, scale: 0.65 }
              }
              transition={
                prefersReducedMotion
                  ? REDUCED_MOTION_TRANSITION
                  : { duration: MOTION_DURATION.fast, ease: MOTION_EASING.micro }
              }
              aria-live="polite"
              className="font-numeric absolute -top-0.5 -end-0.5 flex h-4.5 min-w-4.5 items-center justify-center rounded-full bg-brand px-1 text-[10px] font-bold leading-none text-brand-foreground shadow-xs ring-2 ring-background"
            >
              {displayCount}
            </motion.span>
          )}
        </AnimatePresence>
      </Button>
    </motion.div>
  );
}
