"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import {
  InteractiveCardSurface,
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import { Badge, Card, CardContent, Heading, Text } from "@/components/ui";
import type { Locale } from "@/types";
import type { SubcategoryItem } from "../types";
import { resolveLocalizedCategoryText } from "../utils";
import { CategoryIcon } from "./category-icon";

export interface SubcategoryListProps {
  subcategories: readonly SubcategoryItem[];
  locale: Locale;
}

/**
 * Reusable Subcategory Grid component.
 * Displays associated subcategories ordered by `sortOrder` and gracefully
 * handles categories that have no subcategories assigned.
 */
export function SubcategoryList({
  subcategories,
  locale,
}: SubcategoryListProps) {
  const tCat = useTranslations("Categories");

  if (subcategories.length === 0) {
    return (
      <Card className="border-dashed bg-surface/30">
        <CardContent className="p-8 text-center space-y-2">
          <Heading variant="subsection" as="h3" className="text-base">
            {tCat("noSubcategoriesTitle")}
          </Heading>
          <Text variant="muted" className="text-sm max-w-lg mx-auto">
            {tCat("noSubcategoriesDesc")}
          </Text>
        </CardContent>
      </Card>
    );
  }

  return (
    <StaggerContainer
      staggerChildren={0.03}
      delayChildren={0.01}
      className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
    >
      {subcategories.map((sub) => {
        const { name, description } = resolveLocalizedCategoryText(sub, locale);

        return (
          <StaggerItem key={sub.id}>
            <InteractiveCardSurface maxTilt={2} className="h-full">
              <Card className="relative h-full overflow-hidden border-border/90 bg-emerald-card-gradient shadow-xs transition-[border-color,box-shadow] duration-200 group-hover/card:border-brand/45 group-hover/card:shadow-md">
                <CardContent className="p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex size-10 items-center justify-center rounded-xl bg-brand-subtle text-brand ring-1 ring-brand/25 shrink-0 transition-shadow group-hover/card:shadow-[var(--glow-turquoise-sm)]">
                      <CategoryIcon
                        iconName={sub.iconName}
                        className="size-5"
                      />
                    </div>
                    <Badge
                      variant="outline"
                      dir="ltr"
                      className="font-numeric border-border/80 bg-surface/70 text-[11px] text-muted-foreground"
                    >
                      #{sub.sortOrder}
                    </Badge>
                  </div>

                  <div className="space-y-1">
                    <Heading variant="subsection" as="h3" className="text-base">
                      {name}
                    </Heading>
                    {description && (
                      <Text
                        variant="muted"
                        className="text-xs leading-relaxed"
                      >
                        {description}
                      </Text>
                    )}
                  </div>
                </CardContent>
              </Card>
            </InteractiveCardSurface>
          </StaggerItem>
        );
      })}
    </StaggerContainer>
  );
}
