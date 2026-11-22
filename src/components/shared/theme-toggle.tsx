"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";

import { useTheme } from "@/components/shared/theme-provider";
import {
  Button,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui";
import { createIconSwapVariants } from "@/lib/motion";
import { cn } from "@/lib/utils";

export interface ThemeToggleProps {
  className?: string;
}

/**
 * Accessible Light / Dark Mode toggle control with smooth icon transition.
 * - Displays a recognizable Sun icon for Light Mode and Moon icon for Dark Mode.
 * - Uses centralized `createIconSwapVariants` from `@/lib/motion` (no inline animation configs).
 * - Supports full keyboard interaction, screen-reader labels, and reduced motion.
 */
export function ThemeToggle({ className }: ThemeToggleProps) {
  const { theme, toggleTheme, mounted } = useTheme();
  const tTheme = useTranslations("Common.theme");
  const prefersReducedMotion = Boolean(useReducedMotion());

  const isDark = mounted ? theme === "dark" : true;

  const moonVariants = React.useMemo(
    () =>
      createIconSwapVariants({
        direction: "cw",
        reducedMotion: prefersReducedMotion,
      }),
    [prefersReducedMotion],
  );

  const sunVariants = React.useMemo(
    () =>
      createIconSwapVariants({
        direction: "ccw",
        reducedMotion: prefersReducedMotion,
      }),
    [prefersReducedMotion],
  );

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={toggleTheme}
          aria-label={tTheme("toggleLabel")}
          aria-pressed={mounted ? isDark : undefined}
          className={cn(
            "relative gap-2 border-border bg-card/80 px-2.5 sm:px-3 text-foreground hover:border-primary/40 hover:bg-surface",
            className,
          )}
        >
          <span className="relative flex size-4 items-center justify-center overflow-hidden">
            <AnimatePresence mode="wait" initial={false}>
              {isDark ? (
                <motion.span
                  key="dark-moon"
                  variants={moonVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="flex items-center justify-center text-primary"
                >
                  <Moon className="size-4" aria-hidden="true" />
                </motion.span>
              ) : (
                <motion.span
                  key="light-sun"
                  variants={sunVariants}
                  initial="hidden"
                  animate="visible"
                  exit="exit"
                  className="flex items-center justify-center text-primary"
                >
                  <Sun className="size-4" aria-hidden="true" />
                </motion.span>
              )}
            </AnimatePresence>
          </span>

          <span className="hidden sm:inline text-xs font-medium">
            {isDark ? tTheme("dark") : tTheme("light")}
          </span>
        </Button>
      </TooltipTrigger>
      <TooltipContent>{tTheme("tooltip")}</TooltipContent>
    </Tooltip>
  );
}
