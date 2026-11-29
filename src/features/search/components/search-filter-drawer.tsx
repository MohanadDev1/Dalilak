"use client";

import * as React from "react";
import { SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import type { Locale } from "@/types";
import type {
  MarketplaceSearchMetadata,
  NormalizedSearchCriteria,
} from "../types";
import { SearchFilterPanel } from "./search-filter-panel";

export interface SearchFilterDrawerProps {
  criteria: NormalizedSearchCriteria;
  categories: readonly CategoryWithSubcategories[];
  metadata: MarketplaceSearchMetadata;
  locale: Locale;
  totalResultsCount: number;
  onApplyFilter: (partial: Partial<NormalizedSearchCriteria>) => void;
  onResetAll: () => void;
  className?: string;
}

/**
 * Accessible mobile drawer / modal for marketplace search filters (T-013).
 */
export function SearchFilterDrawer({
  criteria,
  categories,
  metadata,
  locale,
  totalResultsCount,
  onApplyFilter,
  onResetAll,
  className,
}: SearchFilterDrawerProps) {
  const tSearch = useTranslations("Search");
  const [isOpen, setIsOpen] = React.useState(false);

  // Compute active filters count
  const activeCount = [
    Boolean(criteria.categorySlug),
    Boolean(criteria.subcategorySlug),
    Boolean(criteria.city),
    Boolean(criteria.area),
    Boolean(criteria.deliveryType),
    Boolean(criteria.minPrice !== null && criteria.minPrice > 0),
    Boolean(criteria.maxPrice !== null && criteria.maxPrice > 0),
    Boolean(criteria.minExperience !== null && criteria.minExperience > 0),
    Boolean(criteria.minRating !== null && criteria.minRating > 0),
  ].filter(Boolean).length;

  return (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="gap-2 h-9 text-xs font-medium"
        >
          <SlidersHorizontal className="size-3.5 text-primary" aria-hidden="true" />
          <span>{tSearch("filters.mobileFilterButton")}</span>
          {activeCount > 0 && (
            <Badge variant="default" className="text-[10px] h-4.5 px-1.5">
              {activeCount}
            </Badge>
          )}
        </Button>
      </DialogTrigger>

      <DialogContent
        className="max-h-[90vh] flex flex-col p-0 gap-0 overflow-hidden sm:max-w-md"
        dir={locale === "ar" ? "rtl" : "ltr"}
      >
        <DialogHeader className="p-4 border-b border-border text-start">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="size-4 text-primary" aria-hidden="true" />
            <DialogTitle className="text-base font-semibold">
              {tSearch("filters.title")}
            </DialogTitle>
            {activeCount > 0 && (
              <Badge variant="default" className="text-[10px] h-4 px-1.5">
                {activeCount}
              </Badge>
            )}
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-4 max-h-[calc(90vh-130px)]">
          <SearchFilterPanel
            criteria={criteria}
            categories={categories}
            metadata={metadata}
            locale={locale}
            onApplyFilter={onApplyFilter}
            onResetAll={onResetAll}
            isMobileModal
            className={className}
          />
        </div>

        <DialogFooter className="p-4 border-t border-border flex flex-row items-center justify-between gap-3 bg-surface/50 sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              onResetAll();
              setIsOpen(false);
            }}
            disabled={activeCount === 0}
            className="text-xs"
          >
            {tSearch("filters.resetAll")}
          </Button>

          <Button
            type="button"
            variant="default"
            size="sm"
            onClick={() => setIsOpen(false)}
            className="text-xs min-w-[130px]"
          >
            {tSearch("filters.showResults", { count: totalResultsCount })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
