"use client";

import * as React from "react";
import { Compass, Layers, RotateCcw, SearchX, Users } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FadeIn,
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Heading, Text } from "@/components/ui/typography";
import { CategoryCard } from "@/features/categories/components/category-card";
import { getCategoryBentoLayout } from "@/features/categories/components/category-icon";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";

export interface SearchEmptyQueryStateProps {
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
}

/**
 * Displayed when the user opens `/[locale]/search` without an active search query.
 * Guides discovery with direct marketplace links and the active categories catalog.
 */
export function SearchEmptyQueryState({
  categories,
  locale,
}: SearchEmptyQueryStateProps) {
  const tSearch = useTranslations("Search");

  return (
    <div className="space-y-6 sm:space-y-10">
      <FadeIn>
        <Card className="border-dashed border-brand/25 bg-emerald-card-gradient shadow-xs">
          <CardContent className="p-5 sm:p-10 text-center space-y-3 sm:space-y-4">
            <div className="mx-auto flex size-10 sm:size-12 items-center justify-center rounded-2xl bg-brand-subtle text-brand ring-1 ring-brand/25">
              <Compass className="size-5 sm:size-6" aria-hidden="true" />
            </div>

            <Heading variant="section" as="h2" className="text-lg sm:text-2xl">
              {tSearch("states.emptyQueryTitle")}
            </Heading>

            <Text variant="muted" className="max-w-xl mx-auto text-xs sm:text-sm">
              {tSearch("states.emptyQueryDesc")}
            </Text>

            <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3 pt-1 sm:pt-2">
              <Button asChild variant="outline" size="sm" className="h-9 text-xs sm:text-sm">
                <Link href={ROUTES.services}>
                  <Layers className="size-3.5 sm:size-4" aria-hidden="true" />
                  <span>{tSearch("states.browseServicesCta")}</span>
                </Link>
              </Button>

              <Button asChild variant="outline" size="sm" className="h-9 text-xs sm:text-sm">
                <Link href={ROUTES.providers}>
                  <Users className="size-3.5 sm:size-4" aria-hidden="true" />
                  <span>{tSearch("states.browseProvidersCta")}</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </FadeIn>

      {categories.length > 0 && (
        <section className="space-y-3.5 sm:space-y-5">
          <Separator />
          <div className="space-y-1">
            <Heading variant="section" as="h2" className="text-lg sm:text-2xl">
              {tSearch("states.browseCategoriesTitle")}
            </Heading>
          </div>

          <StaggerContainer
            staggerChildren={0.04}
            delayChildren={0.01}
            className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-5 lg:grid-cols-12 lg:gap-6"
          >
            {categories.map((category, index) => {
              const layout = getCategoryBentoLayout(index, categories.length);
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
        </section>
      )}
    </div>
  );
}

export interface SearchNoResultsStateProps {
  query: string;
  onReset: () => void;
}

/**
 * Displayed when an active search query or category filter returns zero results.
 */
export function SearchNoResultsState({
  query,
  onReset,
}: SearchNoResultsStateProps) {
  const tSearch = useTranslations("Search");

  return (
    <FadeIn>
      <Card className="border-dashed border-border/90 bg-emerald-card-gradient">
        <CardContent className="p-10 text-center space-y-4">
          <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-surface text-brand ring-1 ring-border">
            <SearchX className="size-6" aria-hidden="true" />
          </div>

          <Heading variant="section" as="h2">
            {tSearch("states.noResultsTitle")}
          </Heading>

          <Text variant="muted" className="max-w-lg mx-auto">
            {query
              ? tSearch("states.noResultsDesc", { query })
              : tSearch("states.noResultsForFilterDesc")}
          </Text>

          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Button type="button" variant="default" size="sm" onClick={onReset}>
              <RotateCcw className="size-4" aria-hidden="true" />
              <span>{tSearch("resetAllButton")}</span>
            </Button>

            <Button asChild variant="outline" size="sm">
              <Link href={ROUTES.categories}>
                <Layers className="size-4" aria-hidden="true" />
                <span>{tSearch("states.browseCategoriesTitle")}</span>
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </FadeIn>
  );
}
