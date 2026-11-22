"use client";

import * as React from "react";
import { ArrowRight, Search, X } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FadeIn,
  StaggerContainer,
  StaggerItem,
  StateTransition,
} from "@/components/shared/motion-primitives";
import {
  Badge,
  Button,
  Card,
  CardContent,
  Heading,
  Input,
  Separator,
  Text,
} from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { CategoryWithSubcategories } from "../types";
import { resolveLocalizedCategoryText } from "../utils";
import { CategoryCard } from "./category-card";
import { CategoryIcon, getCategoryBentoLayout } from "./category-icon";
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
    <div className="space-y-10">
      {/* Header & Interactive Filter Controls */}
      <FadeIn className="space-y-6">
        <div className="space-y-2">
          <Badge
            variant="secondary"
            className="border border-brand/25 bg-brand-subtle/80 text-brand-text"
          >
            {tCat("pageBadge")}
          </Badge>
          <Heading variant="page">{tCat("pageTitle")}</Heading>
          <Text variant="muted" className="max-w-2xl">
            {tCat("pageSubtitle")}
          </Text>
        </div>

        <Card className="border-border/90 bg-emerald-card-gradient shadow-xs">
          <CardContent className="p-4 sm:p-5 flex flex-col md:flex-row gap-4 md:items-center md:justify-between">
            <div className="relative w-full md:max-w-md">
              <Search
                className="size-4 text-brand absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={tCat("searchPlaceholder")}
                className="ps-10 pe-9 bg-background/80 focus-visible:border-brand/70 focus-visible:shadow-[var(--glow-turquoise-sm)]"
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

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant={selectedSlug === "all" ? "brand" : "outline"}
                onClick={() => setSelectedSlug("all")}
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
                    className="gap-1.5"
                  >
                    <CategoryIcon iconName={cat.iconName} className="size-3.5" />
                    <span>{name}</span>
                  </Button>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </FadeIn>

      {/* Main Category Cards Grid with Smooth Filter State Transitions */}
      <StateTransition
        stateKey={
          filteredCategories.length === 0
            ? `empty:${selectedSlug}`
            : `grid:${selectedSlug}`
        }
        className="space-y-10"
      >
        {filteredCategories.length === 0 ? (
          <Card className="border-dashed border-border/90 bg-emerald-card-gradient">
            <CardContent className="p-10 text-center space-y-4">
              <Heading variant="section" as="h2">
                {tCat("emptyCategoriesTitle")}
              </Heading>
              <Text variant="muted" className="max-w-md mx-auto">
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
            <StaggerContainer
              staggerChildren={0.04}
              delayChildren={0.01}
              className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-12 lg:gap-6"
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

            <Separator />

            {/* Detailed Specializations Breakdown by Category */}
            <div className="space-y-10">
              {filteredCategories.map((category) => {
                const { name, description } = resolveLocalizedCategoryText(
                  category,
                  locale,
                );

                return (
                  <section
                    key={category.id}
                    id={category.slug}
                    className="space-y-4 scroll-mt-24"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="flex items-start gap-3">
                        <div className="flex size-10 items-center justify-center rounded-xl bg-brand-subtle text-brand ring-1 ring-brand/25 shrink-0 mt-0.5">
                          <CategoryIcon
                            iconName={category.iconName}
                            className="size-5"
                          />
                        </div>
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <Heading variant="section" as="h2" className="text-xl">
                              {name}
                            </Heading>
                            <Badge variant="secondary" className="text-xs">
                              {category.subcategories.length > 0
                                ? tCat("subcategoriesCount", {
                                    count: category.subcategories.length,
                                  })
                                : tCat("noSubcategoriesBadge")}
                            </Badge>
                          </div>
                          {description && (
                            <Text variant="muted" className="text-sm">
                              {description}
                            </Text>
                          )}
                        </div>
                      </div>

                      <Button asChild variant="outline" size="sm">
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
