import { defineRouting } from "next-intl/routing";

import {
  DEFAULT_LOCALE,
  LOCALE_DIRECTIONS,
  SUPPORTED_LOCALES,
} from "@/lib/constants";
import type { Direction, Locale } from "@/types";

/**
 * Centralized routing configuration for `next-intl`.
 *
 * - `ar` (Arabic) is the default locale.
 * - `en` (English) is fully supported.
 * - `localePrefix: "always"` guarantees explicit `/ar` and `/en` URL prefixes
 *   for SEO clarity and deterministic locale switching.
 */
export const routing = defineRouting({
  locales: SUPPORTED_LOCALES,
  defaultLocale: DEFAULT_LOCALE,
  localePrefix: "always",
  localeDetection: false,
});

/**
 * Type guard verifying whether an arbitrary string is a supported `Locale`.
 */
export function isValidLocale(value: string): value is Locale {
  return (SUPPORTED_LOCALES as readonly string[]).includes(value);
}

/**
 * Returns the text direction (`"rtl"` or `"ltr"`) for a given `Locale`.
 */
export function getLocaleDirection(locale: Locale): Direction {
  return LOCALE_DIRECTIONS[locale];
}

/**
 * Safely resolves the document direction (`"rtl"` or `"ltr"`) for an arbitrary
 * locale string, falling back to the default locale (`"ar"` -> `"rtl"`).
 */
export function resolveLocaleDirection(value: string | undefined): Direction {
  const locale = value && isValidLocale(value) ? value : DEFAULT_LOCALE;
  return LOCALE_DIRECTIONS[locale];
}
