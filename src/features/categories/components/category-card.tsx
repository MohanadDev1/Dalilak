"use client";

import * as React from "react";
import { motion, useReducedMotion } from "motion/react";
import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";

import { InteractiveCardSurface } from "@/components/shared/motion-primitives";
import { Badge, Heading, Text } from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import {
  MOTION_DURATION,
  MOTION_EASING,
  REDUCED_MOTION_TRANSITION,
} from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { CategoryWithSubcategories } from "../types";
import { resolveLocalizedCategoryText } from "../utils";
import {
  CategoryIcon,
  CategoryVisualArtwork,
  getCategoryVisualTheme,
} from "./category-icon";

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
 * Premium Creative Category Card (T-042).
 *
 * Single reusable category card shared across the Homepage, Categories Directory,
 * and Search Discovery empty state:
 * - Layered dark-emerald / daylight-emerald architectural surface (`rounded-[24px]`)
 *   with subtle inset bezel and pointer-following emerald radial sheen.
 * - Category-specific abstract SVG artwork + oversized ghosted domain icon silhouette.
 * - Dual-layer kinetic icon medallion (rotated emerald backplate + elevated icon tile)
 *   powered by Motion for React with zero continuous or distracting bounce.
 * - Full-card stretched `<Link>` click/tap target while preserving clean semantic
 *   heading landmarks and keyboard focus rings.
 * - Strictly renders real database category fields (zero invented counts or copy).
 */
export function CategoryCard({
  category,
  locale,
  variant = "standard",
  className,
}: CategoryCardProps) {
  const tCat = useTranslations("Categories");
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [isHovered, setIsHovered] = React.useState(false);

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
  const isRtl = locale === "ar";

  const iconMotionTransition = prefersReducedMotion
    ? REDUCED_MOTION_TRANSITION
    : { duration: MOTION_DURATION.standard, ease: MOTION_EASING.standard };

  return (
    <InteractiveCardSurface
      maxTilt={isFeatured ? 2.6 : 3.2}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      className={cn("h-full", className)}
    >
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

        {/* Layer 2: Pointer-following desktop emerald radial sheen */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/card:opacity-100"
          style={{
            background:
              "radial-gradient(340px circle at var(--card-spot-x, 50%) var(--card-spot-y, 20%), color-mix(in srgb, var(--brand) 14%, transparent), transparent 66%)",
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

        {/* Layer 4: Category-specific abstract geometric SVG artwork */}
        <motion.div
          aria-hidden="true"
          animate={
            prefersReducedMotion
              ? undefined
              : isHovered
                ? { scale: 1.04, y: -2 }
                : { scale: 1, y: 0 }
          }
          transition={iconMotionTransition}
          className={cn(
            "pointer-events-none absolute top-0 end-0 rtl:-scale-x-100 transition-opacity duration-300",
            isFeatured
              ? "w-36 sm:w-64 opacity-55 sm:opacity-85 group-hover/card:opacity-100"
              : "w-32 sm:w-52 opacity-50 sm:opacity-75 group-hover/card:opacity-100",
          )}
        >
          <CategoryVisualArtwork
            motif={visualTheme.motif}
            className="h-auto w-full"
          />
        </motion.div>

        {/* Layer 5: Oversized ghosted watermark domain icon */}
        <motion.div
          aria-hidden="true"
          animate={
            prefersReducedMotion
              ? undefined
              : isHovered
                ? {
                    scale: 1.08,
                    rotate: isRtl ? 7 : -7,
                    x: isRtl ? 4 : -4,
                    y: -3,
                  }
                : { scale: 1, rotate: isRtl ? 12 : -12, x: 0, y: 0 }
          }
          transition={iconMotionTransition}
          className={cn(
            "pointer-events-none absolute end-3 top-4 sm:end-4 sm:top-6 text-brand opacity-[0.05] dark:opacity-[0.085]",
            isFeatured ? "sm:end-6 sm:top-6" : "end-3 top-4 sm:top-5",
          )}
        >
          <CategoryIcon
            iconName={category.iconName}
            className={
              isFeatured
                ? "size-18 sm:size-28 lg:size-32"
                : "size-16 sm:size-24"
            }
          />
        </motion.div>

        {/* Foreground Editorial Content */}
        <div
          className={cn(
            "relative z-10 flex flex-1 flex-col",
            isFeatured ? "p-4 sm:p-6 lg:p-7" : "p-3.5 sm:p-5 lg:p-6",
          )}
        >
          {/* Asymmetric Header Row: Dual-Layer Kinetic Icon Emblem + Editorial Index & Count */}
          <div className="flex items-start justify-between gap-3 sm:gap-4">
            <div className="relative pt-0.5 sm:pt-1">
              {/* Angled floating glass backplate */}
              <motion.div
                aria-hidden="true"
                animate={
                  prefersReducedMotion
                    ? undefined
                    : isHovered
                      ? { rotate: isRtl ? -12 : 12, scale: 1.05 }
                      : { rotate: isRtl ? -6 : 6, scale: 1 }
                }
                transition={iconMotionTransition}
                className={cn(
                  "absolute inset-0 top-0.5 sm:top-1 rounded-xl sm:rounded-2xl backdrop-blur-xs",
                  isFeatured ? "size-11 sm:size-14" : "size-10 sm:size-13",
                  visualTheme.iconBackplateClass,
                )}
              />

              {/* Elevated foreground icon badge */}
              <motion.div
                animate={
                  prefersReducedMotion
                    ? undefined
                    : isHovered
                      ? { y: -3, scale: 1.04 }
                      : { y: 0, scale: 1 }
                }
                transition={iconMotionTransition}
                className={cn(
                  "relative flex items-center justify-center rounded-xl sm:rounded-2xl backdrop-blur-sm transition-shadow duration-300 group-hover/card:shadow-[var(--glow-turquoise-md)]",
                  isFeatured ? "size-11 sm:size-14" : "size-10 sm:size-13",
                  visualTheme.iconContainerClass,
                )}
              >
                <CategoryIcon
                  iconName={category.iconName}
                  className={isFeatured ? "size-5 sm:size-7" : "size-5 sm:size-6"}
                />
              </motion.div>
            </div>

            {/* Editorial Order Stamp + Real Subcategory Count */}
            <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
              {category.subcategories.length > 0 ? (
                <Badge
                  variant={visualTheme.badgeVariant}
                  className="font-numeric border border-brand/25 bg-card/85 px-2 sm:px-2.5 py-0.5 text-[10px] sm:text-[11px] font-medium backdrop-blur-xs"
                >
                  {tCat("subcategoriesCount", {
                    count: category.subcategories.length,
                  })}
                </Badge>
              ) : (
                <Badge
                  variant="outline"
                  className="border-border/80 bg-card/80 px-2 sm:px-2.5 py-0.5 text-[10px] sm:text-[11px] backdrop-blur-xs"
                >
                  {tCat("noSubcategoriesBadge")}
                </Badge>
              )}

              <span
                dir="ltr"
                aria-hidden="true"
                className="font-numeric inline-flex h-5 sm:h-6 items-center rounded-full border border-border/80 bg-surface/80 px-1.5 sm:px-2 text-[10px] sm:text-[11px] font-semibold text-muted-foreground backdrop-blur-xs transition-colors duration-200 group-hover/card:border-brand/35 group-hover/card:text-brand-text"
              >
                {formattedIndex}
              </span>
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
                    className="inline-flex items-center rounded-full border border-border/75 bg-background/70 px-2 py-0.5 sm:px-2.5 sm:py-1 text-[10px] sm:text-[11px] font-medium text-foreground/90 backdrop-blur-xs transition-colors duration-200 group-hover/card:border-brand/30 group-hover/card:bg-surface/85"
                  >
                    {subName}
                  </span>
                );
              })}
              {remainingCount > 0 && (
                <span className="font-numeric inline-flex items-center rounded-full border border-brand/35 bg-brand-subtle/80 px-2 py-0.5 sm:px-2.5 sm:py-1 text-[10px] sm:text-[11px] font-semibold text-brand-text">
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
                <motion.span
                  aria-hidden="true"
                  animate={
                    prefersReducedMotion
                      ? undefined
                      : isHovered
                        ? { x: isRtl ? -3 : 3, scale: 1.06 }
                        : { x: 0, scale: 1 }
                  }
                  transition={iconMotionTransition}
                  className="inline-flex size-7 sm:size-8 items-center justify-center rounded-full border border-brand/35 bg-brand-subtle/90 text-brand-text transition-colors duration-200 group-hover/card:border-brand group-hover/card:bg-brand group-hover/card:text-brand-foreground group-hover/card:shadow-[var(--glow-turquoise-sm)]"
                >
                  <ArrowRight
                    className="size-3.5 sm:size-4 rtl:rotate-180"
                    aria-hidden="true"
                  />
                </motion.span>
              </div>
            </div>
          </div>
        </div>
      </article>
    </InteractiveCardSurface>
  );
}
