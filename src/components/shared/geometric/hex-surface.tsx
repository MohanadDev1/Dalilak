import * as React from "react";

import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";

/**
 * ============================================================================
 * DALILAK GEOMETRIC DESIGN SYSTEM PRIMITIVES (T-067)
 * ============================================================================
 * Pure Server-safe CSS + crisp SVG hexagonal building blocks aligned with
 * Dalilak's Petrol Blue (#102A36 / #17485A / #34798A) & Silver (#C5D4D9 / #F4F7F8)
 * identity across both Light and Dark themes.
 *
 * Design principles:
 * - Crisp non-scaling SVG outlines avoid clip-path border aliasing.
 * - Zero client JS, zero heavy libraries, zero continuous animations.
 * - Accessible keyboard focus rings, touch-friendly targets, RTL/LTR symmetry.
 */

export type HexIconBadgeSize = "xs" | "sm" | "md" | "lg" | "xl";
export type HexIconBadgeVariant = "subtle" | "brand" | "elevated" | "outline";

export interface HexIconBadgeProps {
  children: React.ReactNode;
  size?: HexIconBadgeSize;
  variant?: HexIconBadgeVariant;
  /** Renders a subtle offset geometric shadow hexagon behind the primary cell. */
  layered?: boolean;
  className?: string;
}

const HEX_BADGE_SIZES: Record<HexIconBadgeSize, string> = {
  xs: "size-6",
  sm: "size-8 sm:size-9",
  md: "size-10 sm:size-11",
  lg: "size-12 sm:size-14",
  xl: "size-14 sm:size-16",
};

const HEX_BADGE_FILLS: Record<HexIconBadgeVariant, string> = {
  subtle: "fill-brand-subtle stroke-brand/40 text-brand-text",
  brand: "fill-primary stroke-primary/80 text-primary-foreground",
  elevated: "fill-card stroke-brand/45 text-brand-text",
  outline: "fill-surface/90 stroke-border text-brand-text",
};

/**
 * Reusable hexagonal icon medallion shared across category cards, section
 * markers, subcategory tiles, workflow steps, and empty states.
 */
export function HexIconBadge({
  children,
  size = "md",
  variant = "subtle",
  layered = false,
  className,
}: HexIconBadgeProps) {
  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center select-none",
        HEX_BADGE_SIZES[size],
        className,
      )}
    >
      {layered && (
        <svg
          viewBox="0 0 100 108"
          fill="none"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 size-full translate-x-[3px] translate-y-[3px] rtl:-translate-x-[3px] opacity-45 transition-transform duration-200 group-hover/card:translate-x-[5px] group-hover/card:translate-y-[4px] rtl:group-hover/card:-translate-x-[5px] motion-reduce:transform-none"
        >
          <polygon
            points="50,3 95,28 95,80 50,105 5,80 5,28"
            className="fill-brand/18 stroke-brand/35"
            strokeWidth="2"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}

      <svg
        viewBox="0 0 100 108"
        fill="none"
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-0 size-full transition-[fill,stroke] duration-200",
          HEX_BADGE_FILLS[variant],
        )}
      >
        <polygon
          points="50,3 95,28 95,80 50,105 5,80 5,28"
          strokeWidth="1.6"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      <span
        className={cn(
          "relative z-10 inline-flex items-center justify-center",
          variant === "brand" ? "text-primary-foreground" : "text-brand-text",
        )}
      >
        {children}
      </span>
    </span>
  );
}

export interface HexNumberStampProps {
  value: string;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Compact flat-top or pointy-top hexagonal numeric indicator (e.g. `01`..`04`)
 * paired with icons in workflow steps and category headers.
 */
export function HexNumberStamp({
  value,
  size = "sm",
  className,
}: HexNumberStampProps) {
  return (
    <span
      dir="ltr"
      aria-hidden="true"
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center font-numeric font-bold text-brand-text select-none",
        size === "sm" ? "size-7 text-[10px]" : "size-8 sm:size-9 text-[11px]",
        className,
      )}
    >
      <svg
        viewBox="0 0 100 108"
        fill="none"
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 size-full fill-surface/95 stroke-brand/35 transition-colors duration-200 group-hover/card:stroke-brand/65"
      >
        <polygon
          points="50,3 95,28 95,80 50,105 5,80 5,28"
          strokeWidth="1.5"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <span className="relative z-10">{value}</span>
    </span>
  );
}

export interface HexAvatarFrameProps {
  children: React.ReactNode;
  size?: "sm" | "md" | "lg";
  verified?: boolean;
  className?: string;
}

/**
 * Hexagonal portrait frame for specialist avatars, combining a clean CSS
 * hexagon mask with a crisp Petrol/Silver non-scaling SVG frame.
 */
export function HexAvatarFrame({
  children,
  size = "md",
  verified = false,
  className,
}: HexAvatarFrameProps) {
  const sizeClass =
    size === "sm"
      ? "size-10"
      : size === "lg"
        ? "size-14 sm:size-16"
        : "size-12 sm:size-[54px]";

  return (
    <div
      className={cn(
        "relative inline-flex shrink-0 items-center justify-center",
        sizeClass,
        className,
      )}
    >
      <div className="dalilak-hex-pointy relative size-full overflow-hidden bg-surface flex items-center justify-center">
        {children}
      </div>

      <svg
        viewBox="0 0 100 108"
        fill="none"
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-0 size-full transition-colors duration-200",
          verified
            ? "stroke-brand/65 group-hover/card:stroke-brand"
            : "stroke-border group-hover/card:stroke-brand/55",
        )}
      >
        <polygon
          points="50,2.5 95.5,27 95.5,81 50,105.5 4.5,81 4.5,27"
          strokeWidth="1.8"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}

export type HexTileTone = "surface" | "primary" | "accent" | "selected";

export interface HexTileProps {
  children: React.ReactNode;
  href?: string;
  onClick?: () => void;
  ariaLabel?: string;
  ariaPressed?: boolean;
  ariaCurrent?: React.AriaAttributes["aria-current"];
  tone?: HexTileTone;
  selected?: boolean;
  className?: string;
  contentClassName?: string;
  "data-hex-tile"?: string;
}

const HEX_TILE_SURFACES: Record<HexTileTone, string> = {
  surface:
    "bg-card/95 dark:bg-card/92 text-foreground group-hover/hex:bg-brand-subtle/55 dark:group-hover/hex:bg-elevated",
  primary:
    "bg-primary text-primary-foreground group-hover/hex:bg-primary-hover",
  accent:
    "bg-brand-subtle/90 dark:bg-elevated/95 text-foreground group-hover/hex:bg-brand-subtle dark:group-hover/hex:bg-secondary-hover",
  selected:
    "bg-primary text-primary-foreground",
};

const HEX_TILE_STROKES: Record<HexTileTone, string> = {
  surface:
    "stroke-border group-hover/hex:stroke-brand dark:stroke-border dark:group-hover/hex:stroke-accent",
  primary:
    "stroke-primary-foreground/25 group-hover/hex:stroke-primary-foreground/45",
  accent:
    "stroke-brand/45 group-hover/hex:stroke-brand dark:stroke-brand/55 dark:group-hover/hex:stroke-accent",
  selected:
    "stroke-accent stroke-[2.2]",
};

/**
 * Interactive pointy-top Hexagonal Tile used for Honeycomb category grids,
 * Two-Hexagon shortcuts, and compact geometric discovery clusters.
 *
 * Uses a dual-layer architecture (clipped semantic surface + non-scaling SVG
 * border + non-clipped accessible focus outline) so borders stay crisp at
 * every viewport width from 360px mobile to wide desktop.
 */
export function HexTile({
  children,
  href,
  onClick,
  ariaLabel,
  ariaPressed,
  ariaCurrent,
  tone = "surface",
  selected = false,
  className,
  contentClassName,
  "data-hex-tile": dataHexTile = "true",
}: HexTileProps) {
  const effectiveTone: HexTileTone = selected ? "selected" : tone;

  const innerContent = (
    <>
      {/* Clipped semantic fill */}
      <span
        aria-hidden="true"
        className={cn(
          "dalilak-hex-pointy absolute inset-0 transition-colors duration-200",
          HEX_TILE_SURFACES[effectiveTone],
        )}
      />

      {/* Subtle top-facet highlight for architectural depth */}
      <span
        aria-hidden="true"
        className={cn(
          "dalilak-hex-pointy pointer-events-none absolute inset-0 opacity-60 transition-opacity duration-200 group-hover/hex:opacity-95",
          effectiveTone === "primary" || effectiveTone === "selected"
            ? "bg-gradient-to-b from-white/15 via-transparent to-black/10"
            : "bg-gradient-to-b from-brand/[0.07] via-transparent to-transparent dark:from-accent/[0.1]",
        )}
      />

      {/* Crisp non-scaling SVG hexagonal outline */}
      <svg
        viewBox="0 0 100 108"
        preserveAspectRatio="none"
        fill="none"
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute inset-0 size-full transition-[stroke,opacity] duration-200",
          HEX_TILE_STROKES[effectiveTone],
        )}
      >
        <polygon
          points="50,2 95.5,27 95.5,81 50,106 4.5,81 4.5,27"
          strokeWidth={selected ? "2.2" : "1.5"}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      {/* Safe inner content box aligned with the widest middle band of the hexagon */}
      <span
        className={cn(
          "relative z-10 flex size-full flex-col items-center justify-center px-3.5 py-4 text-center",
          contentClassName,
        )}
      >
        {children}
      </span>
    </>
  );

  const sharedClasses = cn(
    "group/hex dalilak-hex-interactive relative inline-flex shrink-0 items-center justify-center select-none rounded-2xl hover:z-20 focus-visible:z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background drop-shadow-[0_4px_12px_rgba(16,42,54,0.08)] dark:drop-shadow-[0_8px_18px_rgba(4,10,14,0.45)]",
    className,
  );

  if (href) {
    return (
      <Link
        href={href}
        aria-label={ariaLabel}
        aria-current={ariaCurrent}
        data-hex-tile={dataHexTile}
        data-selected={selected ? "true" : undefined}
        className={sharedClasses}
      >
        {innerContent}
      </Link>
    );
  }

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={ariaLabel}
        aria-pressed={ariaPressed ?? selected}
        data-hex-tile={dataHexTile}
        data-selected={selected ? "true" : undefined}
        className={cn(sharedClasses, "cursor-pointer")}
      >
        {innerContent}
      </button>
    );
  }

  return (
    <div
      data-hex-tile={dataHexTile}
      data-selected={selected ? "true" : undefined}
      className={sharedClasses}
    >
      {innerContent}
    </div>
  );
}

export interface HexSectionDividerProps {
  className?: string;
}

/**
 * Signature geometric divider placed subtly between homepage chapters:
 * a restrained hairline anchored by a miniature connected 3-hexagon mark.
 */
export function HexSectionDivider({ className }: HexSectionDividerProps) {
  return (
    <div
      aria-hidden="true"
      data-gsap-divider=""
      className={cn(
        "motion-reduce-visible pointer-events-none relative mx-auto flex max-w-5xl items-center justify-center px-6",
        className,
      )}
    >
      <div className="h-px flex-1 bg-gradient-to-r from-transparent via-brand/35 to-brand/25 rtl:bg-gradient-to-l" />
      <svg
        viewBox="0 0 64 22"
        fill="none"
        className="mx-3 h-4 w-12 shrink-0 text-brand/60"
      >
        <polygon
          points="32,2 40,6.5 40,15.5 32,20 24,15.5 24,6.5"
          fill="var(--brand-subtle)"
          stroke="currentColor"
          strokeWidth="1.25"
        />
        <polygon
          points="15,6 21,9.5 21,16.5 15,20 9,16.5 9,9.5"
          stroke="currentColor"
          strokeOpacity="0.55"
          strokeWidth="1.1"
        />
        <polygon
          points="49,6 55,9.5 55,16.5 49,20 43,16.5 43,9.5"
          stroke="currentColor"
          strokeOpacity="0.55"
          strokeWidth="1.1"
        />
      </svg>
      <div className="h-px flex-1 bg-gradient-to-l from-transparent via-brand/35 to-brand/25 rtl:bg-gradient-to-r" />
    </div>
  );
}

export interface HoneycombAccentPatternProps {
  variant?: "corner" | "cluster";
  className?: string;
}

/**
 * Restrained static SVG honeycomb cluster accent using semantic brand tokens.
 * Never animates continuously and stays subtle behind primary foreground copy.
 */
export function HoneycombAccentPattern({
  variant = "corner",
  className,
}: HoneycombAccentPatternProps) {
  if (variant === "cluster") {
    return (
      <svg
        viewBox="0 0 220 180"
        fill="none"
        aria-hidden="true"
        className={cn("pointer-events-none select-none", className)}
      >
        <polygon
          points="110,14 150,37 150,83 110,106 70,83 70,37"
          fill="var(--brand)"
          fillOpacity="0.06"
          stroke="var(--brand)"
          strokeOpacity="0.28"
          strokeWidth="1.2"
        />
        <polygon
          points="154,88 194,111 194,157 154,180 114,157 114,111"
          fill="var(--accent)"
          fillOpacity="0.05"
          stroke="var(--accent)"
          strokeOpacity="0.22"
          strokeWidth="1.1"
        />
        <polygon
          points="66,88 106,111 106,157 66,180 26,157 26,111"
          stroke="var(--brand)"
          strokeOpacity="0.18"
          strokeWidth="1.1"
        />
        <polygon
          points="110,36 132,49 132,71 110,84 88,71 88,49"
          stroke="var(--accent)"
          strokeOpacity="0.22"
          strokeWidth="1"
          strokeDasharray="3 4"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 240 200"
      fill="none"
      aria-hidden="true"
      className={cn("pointer-events-none select-none", className)}
    >
      <polygon
        points="182,12 224,36 224,84 182,108 140,84 140,36"
        fill="var(--brand)"
        fillOpacity="0.055"
        stroke="var(--brand)"
        strokeOpacity="0.26"
        strokeWidth="1.2"
      />
      <polygon
        points="136,88 178,112 178,160 136,184 94,160 94,112"
        stroke="var(--accent)"
        strokeOpacity="0.2"
        strokeWidth="1.1"
      />
      <polygon
        points="224,88 260,109 260,151 224,172 188,151 188,109"
        stroke="var(--brand)"
        strokeOpacity="0.16"
        strokeWidth="1"
      />
      <polygon
        points="182,34 205,47 205,73 182,86 159,73 159,47"
        stroke="var(--accent)"
        strokeOpacity="0.2"
        strokeWidth="1"
      />
    </svg>
  );
}
