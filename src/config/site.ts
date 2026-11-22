import { DEFAULT_LOCALE, LOCALE_DIRECTIONS, SUPPORTED_LOCALES } from "@/lib/constants";
import { env } from "@/lib/env";

/**
 * Centralized, non-secret site configuration.
 */
export const siteConfig = {
  name: "MASARIK",
  description:
    "A local skills marketplace connecting people with trusted service providers.",
  url: env.NEXT_PUBLIC_SITE_URL,
  defaultLocale: DEFAULT_LOCALE,
  locales: SUPPORTED_LOCALES,
  directions: LOCALE_DIRECTIONS,
  team: {
    nameAr: "سوفت ديفز",
    nameEn: "SoftDevs",
  },
  ownerDemo: {
    displayName: "مهند هاني",
    username: "mohaned",
    phone: "7730300064",
  },
} as const;

export type SiteConfig = typeof siteConfig;
