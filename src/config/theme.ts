/**
 * Centralized Design System metadata and semantic token catalog.
 *
 * All visual values live in CSS variables inside `src/styles/globals.css` so
 * Light Mode (:root) and Dark Mode (.dark) are driven from a single source of
 * truth without hardcoded colors in component code.
 */

export type ThemeMode = "light" | "dark";

export const STORAGE_THEME_KEY = "masarak-theme";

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
 * Dark Mode Palette — "Dark Emerald & Glowing Turquoise" (T-030)
 */
export const BRAND_EMERALD_PALETTE = {
  spaceBlack: "#040A0C",
  nightGreen: "#0A201C",
  deepGreen: "#13342B",
  forestGreen: "#144134",
  darkEmerald: "#1D5D48",
  glowingTurquoise: "#26B793",
} as const;

/**
 * Light Mode Palette — "Emerald Daylight"
 */
export const BRAND_LIGHT_EMERALD_PALETTE = {
  mainBackground: "#F5FAF7",
  secondaryBackground: "#EAF3EE",
  surfaceCards: "#FFFFFF",
  primaryText: "#10251D",
  secondaryText: "#52675D",
  primaryGreen: "#176B50",
  secondaryGreen: "#238B68",
  accentTurquoise: "#168F79",
  borders: "#DCE9E1",
} as const;

export const SEMANTIC_COLOR_TOKENS: readonly ColorTokenSpec[] = [
  {
    id: "background",
    name: "Background",
    cssVar: "--background",
    bgClass: "bg-background",
    textClass: "text-foreground",
    role: "Main page canvas: Emerald Mist #F5FAF7 in Light Mode, Space Black #040A0C in Dark Mode.",
  },
  {
    id: "surface",
    name: "Surface",
    cssVar: "--surface",
    bgClass: "bg-surface",
    textClass: "text-surface-foreground",
    role: "Secondary background: Pale Sage #EAF3EE in Light Mode, Deep Green #13342B in Dark Mode.",
  },
  {
    id: "card",
    name: "Card",
    cssVar: "--card",
    bgClass: "bg-card",
    textClass: "text-card-foreground",
    role: "Cards and listings: Clean White #FFFFFF in Light Mode, Night Green #0A201C in Dark Mode.",
  },
  {
    id: "primary",
    name: "Primary",
    cssVar: "--primary",
    bgClass: "bg-primary",
    textClass: "text-primary-foreground",
    role: "Primary Green #176B50 in Light Mode, Glowing Turquoise #26B793 in Dark Mode.",
  },
  {
    id: "brand",
    name: "Brand Emerald",
    cssVar: "--brand",
    bgClass: "bg-brand",
    textClass: "text-brand-foreground",
    role: "Primary Green #176B50 / Secondary Green #238B68 in Light Mode, Glowing Turquoise #26B793 in Dark Mode.",
  },
  {
    id: "secondary",
    name: "Secondary",
    cssVar: "--secondary",
    bgClass: "bg-secondary",
    textClass: "text-secondary-foreground",
    role: "Pale Emerald #EAF3EE in Light Mode, Forest Green #144134 in Dark Mode.",
  },
  {
    id: "muted",
    name: "Muted",
    cssVar: "--muted",
    bgClass: "bg-muted",
    textClass: "text-muted-foreground",
    role: "Secondary text #52675D on #EAF3EE in Light Mode, Sage-Mint #9CC7BC on #13342B in Dark Mode.",
  },
  {
    id: "accent",
    name: "Accent",
    cssVar: "--accent",
    bgClass: "bg-accent",
    textClass: "text-accent-foreground",
    role: "Accent Turquoise #168F79 in Light Mode, Dark Emerald #1D5D48 in Dark Mode.",
  },
  {
    id: "success",
    name: "Success",
    cssVar: "--success",
    bgClass: "bg-success",
    textClass: "text-success-foreground",
    role: "Success #176B50 in Light Mode, #26B793 in Dark Mode: verified credentials and completed requests.",
  },
  {
    id: "warning",
    name: "Warning",
    cssVar: "--warning",
    bgClass: "bg-warning",
    textClass: "text-warning-foreground",
    role: "Warning #B87514 in Light Mode, #F0B429 in Dark Mode: pending reviews and cautions.",
  },
  {
    id: "information",
    name: "Information",
    cssVar: "--info",
    bgClass: "bg-info",
    textClass: "text-info-foreground",
    role: "Information #16728F in Light Mode, #38BDF8 in Dark Mode: neutral guidance and status tips.",
  },
  {
    id: "destructive",
    name: "Error / Destructive",
    cssVar: "--destructive",
    bgClass: "bg-destructive",
    textClass: "text-destructive-foreground",
    role: "Error #C83E3B in Light Mode, #F06565 in Dark Mode: critical errors and cancellations.",
  },
  {
    id: "borderInput",
    name: "Border & Input",
    cssVar: "--border / --input",
    bgClass: "bg-border",
    textClass: "text-foreground",
    role: "Crisp #DCE9E1 / #B8D0C3 borders in Light Mode, Forest Green #144134 / Dark Emerald #1D5D48 in Dark Mode.",
  },
] as const;
