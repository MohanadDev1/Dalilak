"use client";

import * as React from "react";
import { Plus, Search, X } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FadeIn,
  StaggerContainer,
  StaggerItem,
  StateTransition,
} from "@/components/shared/motion-primitives";
import {
  Button,
  Card,
  CardContent,
  Heading,
  Input,
  Text,
} from "@/components/ui";
import { CategoryIcon } from "@/features/categories/components/category-icon";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { ServiceItemViewModel } from "../types";
import { ServiceCard } from "./service-card";

export interface PublicServicesDirectoryProps {
  services: readonly ServiceItemViewModel[];
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
}

/**
 * Public Marketplace Services Directory (`/[locale]/services`).
 * Displays published services only, with search and category filtering.
 * Never fabricates ratings, reviews, or completed orders.
 */
export function PublicServicesDirectory({
  services,
  categories,
  locale,
}: PublicServicesDirectoryProps) {
  const tServices = useTranslations("Services");
  const [searchQuery, setSearchQuery] = React.useState("");
  const [selectedCategoryId, setSelectedCategoryId] =
    React.useState<string>("all");

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredServices = React.useMemo(() => {
    return services.filter((service) => {
      if (
        selectedCategoryId !== "all" &&
        service.categoryId !== selectedCategoryId &&
        service.category?.slug !== selectedCategoryId
      ) {
        return false;
      }

      if (!normalizedQuery) {
        return true;
      }

      const matchesTitle =
        service.titleAr.toLowerCase().includes(normalizedQuery) ||
        (service.titleEn?.toLowerCase().includes(normalizedQuery) ?? false);
      const matchesProvider = service.provider.displayName
        .toLowerCase()
        .includes(normalizedQuery);
      const matchesLocation =
        (service.city?.toLowerCase().includes(normalizedQuery) ?? false) ||
        (service.area?.toLowerCase().includes(normalizedQuery) ?? false);

      return matchesTitle || matchesProvider || matchesLocation;
    });
  }, [services, selectedCategoryId, normalizedQuery]);

  const handleResetFilters = () => {
    setSearchQuery("");
    setSelectedCategoryId("all");
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <Heading variant="page">
            {tServices("publicDirectoryTitle")}
          </Heading>
          <Text variant="muted">{tServices("publicDirectorySubtitle")}</Text>
        </div>

        <Button asChild size="sm">
          <Link href={ROUTES.provider.serviceNew}>
            <Plus className="size-4" aria-hidden="true" />
            <span>{tServices("createServiceButton")}</span>
          </Link>
        </Button>
      </div>

      {/* Search & Category Filter Bar */}
      <FadeIn>
        <Card className="border-border/90 bg-emerald-card-gradient shadow-xs">
          <CardContent className="p-4 sm:p-5 space-y-4">
            <div className="relative max-w-md">
              <Search
                className="size-4 text-brand absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={tServices("filterSearchPlaceholder")}
                className="ps-10 pe-9 bg-background/80 focus-visible:border-brand/70 focus-visible:shadow-[var(--glow-turquoise-sm)]"
                aria-label={tServices("filterSearchPlaceholder")}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label={tServices("resetFiltersButton")}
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
                variant={selectedCategoryId === "all" ? "brand" : "outline"}
                onClick={() => setSelectedCategoryId("all")}
              >
                {tServices("filterAllCategories")}
              </Button>

              {categories.map((cat) => {
                const catName = locale === "ar" ? cat.nameAr : cat.nameEn;
                const isSelected = selectedCategoryId === cat.id;
                return (
                  <Button
                    key={cat.id}
                    type="button"
                    size="sm"
                    variant={isSelected ? "brand" : "outline"}
                    onClick={() => setSelectedCategoryId(cat.id)}
                    className="gap-1.5"
                  >
                    <CategoryIcon iconName={cat.iconName} className="size-3.5" />
                    <span>{catName}</span>
                  </Button>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </FadeIn>

      <StateTransition
        stateKey={
          filteredServices.length === 0
            ? `empty:${selectedCategoryId}`
            : `list:${selectedCategoryId}`
        }
      >
        {filteredServices.length === 0 ? (
          <Card className="border-dashed border-border/90 bg-emerald-card-gradient">
            <CardContent className="p-10 text-center space-y-4">
              <Heading variant="section" as="h2">
                {tServices("publicEmptyTitle")}
              </Heading>
              <Text variant="muted" className="max-w-md mx-auto">
                {tServices("publicEmptyDesc")}
              </Text>
              {(searchQuery || selectedCategoryId !== "all") && (
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleResetFilters}
                  >
                    {tServices("resetFiltersButton")}
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        ) : (
          <StaggerContainer
            staggerChildren={0.03}
            delayChildren={0.01}
            className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3"
          >
            {filteredServices.map((service) => (
              <StaggerItem key={service.id}>
                <ServiceCard service={service} locale={locale} />
              </StaggerItem>
            ))}
          </StaggerContainer>
        )}
      </StateTransition>
    </div>
  );
}
