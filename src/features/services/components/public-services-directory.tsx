"use client";

import * as React from "react";
import { Plus, Search, X } from "lucide-react";
import { useTranslations } from "next-intl";

import { PaginationNav } from "@/components/shared/pagination-nav";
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
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { ServiceItemViewModel } from "../types";
import { ServiceCard } from "./service-card";

export interface PublicServicesDirectoryProps {
  services: readonly ServiceItemViewModel[];
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
  /** Current server-side page (1-based). */
  page: number;
  totalPages: number;
  totalCount: number;
  /** Server-applied text query. */
  query: string;
  /** Server-applied category slug (or `null` for all). */
  categorySlug: string | null;
}

function buildServicesHref(params: {
  query?: string | null;
  categorySlug?: string | null;
  page?: number | null;
}): string {
  const searchParams = new URLSearchParams();
  if (params.query) {
    searchParams.set("q", params.query);
  }
  if (params.categorySlug) {
    searchParams.set("category", params.categorySlug);
  }
  if (params.page && params.page > 1) {
    searchParams.set("page", String(params.page));
  }
  const qs = searchParams.toString();
  return qs ? `${ROUTES.services}?${qs}` : ROUTES.services;
}

/**
 * Public Marketplace Services Directory (`/[locale]/services`).
 * Displays published services only with SERVER-SIDE search, category
 * filtering, and pagination (URL driven: `?q=&category=&page=`).
 * Never fabricates ratings, reviews, or completed orders.
 */
export function PublicServicesDirectory({
  services,
  categories,
  locale,
  page,
  totalPages,
  totalCount,
  query,
  categorySlug,
}: PublicServicesDirectoryProps) {
  const tServices = useTranslations("Services");
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const [searchInput, setSearchInput] = React.useState(query);

  React.useEffect(() => {
    setSearchInput(query);
  }, [query]);

  const navigate = (next: {
    query?: string | null;
    categorySlug?: string | null;
  }) => {
    const href = buildServicesHref({
      query: next.query !== undefined ? next.query : query,
      categorySlug:
        next.categorySlug !== undefined ? next.categorySlug : categorySlug,
    });
    startTransition(() => {
      router.push(href);
    });
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    navigate({ query: searchInput.trim() || null });
  };

  const handleResetFilters = () => {
    setSearchInput("");
    navigate({ query: null, categorySlug: null });
  };

  const hasActiveFilters = Boolean(query) || Boolean(categorySlug);

  return (
    <div className="space-y-5 sm:space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
        <div className="space-y-1">
          <Heading variant="page" className="text-xl sm:text-3xl">
            {tServices("publicDirectoryTitle")}
          </Heading>
          <Text variant="muted" className="text-xs sm:text-sm lg:text-base">
            {tServices("publicDirectorySubtitle")}
          </Text>
        </div>

        <Button
          asChild
          size="sm"
          className="self-start sm:self-auto h-8 sm:h-9 text-xs sm:text-sm"
        >
          <Link href={ROUTES.provider.serviceNew}>
            <Plus className="size-3.5 sm:size-4" aria-hidden="true" />
            <span>{tServices("createServiceButton")}</span>
          </Link>
        </Button>
      </div>

      {/* Search & Category Filter Bar */}
      <FadeIn>
        <Card className="border-border/90 bg-emerald-card-gradient shadow-xs">
          <CardContent className="p-3.5 sm:p-5 space-y-3 sm:space-y-4">
            <form
              onSubmit={handleSubmit}
              role="search"
              className="relative max-w-md"
            >
              <Search
                className="size-4 text-brand absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <Input
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={tServices("filterSearchPlaceholder")}
                className="h-9 sm:h-10 ps-10 pe-9 text-xs sm:text-sm bg-background/80 focus-visible:border-brand/70 focus-visible:shadow-[var(--glow-turquoise-sm)]"
                aria-label={tServices("filterSearchPlaceholder")}
                maxLength={120}
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput("");
                    if (query) {
                      navigate({ query: null });
                    }
                  }}
                  aria-label={tServices("resetFiltersButton")}
                  className="absolute end-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              )}
            </form>

            <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0 max-w-full">
              <Button
                type="button"
                size="sm"
                variant={categorySlug === null ? "brand" : "outline"}
                onClick={() => navigate({ categorySlug: null })}
                className="shrink-0 whitespace-nowrap h-8 px-2.5 text-xs sm:h-9 sm:px-3"
              >
                {tServices("filterAllCategories")}
              </Button>

              {categories.map((cat) => {
                const catName = locale === "ar" ? cat.nameAr : cat.nameEn;
                const isSelected = categorySlug === cat.slug;
                return (
                  <Button
                    key={cat.id}
                    type="button"
                    size="sm"
                    variant={isSelected ? "brand" : "outline"}
                    onClick={() => navigate({ categorySlug: cat.slug })}
                    className="shrink-0 whitespace-nowrap gap-1.5 h-8 px-2.5 text-xs sm:h-9 sm:px-3"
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
          isPending
            ? "pending"
            : services.length === 0
              ? `empty:${categorySlug ?? "all"}:${query}`
              : `list:${categorySlug ?? "all"}:${query}:${page}`
        }
      >
        {services.length === 0 ? (
          <Card className="border-dashed border-border/90 bg-emerald-card-gradient">
            <CardContent className="p-6 sm:p-10 text-center space-y-3 sm:space-y-4">
              <Heading variant="section" as="h2" className="text-lg sm:text-2xl">
                {tServices("publicEmptyTitle")}
              </Heading>
              <Text variant="muted" className="max-w-md mx-auto text-xs sm:text-sm">
                {tServices("publicEmptyDesc")}
              </Text>
              {hasActiveFilters && (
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
          <div className="space-y-6 sm:space-y-8">
            <StaggerContainer
              staggerChildren={0.03}
              delayChildren={0.01}
              className="grid gap-3.5 sm:gap-5 lg:gap-6 sm:grid-cols-2 lg:grid-cols-3"
            >
              {services.map((service) => (
                <StaggerItem key={service.id}>
                  <ServiceCard service={service} locale={locale} />
                </StaggerItem>
              ))}
            </StaggerContainer>

            <PaginationNav
              page={page}
              totalPages={totalPages}
              totalCount={totalCount}
              hrefForPage={(targetPage) =>
                buildServicesHref({ query, categorySlug, page: targetPage })
              }
            />
          </div>
        )}
      </StateTransition>
    </div>
  );
}
