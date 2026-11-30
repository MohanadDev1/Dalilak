"use client";

import * as React from "react";
import { RotateCcw, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import { YEMEN_CITIES_CATALOG } from "@/features/users/constants";
import { MOTION_TRANSITION, REDUCED_MOTION_TRANSITION } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { NormalizedSearchCriteria } from "../types";
import { normalizeSearchText } from "../utils";

function resolveLocalizedCityLabel(rawCity: string, locale: Locale): string {
  const trimmed = rawCity.trim();
  if (!trimmed) return rawCity;
  const normalizedInput = normalizeSearchText(trimmed);
  const lowerInput = trimmed.toLowerCase();

  for (const city of YEMEN_CITIES_CATALOG) {
    if (
      city.slug.toLowerCase() === lowerInput ||
      normalizeSearchText(city.slug) === normalizedInput ||
      normalizeSearchText(city.nameAr) === normalizedInput ||
      normalizeSearchText(city.nameEn) === normalizedInput
    ) {
      return locale === "ar" ? city.nameAr : city.nameEn;
    }
  }

  return trimmed;
}

function resolveLocalizedAreaLabel(
  rawArea: string,
  rawCity: string | null,
  locale: Locale,
): string {
  const trimmed = rawArea.trim();
  if (!trimmed) return rawArea;
  const normalizedInput = normalizeSearchText(trimmed);
  const lowerInput = trimmed.toLowerCase();

  const candidateCities = rawCity
    ? (() => {
        const normCity = normalizeSearchText(rawCity);
        const lowerCity = rawCity.trim().toLowerCase();
        const matched = YEMEN_CITIES_CATALOG.filter(
          (city) =>
            city.slug.toLowerCase() === lowerCity ||
            normalizeSearchText(city.slug) === normCity ||
            normalizeSearchText(city.nameAr) === normCity ||
            normalizeSearchText(city.nameEn) === normCity,
        );
        return matched.length > 0 ? matched : YEMEN_CITIES_CATALOG;
      })()
    : YEMEN_CITIES_CATALOG;

  for (const city of candidateCities) {
    for (const area of city.areas) {
      if (
        area.slug.toLowerCase() === lowerInput ||
        normalizeSearchText(area.slug) === normalizedInput ||
        normalizeSearchText(area.nameAr) === normalizedInput ||
        normalizeSearchText(area.nameEn) === normalizedInput
      ) {
        return locale === "ar" ? area.nameAr : area.nameEn;
      }
    }
  }

  return trimmed;
}

export interface SearchActiveFiltersBarProps {
  criteria: NormalizedSearchCriteria;
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
  onClearFilter: (key: keyof NormalizedSearchCriteria) => void;
  onResetAll: () => void;
  className?: string;
}

/**
 * Renders clearable badges for all currently active search filters (T-013).
 */
export function SearchActiveFiltersBar({
  criteria,
  categories,
  locale,
  onClearFilter,
  onResetAll,
  className,
}: SearchActiveFiltersBarProps) {
  const tSearch = useTranslations("Search");
  const prefersReducedMotion = Boolean(useReducedMotion());

  const chips: {
    key: keyof NormalizedSearchCriteria;
    label: string;
  }[] = [];

  // 1. Category
  if (criteria.categorySlug) {
    const normalizedCatSlug = criteria.categorySlug.trim().toLowerCase();
    const cat = categories.find(
      (c) => c.slug.trim().toLowerCase() === normalizedCatSlug,
    );
    const catName = cat
      ? locale === "ar"
        ? cat.nameAr
        : cat.nameEn
      : criteria.categorySlug;
    chips.push({
      key: "categorySlug",
      label: tSearch("filters.activeChips.category", { name: catName }),
    });
  }

  // 2. Subcategory
  if (criteria.subcategorySlug) {
    const normalizedSubSlug = criteria.subcategorySlug.trim().toLowerCase();
    let subName = criteria.subcategorySlug;
    for (const cat of categories) {
      const sub = cat.subcategories.find(
        (s) => s.slug.trim().toLowerCase() === normalizedSubSlug,
      );
      if (sub) {
        subName = locale === "ar" ? sub.nameAr : sub.nameEn;
        break;
      }
    }
    chips.push({
      key: "subcategorySlug",
      label: tSearch("filters.activeChips.subcategory", { name: subName }),
    });
  }

  // 3. City
  if (criteria.city) {
    const localizedCity = resolveLocalizedCityLabel(criteria.city, locale);
    chips.push({
      key: "city",
      label: tSearch("filters.activeChips.city", { name: localizedCity }),
    });
  }

  // 4. Area
  if (criteria.area) {
    const localizedArea = resolveLocalizedAreaLabel(
      criteria.area,
      criteria.city,
      locale,
    );
    chips.push({
      key: "area",
      label: tSearch("filters.activeChips.area", { name: localizedArea }),
    });
  }

  // 5. Delivery Type
  if (criteria.deliveryType) {
    const deliveryName =
      criteria.deliveryType === "remote"
        ? tSearch("filters.deliveryRemote")
        : criteria.deliveryType === "in_person"
          ? tSearch("filters.deliveryInPerson")
          : tSearch("filters.deliveryBoth");
    chips.push({
      key: "deliveryType",
      label: tSearch("filters.activeChips.deliveryType", {
        name: deliveryName,
      }),
    });
  }

  // 6. Price Range
  if (criteria.minPrice !== null && criteria.maxPrice !== null) {
    chips.push({
      key: "minPrice",
      label: tSearch("filters.activeChips.priceRange", {
        min: criteria.minPrice.toLocaleString(),
        max: criteria.maxPrice.toLocaleString(),
      }),
    });
  } else if (criteria.minPrice !== null) {
    chips.push({
      key: "minPrice",
      label: tSearch("filters.activeChips.minPrice", {
        min: criteria.minPrice.toLocaleString(),
      }),
    });
  } else if (criteria.maxPrice !== null) {
    chips.push({
      key: "maxPrice",
      label: tSearch("filters.activeChips.maxPrice", {
        max: criteria.maxPrice.toLocaleString(),
      }),
    });
  }

  // 7. Minimum Experience
  if (criteria.minExperience !== null && criteria.minExperience > 0) {
    chips.push({
      key: "minExperience",
      label: tSearch("filters.activeChips.experience", {
        years: criteria.minExperience,
      }),
    });
  }

  // 8. Minimum Rating (only if active)
  if (criteria.minRating !== null && criteria.minRating > 0) {
    chips.push({
      key: "minRating",
      label: tSearch("filters.activeChips.rating", {
        rating: criteria.minRating,
      }),
    });
  }

  if (chips.length === 0) {
    return null;
  }

  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-1.5 pt-1",
        className,
      )}
      aria-label={tSearch("filters.activeFiltersAriaLabel")}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        {chips.map((chip) => (
          <motion.div
            key={chip.key}
            layout={prefersReducedMotion ? false : "position"}
            initial={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 0, scale: 0.92 }
            }
            animate={{ opacity: 1, scale: 1 }}
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.92 }
            }
            transition={
              prefersReducedMotion
                ? REDUCED_MOTION_TRANSITION
                : MOTION_TRANSITION.fast
            }
          >
            <Badge
              variant="secondary"
              className="text-xs font-normal ps-2.5 pe-1 py-1 gap-1 border border-brand/30 bg-brand-subtle/75 text-brand-text"
            >
              <span>{chip.label}</span>
              <button
                type="button"
                onClick={() => onClearFilter(chip.key)}
                aria-label={tSearch("filters.activeChips.removeFilter", {
                  name: chip.label,
                })}
                className="rounded-xs p-0.5 text-brand-text/80 transition-colors hover:bg-brand/20 hover:text-brand-text focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring cursor-pointer"
              >
                <X className="size-3" aria-hidden="true" />
              </button>
            </Badge>
          </motion.div>
        ))}
      </AnimatePresence>

      {chips.length >= 2 && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={onResetAll}
          className="h-7 text-xs text-muted-foreground hover:text-destructive px-2 gap-1"
        >
          <RotateCcw className="size-3" aria-hidden="true" />
          <span>{tSearch("filters.resetAll")}</span>
        </Button>
      )}
    </div>
  );
}
