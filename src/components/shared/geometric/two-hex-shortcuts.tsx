import * as React from "react";
import { ArrowUpRight } from "lucide-react";

import { cn } from "@/lib/utils";
import { HexTile, type HexTileTone } from "./hex-surface";

export interface HexShortcutItem {
  id: string;
  label: string;
  sublabel?: string;
  href: string;
  icon: React.ReactNode;
  tone?: HexTileTone;
  ariaLabel?: string;
}

export interface TwoHexShortcutsProps {
  /** Strictly two equivalent medium-sized hexagonal actions displayed side by side. */
  items: readonly [HexShortcutItem, HexShortcutItem];
  size?: "compact" | "default";
  className?: string;
}

/**
 * Signature Reusable Composition: Two Hexagonal Shortcuts (T-067 §3).
 *
 * Displays two equal-weight medium hexagons side by side with consistent
 * proportions, comfortable touch targets, crisp non-scaling SVG outlines,
 * and zero text clipping even at 360px narrow mobile viewports.
 */
export function TwoHexShortcuts({
  items,
  size = "default",
  className,
}: TwoHexShortcutsProps) {
  const tileSizeClass =
    size === "compact"
      ? "w-[144px] h-[152px] min-[390px]:w-[156px] min-[390px]:h-[164px] sm:w-[166px] sm:h-[176px]"
      : "w-[148px] h-[158px] min-[390px]:w-[162px] min-[390px]:h-[172px] sm:w-[176px] sm:h-[188px]";

  return (
    <div
      data-two-hex-shortcuts="true"
      className={cn(
        "relative inline-flex items-center justify-center gap-2.5 min-[390px]:gap-3.5 sm:gap-4 max-w-full",
        className,
      )}
    >
      {/* Subtle horizontal connecting bridge between the two hexagons */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 start-1/2 h-px w-8 -translate-x-1/2 -translate-y-1/2 bg-brand/40 rtl:translate-x-1/2"
      />

      {items.map((item) => {
        const isPrimary = item.tone === "primary";
        return (
          <HexTile
            key={item.id}
            href={item.href}
            tone={item.tone ?? "surface"}
            ariaLabel={item.ariaLabel ?? item.label}
            data-hex-tile={`shortcut-${item.id}`}
            className={tileSizeClass}
            contentClassName="gap-1.5 sm:gap-2 px-3 sm:px-4 py-4"
          >
            <span
              className={cn(
                "flex size-9 sm:size-10 shrink-0 items-center justify-center rounded-full transition-transform duration-200 group-hover/hex:scale-105 motion-reduce:transform-none",
                isPrimary
                  ? "bg-white/15 text-primary-foreground ring-1 ring-white/25"
                  : "bg-brand-subtle/95 text-brand-text ring-1 ring-brand/25",
              )}
            >
              {item.icon}
            </span>

            <span
              className={cn(
                "text-[12.5px] sm:text-[13.5px] font-bold leading-snug line-clamp-2 max-w-[116px] sm:max-w-[132px]",
                isPrimary ? "text-primary-foreground" : "text-foreground",
              )}
            >
              {item.label}
            </span>

            {item.sublabel ? (
              <span
                className={cn(
                  "inline-flex items-center gap-0.5 text-[10px] sm:text-[11px] font-medium leading-tight line-clamp-1 max-w-[110px]",
                  isPrimary
                    ? "text-primary-foreground/85"
                    : "text-muted-foreground",
                )}
              >
                <span className="truncate">{item.sublabel}</span>
                <ArrowUpRight
                  className="size-2.5 shrink-0 rtl:-scale-x-100"
                  aria-hidden="true"
                />
              </span>
            ) : (
              <ArrowUpRight
                className={cn(
                  "size-3.5 shrink-0 opacity-75 transition-transform duration-150 group-hover/hex:-translate-y-0.5 group-hover/hex:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover/hex:-translate-x-0.5 motion-reduce:transform-none",
                  isPrimary ? "text-primary-foreground/90" : "text-brand-text",
                )}
                aria-hidden="true"
              />
            )}
          </HexTile>
        );
      })}
    </div>
  );
}
