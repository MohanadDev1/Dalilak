import * as React from "react";
import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";

import { CardHoverSurface } from "@/components/shared/card-hover-surface";
import {
  HexIconBadge,
  HexNumberStamp,
  HoneycombAccentPattern,
} from "@/components/shared/geometric/hex-surface";
import { Badge } from "@/components/ui/badge";
import { Heading, Text } from "@/components/ui/typography";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { CategoryWithSubcategories } from "../types";
import { resolveLocalizedCategoryText } from "../utils";
import { CategoryIcon, getCategoryVisualTheme } from "./category-icon";

export interface CategoryCardProps {
  category: CategoryWithSubcategories;
  locale: Locale;
  /**
   * Controls editorial bento scale:
   * - `"featured"`: wider asymmetric showcase card with expanded artwork framing
   *   and up to 5 subcategory chips.
   * - `"standard"`: sculpted vertical editorial card with up to 4 subcategory chips.
   */
  variant?: "featured" | "standard";
  className?: string;
}

/**
 * Premium Creative Category Card (T-042, optimized to zero-JS CSS hover in T-061).
 *
 * Single reusable category card shared across the Homepage, Categories Directory,
 * and Search Discovery empty state:
 * - Zero `"use client"`, zero `motion/react`, zero `useState(isHovered)`, and
 *   zero stacked `backdrop-blur` pills — all kinetic icon medallion, watermark,
 *   artwork, and arrow hover interactions run on GPU-composited pure CSS
 *   `group-hover/card:*` transitions with full RTL & `prefers-reduced-motion` support.
 */
export function CategoryCard({
  category,
  locale,
  variant = "standard",
  className,
}: CategoryCardProps) {
  const tCat = useTranslations("Categories");

  const { name, description } = resolveLocalizedCategoryText(category, locale);
  const visualTheme = getCategoryVisualTheme(
    category.sortOrder,
    category.iconName,
  );

  const isFeatured = variant === "featured";
  const maxChips = isFeatured ? 5 : 4;
  const previewSubcategories = category.subcategories.slice(0, maxChips);
  const remainingCount = Math.max(
    0,
    category.subcategories.length - previewSubcategories.length,
  );
  const formattedIndex = String(category.sortOrder).padStart(2, "0");

  return (
    <CardHoverSurface className={cn("h-full", className)}>
      <article
        className={cn(
          "relative flex h-full flex-col justify-between overflow-hidden rounded-2xl sm:rounded-[24px] border border-border/90 bg-emerald-card-gradient shadow-sm ring-1 ring-inset ring-brand/10 transition-[border-color,box-shadow] duration-300 group-hover/card:border-brand/55 group-hover/card:shadow-xl dark:ring-brand/15 dark:group-hover/card:shadow-[0_20px_42px_-14px_rgba(2,8,7,0.78),0_0_24px_-6px_rgba(38,183,147,0.22)]",
          isFeatured
            ? "min-h-[184px] sm:min-h-[268px] lg:min-h-[296px]"
            : "min-h-[176px] sm:min-h-[264px]",
        )}
      >
        {/* Layer 1: Category-specific atmospheric emerald corner wash */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-85 transition-opacity duration-300 group-hover/card:opacity-100 rtl:-scale-x-100"
          style={{ backgroundImage: visualTheme.cornerAuraStyle }}
        />

        {/* Layer 2: Soft top-center emerald hover sheen */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/card:opacity-100"
          style={{
            background:
              "radial-gradient(340px circle at 50% 20%, color-mix(in srgb, var(--brand) 14%, transparent), transparent 66%)",
          }}
        />

        {/* Layer 3: Sculpted top luminous hairline accent */}
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r rtl:bg-gradient-to-l opacity-75 transition-opacity duration-300 group-hover/card:opacity-100",
            visualTheme.bannerClass,
          )}
        />

        {/* Layer 4: Unified honeycomb corner geometric cluster */}
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute top-0 end-0 rtl:-scale-x-100 transition-[opacity,transform] duration-300 ease-out group-hover/card:-translate-y-0.5 group-hover/card:scale-[1.03] motion-reduce:transform-none",
            isFeatured
              ? "w-36 sm:w-56 opacity-60 sm:opacity-85 group-hover/card:opacity-100"
              : "w-32 sm:w-48 opacity-55 sm:opacity-75 group-hover/card:opacity-100",
          )}
        >
          <HoneycombAccentPattern variant="corner" className="h-auto w-full" />
        </div>

        {/* Layer 5: Oversized ghosted watermark domain icon */}
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute end-3 top-4 sm:end-4 sm:top-6 text-brand opacity-[0.045] dark:opacity-[0.08] -rotate-12 rtl:rotate-12 transition-transform duration-300 ease-out group-hover/card:scale-[1.06] motion-reduce:transform-none",
            isFeatured ? "sm:end-6 sm:top-6" : "end-3 top-4 sm:top-5",
          )}
        >
          <CategoryIcon
            iconName={category.iconName}
            className={
              isFeatured
                ? "size-18 sm:size-26 lg:size-30"
                : "size-16 sm:size-22"
            }
          />
        </div>

        {/* Foreground Editorial Content */}
        <div
          className={cn(
            "relative z-10 flex flex-1 flex-col",
            isFeatured ? "p-4 sm:p-6 lg:p-7" : "p-3.5 sm:p-5 lg:p-6",
          )}
        >
          {/* Header Row: Layered Hexagonal Icon Medallion + Count & Hexagonal Index Stamp */}
          <div className="flex items-start justify-between gap-3 sm:gap-4">
            <HexIconBadge
              size={isFeatured ? "lg" : "md"}
              variant="subtle"
              layered
              className="transition-transform duration-200 group-hover/card:-translate-y-0.5 motion-reduce:transform-none"
            >
              <CategoryIcon
                iconName={category.iconName}
                className={isFeatured ? "size-5 sm:size-7" : "size-5 sm:size-6"}
              />
            </HexIconBadge>

            {/* Editorial Order Stamp + Real Subcategory Count */}
            <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
              {category.subcategories.length > 0 ? (
                <Badge
                  variant={visualTheme.badgeVariant}
                  className="font-numeric border border-brand/25 bg-card/95 px-2 sm:px-2.5 py-0.5 text-[10px] sm:text-[11px] font-medium"
                >
                  {tCat("subcategoriesCount", {
                    count: category.subcategories.length,
                  })}
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="border-border/80 bg-card/92 px-2 sm:px-2.5 py-0.5 text-[10px] sm:text-[11px]"
                >
                  {tCat("noSubcategoriesBadge")}
                </Badge>
              )}

              <HexNumberStamp value={formattedIndex} size="sm" />
            </div>
          </div>

          {/* Title & Description Block */}
          <div
            className={cn(
              "space-y-1 sm:space-y-2",
              isFeatured ? "mt-3.5 sm:mt-6" : "mt-3 sm:mt-5",
            )}
          >
            <Heading
              variant="subsection"
              as="h2"
              className={cn(
                "font-bold tracking-tight text-foreground leading-snug",
                isFeatured
                  ? "text-base sm:text-xl lg:text-[1.4rem]"
                  : "text-base sm:text-lg lg:text-xl",
              )}
            >
              <Link
                href={`${ROUTES.categories}/${category.slug}`}
                className="inline-block rounded-xs text-foreground transition-colors duration-200 after:absolute after:inset-0 after:z-20 hover:text-brand-text group-hover/card:text-brand-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card"
              >
                {name}
              </Link>
            </Heading>

            {description && (
              <Text
                variant="muted"
                className={cn(
                  "text-xs sm:text-sm leading-relaxed",
                  isFeatured
                    ? "max-w-xl line-clamp-2 sm:line-clamp-3"
                    : "line-clamp-2 sm:line-clamp-3",
                )}
              >
                {description}
              </Text>
            )}
          </div>

          {/* Associated Subcategories Micro-Pills (Real Data Only) */}
          {previewSubcategories.length > 0 && (
            <div className="mt-3 sm:mt-5 flex flex-wrap gap-1 sm:gap-1.5">
              {previewSubcategories.map((sub) => {
                const subName = locale === "ar" ? sub.nameAr : sub.nameEn;
                return (
                  <span
                    key={sub.id}
                    className="inline-flex items-center rounded-full border border-border/75 bg-background/88 px-2 py-0.5 sm:px-2.5 sm:py-1 text-[10px] sm:text-[11px] font-medium text-foreground/90 transition-colors duration-200 group-hover/card:border-brand/30 group-hover/card:bg-surface/95"
                  >
                    {subName}
                  </span>
                );
              })}
              {remainingCount > 0 && (
                <span className="font-numeric inline-flex items-center rounded-full border border-brand/35 bg-brand-subtle/90 px-2 py-0.5 sm:px-2.5 sm:py-1 text-[10px] sm:text-[11px] font-semibold text-brand-text">
                  {tCat("moreSubcategoriesCount", { count: remainingCount })}
                </span>
              )}
            </div>
          )}

          {/* Subtle Editorial Footer Action Row (pinned to card bottom) */}
          <div className="mt-auto pt-3.5 sm:pt-6">
            <div
              aria-hidden="true"
              className="mb-2.5 sm:mb-3.5 h-px w-full bg-gradient-to-r from-border/80 via-brand/25 to-transparent rtl:bg-gradient-to-l"
            />

            <div className="flex items-center justify-between gap-2.5 sm:gap-3">
              <span className="font-numeric text-[11px] sm:text-xs font-medium text-muted-foreground">
                {tCat("orderingBadge", { order: category.sortOrder })}
              </span>

              <div className="inline-flex items-center gap-2 sm:gap-2.5">
                <span className="text-[11px] sm:text-xs font-semibold text-brand-text transition-colors duration-200">
                  {tCat("exploreCategoryCta")}
                </span>
                <span
                  aria-hidden="true"
                  className="inline-flex size-7 sm:size-8 items-center justify-center rounded-full border border-brand/35 bg-brand-subtle/90 text-brand-text transition-[color,background-color,border-color,transform,box-shadow] duration-200 ease-out group-hover/card:translate-x-[3px] rtl:group-hover/card:-translate-x-[3px] group-hover/card:scale-[1.06] group-hover/card:border-brand group-hover/card:bg-brand group-hover/card:text-brand-foreground group-hover/card:shadow-[var(--glow-turquoise-sm)] motion-reduce:transform-none"
                >
                  <ArrowRight
                    className="size-3.5 sm:size-4 rtl:rotate-180"
                    aria-hidden="true"
                  />
                </span>
              </div>
            </div>
          </div>
        </div>
      </article>
    </CardHoverSurface>
  );
}
