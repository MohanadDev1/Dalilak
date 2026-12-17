"use client";

import * as React from "react";
import { Compass, Plus, RotateCcw, SearchX, SlidersHorizontal, X } from "lucide-react";
import { useTranslations } from "next-intl";

import { PaginationNav } from "@/components/shared/pagination-nav";
import {
  FadeIn,
  StaggerContainer,
  StaggerItem,
  StateTransition,
} from "@/components/shared/motion-primitives";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import { SearchBar } from "@/features/search/components/search-bar";
import { buildSearchHref } from "@/features/search/utils";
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
  /** Server-applied subcategory slug (or `null` for all). */
  subcategorySlug?: string | null;
}

function buildServicesHref(params: {
  query?: string | null;
  categorySlug?: string | null;
  subcategorySlug?: string | null;
  page?: number | null;
}): string {
  const searchParams = new URLSearchParams();
  if (params.query) {
    searchParams.set("q", params.query);
  }
  if (params.categorySlug) {
    searchParams.set("category", params.categorySlug);
  }
  if (params.subcategorySlug) {
    searchParams.set("subcategory", params.subcategorySlug);
  }
  if (params.page && params.page > 1) {
    searchParams.set("page", String(params.page));
  }
  const qs = searchParams.toString();
  return qs ? `${ROUTES.services}?${qs}` : ROUTES.services;
}

/**
 * Public Marketplace Services Directory (`/[locale]/services`).
 * Displays published services only with SERVER-SIDE search, category &
 * subcategory navigation, and pagination (URL driven: `?q=&category=&subcategory=&page=`).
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
  subcategorySlug = null,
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
    subcategorySlug?: string | null;
  }) => {
    const resolvedCategory =
      next.categorySlug !== undefined ? next.categorySlug : categorySlug;
    const resolvedSubcategory =
      next.subcategorySlug !== undefined
        ? next.subcategorySlug
        : next.categorySlug !== undefined && next.categorySlug !== categorySlug
          ? null
          : subcategorySlug;

    const href = buildServicesHref({
      query: next.query !== undefined ? next.query : query,
      categorySlug: resolvedCategory,
      subcategorySlug: resolvedSubcategory,
    });
    startTransition(() => {
      router.push(href);
    });
  };

  const handleResetFilters = () => {
    setSearchInput("");
    navigate({ query: null, categorySlug: null, subcategorySlug: null });
  };

  const activeCategory = categorySlug
    ? (categories.find((cat) => cat.slug === categorySlug) ?? null)
    : null;
  const activeSubcategory =
    activeCategory && subcategorySlug
      ? (activeCategory.subcategories.find(
          (sub) => sub.slug === subcategorySlug,
        ) ?? null)
      : null;

  const hasActiveFilters =
    Boolean(query) || Boolean(categorySlug) || Boolean(subcategorySlug);

  const unifiedSearchHref = buildSearchHref({
    query,
    scope: "services",
    categorySlug,
    subcategorySlug,
  });

  return (
    <div className="space-y-5 sm:space-y-7">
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
          <Link href={ROUTES.provider.serviceNew} prefetch={false}>
            <Plus className="size-3.5 sm:size-4" aria-hidden="true" />
            <span>{tServices("createServiceButton")}</span>
          </Link>
        </Button>
      </div>

      {/* Modern Compact Search & Geometric Category Navigation Bar */}
      <FadeIn className="relative z-20 space-y-2.5">
        <SearchBar
          value={searchInput}
          onValueChange={setSearchInput}
          onSubmitSearch={(sanitized) =>
            navigate({ query: sanitized || null })
          }
          onClear={() => {
            setSearchInput("");
            if (query) {
              navigate({ query: null });
            }
          }}
          scope="services"
          categories={categories}
          categorySlug={categorySlug}
          subcategorySlug={subcategorySlug}
          onSelectCategory={({
            categorySlug: nextCat,
            subcategorySlug: nextSub,
          }) =>
            navigate({
              query: searchInput.trim() || null,
              categorySlug: nextCat,
              subcategorySlug: nextSub,
            })
          }
          placeholder={tServices("filterSearchPlaceholder")}
          locale={locale}
          isLoading={isPending}
        />

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {hasActiveFilters && (
              <>
                {activeCategory && (
                  <button
                    type="button"
                    onClick={() =>
                      navigate({ categorySlug: null, subcategorySlug: null })
                    }
                    className="inline-flex items-center gap-1.5 rounded-full border border-brand/35 bg-brand-subtle px-2.5 py-1 text-xs font-medium text-brand-text transition-colors hover:border-brand/60 cursor-pointer"
                  >
                    <span>
                      {locale === "ar"
                        ? activeCategory.nameAr
                        : activeCategory.nameEn}
                    </span>
                    <X className="size-3" aria-hidden="true" />
                  </button>
                )}

                {activeSubcategory && (
                  <button
                    type="button"
                    onClick={() => navigate({ subcategorySlug: null })}
                    className="inline-flex items-center gap-1.5 rounded-full border border-brand/45 bg-brand text-brand-foreground px-2.5 py-1 text-xs font-medium transition-colors hover:bg-brand-hover cursor-pointer"
                  >
                    <span>
                      {locale === "ar"
                        ? activeSubcategory.nameAr
                        : activeSubcategory.nameEn}
                    </span>
                    <X className="size-3" aria-hidden="true" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground cursor-pointer"
                >
                  <RotateCcw className="size-3" aria-hidden="true" />
                  <span>{tServices("resetFiltersButton")}</span>
                </button>
              </>
            )}
          </div>

          <Button
            asChild
            variant="outline"
            size="sm"
            className="h-8 gap-1.5 px-2.5 text-xs border-border/85 bg-card/80 hover:border-brand/45 hover:text-brand-text"
          >
            <Link href={unifiedSearchHref}>
              <SlidersHorizontal className="size-3.5 text-brand" aria-hidden="true" />
              <span>{tServices("advancedFiltersCta")}</span>
            </Link>
          </Button>
        </div>
      </FadeIn>

      <StateTransition
        stateKey={
          isPending
            ? "pending"
            : services.length === 0
              ? `empty:${categorySlug ?? "all"}:${subcategorySlug ?? "all"}:${query}`
              : `list:${categorySlug ?? "all"}:${subcategorySlug ?? "all"}:${query}:${page}`
        }
      >
        {services.length === 0 ? (
          <Card className="border-dashed border-border/90 bg-emerald-card-gradient">
            <CardContent className="p-6 sm:p-10 text-center space-y-3 sm:space-y-4">
              {hasActiveFilters ? (
                <>
                  <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-surface text-brand ring-1 ring-border">
                    <SearchX className="size-6" aria-hidden="true" />
                  </div>
                  <Heading variant="section" as="h2" className="text-lg sm:text-2xl">
                    {tServices("publicNoMatchTitle")}
                  </Heading>
                  <Text variant="muted" className="max-w-md mx-auto text-xs sm:text-sm">
                    {query
                      ? tServices("publicNoMatchForQueryDesc", { query })
                      : tServices("publicNoMatchForFilterDesc")}
                  </Text>
                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                    <Button
                      type="button"
                      variant="brand"
                      size="sm"
                      onClick={handleResetFilters}
                    >
                      <RotateCcw className="size-3.5 me-1.5" aria-hidden="true" />
                      <span>{tServices("resetFiltersButton")}</span>
                    </Button>
                    <Button asChild variant="outline" size="sm">
                      <Link href={unifiedSearchHref}>
                        <Compass className="size-3.5 me-1.5" aria-hidden="true" />
                        <span>{tServices("advancedFiltersCta")}</span>
                      </Link>
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <Heading variant="section" as="h2" className="text-lg sm:text-2xl">
                    {tServices("publicEmptyTitle")}
                  </Heading>
                  <Text variant="muted" className="max-w-md mx-auto text-xs sm:text-sm">
                    {tServices("publicEmptyDesc")}
                  </Text>
                </>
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
                <StaggerItem key={service.id} className="min-w-0">
                  <ServiceCard service={service} locale={locale} />
                </StaggerItem>
              ))}
            </StaggerContainer>

            <PaginationNav
              page={page}
              totalPages={totalPages}
              totalCount={totalCount}
              hrefForPage={(targetPage) =>
                buildServicesHref({
                  query,
                  categorySlug,
                  subcategorySlug,
                  page: targetPage,
                })
              }
            />
          </div>
        )}
      </StateTransition>
    </div>
  );
}
