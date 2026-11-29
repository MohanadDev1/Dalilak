"use client";

import * as React from "react";
import { Moon, Sun } from "lucide-react";
import { useTranslations } from "next-intl";

import { useTheme } from "@/components/shared/theme-provider";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface ThemeToggleProps {
  className?: string;
}

/**
 * Accessible Light / Dark Mode toggle control with pure-CSS theme icon switching.
 * - Uses `dark:hidden` / `hidden dark:inline-flex` so the correct Sun/Moon icon
 *   and label match `THEME_INIT_SCRIPT` synchronously before first paint (zero flash).
 * - Avoids pulling `motion/react` or `@radix-ui/react-tooltip` into the global header bundle.
 */
export function ThemeToggle({ className }: ThemeToggleProps) {
  const { theme, toggleTheme, mounted } = useTheme();
  const tTheme = useTranslations("Common.theme");

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={toggleTheme}
      title={tTheme("tooltip")}
      aria-label={tTheme("toggleLabel")}
      aria-pressed={mounted ? theme === "dark" : undefined}
      className={cn(
        "relative gap-2 border-border bg-card/80 px-2.5 sm:px-3 text-foreground hover:border-primary/40 hover:bg-surface",
        className,
      )}
    >
      <span className="relative flex size-4 items-center justify-center overflow-hidden">
        <span className="hidden dark:inline-flex items-center justify-center text-primary transition-transform duration-200 motion-reduce:transition-none">
          <Moon className="size-4" aria-hidden="true" />
        </span>
        <span className="inline-flex dark:hidden items-center justify-center text-primary transition-transform duration-200 motion-reduce:transition-none">
          <Sun className="size-4" aria-hidden="true" />
        </span>
      </span>

      <span className="hidden dark:sm:inline text-xs font-medium">
        {tTheme("dark")}
      </span>
      <span className="hidden sm:inline dark:hidden text-xs font-medium">
        {tTheme("light")}
      </span>
    </Button>
  );
}
