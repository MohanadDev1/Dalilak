import * as React from "react";
import {
  BarChart3,
  BookOpen,
  Briefcase,
  Calculator,
  Camera,
  ClipboardCheck,
  Code,
  Compass,
  Cpu,
  FileSpreadsheet,
  Film,
  Globe,
  GraduationCap,
  Languages,
  Layers,
  Layout,
  LifeBuoy,
  Lightbulb,
   type LucideIcon,
  Palette,
  PenTool,
  Presentation,
  Smartphone,
  UserCheck,
} from "lucide-react";

import { cn } from "@/lib/utils";

const ICON_MAP: Readonly<Record<string, LucideIcon>> = {
  GraduationCap,
  Code,
  BookOpen,
  Palette,
  Briefcase,
  Smartphone,
  Globe,
  Layout,
  BarChart3,
  Cpu,
  Compass,
  Lightbulb,
  ClipboardCheck,
  Film,
  Camera,
  PenTool,
  Languages,
  Calculator,
  FileSpreadsheet,
  UserCheck,
  Presentation,
  LifeBuoy,
  Layers,
};

export interface CategoryIconProps {
  iconName: string | null | undefined;
  className?: string;
}

/**
 * Resolves a database `icon_name` identifier to a Lucide icon component.
 * Falls back cleanly to `Layers` if the identifier is null or unrecognized.
 */
export function CategoryIcon({ iconName, className }: CategoryIconProps) {
  const IconComponent = (iconName && ICON_MAP[iconName]) || Layers;
  return <IconComponent className={cn("size-5", className)} aria-hidden="true" />;
}

export type CategoryVisualMotif =
  | "orbits"
  | "circuit"
  | "prism"
  | "ribbons"
  | "facets";

export interface CategoryVisualTheme {
  motif: CategoryVisualMotif;
  bannerClass: string;
  iconContainerClass: string;
  iconBackplateClass: string;
  cornerAuraStyle: string;
  badgeVariant: "default" | "secondary" | "accent" | "outline";
}

const VISUAL_THEMES: Readonly<Record<CategoryVisualMotif, CategoryVisualTheme>> = {
  orbits: {
    motif: "orbits",
    bannerClass:
      "from-brand/70 via-primary/40 to-transparent",
    iconContainerClass:
      "border border-brand/35 bg-brand-subtle/90 text-brand-text shadow-xs",
    iconBackplateClass:
      "border border-brand/30 bg-brand/15 dark:bg-brand/20",
    cornerAuraStyle:
      "radial-gradient(ellipse 85% 75% at 100% 0%, color-mix(in srgb, var(--brand) 16%, transparent) 0%, color-mix(in srgb, var(--accent) 8%, transparent) 46%, transparent 74%)",
    badgeVariant: "secondary",
  },
  circuit: {
    motif: "circuit",
    bannerClass:
      "from-accent/80 via-brand/45 to-transparent",
    iconContainerClass:
      "border border-accent/35 bg-accent-subtle/90 text-accent-subtle-foreground shadow-xs",
    iconBackplateClass:
      "border border-accent/30 bg-accent/15 dark:bg-accent/25",
    cornerAuraStyle:
      "radial-gradient(ellipse 85% 75% at 100% 0%, color-mix(in srgb, var(--accent) 18%, transparent) 0%, color-mix(in srgb, var(--brand) 9%, transparent) 48%, transparent 74%)",
    badgeVariant: "accent",
  },
  prism: {
    motif: "prism",
    bannerClass:
      "from-primary/75 via-brand/35 to-transparent",
    iconContainerClass:
      "border border-primary/35 bg-primary-subtle/95 text-brand-text shadow-xs",
    iconBackplateClass:
      "border border-primary/30 bg-primary/14 dark:bg-primary/20",
    cornerAuraStyle:
      "radial-gradient(ellipse 85% 75% at 100% 0%, color-mix(in srgb, var(--primary) 15%, transparent) 0%, color-mix(in srgb, var(--brand) 8%, transparent) 48%, transparent 74%)",
    badgeVariant: "secondary",
  },
  ribbons: {
    motif: "ribbons",
    bannerClass:
      "from-brand/80 via-accent/45 to-transparent",
    iconContainerClass:
      "border border-brand/40 bg-brand-subtle/95 text-brand-text shadow-xs",
    iconBackplateClass:
      "border border-brand/35 bg-brand/18 dark:bg-brand/22",
    cornerAuraStyle:
      "radial-gradient(ellipse 90% 80% at 100% 0%, color-mix(in srgb, var(--brand) 18%, transparent) 0%, color-mix(in srgb, var(--primary) 8%, transparent) 50%, transparent 76%)",
    badgeVariant: "accent",
  },
  facets: {
    motif: "facets",
    bannerClass:
      "from-primary/65 via-accent/40 to-transparent",
    iconContainerClass:
      "border border-border bg-surface/95 text-brand-text shadow-xs ring-1 ring-brand/20",
    iconBackplateClass:
      "border border-brand/25 bg-surface-foreground/5 dark:bg-brand/15",
    cornerAuraStyle:
      "radial-gradient(ellipse 85% 75% at 100% 0%, color-mix(in srgb, var(--scene-accent-light) 15%, transparent) 0%, color-mix(in srgb, var(--scene-ambient-light) 10%, transparent) 48%, transparent 74%)",
    badgeVariant: "outline",
  },
};

const MOTIF_ORDER: readonly CategoryVisualMotif[] = [
  "orbits",
  "circuit",
  "prism",
  "ribbons",
  "facets",
] as const;

const ICON_TO_MOTIF: Readonly<Record<string, CategoryVisualMotif>> = {
  GraduationCap: "orbits",
  Presentation: "orbits",
  UserCheck: "orbits",
  LifeBuoy: "orbits",
  Code: "circuit",
  Cpu: "circuit",
  Smartphone: "circuit",
  Globe: "circuit",
  Layout: "circuit",
  BarChart3: "circuit",
  BookOpen: "prism",
  Compass: "prism",
  Lightbulb: "prism",
  ClipboardCheck: "prism",
  Palette: "ribbons",
  Film: "ribbons",
  Camera: "ribbons",
  PenTool: "ribbons",
  Briefcase: "facets",
  Languages: "facets",
  Calculator: "facets",
  FileSpreadsheet: "facets",
};

/**
 * Resolves a cohesive emerald visual signature for a category based on its
 * domain icon (when recognized) or deterministic `sortOrder` cycle.
 */
export function getCategoryVisualTheme(
  sortOrder: number,
  iconName?: string | null,
): CategoryVisualTheme {
  const iconMotif = iconName ? ICON_TO_MOTIF[iconName] : undefined;
  if (iconMotif) {
    return VISUAL_THEMES[iconMotif];
  }
  const index = Math.abs((sortOrder - 1) % MOTIF_ORDER.length);
  const motif = MOTIF_ORDER[index] ?? "orbits";
  return VISUAL_THEMES[motif];
}

export interface CategoryBentoLayout {
  colSpanClass: string;
  variant: "featured" | "standard";
}

/**
 * Computes an asymmetric, orphan-free responsive bento layout for any dynamic
 * number of database categories on a `grid-cols-1 sm:grid-cols-2 lg:grid-cols-12` grid.
 *
 * Example (5 active categories):
 * - Desktop (`lg`): Row 1 = 7 + 5 featured showcase cards; Row 2 = 4 + 4 + 4 trio.
 * - Tablet (`sm`): Row 1 = full-width hero showcase card; Rows 2–3 = balanced 2-up pairs.
 * - Mobile: clean 1-column vertical rhythm.
 */
export function getCategoryBentoLayout(
  index: number,
  total: number,
): CategoryBentoLayout {
  if (total <= 1) {
    return {
      colSpanClass: "sm:col-span-2 lg:col-span-12",
      variant: "featured",
    };
  }

  if (total === 2) {
    return {
      colSpanClass: "sm:col-span-1 lg:col-span-6",
      variant: "featured",
    };
  }

  const tabletSpan =
    total % 2 === 1 && index === 0 ? "sm:col-span-2" : "sm:col-span-1";

  if (total === 3) {
    return {
      colSpanClass: cn(tabletSpan, "lg:col-span-4"),
      variant: "standard",
    };
  }

  if (total === 4) {
    if (index === 0 || index === 3) {
      return {
        colSpanClass: cn(tabletSpan, "lg:col-span-7"),
        variant: "featured",
      };
    }
    return {
      colSpanClass: cn(tabletSpan, "lg:col-span-5"),
      variant: "standard",
    };
  }

  // 5, 8, 11... -> Row 1 asymmetric featured pair (7 + 5), remaining rows 4 + 4 + 4
  if (total % 3 === 2) {
    if (index === 0) {
      return {
        colSpanClass: cn(tabletSpan, "lg:col-span-7"),
        variant: "featured",
      };
    }
    if (index === 1) {
      return {
        colSpanClass: cn(tabletSpan, "lg:col-span-5"),
        variant: "featured",
      };
    }
    return {
      colSpanClass: cn(tabletSpan, "lg:col-span-4"),
      variant: "standard",
    };
  }

  // 7, 10, 13... -> Rows 1–2 alternating (7+5, 5+7), remaining rows 4 + 4 + 4
  if (total % 3 === 1) {
    if (index === 0 || index === 3) {
      return {
        colSpanClass: cn(tabletSpan, "lg:col-span-7"),
        variant: "featured",
      };
    }
    if (index === 1 || index === 2) {
      return {
        colSpanClass: cn(tabletSpan, "lg:col-span-5"),
        variant: "standard",
      };
    }
    return {
      colSpanClass: cn(tabletSpan, "lg:col-span-4"),
      variant: "standard",
    };
  }

  // 6, 9, 12... -> Row 1 (7+5), Row 2 (5+7), Row 3 (6+6), remaining rows 4 + 4 + 4
  if (index === 0 || index === 3) {
    return {
      colSpanClass: cn(tabletSpan, "lg:col-span-7"),
      variant: "featured",
    };
  }
  if (index === 1 || index === 2) {
    return {
      colSpanClass: cn(tabletSpan, "lg:col-span-5"),
      variant: "standard",
    };
  }
  if (index === 4 || index === 5) {
    return {
      colSpanClass: cn(tabletSpan, "lg:col-span-6"),
      variant: "standard",
    };
  }
  return {
    colSpanClass: cn(tabletSpan, "lg:col-span-4"),
    variant: "standard",
  };
}

export interface CategoryVisualArtworkProps {
  motif: CategoryVisualMotif;
  className?: string;
}

/**
 * Lightweight abstract SVG geometric motif rendered strictly with Dalilak's
 * semantic CSS color tokens so it adapts cleanly to Light Mode and Dark Mode.
 */
export function CategoryVisualArtwork({
  motif,
  className,
}: CategoryVisualArtworkProps) {
  switch (motif) {
    case "orbits":
      return (
        <svg
          viewBox="0 0 240 200"
          fill="none"
          aria-hidden="true"
          className={cn("pointer-events-none select-none", className)}
        >
          <ellipse
            cx="176"
            cy="42"
            rx="118"
            ry="52"
            transform="rotate(-22 176 42)"
            stroke="var(--brand)"
            strokeOpacity="0.28"
            strokeWidth="1.2"
          />
          <ellipse
            cx="176"
            cy="42"
            rx="84"
            ry="36"
            transform="rotate(18 176 42)"
            stroke="var(--brand)"
            strokeOpacity="0.2"
            strokeWidth="1"
            strokeDasharray="4 6"
          />
          <circle
            cx="176"
            cy="42"
            r="26"
            stroke="var(--accent)"
            strokeOpacity="0.22"
            strokeWidth="1"
          />
          <circle cx="94" cy="76" r="3.5" fill="var(--brand)" fillOpacity="0.55" />
          <circle cx="206" cy="96" r="2.5" fill="var(--brand)" fillOpacity="0.4" />
          <circle cx="136" cy="24" r="2" fill="var(--accent)" fillOpacity="0.45" />
        </svg>
      );

    case "circuit":
      return (
        <svg
          viewBox="0 0 240 200"
          fill="none"
          aria-hidden="true"
          className={cn("pointer-events-none select-none", className)}
        >
          <g stroke="var(--brand)" strokeOpacity="0.22" strokeWidth="1">
            <path d="M90 12 H152 L170 30 H226" />
            <path d="M116 44 H164 L184 64 H232" />
            <path d="M136 80 H182 L202 100 H236" />
            <path d="M152 12 V72 L134 90 V132" strokeOpacity="0.16" />
            <path d="M196 30 V106" strokeOpacity="0.16" />
          </g>
          <rect
            x="164"
            y="24"
            width="12"
            height="12"
            rx="3"
            fill="var(--brand)"
            fillOpacity="0.16"
            stroke="var(--brand)"
            strokeOpacity="0.45"
            strokeWidth="1"
          />
          <circle cx="136" cy="80" r="3" fill="var(--brand)" fillOpacity="0.5" />
          <circle cx="196" cy="106" r="3" fill="var(--accent)" fillOpacity="0.45" />
          <circle cx="90" cy="12" r="2.5" fill="var(--brand)" fillOpacity="0.38" />
        </svg>
      );

    case "prism":
      return (
        <svg
          viewBox="0 0 240 200"
          fill="none"
          aria-hidden="true"
          className={cn("pointer-events-none select-none", className)}
        >
          <polygon
            points="178,10 228,42 228,102 178,134 128,102 128,42"
            stroke="var(--brand)"
            strokeOpacity="0.26"
            strokeWidth="1.2"
          />
          <polygon
            points="178,28 212,50 212,94 178,116 144,94 144,50"
            stroke="var(--accent)"
            strokeOpacity="0.2"
            strokeWidth="1"
          />
          <line
            x1="128"
            y1="42"
            x2="228"
            y2="102"
            stroke="var(--brand)"
            strokeOpacity="0.14"
            strokeWidth="1"
          />
          <line
            x1="178"
            y1="10"
            x2="178"
            y2="134"
            stroke="var(--brand)"
            strokeOpacity="0.14"
            strokeWidth="1"
          />
          <circle cx="178" cy="72" r="4" fill="var(--brand)" fillOpacity="0.42" />
        </svg>
      );

    case "ribbons":
      return (
        <svg
          viewBox="0 0 240 200"
          fill="none"
          aria-hidden="true"
          className={cn("pointer-events-none select-none", className)}
        >
          <path
            d="M72 22 C118 4, 148 76, 198 54 C218 46, 232 34, 240 26"
            stroke="var(--brand)"
            strokeOpacity="0.32"
            strokeWidth="1.5"
          />
          <path
            d="M88 54 C132 34, 156 106, 208 82 C224 74, 234 64, 240 58"
            stroke="var(--accent)"
            strokeOpacity="0.24"
            strokeWidth="1.2"
          />
          <path
            d="M108 88 C148 72, 174 134, 224 112"
            stroke="var(--brand)"
            strokeOpacity="0.18"
            strokeWidth="1"
            strokeDasharray="4 6"
          />
          <circle cx="198" cy="54" r="3.5" fill="var(--brand)" fillOpacity="0.55" />
          <circle cx="134" cy="40" r="2.5" fill="var(--accent)" fillOpacity="0.45" />
        </svg>
      );

    case "facets":
      return (
        <svg
          viewBox="0 0 240 200"
          fill="none"
          aria-hidden="true"
          className={cn("pointer-events-none select-none", className)}
        >
          <rect
            x="146"
            y="16"
            width="64"
            height="64"
            rx="12"
            transform="rotate(45 178 48)"
            stroke="var(--brand)"
            strokeOpacity="0.28"
            strokeWidth="1.2"
          />
          <rect
            x="158"
            y="28"
            width="40"
            height="40"
            rx="8"
            transform="rotate(45 178 48)"
            stroke="var(--accent)"
            strokeOpacity="0.22"
            strokeWidth="1"
          />
          <rect
            x="104"
            y="64"
            width="32"
            height="32"
            rx="6"
            transform="rotate(45 120 80)"
            stroke="var(--brand)"
            strokeOpacity="0.18"
            strokeWidth="1"
          />
          <circle cx="178" cy="48" r="3" fill="var(--brand)" fillOpacity="0.48" />
        </svg>
      );
  }
}
