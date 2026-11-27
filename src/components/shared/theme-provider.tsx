"use client";

import * as React from "react";
import { MotionConfig } from "motion/react";

import { STORAGE_THEME_KEY, type ThemeMode } from "@/config/theme";
import { MOTION_TRANSITION } from "@/lib/motion";
import type { Direction, Locale } from "@/types";

interface ThemeContextValue {
  theme: ThemeMode;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  direction: Direction;
  mounted: boolean;
}

const ThemeContext = React.createContext<ThemeContextValue | undefined>(
  undefined,
);

export interface ThemeProviderProps {
  children: React.ReactNode;
  defaultTheme?: ThemeMode;
  locale: Locale;
  direction: Direction;
}

function applyThemeToDocument(mode: ThemeMode): void {
  const root = document.documentElement;
  root.classList.toggle("dark", mode === "dark");
  root.style.colorScheme = mode;
}

function resolveSystemTheme(): ThemeMode {
  if (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function"
  ) {
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  }
  return "dark";
}

/**
 * Centralized Theme Provider synchronized with:
 * 1. Saved manual user preference in `localStorage` (`dalilak-theme`).
 * 2. Operating system `prefers-color-scheme` preference on first visit (and live OS changes if no manual override exists).
 * 3. Active locale (`lang`) and document reading direction (`dir="rtl"` for `ar`, `dir="ltr"` for `en`).
 */
export function ThemeProvider({
  children,
  defaultTheme = "dark",
  locale,
  direction,
}: ThemeProviderProps) {
  const [theme, setThemeState] = React.useState<ThemeMode>(defaultTheme);
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);

    let savedTheme: string | null = null;
    try {
      savedTheme =
        window.localStorage.getItem(STORAGE_THEME_KEY) ??
        window.localStorage.getItem("masarak-theme");
    } catch {
      savedTheme = null;
    }

    if (savedTheme === "light" || savedTheme === "dark") {
      setThemeState(savedTheme);
      applyThemeToDocument(savedTheme);
      return;
    }

    // No manual preference saved yet: follow the operating system preference
    const initialOsTheme = resolveSystemTheme();
    setThemeState(initialOsTheme);
    applyThemeToDocument(initialOsTheme);

    if (typeof window.matchMedia !== "function") {
      return;
    }

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleSystemChange = (event: MediaQueryListEvent) => {
      try {
        const currentSaved = window.localStorage.getItem(STORAGE_THEME_KEY);
        if (currentSaved === "light" || currentSaved === "dark") {
          return;
        }
      } catch {
        // Ignore storage read errors
      }
      const nextOsTheme: ThemeMode = event.matches ? "dark" : "light";
      setThemeState(nextOsTheme);
      applyThemeToDocument(nextOsTheme);
    };

    mediaQuery.addEventListener("change", handleSystemChange);
    return () => {
      mediaQuery.removeEventListener("change", handleSystemChange);
    };
  }, []);

  React.useEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = direction;
  }, [locale, direction]);

  const setTheme = React.useCallback((nextTheme: ThemeMode) => {
    setThemeState(nextTheme);
    applyThemeToDocument(nextTheme);
    try {
      window.localStorage.setItem(STORAGE_THEME_KEY, nextTheme);
    } catch {
      // Ignore storage write errors in restricted browsing modes
    }
  }, []);

  const toggleTheme = React.useCallback(() => {
    setThemeState((prev) => {
      const nextTheme: ThemeMode = prev === "light" ? "dark" : "light";
      applyThemeToDocument(nextTheme);
      try {
        window.localStorage.setItem(STORAGE_THEME_KEY, nextTheme);
      } catch {
        // Ignore storage write errors
      }
      return nextTheme;
    });
  }, []);

  const value = React.useMemo(
    () => ({
      theme,
      setTheme,
      toggleTheme,
      direction,
      mounted,
    }),
    [theme, setTheme, toggleTheme, direction, mounted],
  );

  return (
    <ThemeContext.Provider value={value}>
      <MotionConfig
        reducedMotion="user"
        transition={MOTION_TRANSITION.standard}
      >
        {children}
      </MotionConfig>
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const context = React.useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}
