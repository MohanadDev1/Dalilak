"use client";

import * as React from "react";
import {
  Briefcase,
  Coins,
  MapPin,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Truck,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import { cn } from "@/lib/utils";
import type { Locale, ProviderDeliveryPreference } from "@/types";
import { EXPERIENCE_FILTER_OPTIONS } from "../constants";
import type {
  MarketplaceSearchMetadata,
  NormalizedSearchCriteria,
} from "../types";
import { resolveCitySlug } from "../utils";

export interface SearchFilterPanelProps {
  criteria: NormalizedSearchCriteria;
  categories: readonly CategoryWithSubcategories[];
  metadata: MarketplaceSearchMetadata;
  locale: Locale;
  onApplyFilter: (partial: Partial<NormalizedSearchCriteria>) => void;
  onResetAll: () => void;
  className?: string;
  isMobileModal?: boolean;
}

/**
 * Filter panel for marketplace discovery (T-013).
 * Operates both as a desktop sidebar panel and inside the mobile filter drawer.
 * Suppresses filters that lack supporting catalog data (e.g., ratings, prices).
 */
export function SearchFilterPanel({
  criteria,
  categories,
  metadata,
  locale,
  onApplyFilter,
  onResetAll,
  className,
  isMobileModal = false,
}: SearchFilterPanelProps) {
  const tSearch = useTranslations("Search");

  // Local state for price inputs to avoid lag on every keystroke
  const [minPriceInput, setMinPriceInput] = React.useState<string>(
    criteria.minPrice ? String(criteria.minPrice) : "",
  );
  const [maxPriceInput, setMaxPriceInput] = React.useState<string>(
    criteria.maxPrice ? String(criteria.maxPrice) : "",
  );

  React.useEffect(() => {
    setMinPriceInput(criteria.minPrice ? String(criteria.minPrice) : "");
  }, [criteria.minPrice]);

  React.useEffect(() => {
    setMaxPriceInput(criteria.maxPrice ? String(criteria.maxPrice) : "");
  }, [criteria.maxPrice]);

  const activeCategory = criteria.categorySlug
    ? (categories.find((c) => c.slug === criteria.categorySlug) ?? null)
    : null;

  const availableSubcategories = activeCategory?.subcategories ?? [];

  const selectedCityAreas = React.useMemo(() => {
    if (!criteria.city) return [];
    // Match areas strictly by the canonical city slug (never by display names).
    const citySlug = resolveCitySlug(criteria.city) ?? criteria.city.toLowerCase();
    return metadata.availableAreas.filter(
      (a) => a.citySlug.toLowerCase() === citySlug.toLowerCase(),
    );
  }, [criteria.city, metadata.availableAreas]);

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

  const handlePriceBlur = () => {
    const min = minPriceInput.trim() ? Number(minPriceInput) : null;
    const max = maxPriceInput.trim() ? Number(maxPriceInput) : null;
    onApplyFilter({
      minPrice: min && min > 0 ? min : null,
      maxPrice: max && max > 0 ? max : null,
    });
  };

  const hasPrices = metadata.minPriceInCatalog !== null;
  const hasRatings = metadata.hasRatings;

  const content = (
    <div className="space-y-6">
      {/* 1. Category & Subcategory */}
      <div className="space-y-3">
        <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
          <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
          <span>{tSearch("filters.categoryLabel")}</span>
        </Label>

        <Select
          value={criteria.categorySlug ?? "all"}
          onValueChange={(val) => {
            onApplyFilter({
              categorySlug: val === "all" ? null : val,
              subcategorySlug: null,
            });
          }}
          dir={locale === "ar" ? "rtl" : "ltr"}
        >
          <SelectTrigger className="h-9 text-xs bg-card">
            <SelectValue placeholder={tSearch("filters.allCategories")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">
              {tSearch("filters.allCategories")}
            </SelectItem>
            {categories.map((cat) => (
              <SelectItem key={cat.id} value={cat.slug}>
                {locale === "ar" ? cat.nameAr : cat.nameEn}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* Subcategory / Specialization */}
        {activeCategory && availableSubcategories.length > 0 && (
          <div className="pt-1 space-y-1.5">
            <span className="text-[11px] text-muted-foreground block font-medium">
              {tSearch("filters.subcategoryLabel")}
            </span>
            <Select
              value={criteria.subcategorySlug ?? "all"}
              onValueChange={(val) => {
                onApplyFilter({
                  subcategorySlug: val === "all" ? null : val,
                });
              }}
              dir={locale === "ar" ? "rtl" : "ltr"}
            >
              <SelectTrigger className="h-9 text-xs bg-card">
                <SelectValue placeholder={tSearch("filters.allSubcategories")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {tSearch("filters.allSubcategories")}
                </SelectItem>
                {availableSubcategories.map((sub) => (
                  <SelectItem key={sub.id} value={sub.slug}>
                    {locale === "ar" ? sub.nameAr : sub.nameEn}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      <Separator />

      {/* 2. Location (City & District) */}
      <div className="space-y-3">
        <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
          <MapPin className="size-3.5 text-primary" aria-hidden="true" />
          <span>{tSearch("filters.locationLabel")}</span>
        </Label>

        {/* City Select */}
        <Select
          value={criteria.city ?? "all"}
          onValueChange={(val) => {
            onApplyFilter({
              city: val === "all" ? null : val,
              area: null,
            });
          }}
          dir={locale === "ar" ? "rtl" : "ltr"}
        >
          <SelectTrigger className="h-9 text-xs bg-card">
            <SelectValue placeholder={tSearch("filters.allCities")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{tSearch("filters.allCities")}</SelectItem>
            {metadata.availableCities.map((city) => (
              <SelectItem key={city.slug} value={city.slug}>
                {locale === "ar" ? city.nameAr : city.nameEn}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        {/* District / Area Select */}
        {criteria.city && selectedCityAreas.length > 0 && (
          <div className="pt-1 space-y-1.5">
            <span className="text-[11px] text-muted-foreground block font-medium">
              {tSearch("filters.areaLabel")}
            </span>
            <Select
              value={criteria.area ?? "all"}
              onValueChange={(val) => {
                onApplyFilter({
                  area: val === "all" ? null : val,
                });
              }}
              dir={locale === "ar" ? "rtl" : "ltr"}
            >
              <SelectTrigger className="h-9 text-xs bg-card">
                <SelectValue placeholder={tSearch("filters.allAreas")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">
                  {tSearch("filters.allAreas")}
                </SelectItem>
                {selectedCityAreas.map((area) => (
                  <SelectItem key={area.slug} value={area.slug}>
                    {locale === "ar" ? area.nameAr : area.nameEn}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}
      </div>

      <Separator />

      {/* 3. Service Delivery Mode */}
      <div className="space-y-3">
        <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
          <Truck className="size-3.5 text-primary" aria-hidden="true" />
          <span>{tSearch("filters.deliveryTypeLabel")}</span>
        </Label>

        <div className="grid grid-cols-2 gap-1.5 text-xs">
          {[
            { value: "all", label: tSearch("filters.deliveryAll") },
            { value: "remote", label: tSearch("filters.deliveryRemote") },
            { value: "in_person", label: tSearch("filters.deliveryInPerson") },
            { value: "both", label: tSearch("filters.deliveryBoth") },
          ].map((mode) => {
            const isSelected =
              (mode.value === "all" && !criteria.deliveryType) ||
              criteria.deliveryType === mode.value;

            return (
              <Button
                key={mode.value}
                type="button"
                size="sm"
                variant={isSelected ? "default" : "outline"}
                className={cn(
                  "h-8 text-xs font-normal justify-center",
                  isSelected && "font-medium",
                )}
                onClick={() => {
                  onApplyFilter({
                    deliveryType:
                      mode.value === "all"
                        ? null
                        : (mode.value as ProviderDeliveryPreference),
                  });
                }}
              >
                {mode.label}
              </Button>
            );
          })}
        </div>
      </div>

      {/* 4. Price Range (YER) - only shown when prices exist in catalog */}
      {hasPrices && (
        <>
          <Separator />
          <div className="space-y-3">
            <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Coins className="size-3.5 text-primary" aria-hidden="true" />
              <span>{tSearch("filters.priceRangeLabel")}</span>
            </Label>

            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <span className="text-[10px] text-muted-foreground block">
                  {tSearch("filters.minPricePlaceholder")}
                </span>
                <Input
                  type="number"
                  min={0}
                  step={500}
                  value={minPriceInput}
                  onChange={(e) => setMinPriceInput(e.target.value)}
                  onBlur={handlePriceBlur}
                  onKeyDown={(e) => e.key === "Enter" && handlePriceBlur()}
                  placeholder={metadata.minPriceInCatalog?.toLocaleString() ?? "0"}
                  className="h-8 text-xs tabular-nums bg-card"
                />
              </div>

              <div className="space-y-1">
                <span className="text-[10px] text-muted-foreground block">
                  {tSearch("filters.maxPricePlaceholder")}
                </span>
                <Input
                  type="number"
                  min={0}
                  step={500}
                  value={maxPriceInput}
                  onChange={(e) => setMaxPriceInput(e.target.value)}
                  onBlur={handlePriceBlur}
                  onKeyDown={(e) => e.key === "Enter" && handlePriceBlur()}
                  placeholder={metadata.maxPriceInCatalog?.toLocaleString() ?? "100000"}
                  className="h-8 text-xs tabular-nums bg-card"
                />
              </div>
            </div>
          </div>
        </>
      )}

      <Separator />

      {/* 5. Minimum Experience */}
      <div className="space-y-3">
        <Label className="text-xs font-semibold text-foreground flex items-center gap-1.5">
          <Briefcase className="size-3.5 text-primary" aria-hidden="true" />
          <span>{tSearch("filters.experienceLabel")}</span>
        </Label>

        <Select
          value={criteria.minExperience ? String(criteria.minExperience) : "any"}
          onValueChange={(val) => {
            onApplyFilter({
              minExperience: val === "any" ? null : Number(val),
            });
          }}
          dir={locale === "ar" ? "rtl" : "ltr"}
        >
          <SelectTrigger className="h-9 text-xs bg-card">
            <SelectValue placeholder={tSearch("filters.experienceAny")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="any">{tSearch("filters.experienceAny")}</SelectItem>
            {EXPERIENCE_FILTER_OPTIONS.map((years) => (
              <SelectItem key={years} value={String(years)}>
                {tSearch("filters.experienceYearsOption", { years })}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* 6. Rating (only rendered when real reviews exist in the catalog) */}
      {hasRatings && (
        <>
          <Separator />
          <div className="space-y-3">
            <Label className="text-xs font-semibold text-foreground">
              {tSearch("filters.ratingLabel")}
            </Label>
            <Select
              value={criteria.minRating ? String(criteria.minRating) : "any"}
              onValueChange={(val) => {
                onApplyFilter({
                  minRating: val === "any" ? null : Number(val),
                });
              }}
              dir={locale === "ar" ? "rtl" : "ltr"}
            >
              <SelectTrigger className="h-9 text-xs bg-card">
                <SelectValue placeholder={tSearch("filters.ratingAny")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="any">{tSearch("filters.ratingAny")}</SelectItem>
                <SelectItem value="4.5">
                  {tSearch("filters.ratingOption", { rating: "4.5" })}
                </SelectItem>
                <SelectItem value="4.0">
                  {tSearch("filters.ratingOption", { rating: "4.0" })}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </>
      )}
    </div>
  );

  if (isMobileModal) {
    return <div className={cn("p-1", className)}>{content}</div>;
  }

  return (
    <Card
      className={cn(
        "border-border/90 bg-emerald-card-gradient shadow-xs",
        className,
      )}
    >
      <CardHeader className="pb-3 border-b border-border/75 flex flex-row items-center justify-between space-y-0">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="size-4 text-brand" aria-hidden="true" />
          <CardTitle className="text-sm font-semibold">
            {tSearch("filters.title")}
          </CardTitle>
          {activeCount > 0 && (
            <Badge variant="brand" className="font-numeric text-[10px] h-4.5 px-1.5">
              {activeCount}
            </Badge>
          )}
        </div>

        {activeCount > 0 && (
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
      </CardHeader>
      <CardContent className="pt-4">{content}</CardContent>
    </Card>
  );
}
