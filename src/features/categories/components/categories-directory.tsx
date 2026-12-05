"use client";

import * as React from "react";
import { ArrowRight, Layers, Search, X } from "lucide-react";
import { useTranslations } from "next-intl";

import { HexIconBadge } from "@/components/shared/geometric/hex-surface";
import {
  FadeIn,
  StaggerContainer,
  StaggerItem,
  StateTransition,
} from "@/components/shared/motion-primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Heading, Text } from "@/components/ui/typography";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { CategoryWithSubcategories } from "../types";
import { resolveLocalizedCategoryText } from "../utils";
import { CategoryCard } from "./category-card";
import { CategoryIcon, getCategoryBentoLayout } from "./category-icon";
import { HoneycombCategoryGrid } from "./honeycomb-category-grid";
import { SubcategoryList } from "./subcategory-list";

export interface CategoriesDirectoryProps {
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
}

/**
 * Categories & Specializations Directory component (`/[locale]/categories`).
 * Renders database-retrieved categories and subcategories with client-side
 * search and category filtering. Contains zero hardcoded category data.
 */
export function CategoriesDirectory({
  categories,
  locale,
}: CategoriesDirectoryProps) {
  const tCat = useTranslations("Categories");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [selectedSlug, setSelectedSlug] = React.useState<string>("all");

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredCategories = React.useMemo(() => {
    return categories
      .filter((category) => {
        if (selectedSlug !== "all" && category.slug !== selectedSlug) {
          return false;
        }

        if (!normalizedQuery) {
          return true;
        }

        const catMatches =
          category.nameAr.toLowerCase().includes(normalizedQuery) ||
          category.nameEn.toLowerCase().includes(normalizedQuery) ||
          (category.descriptionAr?.toLowerCase().includes(normalizedQuery) ??
            false) ||
          (category.descriptionEn?.toLowerCase().includes(normalizedQuery) ??
            false);

        const subMatches = category.subcategories.some(
          (sub) =>
            sub.nameAr.toLowerCase().includes(normalizedQuery) ||
            sub.nameEn.toLowerCase().includes(normalizedQuery) ||
            (sub.descriptionAr?.toLowerCase().includes(normalizedQuery) ??
              false) ||
            (sub.descriptionEn?.toLowerCase().includes(normalizedQuery) ??
              false),
        );

        return catMatches || subMatches;
      })
      .map((category) => {
        if (!normalizedQuery) {
          return category;
        }

        const catNameMatches =
          category.nameAr.toLowerCase().includes(normalizedQuery) ||
          category.nameEn.toLowerCase().includes(normalizedQuery);

        if (catNameMatches) {
          return category;
        }

        const matchingSubcategories = category.subcategories.filter(
          (sub) =>
            sub.nameAr.toLowerCase().includes(normalizedQuery) ||
            sub.nameEn.toLowerCase().includes(normalizedQuery) ||
            (sub.descriptionAr?.toLowerCase().includes(normalizedQuery) ??
              false) ||
            (sub.descriptionEn?.toLowerCase().includes(normalizedQuery) ??
              false),
        );

        return {
          ...category,
          subcategories:
            matchingSubcategories.length > 0
              ? matchingSubcategories
              : category.subcategories,
        };
      });
  }, [categories, normalizedQuery, selectedSlug]);

  const handleResetFilters = () => {
    setSearchQuery("");
    setSelectedSlug("all");
  };

  return (
    <div className="space-y-6 sm:space-y-10">
      {/* Header & Interactive Filter Controls */}
      <FadeIn className="space-y-4 sm:space-y-6">
        <div className="space-y-1.5 sm:space-y-2">
          <Badge
            variant="secondary"
            className="border border-brand/25 bg-brand-subtle/80 text-[11px] sm:text-xs text-brand-text"
          >
            {tCat("pageBadge")}
          </Badge>
          <Heading variant="page" className="text-xl sm:text-3xl">
            {tCat("pageTitle")}
          </Heading>
          <Text variant="muted" className="max-w-2xl text-xs sm:text-sm lg:text-base">
            {tCat("pageSubtitle")}
          </Text>
        </div>

        <Card className="border-border/90 bg-emerald-card-gradient shadow-xs">
          <CardContent className="p-3.5 sm:p-5 flex flex-col md:flex-row gap-3 sm:gap-4 md:items-center md:justify-between">
            <div className="relative w-full md:max-w-md">
              <Search
                className="size-4 text-brand absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={tCat("searchPlaceholder")}
                className="h-9 sm:h-10 ps-10 pe-9 text-xs sm:text-sm bg-background/80 focus-visible:border-brand/70 focus-visible:shadow-[var(--glow-turquoise-sm)]"
                aria-label={tCat("searchPlaceholder")}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label={tCat("clearFilterButton")}
                  className="absolute end-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="hidden sm:flex items-center gap-2 flex-wrap max-w-full">
              <Button
                type="button"
                size="sm"
                variant={selectedSlug === "all" ? "brand" : "outline"}
                onClick={() => setSelectedSlug("all")}
                className="shrink-0 whitespace-nowrap h-9 px-3 text-xs"
              >
                {tCat("allCategoriesFilter")}
              </Button>

              {categories.map((cat) => {
                const { name } = resolveLocalizedCategoryText(cat, locale);
                const isSelected = selectedSlug === cat.slug;
                return (
                  <Button
                    key={cat.id}
                    type="button"
                    size="sm"
                    variant={isSelected ? "brand" : "outline"}
                    onClick={() => setSelectedSlug(cat.slug)}
                    className="shrink-0 whitespace-nowrap gap-1.5 h-9 px-3 text-xs"
                  >
                    <CategoryIcon iconName={cat.iconName} className="size-3.5" />
                    <span>{name}</span>
                  </Button>
                );
              })}
            </div>
          </CardContent>
        </Card>

        {/* Mobile-First Compact Interactive Honeycomb Selector (replaces 5 tall stacked full-width cards) */}
        {categories.length > 0 && (
          <div className="sm:hidden pt-1">
            <HoneycombCategoryGrid
              categories={categories}
              locale={locale}
              selectedSlug={selectedSlug}
              onSelectSlug={setSelectedSlug}
              formatSubcategoryCount={(count) =>
                tCat("subcategoriesCount", { count })
              }
              emptySubcategoriesLabel={tCat("noSubcategoriesBadge")}
              allOption={{
                label: tCat("allCategoriesFilter"),
                totalCountLabel: tCat("subcategoriesCount", {
                  count: categories.reduce(
                    (acc, c) => acc + c.subcategories.length,
                    0,
                  ),
                }),
                icon: <Layers className="size-5" aria-hidden="true" />,
              }}
            />
          </div>
        )}
      </FadeIn>

      {/* Main Category Cards Grid & Contextual Subcategories */}
      <StateTransition
        stateKey={
          filteredCategories.length === 0
            ? `empty:${selectedSlug}:${normalizedQuery}`
            : `grid:${selectedSlug}:${Boolean(normalizedQuery)}`
        }
        className="space-y-6 sm:space-y-8"
      >
        {filteredCategories.length === 0 ? (
          <Card className="border-dashed border-border/90 bg-emerald-card-gradient">
            <CardContent className="p-6 sm:p-10 text-center space-y-3 sm:space-y-4">
              <Heading variant="section" as="h2" className="text-lg sm:text-2xl">
                {tCat("emptyCategoriesTitle")}
              </Heading>
              <Text variant="muted" className="max-w-md mx-auto text-xs sm:text-sm">
                {tCat("emptyCategoriesDesc")}
              </Text>
              <div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleResetFilters}
                >
                  {tCat("clearFilterButton")}
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <>
            {/* Desktop Editorial Bento Grid (shown when browsing all categories without repeating a second full list below) */}
            {selectedSlug === "all" && !normalizedQuery && (
              <StaggerContainer
                staggerChildren={0.04}
                delayChildren={0.01}
                className="hidden sm:grid sm:grid-cols-2 sm:gap-5 lg:grid-cols-12 lg:gap-6"
              >
                {filteredCategories.map((category, index) => {
                  const layout = getCategoryBentoLayout(
                    index,
                    filteredCategories.length,
                  );
                  return (
                    <StaggerItem
                      key={category.id}
                      className={layout.colSpanClass}
                    >
                      <CategoryCard
                        category={category}
                        locale={locale}
                        variant={layout.variant}
                      />
                    </StaggerItem>
                  );
                })}
              </StaggerContainer>
            )}

            {/* Contextual Subcategories Breakdown:
                - On desktop (`sm+`): shown contextually when a category pill is selected or search query is active
                  (eliminating redundant second full-catalog listing beneath the Bento cards).
                - On mobile (`<sm`): shown directly beneath the interactive Honeycomb selector. */}
            <div
              data-contextual-subcategories="true"
              className={
                selectedSlug === "all" && !normalizedQuery
                  ? "space-y-6 sm:hidden"
                  : "space-y-6 sm:space-y-8"
              }
            >
              {selectedSlug !== "all" && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand/25 bg-brand-subtle/35 px-3.5 py-2.5 text-xs">
                  <span className="font-medium text-foreground">
                    {tCat("contextualSubcategoriesHint")}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={handleResetFilters}
                    className="h-7 px-2.5 text-xs text-brand-text hover:bg-brand-subtle"
                  >
                    {tCat("allCategoriesFilter")}
                  </Button>
                </div>
              )}

              {filteredCategories.map((category) => {
                const { name, description } = resolveLocalizedCategoryText(
                  category,
                  locale,
                );

                return (
                  <section
                    key={category.id}
                    id={category.slug}
                    className="space-y-3 sm:space-y-4 scroll-mt-24"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3">
                      <div className="flex items-start gap-2.5 sm:gap-3 min-w-0">
                        <HexIconBadge size="md" variant="subtle" className="mt-0.5">
                          <CategoryIcon
                            iconName={category.iconName}
                            className="size-4 sm:size-5"
                          />
                        </HexIconBadge>
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                            <Heading
                              variant="section"
                              as="h2"
                              className="text-base sm:text-xl"
                            >
                              {name}
                            </Heading>
                            <Badge
                              variant="secondary"
                              className="text-[10px] sm:text-xs px-2 py-0.5"
                            >
                              {category.subcategories.length > 0
                                ? tCat("subcategoriesCount", {
                                    count: category.subcategories.length,
                                  })
                                : tCat("noSubcategoriesBadge")}
                            </Badge>
                          </div>
                          {description && (
                            <Text
                              variant="muted"
                              className="text-xs sm:text-sm line-clamp-2 sm:line-clamp-none"
                            >
                              {description}
                            </Text>
                          )}
                        </div>
                      </div>

                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="self-start sm:self-auto h-8 px-2.5 text-xs sm:h-9 sm:px-3 sm:text-sm shrink-0"
                      >
                        <Link href={`${ROUTES.categories}/${category.slug}`}>
                          <span>{tCat("exploreCategoryCta")}</span>
                          <ArrowRight
                            className="size-3.5 rtl:rotate-180"
                            aria-hidden="true"
                          />
                        </Link>
                      </Button>
                    </div>

                    <SubcategoryList
                      subcategories={category.subcategories}
                      locale={locale}
                      categorySlug={category.slug}
                    />
                  </section>
                );
              })}
            </div>
          </>
        )}
      </StateTransition>
    </div>
  );
}
