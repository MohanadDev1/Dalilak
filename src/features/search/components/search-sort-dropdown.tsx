"use client";

import * as React from "react";
import { ArrowUpDown } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { MarketplaceSearchMetadata, SearchSortOption } from "../types";

export interface SearchSortDropdownProps {
  value: SearchSortOption;
  onChange: (sort: SearchSortOption) => void;
  metadata: MarketplaceSearchMetadata;
  locale: Locale;
  className?: string;
}

/**
 * Accessible marketplace search sort selector (T-013).
 * Suppresses sort options that have no supporting data (e.g. ratings, prices).
 */
export function SearchSortDropdown({
  value,
  onChange,
  metadata,
  locale,
  className,
}: SearchSortDropdownProps) {
  const tSearch = useTranslations("Search");

  const hasPrices = metadata.minPriceInCatalog !== null;
  const hasRatings = metadata.hasRatings;

  return (
    <div className={cn("flex items-center gap-2 text-xs", className)}>
      <span className="text-muted-foreground whitespace-nowrap flex items-center gap-1 font-medium">
        <ArrowUpDown className="size-3.5 text-primary" aria-hidden="true" />
        <span className="hidden sm:inline">{tSearch("filters.sortLabel")}:</span>
      </span>

      <Select
        value={value}
        onValueChange={(val) => onChange(val as SearchSortOption)}
        dir={locale === "ar" ? "rtl" : "ltr"}
      >
        <SelectTrigger
          aria-label={tSearch("filters.sortLabel")}
          className="h-8 text-xs min-w-[130px] sm:min-w-[150px] bg-card"
        >
          <SelectValue placeholder={tSearch("filters.sortOptions.relevance")} />
        </SelectTrigger>
        <SelectContent align="end">
          <SelectItem value="relevance">
            {tSearch("filters.sortOptions.relevance")}
          </SelectItem>

          {hasPrices && (
            <>
              <SelectItem value="price_asc">
                {tSearch("filters.sortOptions.price_asc")}
              </SelectItem>
              <SelectItem value="price_desc">
                {tSearch("filters.sortOptions.price_desc")}
              </SelectItem>
            </>
          )}

          <SelectItem value="experience">
            {tSearch("filters.sortOptions.experience")}
          </SelectItem>

          {hasRatings && (
            <SelectItem value="rating">
              {tSearch("filters.sortOptions.rating")}
            </SelectItem>
          )}

          <SelectItem value="newest">
            {tSearch("filters.sortOptions.newest")}
          </SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
