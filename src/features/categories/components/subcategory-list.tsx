"use client";

import * as React from "react";
import { ArrowUpRight } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  InteractiveCardSurface,
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import { Card, CardContent, Heading, Text } from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { SubcategoryItem } from "../types";
import { resolveLocalizedCategoryText } from "../utils";
import { CategoryIcon } from "./category-icon";

export interface SubcategoryListProps {
  subcategories: readonly SubcategoryItem[];
  locale: Locale;
  /** Optional parent category slug so tiles deep-link into filtered marketplace search. */
  categorySlug?: string;
}

function buildSubcategorySearchHref(
  subcategorySlug: string,
  categorySlug?: string,
): string {
  const params = new URLSearchParams();
  if (categorySlug) {
    params.set("category", categorySlug);
  }
  params.set("subcategory", subcategorySlug);
  return `${ROUTES.search}?${params.toString()}`;
}

/**
 * Reusable Subcategory Grid component.
 * Renders a compact, modern 2-column faceted tile grid on mobile (`grid-cols-2`)
 * expanding cleanly to 3/4 columns on larger screens while preserving RTL/LTR
 * alignment, accessible touch targets, and crisp Petrol Blue & Silver surfaces.
 */
export function SubcategoryList({
  subcategories,
  locale,
  categorySlug,
}: SubcategoryListProps) {
  const tCat = useTranslations("Categories");

  if (subcategories.length === 0) {
    return (
      <Card className="border-dashed bg-surface/35">
        <CardContent className="p-5 sm:p-8 text-center space-y-1.5 sm:space-y-2">
          <Heading variant="subsection" as="h3" className="text-sm sm:text-base">
            {tCat("noSubcategoriesTitle")}
          </Heading>
          <Text variant="muted" className="text-xs sm:text-sm max-w-lg mx-auto">
            {tCat("noSubcategoriesDesc")}
          </Text>
        </CardContent>
      </Card>
    );
  }

  return (
    <StaggerContainer
      staggerChildren={0.025}
      delayChildren={0.01}
      className="grid grid-cols-2 gap-2.5 sm:gap-3.5 lg:grid-cols-3 xl:grid-cols-4"
    >
      {subcategories.map((sub) => {
        const { name, description } = resolveLocalizedCategoryText(sub, locale);
        const searchHref = buildSubcategorySearchHref(sub.slug, categorySlug);
        const formattedOrder = String(sub.sortOrder).padStart(2, "0");

        return (
          <StaggerItem key={sub.id} className="min-w-0">
            <InteractiveCardSurface maxTilt={2} className="h-full">
              <Link
                href={searchHref}
                aria-label={name}
                className="group/tile relative flex h-full min-h-[108px] sm:min-h-[128px] flex-col justify-between overflow-hidden rounded-2xl border border-border/85 bg-emerald-card-gradient p-3 sm:p-4 shadow-2xs ring-1 ring-inset ring-brand/10 transition-[border-color,box-shadow,background-color] duration-200 hover:border-brand/55 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              >
                {/* Top subtle Petrol hairline accent */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-brand/55 via-accent/35 to-transparent rtl:bg-gradient-to-l opacity-70 transition-opacity duration-200 group-hover/tile:opacity-100"
                />

                {/* Subtle faceted corner aura */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-75 transition-opacity duration-200 group-hover/tile:opacity-100 rtl:-scale-x-100"
                  style={{
                    backgroundImage:
                      "radial-gradient(ellipse 90% 80% at 100% 0%, color-mix(in srgb, var(--brand) 12%, transparent) 0%, transparent 68%)",
                  }}
                />

                {/* Top row: Faceted Hexagonal Icon Medallion + Index & Subtle Action Indicator */}
                <div className="relative z-10 flex items-center justify-between gap-1.5">
                  <div className="relative flex size-9 sm:size-11 shrink-0 items-center justify-center transition-transform duration-200 group-hover/tile:scale-105">
                    <svg
                      viewBox="0 0 44 44"
                      fill="none"
                      aria-hidden="true"
                      className="absolute inset-0 size-full"
                    >
                      <polygon
                        points="22,2 39,11.5 39,32.5 22,42 5,32.5 5,11.5"
                        fill="var(--brand-subtle)"
                        stroke="var(--brand)"
                        strokeOpacity="0.38"
                        strokeWidth="1.5"
                        strokeLinejoin="round"
                      />
                    </svg>
                    <CategoryIcon
                      iconName={sub.iconName}
                      className="relative z-10 size-4 sm:size-5 text-brand-text"
                    />
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span
                      dir="ltr"
                      aria-hidden="true"
                      className="font-numeric inline-flex items-center rounded-md border border-border/75 bg-surface/85 px-1.5 py-0.5 text-[10px] sm:text-[11px] font-semibold text-muted-foreground transition-colors group-hover/tile:border-brand/35 group-hover/tile:text-brand-text"
                    >
                      {formattedOrder}
                    </span>
                    <ArrowUpRight
                      aria-hidden="true"
                      className="hidden sm:inline-block size-3.5 text-muted-foreground/70 transition-all duration-200 group-hover/tile:text-brand-text group-hover/tile:-translate-y-0.5 group-hover/tile:translate-x-0.5 rtl:-scale-x-100 rtl:group-hover/tile:-translate-x-0.5"
                    />
                  </div>
                </div>

                {/* Content Block: Crisp Title & Optional Short Description */}
                <div className="relative z-10 mt-2.5 sm:mt-3 space-y-1 min-w-0">
                  <Heading
                    variant="subsection"
                    as="h3"
                    className="text-[13px] sm:text-sm font-semibold leading-snug text-foreground line-clamp-2 break-words transition-colors group-hover/tile:text-brand-text"
                  >
                    {name}
                  </Heading>

                  {description && (
                    <Text
                      variant="muted"
                      className="text-[11px] sm:text-xs leading-relaxed line-clamp-2"
                    >
                      {description}
                    </Text>
                  )}
                </div>
              </Link>
            </InteractiveCardSurface>
          </StaggerItem>
        );
      })}
    </StaggerContainer>
  );
}
