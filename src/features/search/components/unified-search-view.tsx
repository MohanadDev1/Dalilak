"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import {
  AlertCircle,
  ArrowRight,
  Layers,
  RotateCcw,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { PaginationNav } from "@/components/shared/pagination-nav";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Heading, Text } from "@/components/ui/typography";
import { CategoryIcon } from "@/features/categories/components/category-icon";
import type { FavoriteBatchContext } from "@/features/favorites/types";
import { ServiceCard } from "@/features/services/components/service-card";
import { ROUTES } from "@/lib/constants";
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { Locale, ProviderDeliveryPreference } from "@/types";
import { ALL_SCOPE_SECTION_LIMIT } from "../constants";
import type {
  MarketplaceSearchViewModel,
  NormalizedSearchCriteria,
  SearchScope,
  SearchSortOption,
  SearchSuggestionChip,
} from "../types";
import { buildSearchHref } from "../utils";
import { ProviderSearchCard } from "./provider-search-card";
import {
  SearchActiveFiltersBar,
  type ClearableSearchFilterKey,
} from "./search-active-filters-bar";
import { SearchBar } from "./search-bar";
import {
  SearchEmptyQueryState,
  SearchNoResultsState,
} from "./search-empty-state";
import { SearchLoadingSkeleton } from "./search-loading-skeleton";

const SearchFilterDrawer = dynamic(
  () => import("./search-filter-drawer").then((mod) => mod.SearchFilterDrawer),
  {
    ssr: false,
    loading: () => <Skeleton className="h-9 w-24 rounded-md" />,
  },
);

const SearchFilterPanel = dynamic(
  () => import("./search-filter-panel").then((mod) => mod.SearchFilterPanel),
  {
    ssr: false,
    loading: () => (
      <Card className="border-border/80 bg-surface/40">
        <CardContent className="p-4 space-y-4">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </CardContent>
      </Card>
    ),
  },
);

const SearchSortDropdown = dynamic(
  () => import("./search-sort-dropdown").then((mod) => mod.SearchSortDropdown),
  {
    ssr: false,
    loading: () => <Skeleton className="h-8 w-36 rounded-md" />,
  },
);

export interface UnifiedSearchViewProps {
  searchModel: MarketplaceSearchViewModel;
  favoriteContext?: FavoriteBatchContext;
  locale: Locale;
}

/**
 * Unified Marketplace Search Interface (`/[locale]/search`) (T-011, T-013).
 * Integrates:
 * - Search by keyword, provider name, specialty, category, and skills in Ar/En.
 * - Multi-filter panel (sidebar on desktop, accessible modal drawer on mobile).
 * - Multi-criteria sorting (relevance, price, experience, newest, rating).
 * - Clearable active filters bar with reset capabilities.
 * - Responsive 2-column layout respecting RTL/LTR.
 * - Dynamic suppression of filters lacking supporting data.
 */
export function UnifiedSearchView({
  searchModel,
  favoriteContext,
  locale,
}: UnifiedSearchViewProps) {
  const tSearch = useTranslations("Search");
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const favoriteSet = React.useMemo(
    () => new Set(favoriteContext?.favoriteIds ?? []),
    [favoriteContext?.favoriteIds],
  );

  const {
    criteria,
    services,
    providers,
    totalServicesCount,
    totalProvidersCount,
    totalResultsCount,
    page,
    totalPages,
    matchedCategories,
    matchedSubcategories,
    categories,
    suggestions,
    metadata,
    error,
  } = searchModel;

  const [queryInput, setQueryInput] = React.useState(criteria.sanitizedQuery);

  React.useEffect(() => {
    setQueryInput(criteria.sanitizedQuery);
  }, [criteria.sanitizedQuery]);

  const navigateWithParams = (nextParams: {
    query?: string | null;
    scope?: SearchScope | null;
    categorySlug?: string | null;
    subcategorySlug?: string | null;
    city?: string | null;
    area?: string | null;
    deliveryType?: ProviderDeliveryPreference | null;
    minExperience?: number | null;
    minPrice?: number | null;
    maxPrice?: number | null;
    minRating?: number | null;
    sort?: SearchSortOption | null;
  }) => {
    const targetHref = buildSearchHref({
      query:
        nextParams.query !== undefined
          ? nextParams.query
          : criteria.sanitizedQuery,
      scope: nextParams.scope !== undefined ? nextParams.scope : criteria.scope,
      categorySlug:
        nextParams.categorySlug !== undefined
          ? nextParams.categorySlug
          : criteria.categorySlug,
      subcategorySlug:
        nextParams.subcategorySlug !== undefined
          ? nextParams.subcategorySlug
          : criteria.subcategorySlug,
      city: nextParams.city !== undefined ? nextParams.city : criteria.city,
      area: nextParams.area !== undefined ? nextParams.area : criteria.area,
      deliveryType:
        nextParams.deliveryType !== undefined
          ? nextParams.deliveryType
          : criteria.deliveryType,
      minExperience:
        nextParams.minExperience !== undefined
          ? nextParams.minExperience
          : criteria.minExperience,
      minPrice:
        nextParams.minPrice !== undefined
          ? nextParams.minPrice
          : criteria.minPrice,
      maxPrice:
        nextParams.maxPrice !== undefined
          ? nextParams.maxPrice
          : criteria.maxPrice,
      minRating:
        nextParams.minRating !== undefined
          ? nextParams.minRating
          : criteria.minRating,
      sort: nextParams.sort !== undefined ? nextParams.sort : criteria.sort,
    });

    startTransition(() => {
      router.push(targetHref);
    });
  };

  const handleSubmitSearch = (sanitizedQuery: string) => {
    navigateWithParams({
      query: sanitizedQuery,
    });
  };

  const handleClearQuery = () => {
    setQueryInput("");
    navigateWithParams({
      query: "",
    });
  };

  const handleSelectSuggestion = (chip: SearchSuggestionChip) => {
    const label = locale === "ar" ? chip.labelAr : chip.labelEn;
    setQueryInput(label);
    navigateWithParams({
      query: label,
      categorySlug: chip.categorySlug ?? null,
      subcategorySlug: chip.subcategorySlug ?? null,
    });
  };

  const handleSelectCategory = ({
    categorySlug,
    subcategorySlug,
  }: {
    categorySlug: string | null;
    subcategorySlug: string | null;
  }) => {
    navigateWithParams({
      query: queryInput,
      categorySlug,
      subcategorySlug,
    });
  };

  const handleSelectScope = (nextScope: SearchScope) => {
    navigateWithParams({
      scope: nextScope,
    });
  };

  const handleApplyFilters = (partial: Partial<NormalizedSearchCriteria>) => {
    navigateWithParams({
      categorySlug:
        partial.categorySlug !== undefined
          ? partial.categorySlug
          : criteria.categorySlug,
      subcategorySlug:
        partial.subcategorySlug !== undefined
          ? partial.subcategorySlug
          : criteria.subcategorySlug,
      city: partial.city !== undefined ? partial.city : criteria.city,
      area: partial.area !== undefined ? partial.area : criteria.area,
      deliveryType:
        partial.deliveryType !== undefined
          ? partial.deliveryType
          : criteria.deliveryType,
      minExperience:
        partial.minExperience !== undefined
          ? partial.minExperience
          : criteria.minExperience,
      minPrice:
        partial.minPrice !== undefined ? partial.minPrice : criteria.minPrice,
      maxPrice:
        partial.maxPrice !== undefined ? partial.maxPrice : criteria.maxPrice,
      minRating:
        partial.minRating !== undefined
          ? partial.minRating
          : criteria.minRating,
      sort: partial.sort !== undefined ? partial.sort : criteria.sort,
    });
  };

  const handleSortChange = (newSort: SearchSortOption) => {
    navigateWithParams({ sort: newSort });
  };

  const handleClearSingleFilter = (key: ClearableSearchFilterKey) => {
    switch (key) {
      case "categorySlug":
        navigateWithParams({ categorySlug: null, subcategorySlug: null });
        break;
      case "subcategorySlug":
        navigateWithParams({ subcategorySlug: null });
        break;
      case "city":
        navigateWithParams({ city: null, area: null });
        break;
      case "area":
        navigateWithParams({ area: null });
        break;
      case "deliveryType":
        navigateWithParams({ deliveryType: null });
        break;
      case "priceRange":
        navigateWithParams({ minPrice: null, maxPrice: null });
        break;
      case "minPrice":
        navigateWithParams({ minPrice: null });
        break;
      case "maxPrice":
        navigateWithParams({ maxPrice: null });
        break;
      case "minExperience":
        navigateWithParams({ minExperience: null });
        break;
      case "minRating":
        navigateWithParams({ minRating: null });
        break;
      case "sort":
        navigateWithParams({ sort: "relevance" });
        break;
      default:
        break;
    }
  };

  const handleResetAllFilters = () => {
    navigateWithParams({
      categorySlug: null,
      subcategorySlug: null,
      city: null,
      area: null,
      deliveryType: null,
      minExperience: null,
      minPrice: null,
      maxPrice: null,
      minRating: null,
      sort: "relevance",
    });
  };

  const handleResetAll = () => {
    setQueryInput("");
    startTransition(() => {
      router.push(ROUTES.search);
    });
  };

  const hrefForPage = (targetPage: number) =>
    buildSearchHref({
      query: criteria.sanitizedQuery,
      scope: criteria.scope,
      categorySlug: criteria.categorySlug,
      subcategorySlug: criteria.subcategorySlug,
      city: criteria.city,
      area: criteria.area,
      deliveryType: criteria.deliveryType,
      minExperience: criteria.minExperience,
      minPrice: criteria.minPrice,
      maxPrice: criteria.maxPrice,
      minRating: criteria.minRating,
      sort: criteria.sort,
      page: targetPage,
    });

  const activeCategoryObj = criteria.categorySlug
    ? (categories.find((c) => c.slug === criteria.categorySlug) ?? null)
    : null;

  const activeSubcategoryObj = React.useMemo(() => {
    if (!criteria.subcategorySlug) {
      return null;
    }
    for (const cat of categories) {
      const sub = cat.subcategories.find(
        (s) => s.slug === criteria.subcategorySlug,
      );
      if (sub) {
        return sub;
      }
    }
    return null;
  }, [categories, criteria.subcategorySlug]);

  const activeCategoryDisplayName = activeCategoryObj
    ? locale === "ar"
      ? activeCategoryObj.nameAr
      : activeCategoryObj.nameEn
    : null;

  const activeSubcategoryDisplayName = activeSubcategoryObj
    ? locale === "ar"
      ? activeSubcategoryObj.nameAr
      : activeSubcategoryObj.nameEn
    : null;

  const viewStateKey = isPending
    ? "loading"
    : error
      ? `error:${error.code}`
      : !criteria.hasActiveSearch
        ? "empty-query"
        : "active-search";

  const resultsStateKey =
    totalResultsCount === 0
      ? `no-results:${criteria.sanitizedQuery}:${criteria.categorySlug ?? ""}`
      : `results:${criteria.scope}:${criteria.categorySlug ?? ""}:${criteria.subcategorySlug ?? ""}:${criteria.sort}:${totalResultsCount}:${page}`;

  return (
    <div className="space-y-5 sm:space-y-8">
      {/* Search Page Header & Reusable Search Bar */}
      <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-200 motion-reduce:animate-none">
        <div className="space-y-1.5 sm:space-y-2">
          <Badge
            variant="secondary"
            className="border border-brand/25 bg-brand-subtle/80 text-[11px] sm:text-xs text-brand-text"
          >
            {tSearch("pageBadge")}
          </Badge>
          <Heading variant="page" as="h1" className="text-xl sm:text-3xl">
            {tSearch("pageTitle")}
          </Heading>
          <Text variant="muted" className="max-w-2xl text-xs sm:text-sm lg:text-base">
            {tSearch("pageSubtitle")}
          </Text>
        </div>

        <div className="relative z-20">
          <SearchBar
            value={queryInput}
            onValueChange={setQueryInput}
            onSubmitSearch={handleSubmitSearch}
            onClear={handleClearQuery}
            onSelectSuggestion={handleSelectSuggestion}
            scope={criteria.scope}
            categories={categories}
            categorySlug={criteria.categorySlug}
            subcategorySlug={criteria.subcategorySlug}
            onSelectCategory={handleSelectCategory}
            mobileActions={
              categories.length > 0 ? (
                <SearchFilterDrawer
                  criteria={criteria}
                  categories={categories}
                  metadata={metadata}
                  locale={locale}
                  totalResultsCount={totalResultsCount}
                  onApplyFilter={handleApplyFilters}
                  onResetAll={handleResetAllFilters}
                />
              ) : undefined
            }
            suggestions={suggestions}
            locale={locale}
            isLoading={isPending}
            size="lg"
          />
        </div>
      </div>

      <div
        key={viewStateKey}
        className="animate-in fade-in duration-150 motion-reduce:animate-none"
      >
        {/* 1. Loading State */}
        {isPending ? (
          <SearchLoadingSkeleton cardsCount={6} />
        ) : error ? (
          /* 2. Error State */
          <Alert variant="destructive">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertTitle>{tSearch("states.errorTitle")}</AlertTitle>
            <AlertDescription className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
              <span>{tSearch(`states.${error.messageKey}`)}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={handleResetAll}
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                <span>{tSearch("states.retryButton")}</span>
              </Button>
            </AlertDescription>
          </Alert>
        ) : !criteria.hasActiveSearch ? (
          /* 3. Empty Query Discovery State */
          <SearchEmptyQueryState categories={categories} locale={locale} />
        ) : (
          /* 4. Active Search Discovery State with Filters & Sorting */
          <div className="space-y-6">
            {/* Summary Bar, Mobile Drawer, Scope Tabs, Sort & Reset */}
            <div className="space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                <div className="space-y-1">
                  <Text className="text-sm font-medium text-foreground">
                    {criteria.sanitizedQuery
                      ? tSearch("summary.resultsForQuery", {
                          count: totalResultsCount,
                          query: criteria.sanitizedQuery,
                        })
                      : activeSubcategoryDisplayName || activeCategoryDisplayName
                        ? tSearch("summary.resultsForCategory", {
                            count: totalResultsCount,
                            category:
                              activeSubcategoryDisplayName ||
                              activeCategoryDisplayName ||
                              "",
                          })
                        : tSearch("summary.resultsForFilters", {
                            count: totalResultsCount,
                          })}
                  </Text>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Scope Selection Tabs */}
                  <div className="inline-flex rounded-lg border border-border/90 p-0.5 bg-surface/70">
                    <Button
                      type="button"
                      size="sm"
                      variant={criteria.scope === "all" ? "brand" : "ghost"}
                      onClick={() => handleSelectScope("all")}
                      className="h-8 text-xs font-numeric"
                    >
                      {tSearch("tabs.all", { count: totalResultsCount })}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        criteria.scope === "services" ? "brand" : "ghost"
                      }
                      onClick={() => handleSelectScope("services")}
                      className="h-8 text-xs gap-1.5 font-numeric"
                    >
                      <Layers className="size-3.5" aria-hidden="true" />
                      <span>
                        {tSearch("tabs.services", { count: totalServicesCount })}
                      </span>
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant={
                        criteria.scope === "providers" ? "brand" : "ghost"
                      }
                      onClick={() => handleSelectScope("providers")}
                      className="h-8 text-xs gap-1.5 font-numeric"
                    >
                      <Users className="size-3.5" aria-hidden="true" />
                      <span>
                        {tSearch("tabs.providers", {
                          count: totalProvidersCount,
                        })}
                      </span>
                    </Button>
                  </div>

                  {/* Sort Dropdown Selector */}
                  <SearchSortDropdown
                    value={criteria.sort}
                    onChange={handleSortChange}
                    metadata={metadata}
                    locale={locale}
                  />

                  {/* Reset Action */}
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={handleResetAll}
                    className="h-8 text-xs"
                  >
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                    <span className="hidden sm:inline">
                      {tSearch("resetAllButton")}
                    </span>
                  </Button>
                </div>
              </div>

              {/* Clearable Active Filters Bar */}
              <SearchActiveFiltersBar
                criteria={criteria}
                categories={categories}
                locale={locale}
                onClearFilter={handleClearSingleFilter}
                onResetAll={handleResetAllFilters}
              />

              {/* Matched Categories & Subcategories Quick Links */}
              {(matchedCategories.length > 0 ||
                matchedSubcategories.length > 0) && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border/80 bg-surface/55 p-3">
                  <span className="text-xs font-medium text-muted-foreground me-1">
                    {tSearch("summary.matchedCategoriesLabel")}:
                  </span>
                  {matchedCategories.map((cat) => {
                    const name = locale === "ar" ? cat.nameAr : cat.nameEn;
                    return (
                      <Link
                        key={`cat-${cat.id}`}
                        href={`${ROUTES.categories}/${cat.slug}`}
                      >
                        <Badge
                          variant="outline"
                          className="border-border/80 bg-card/70 hover:border-brand/50 hover:text-brand-text transition-colors gap-1 text-xs"
                        >
                          <CategoryIcon
                            iconName={cat.iconName}
                            className="size-3 text-brand"
                          />
                          <span>{name}</span>
                        </Badge>
                      </Link>
                    );
                  })}
                  {matchedSubcategories.map((sub) => {
                    const name = locale === "ar" ? sub.nameAr : sub.nameEn;
                    return (
                      <button
                        key={`sub-${sub.id}`}
                        type="button"
                        onClick={() =>
                          navigateWithParams({
                            subcategorySlug: sub.slug,
                          })
                        }
                      >
                        <Badge
                          variant="secondary"
                          className="cursor-pointer hover:bg-brand-subtle hover:text-brand-text transition-colors text-xs"
                        >
                          {name}
                        </Badge>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Main 2-Column Discovery Grid: Sidebar + Results */}
            <div className="grid grid-cols-1 lg:grid-cols-4 gap-8 items-start">
              {/* Desktop Filter Sidebar */}
              <aside className="hidden lg:block lg:col-span-1 sticky top-24">
                <SearchFilterPanel
                  criteria={criteria}
                  categories={categories}
                  metadata={metadata}
                  locale={locale}
                  onApplyFilter={handleApplyFilters}
                  onResetAll={handleResetAllFilters}
                />
              </aside>

              {/* Results Content Area with Non-Blocking State Transitions */}
              <div className="lg:col-span-3 min-w-0">
                <div
                  key={resultsStateKey}
                  className="space-y-12 animate-in fade-in duration-150 motion-reduce:animate-none"
                >
                  {totalResultsCount === 0 ? (
                    /* No Results State with active filter clearing */
                    <SearchNoResultsState
                      query={criteria.sanitizedQuery}
                      onReset={handleResetAll}
                    />
                  ) : (
                    <>
                      {/* Scope: ALL RESULTS */}
                      {criteria.scope === "all" && (
                        <div className="space-y-12">
                          {services.length > 0 && (
                            <section className="space-y-5">
                              <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
                                <div className="space-y-1">
                                  <div className="flex items-center gap-2">
                                    <Layers
                                      className="size-5 text-brand"
                                      aria-hidden="true"
                                    />
                                    <Heading variant="section" as="h2">
                                      {tSearch("sections.servicesTitle")}
                                    </Heading>
                                    <Badge
                                      variant="secondary"
                                      className="font-numeric border border-brand/20 bg-brand-subtle/75 text-brand-text"
                                    >
                                      {totalServicesCount}
                                    </Badge>
                                  </div>
                                  <Text variant="muted" className="text-sm">
                                    {tSearch("sections.servicesSubtitle")}
                                  </Text>
                                </div>

                                {totalServicesCount > ALL_SCOPE_SECTION_LIMIT && (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleSelectScope("services")}
                                  >
                                    <span>
                                      {tSearch("sections.viewAllServicesTab", {
                                        count: totalServicesCount,
                                      })}
                                    </span>
                                    <ArrowRight
                                      className="size-3.5 rtl:rotate-180"
                                      aria-hidden="true"
                                    />
                                  </Button>
                                )}
                              </div>

                              <div className="grid gap-3.5 sm:gap-5 xl:gap-6 sm:grid-cols-2 xl:grid-cols-3">
                                {services
                                  .slice(0, ALL_SCOPE_SECTION_LIMIT)
                                  .map((item) => (
                                    <div key={item.service.id} className="min-w-0">
                                      <ServiceCard
                                        service={item.service}
                                        locale={locale}
                                      />
                                    </div>
                                  ))}
                              </div>
                            </section>
                          )}

                          {services.length > 0 && providers.length > 0 && (
                            <Separator />
                          )}

                          {providers.length > 0 && (
                            <section className="space-y-5">
                              <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
                                <div className="space-y-1">
                                  <div className="flex items-center gap-2">
                                    <Users
                                      className="size-5 text-brand"
                                      aria-hidden="true"
                                    />
                                    <Heading variant="section" as="h2">
                                      {tSearch("sections.providersTitle")}
                                    </Heading>
                                    <Badge
                                      variant="secondary"
                                      className="font-numeric border border-brand/20 bg-brand-subtle/75 text-brand-text"
                                    >
                                      {totalProvidersCount}
                                    </Badge>
                                  </div>
                                  <Text variant="muted" className="text-sm">
                                    {tSearch("sections.providersSubtitle")}
                                  </Text>
                                </div>

                                {totalProvidersCount > ALL_SCOPE_SECTION_LIMIT && (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => handleSelectScope("providers")}
                                  >
                                    <span>
                                      {tSearch("sections.viewAllProvidersTab", {
                                        count: totalProvidersCount,
                                      })}
                                    </span>
                                    <ArrowRight
                                      className="size-3.5 rtl:rotate-180"
                                      aria-hidden="true"
                                    />
                                  </Button>
                                )}
                              </div>

                              <div className="grid gap-3.5 sm:gap-5 xl:gap-6 sm:grid-cols-2 xl:grid-cols-3">
                                {providers
                                  .slice(0, ALL_SCOPE_SECTION_LIMIT)
                                  .map((provider) => (
                                    <div key={provider.id}>
                                      <ProviderSearchCard
                                        provider={provider}
                                        locale={locale}
                                        favoriteState={{
                                          isFavorited: favoriteSet.has(provider.id),
                                          isAuthenticated: Boolean(
                                            favoriteContext?.isAuthenticated,
                                          ),
                                          currentUserId:
                                            favoriteContext?.currentUserId ?? null,
                                          isOwnProfile:
                                            Boolean(favoriteContext?.ownProviderId) &&
                                            favoriteContext?.ownProviderId ===
                                              provider.id,
                                        }}
                                      />
                                    </div>
                                  ))}
                              </div>
                            </section>
                          )}
                        </div>
                      )}

                      {/* Scope: SERVICES ONLY */}
                      {criteria.scope === "services" && (
                        <section className="space-y-5">
                          {services.length === 0 ? (
                            <Card className="border-dashed bg-emerald-card-gradient">
                              <CardContent className="p-8 text-center space-y-3">
                                <Heading variant="subsection" as="h2">
                                  {tSearch("states.noServicesInTabTitle")}
                                </Heading>
                                {totalProvidersCount > 0 ? (
                                  <>
                                    <Text
                                      variant="muted"
                                      className="text-sm max-w-md mx-auto"
                                    >
                                      {tSearch(
                                        "states.noServicesInTabWithProvidersDesc",
                                        {
                                          count: totalProvidersCount,
                                        },
                                      )}
                                    </Text>
                                    <div className="pt-1">
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="brand"
                                        onClick={() =>
                                          handleSelectScope("providers")
                                        }
                                      >
                                        {tSearch(
                                          "states.switchToProvidersButton",
                                          {
                                            count: totalProvidersCount,
                                          },
                                        )}
                                      </Button>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <Text
                                      variant="muted"
                                      className="text-sm max-w-md mx-auto"
                                    >
                                      {tSearch("states.noResultsForFilterDesc")}
                                    </Text>
                                    <div className="pt-1">
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={handleResetAllFilters}
                                      >
                                        {tSearch("filters.resetAll")}
                                      </Button>
                                    </div>
                                  </>
                                )}
                              </CardContent>
                            </Card>
                          ) : (
                            <div className="grid gap-3.5 sm:gap-5 xl:gap-6 sm:grid-cols-2 xl:grid-cols-3">
                              {services.map((item) => (
                                <div key={item.service.id} className="min-w-0">
                                  <ServiceCard
                                    service={item.service}
                                    locale={locale}
                                  />
                                </div>
                              ))}
                            </div>
                          )}
                        </section>
                      )}

                      {/* Scope: PROVIDERS ONLY */}
                      {criteria.scope === "providers" && (
                        <section className="space-y-5">
                          {providers.length === 0 ? (
                            <Card className="border-dashed bg-emerald-card-gradient">
                              <CardContent className="p-8 text-center space-y-3">
                                <Heading variant="subsection" as="h2">
                                  {tSearch("states.noProvidersInTabTitle")}
                                </Heading>
                                {totalServicesCount > 0 ? (
                                  <>
                                    <Text
                                      variant="muted"
                                      className="text-sm max-w-md mx-auto"
                                    >
                                      {tSearch(
                                        "states.noProvidersInTabWithServicesDesc",
                                        {
                                          count: totalServicesCount,
                                        },
                                      )}
                                    </Text>
                                    <div className="pt-1">
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="brand"
                                        onClick={() =>
                                          handleSelectScope("services")
                                        }
                                      >
                                        {tSearch(
                                          "states.switchToServicesButton",
                                          {
                                            count: totalServicesCount,
                                          },
                                        )}
                                      </Button>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <Text
                                      variant="muted"
                                      className="text-sm max-w-md mx-auto"
                                    >
                                      {tSearch("states.noResultsForFilterDesc")}
                                    </Text>
                                    <div className="pt-1">
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        onClick={handleResetAllFilters}
                                      >
                                        {tSearch("filters.resetAll")}
                                      </Button>
                                    </div>
                                  </>
                                )}
                              </CardContent>
                            </Card>
                          ) : (
                            <div className="grid gap-3.5 sm:gap-5 xl:gap-6 sm:grid-cols-2 xl:grid-cols-3">
                              {providers.map((provider) => (
                                <div key={provider.id}>
                                  <ProviderSearchCard
                                    provider={provider}
                                    locale={locale}
                                    favoriteState={{
                                      isFavorited: favoriteSet.has(provider.id),
                                      isAuthenticated: Boolean(
                                        favoriteContext?.isAuthenticated,
                                      ),
                                      currentUserId:
                                        favoriteContext?.currentUserId ?? null,
                                      isOwnProfile:
                                        Boolean(favoriteContext?.ownProviderId) &&
                                        favoriteContext?.ownProviderId ===
                                          provider.id,
                                    }}
                                  />
                                </div>
                              ))}
                            </div>
                          )}
                        </section>
                      )}

                      {/* Pagination (single-scope tabs) */}
                      {criteria.scope !== "all" && (
                        <PaginationNav
                          page={page}
                          totalPages={totalPages}
                          totalCount={
                            criteria.scope === "services"
                              ? totalServicesCount
                              : totalProvidersCount
                          }
                          hrefForPage={hrefForPage}
                        />
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}