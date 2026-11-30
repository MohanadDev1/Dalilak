import * as React from "react";
import { Check } from "lucide-react";

import { HexTile } from "@/components/shared/geometric/hex-surface";
import { ROUTES } from "@/lib/constants";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { CategoryWithSubcategories } from "../types";
import { resolveLocalizedCategoryText } from "../utils";
import { CategoryIcon } from "./category-icon";

export interface HoneycombCategoryGridProps {
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
  /**
   * Localized formatter for subcategory count (e.g. "4 تخصصات" / "4 fields").
   * Passed as a pre-bound function or template so this component works cleanly
   * in both Server Components (Homepage) and Client Components (Categories Filter).
   */
  formatSubcategoryCount: (count: number) => string;
  emptySubcategoriesLabel?: string;
  /**
   * Interactive selection mode (used on `/categories` mobile quick-filter):
   * when provided, clicking a cell toggles selection instead of navigating away.
   */
  selectedSlug?: string;
  onSelectSlug?: (slug: string) => void;
  /** Optional "All" cell prepended in interactive filter mode. */
  allOption?: {
    label: string;
    totalCountLabel?: string;
    icon: React.ReactNode;
  };
  className?: string;
}

/**
 * Splits items into balanced alternating honeycomb rows:
 * - Mobile (`mobilePattern`): `[2, 1, 2, 1, ...]` — perfectly symmetrical for
 *   Dalilak's 5 official categories (`2 + 1 + 2`) and fits comfortably inside
 *   360px narrow mobile screens with zero horizontal overflow or clipping.
 * - Desktop (`desktopPattern`): `[3, 2, 3, 2, ...]` — interlocking honeycomb
 *   rows (`3 + 2` for 5 categories, `3 + 2 + 3` for 8, etc.) with generous
 *   editorial cell widths and natural hexagonal nesting.
 */
function buildHoneycombRows<T>(
  items: readonly T[],
  pairSizes: readonly [number, number],
): T[][] {
  const [wide, narrow] = pairSizes;
  const rows: T[][] = [];
  let cursor = 0;
  let rowIndex = 0;

  while (cursor < items.length) {
    const remaining = items.length - cursor;
    // Avoid an awkward 1-cell orphan on desktop when 4 items remain (use 2+2)
    if (wide === 3 && remaining === 4 && rowIndex === 0) {
      rows.push(items.slice(cursor, cursor + 2));
      rows.push(items.slice(cursor + 2, cursor + 4));
      break;
    }

    const rowSize = rowIndex % 2 === 0 ? wide : narrow;
    rows.push(items.slice(cursor, cursor + rowSize));
    cursor += rowSize;
    rowIndex += 1;
  }

  return rows;
}

interface HoneycombEntry {
  key: string;
  index: number;
  slug: string;
  name: string;
  countLabel: string;
  icon: React.ReactNode;
  href?: string;
  isSelected: boolean;
}

/**
 * Responsive Interlocking Honeycomb Category Navigation (T-067 §2B / §3 / §4).
 *
 * Uses existing database categories only — zero hardcoded/fabricated items.
 * Renders a compact, space-efficient `[2, 1, 2]` interlocking honeycomb on
 * mobile (saving >60% vertical space vs stacked full-width cards) and a
 * balanced `[3, 2]` architectural honeycomb on tablet/desktop.
 */
export function HoneycombCategoryGrid({
  categories,
  locale,
  formatSubcategoryCount,
  emptySubcategoriesLabel,
  selectedSlug,
  onSelectSlug,
  allOption,
  className,
}: HoneycombCategoryGridProps) {
  const isFilterMode = typeof onSelectSlug === "function";

  const entries: HoneycombEntry[] = [];

  if (isFilterMode && allOption) {
    entries.push({
      key: "all",
      index: -1,
      slug: "all",
      name: allOption.label,
      countLabel: allOption.totalCountLabel ?? "",
      icon: allOption.icon,
      isSelected: selectedSlug === "all",
    });
  }

  for (let i = 0; i < categories.length; i += 1) {
    const category = categories[i];
    if (!category) continue;
    const { name } = resolveLocalizedCategoryText(category, locale);
    const countLabel =
      category.subcategories.length > 0
        ? formatSubcategoryCount(category.subcategories.length)
        : (emptySubcategoriesLabel ?? "");

    entries.push({
      key: category.id,
      index: i,
      slug: category.slug,
      name,
      countLabel,
      icon: (
        <CategoryIcon
          iconName={category.iconName}
          className="size-5 sm:size-6"
        />
      ),
      href: isFilterMode ? undefined : `${ROUTES.categories}/${category.slug}`,
      isSelected: isFilterMode && selectedSlug === category.slug,
    });
  }

  const mobileRows = buildHoneycombRows(entries, [2, 1]);
  const desktopRows = buildHoneycombRows(entries, [3, 2]);

  const renderCell = (entry: HoneycombEntry, variant: "mobile" | "desktop") => {
    const sizeClass =
      variant === "mobile"
        ? "w-[148px] h-[162px] min-[390px]:w-[162px] min-[390px]:h-[176px]"
        : "w-[196px] h-[210px] lg:w-[224px] lg:h-[238px]";

    // Symmetrical center keystone cell: index 2 in mobile [2, 1, 2], index 1 in desktop [3, 2]
    const isCenterKeystone =
      !isFilterMode &&
      categories.length === 5 &&
      (variant === "mobile" ? entry.index === 2 : entry.index === 1);

    const tone = entry.isSelected
      ? "selected"
      : isCenterKeystone
        ? "accent"
        : "surface";

    return (
      <HexTile
        key={`${variant}-${entry.key}`}
        href={entry.href}
        onClick={
          isFilterMode
            ? () =>
                onSelectSlug?.(
                  entry.slug === selectedSlug && entry.slug !== "all"
                    ? "all"
                    : entry.slug,
                )
            : undefined
        }
        selected={entry.isSelected}
        tone={tone}
        ariaLabel={
          entry.countLabel ? `${entry.name} — ${entry.countLabel}` : entry.name
        }
        data-hex-tile={`category-${entry.slug}`}
        className={sizeClass}
        contentClassName={
          variant === "mobile"
            ? "gap-1.5 px-2.5 py-4 min-[390px]:px-3"
            : "gap-2 px-4 lg:px-5 py-5"
        }
      >
        {/* Selection checkmark indicator (never relies on color alone) */}
        {entry.isSelected && (
          <span
            aria-hidden="true"
            className="absolute top-3.5 inline-flex size-4 items-center justify-center rounded-full bg-primary-foreground/20 text-primary-foreground"
          >
            <Check className="size-2.5 stroke-[3]" />
          </span>
        )}

        {/* Icon Well */}
        <span
          className={cn(
            "flex shrink-0 items-center justify-center rounded-full transition-transform duration-200 group-hover/hex:scale-105 motion-reduce:transform-none",
            variant === "mobile"
              ? "size-9 min-[390px]:size-10"
              : "size-11 lg:size-12",
            entry.isSelected
              ? "bg-white/18 text-primary-foreground ring-1 ring-white/30"
              : "bg-brand-subtle text-brand-text ring-1 ring-brand/25 group-hover/hex:bg-primary group-hover/hex:text-primary-foreground",
          )}
        >
          {entry.icon}
        </span>

        {/* Category Title — sits in widest middle band of the pointy-top hexagon */}
        <span
          className={cn(
            "font-bold leading-snug line-clamp-2 break-words text-balance",
            variant === "mobile"
              ? "text-[12px] min-[390px]:text-[13px] max-w-[118px] min-[390px]:max-w-[130px]"
              : "text-sm lg:text-[15px] max-w-[164px] lg:max-w-[186px]",
            entry.isSelected ? "text-primary-foreground" : "text-foreground",
          )}
        >
          {entry.name}
        </span>

        {/* Subcategory Count Pill */}
        {entry.countLabel && (
          <span
            className={cn(
              "font-numeric inline-flex max-w-[104px] items-center truncate rounded-full px-2 py-0.5 text-[10px] sm:max-w-none sm:text-[11px] font-medium leading-none",
              entry.isSelected
                ? "bg-white/18 text-primary-foreground"
                : "border border-brand/20 bg-surface/90 text-muted-foreground group-hover/hex:border-brand/40 group-hover/hex:text-brand-text",
            )}
          >
            {entry.countLabel}
          </span>
        )}
      </HexTile>
    );
  };

  return (
    <div
      data-honeycomb-grid="true"
      className={cn("relative mx-auto w-full", className)}
    >
      {/* Mobile Interlocking Honeycomb (`[2, 1, 2...]` — compact & symmetrical on 360px+) */}
      <div className="flex flex-col items-center sm:hidden">
        {mobileRows.map((row, rowIdx) => (
          <div
            key={`m-row-${rowIdx}`}
            className={cn(
              "flex items-center justify-center gap-2 min-[390px]:gap-3",
              rowIdx > 0 && "-mt-[26px] min-[390px]:-mt-[28px]",
            )}
          >
            {row.map((entry) => renderCell(entry, "mobile"))}
          </div>
        ))}
      </div>

      {/* Tablet & Desktop Interlocking Honeycomb (`[3, 2, 3, 2...]`) */}
      <div className="hidden sm:flex flex-col items-center">
        {desktopRows.map((row, rowIdx) => (
          <div
            key={`d-row-${rowIdx}`}
            className={cn(
              "flex items-center justify-center gap-3.5 lg:gap-4",
              rowIdx > 0 && "-mt-[36px] lg:-mt-[40px]",
            )}
          >
            {row.map((entry) => renderCell(entry, "desktop"))}
          </div>
        ))}
      </div>
    </div>
  );
}
