"use client";

import * as React from "react";
import { FolderKanban } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui";
import type { Locale } from "@/types";
import type { PortfolioItem } from "@/types/portfolio";
import type { ProviderPortfolioItem } from "../types";
import {
  ProviderPortfolioGallery,
  type NormalizedGalleryPortfolioItem,
} from "./provider-portfolio-gallery";

export interface ProviderPortfolioProps {
  items?: readonly (PortfolioItem | ProviderPortfolioItem)[] | null;
  locale?: Locale;
  className?: string;
}

export function ProviderPortfolio({
  items,
  locale = "ar",
  className = "",
}: ProviderPortfolioProps) {
  const tProvider = useTranslations("ProviderProfile");

  // Normalize items to support both PortfolioItem and legacy ProviderPortfolioItem shapes
  const normalizedItems = React.useMemo<NormalizedGalleryPortfolioItem[]>(() => {
    if (!items || items.length === 0) return [];

    return items
      .map((item) => {
        if ("titleAr" in item) {
          const legacy = item as ProviderPortfolioItem;
          const title =
            locale === "ar"
              ? legacy.titleAr
              : legacy.titleEn || legacy.titleAr;
          const description =
            locale === "ar"
              ? legacy.descriptionAr
              : legacy.descriptionEn || legacy.descriptionAr;

          return {
            id: legacy.id,
            title,
            description: description || null,
            imageUrl: legacy.coverImageUrl || null,
            completedAt: legacy.completedAt ?? null,
            projectUrl: legacy.projectUrl ?? null,
            isPublished: legacy.isPublished ?? true,
          };
        }

        const modern = item as PortfolioItem;
        return {
          id: modern.id,
          title: modern.title,
          description: modern.description,
          imageUrl: modern.image_url,
          completedAt: null,
          projectUrl: null,
          isPublished: modern.is_published ?? true,
        };
      })
      .filter((item) => item.isPublished);
  }, [items, locale]);

  // Hide the portfolio section when no published items exist
  if (normalizedItems.length === 0) {
    return null;
  }

  return (
    <Card className={`border-border/90 bg-emerald-card-gradient shadow-xs ${className}`.trim()}>
      <CardHeader className="flex flex-row items-center justify-between gap-3 pb-4">
        <div className="flex items-center gap-2">
          <FolderKanban
            className="size-5 text-brand"
            aria-hidden="true"
          />
          <CardTitle className="text-lg font-semibold text-foreground">
            {tProvider("publicProfile.portfolioSectionTitle")}
          </CardTitle>
        </div>
        <Badge
          variant="secondary"
          className="font-numeric border border-brand/20 bg-brand-subtle/75 text-brand-text text-xs"
        >
          {normalizedItems.length}
        </Badge>
      </CardHeader>

      <CardContent>
        <ProviderPortfolioGallery
          items={normalizedItems}
          locale={locale}
          columns={3}
        />
      </CardContent>
    </Card>
  );
}
