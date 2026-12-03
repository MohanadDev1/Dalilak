"use client";

import * as React from "react";
import {
  Compass,
  RotateCcw,
  SearchX,
  Sparkles,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FadeIn,
  StaggerContainer,
  StaggerItem,
  StateTransition,
} from "@/components/shared/motion-primitives";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination";
import { Heading, Text } from "@/components/ui/typography";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import type { FavoriteBatchContext } from "@/features/favorites/types";
import { SearchBar } from "@/features/search/components/search-bar";
import type { SearchSuggestionChip } from "@/features/search/types";
import { buildSearchHref } from "@/features/search/utils";
import { ROUTES } from "@/lib/constants";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { PublishedProvidersDirectoryData } from "../types";
import { ProviderCard } from "./provider-card";

export interface PublicProvidersDirectoryProps {
  initialData: PublishedProvidersDirectoryData;
  categories?: readonly CategoryWithSubcategories[];
  favoriteContext?: FavoriteBatchContext;
  locale: Locale;
}

/**
 * Builds the URL for the provider directory with updated search/page parameters.
 */
function buildProvidersUrl({
  query,
  page,
}: {
  query?: string;
  page?: number;
}): string {
  const params = new URLSearchParams();
  const trimmed = query?.trim();

  if (trimmed) {
    params.set("q", trimmed);
  }
  if (page && page > 1) {
    params.set("page", String(page));
  }

  const queryString = params.toString();
  return queryString ? `${ROUTES.providers}?${queryString}` : ROUTES.providers;
}

/**
 * Public Provider Discovery Page Controller (T-012).
 * Allows users to browse published specialists, search via the core search foundation,
 * navigate across paginated results, and view verified profile details.
 */
export function PublicProvidersDirectory({
  initialData,
  categories,
  favoriteContext,
  locale,
}: PublicProvidersDirectoryProps) {
  const tProvider = useTranslations("ProviderProfile");
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const favoriteSet = React.useMemo(
    () => new Set(favoriteContext?.favoriteIds ?? []),
    [favoriteContext?.favoriteIds],
  );

  const { providers, totalCount, page, pageSize, totalPages, query } =
    initialData;

  const fromItem = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const toItem = Math.min(page * pageSize, totalCount);

  // Quick exploration suggestions
  const suggestions: readonly SearchSuggestionChip[] = React.useMemo(
    () => [
      {
        id: "sug-eng",
        labelAr: "الهندسة الإنشائية",
        labelEn: "Structural Engineering",
        query: locale === "ar" ? "الهندسة الإنشائية" : "Structural Engineering",
      },
      {
        id: "sug-arch",
        labelAr: "التصميم المعماري",
        labelEn: "Architectural Design",
        query: locale === "ar" ? "التصميم المعماري" : "Architectural Design",
      },
      {
        id: "sug-dev",
        labelAr: "تطوير البرمجيات",
        labelEn: "Software Development",
        query: locale === "ar" ? "تطوير البرمجيات" : "Software Development",
      },
      {
        id: "sug-acad",
        labelAr: "الخدمات الأكاديمية",
        labelEn: "Academic Services",
        query: locale === "ar" ? "الخدمات الأكاديمية" : "Academic Services",
      },
    ],
    [locale],
  );

  const handleSearch = (sanitizedQuery: string) => {
    startTransition(() => {
      router.push(buildProvidersUrl({ query: sanitizedQuery, page: 1 }));
    });
  };

  const handleClearSearch = () => {
    startTransition(() => {
      router.push(ROUTES.providers);
    });
  };

  const handlePageChange = (targetPage: number) => {
    if (targetPage < 1 || targetPage > totalPages || targetPage === page) {
      return;
    }
    startTransition(() => {
      router.push(buildProvidersUrl({ query, page: targetPage }));
    });
  };

  // Generate pagination window
  const paginationRange = React.useMemo(() => {
    const delta = 1;
    const range: number[] = [];
    const rangeWithDots: (number | "ellipsis")[] = [];

    for (
      let i = Math.max(2, page - delta);
      i <= Math.min(totalPages - 1, page + delta);
      i++
    ) {
      range.push(i);
    }

    if (page - delta > 2) {
      rangeWithDots.push(1, "ellipsis");
    } else {
      rangeWithDots.push(1);
    }

    rangeWithDots.push(...range);

    if (page + delta < totalPages - 1) {
      rangeWithDots.push("ellipsis", totalPages);
    } else if (totalPages > 1) {
      rangeWithDots.push(totalPages);
    }

    return rangeWithDots;
  }, [page, totalPages]);

  const unifiedSearchHref = buildSearchHref({
    query,
    scope: "providers",
  });

  return (
    <div className="space-y-5 sm:space-y-8">
      {/* 1. Page Header: Title, Description, and Provider CTA */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4">
        <div className="space-y-1">
          <Heading variant="page" className="text-xl sm:text-3xl">
            {tProvider("directoryTitle")}
          </Heading>
          <Text variant="muted" className="max-w-2xl text-xs sm:text-sm lg:text-base">
            {tProvider("directorySubtitle")}
          </Text>
        </div>

        <Button
          asChild
          size="sm"
          className="self-start sm:self-auto h-8 sm:h-9 text-xs sm:text-sm"
        >
          <Link href={ROUTES.provider.root}>
            <Sparkles className="size-3.5 sm:size-4 me-1.5" aria-hidden="true" />
            <span>{tProvider("becomeProviderCta")}</span>
          </Link>
        </Button>
      </div>

      {/* 2. Modern Compact Search & Geometric Category Navigation Bar */}
      <FadeIn className="relative z-20">
        <SearchBar
          defaultValue={query}
          onSubmitSearch={handleSearch}
          onClear={handleClearSearch}
          scope="providers"
          categories={categories}
          onSelectCategory={({ categorySlug, subcategorySlug }) => {
            if (!categorySlug && !subcategorySlug) {
              startTransition(() => {
                router.push(ROUTES.providers);
              });
              return;
            }
            startTransition(() => {
              router.push(
                buildSearchHref({
                  query,
                  scope: "providers",
                  categorySlug,
                  subcategorySlug,
                }),
              );
            });
          }}
          suggestions={suggestions}
          placeholder={tProvider("directory.searchPlaceholder")}
          locale={locale}
          isLoading={isPending}
          onSelectSuggestion={(chip) => handleSearch(chip.query)}
        />
      </FadeIn>

      {/* 3. Query Results & Discovery Summary Bar */}
      {query ? (
        <FadeIn>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-border/80 bg-surface/50 p-3 text-sm">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-foreground">
                {tProvider("directory.resultsCountForQuery", {
                  count: totalCount,
                  query,
                })}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleClearSearch}
                className="gap-1.5 text-xs h-8"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                <span>{tProvider("directory.clearSearch")}</span>
              </Button>

              <Button
                asChild
                variant="secondary"
                size="sm"
                className="gap-1.5 text-xs h-8"
              >
                <Link href={unifiedSearchHref}>
                  <Compass className="size-3.5 text-primary" aria-hidden="true" />
                  <span>{tProvider("directory.searchInMarketplace")}</span>
                </Link>
              </Button>
            </div>
          </div>
        </FadeIn>
      ) : totalCount > 0 ? (
        <div className="flex items-center justify-between text-xs text-muted-foreground px-1">
          <span>
            {tProvider("directory.showingRange", {
              from: fromItem,
              to: toItem,
              total: totalCount,
            })}
          </span>
          <span className="tabular-nums font-medium">
            {tProvider("directory.pagination.page", { page })} / {totalPages}
          </span>
        </div>
      ) : null}

      {/* 4. Main Content: Provider Cards Grid OR Meaningful Empty States */}
      <StateTransition
        stateKey={
          totalCount === 0
            ? `empty:${query}`
            : `providers:${query}:${page}`
        }
      >
        {totalCount === 0 ? (
          <Card className="border-dashed border-border/90 bg-emerald-card-gradient">
            <CardContent className="p-6 sm:p-12 text-center space-y-3 sm:space-y-4">
              {query ? (
                <>
                  <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-surface text-brand ring-1 ring-border">
                    <SearchX className="size-6" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <Heading variant="section" as="h2" className="text-xl">
                      {tProvider("directory.noResultsTitle")}
                    </Heading>
                    <Text variant="muted" className="max-w-md mx-auto text-sm">
                      {tProvider("directory.noResultsDesc", { query })}
                    </Text>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                    <Button
                      type="button"
                      variant="brand"
                      size="sm"
                      onClick={handleClearSearch}
                    >
                      <RotateCcw className="size-4 me-1.5" aria-hidden="true" />
                      <span>{tProvider("directory.clearSearch")}</span>
                    </Button>
                    <Button asChild variant="outline" size="sm">
                      <Link href={unifiedSearchHref}>
                        <Compass className="size-4 me-1.5" aria-hidden="true" />
                        <span>{tProvider("directory.searchInMarketplace")}</span>
                      </Link>
                    </Button>
                  </div>
                </>
              ) : (
                <>
                  <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-brand-subtle text-brand ring-1 ring-brand/25">
                    <Users className="size-6" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <Heading variant="section" as="h2" className="text-xl">
                      {tProvider("directoryEmptyTitle")}
                    </Heading>
                    <Text variant="muted" className="max-w-md mx-auto text-sm">
                      {tProvider("directoryEmptyDesc")}
                    </Text>
                  </div>
                  <div className="pt-2">
                    <Button asChild variant="outline" size="sm">
                      <Link href={ROUTES.provider.root}>
                        <Sparkles className="size-4 me-1.5" aria-hidden="true" />
                        <span>{tProvider("becomeProviderCta")}</span>
                      </Link>
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        ) : (
          <div
            className={cn(
              "space-y-8 transition-opacity duration-200",
              isPending && "opacity-60 pointer-events-none",
            )}
          >
            <StaggerContainer
              staggerChildren={0.03}
              delayChildren={0.01}
              className="grid gap-3.5 sm:gap-5 lg:gap-6 sm:grid-cols-2 lg:grid-cols-3"
            >
              {providers.map((provider) => (
                <StaggerItem key={provider.id} className="min-w-0">
                  <ProviderCard
                    provider={provider}
                    locale={locale}
                    favoriteState={{
                      isFavorited: favoriteSet.has(provider.id),
                      isAuthenticated: Boolean(favoriteContext?.isAuthenticated),
                      currentUserId: favoriteContext?.currentUserId ?? null,
                      isOwnProfile:
                        Boolean(favoriteContext?.ownProviderId) &&
                        favoriteContext?.ownProviderId === provider.id,
                    }}
                  />
                </StaggerItem>
              ))}
            </StaggerContainer>

            {/* 5. Pagination Controls */}
            {totalPages > 1 && (
              <div className="pt-4">
                <Pagination aria-label={tProvider("directory.pagination.ariaLabel")}>
                  <PaginationContent>
                    <PaginationItem>
                      <PaginationPrevious
                        label={tProvider("directory.pagination.previous")}
                        onClick={() => handlePageChange(page - 1)}
                        disabled={page <= 1}
                        className={cn(page <= 1 && "pointer-events-none opacity-50")}
                      />
                    </PaginationItem>

                    {paginationRange.map((item, idx) => {
                      if (item === "ellipsis") {
                        return (
                          <PaginationItem key={`ellipsis-${idx}`}>
                            <PaginationEllipsis />
                          </PaginationItem>
                        );
                      }

                      const pageNum = item as number;
                      const isActive = pageNum === page;

                      return (
                        <PaginationItem key={pageNum}>
                          <PaginationLink
                            isActive={isActive}
                            onClick={() => handlePageChange(pageNum)}
                          >
                            {pageNum}
                          </PaginationLink>
                        </PaginationItem>
                      );
                    })}

                    <PaginationItem>
                      <PaginationNext
                        label={tProvider("directory.pagination.next")}
                        onClick={() => handlePageChange(page + 1)}
                        disabled={page >= totalPages}
                        className={cn(
                          page >= totalPages && "pointer-events-none opacity-50",
                        )}
                      />
                    </PaginationItem>
                  </PaginationContent>
                </Pagination>
              </div>
            )}
          </div>
        )}
      </StateTransition>
    </div>
  );
}
