/**
 * Centralized Design System metadata and semantic token catalog (T-049).
 *
 * Official Dalilak Brand Identity: Petrol Blue & Silver.
 * All visual values live in CSS variables inside `src/styles/globals.css` so
 * Light Mode (:root) and Dark Mode (.dark) are driven from a single source of
 * truth without hardcoded colors in component code.
 */

export type ThemeMode = "light" | "dark";

export const STORAGE_THEME_KEY = "dalilak-theme";

export type ColorTokenId =
  | "background"
  | "surface"
  | "card"
  | "primary"
  | "brand"
  | "secondary"
  | "muted"
  | "accent"
  | "success"
  | "warning"
  | "information"
  | "destructive"
  | "borderInput";

export interface ColorTokenSpec {
  id: ColorTokenId;
  name: string;
  cssVar: string;
  bgClass: string;
  textClass?: string;
  role: string;
}

/**
 * Core Brand Palette — "Petrol Blue & Silver" (T-049)
 */
export const BRAND_PETROL_CORE_PALETTE = {
  deepPetrol: "#102A36",
  primaryPetrol: "#17485A",
  secondaryPetrolBlue: "#34798A",
  silver: "#C5D4D9",
  coolWhite: "#F4F7F8",
} as const;

/**
 * Light Mode Palette — "Petrol Daylight & Silver"
 */
export const BRAND_LIGHT_PETROL_PALETTE = {
  mainBackground: "#F4F7F8",
  secondaryBackground: "#EAF0F2",
  surfaceCards: "#FFFFFF",
  primaryText: "#102A36",
  secondaryText: "#52666F",
  primaryBrand: "#17485A",
  secondaryBrand: "#34798A",
  softAccentBackground: "#E2ECEF",
  borders: "#D5E0E4",
  mutedElements: "#C5D4D9",
} as const;

/**
 * Dark Mode Palette — "Deep Petrol & Luminous Silver"
 */
export const BRAND_DARK_PETROL_PALETTE = {
  mainBackground: "#0A151B",
  secondaryBackground: "#10232C",
  surfaceCards: "#142B35",
  elevatedSurface: "#193744",
  primaryText: "#F4F7F8",
  secondaryText: "#B1C2C9",
  primaryBrand: "#34798A",
  secondaryBrand: "#4B91A1",
  accent: "#78B2BE",
  borders: "#29434D",
} as const;

export const SEMANTIC_COLOR_TOKENS: readonly ColorTokenSpec[] = [
  {
    id: "background",
    name: "Background",
    cssVar: "--background",
    bgClass: "bg-background",
    textClass: "text-foreground",
    role: "Main page canvas: Cool White #F4F7F8 in Light Mode, Deep Ocean Petrol #0A151B in Dark Mode.",
  },
  {
    id: "surface",
    name: "Surface",
    cssVar: "--surface",
    bgClass: "bg-surface",
    textClass: "text-surface-foreground",
    role: "Secondary background: Cool Mist #EAF0F2 in Light Mode, Petrol Night #10232C in Dark Mode.",
  },
  {
    id: "card",
    name: "Card",
    cssVar: "--card",
    bgClass: "bg-card",
    textClass: "text-card-foreground",
    role: "Cards and listings: Pure White #FFFFFF in Light Mode, Petrol Slate #142B35 in Dark Mode.",
  },
  {
    id: "primary",
    name: "Primary Petrol",
    cssVar: "--primary",
    bgClass: "bg-primary",
    textClass: "text-primary-foreground",
    role: "Primary Petrol #17485A in Light Mode, Secondary Petrol Blue #34798A in Dark Mode.",
  },
  {
    id: "brand",
    name: "Brand Petrol",
    cssVar: "--brand",
    bgClass: "bg-brand",
    textClass: "text-brand-foreground",
    role: "Primary Petrol #17485A & Secondary Petrol Blue #34798A in Light Mode; #34798A / #4B91A1 / #78B2BE in Dark Mode.",
  },
  {
    id: "secondary",
    name: "Secondary",
    cssVar: "--secondary",
    bgClass: "bg-secondary",
    textClass: "text-secondary-foreground",
    role: "Cool Mist #EAF0F2 in Light Mode, Elevated Petrol #193744 in Dark Mode.",
  },
  {
    id: "muted",
    name: "Muted & Silver",
    cssVar: "--muted",
    bgClass: "bg-muted",
    textClass: "text-muted-foreground",
    role: "Secondary text #52666F on #EAF0F2 with Silver #C5D4D9 details in Light Mode; #B1C2C9 on #10232C in Dark Mode.",
  },
  {
    id: "accent",
    name: "Accent",
    cssVar: "--accent",
    bgClass: "bg-accent",
    textClass: "text-accent-foreground",
    role: "Secondary Petrol Blue #34798A with #E2ECEF soft tint in Light Mode, Ice Petrol Accent #78B2BE in Dark Mode.",
  },
  {
    id: "success",
    name: "Verified / Positive",
    cssVar: "--success",
    bgClass: "bg-success",
    textClass: "text-success-foreground",
    role: "Primary Petrol #17485A in Light Mode, Secondary Brand #4B91A1 in Dark Mode for verified credentials and completed states.",
  },
  {
    id: "warning",
    name: "Pending / Caution",
    cssVar: "--warning",
    bgClass: "bg-warning",
    textClass: "text-warning-foreground",
    role: "Slate Petrol #29434D in Light Mode, Silver #C5D4D9 in Dark Mode for pending states and neutral notices.",
  },
  {
    id: "information",
    name: "Information",
    cssVar: "--info",
    bgClass: "bg-info",
    textClass: "text-info-foreground",
    role: "Secondary Petrol Blue #34798A in Light Mode, Petrol Accent #78B2BE in Dark Mode for guidance and status cues.",
  },
  {
    id: "destructive",
    name: "Destructive / Critical",
    cssVar: "--destructive",
    bgClass: "bg-destructive",
    textClass: "text-destructive-foreground",
    role: "Deep Petrol #102A36 in Light Mode, Steel Petrol #29434D in Dark Mode for critical confirmations and cancellations.",
  },
  {
    id: "borderInput",
    name: "Border & Silver Input",
    cssVar: "--border / --input",
    bgClass: "bg-border",
    textClass: "text-foreground",
    role: "Borders #D5E0E4 and Silver #C5D4D9 inputs in Light Mode; #29434D borders in Dark Mode.",
  },
] as const;
