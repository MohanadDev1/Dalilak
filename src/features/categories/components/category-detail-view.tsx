import * as React from "react";
import { ArrowLeft, ArrowRight, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  HexIconBadge,
  HoneycombAccentPattern,
} from "@/components/shared/geometric/hex-surface";
import { PaginationNav } from "@/components/shared/pagination-nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Heading, Text } from "@/components/ui/typography";
import type { FavoriteBatchContext } from "@/features/favorites/types";
import { SharedProviderCardFrame } from "@/features/providers/components/provider-card-shared";
import { ServiceCard } from "@/features/services/components/service-card";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { CategoryDetailViewModel } from "../types";
import { resolveLocalizedCategoryText } from "../utils";
import { CategoryIcon, getCategoryVisualTheme } from "./category-icon";
import { SubcategoryList } from "./subcategory-list";

export interface CategoryDetailViewProps {
  detail: CategoryDetailViewModel;
  favoriteContext?: FavoriteBatchContext;
  locale: Locale;
}

function buildCategoryDetailHref(
  slug: string,
  params: { servicesPage: number; providersPage: number },
): string {
  const qs = new URLSearchParams();
  if (params.servicesPage > 1) {
    qs.set("servicesPage", String(params.servicesPage));
  }
  if (params.providersPage > 1) {
    qs.set("providersPage", String(params.providersPage));
  }
  const query = qs.toString();
  return query
    ? `${ROUTES.categories}/${slug}?${query}`
    : `${ROUTES.categories}/${slug}`;
}

/**
 * Category Detail Page view (`/[locale]/categories/[slug]`).
 * Displays a compact category banner, sibling category navigation,
 * subcategories, and independently paginated services & providers sections
 * using the harmonized `SharedProviderCardFrame`.
 */
export function CategoryDetailView({
  detail,
  favoriteContext,
  locale,
}: CategoryDetailViewProps) {
  const tCat = useTranslations("Categories");
  const favoriteSet = new Set(favoriteContext?.favoriteIds ?? []);

  const { category, allCategories, providers, services } = detail;
  const totalServices = detail.totalServices ?? services.length;
  const totalProviders = detail.totalProviders ?? providers.length;
  const servicesPage = detail.servicesPage ?? detail.page ?? 1;
  const providersPage = detail.providersPage ?? 1;
  const servicesTotalPages = detail.servicesTotalPages ?? 1;
  const providersTotalPages = detail.providersTotalPages ?? 1;

  const { name, description } = resolveLocalizedCategoryText(category, locale);
  const visualTheme = getCategoryVisualTheme(
    category.sortOrder,
    category.iconName,
  );

  return (
    <div className="space-y-5 sm:space-y-8">
      {/* Top Navigation & Sibling Category Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-4 min-w-0">
        <Button
          asChild
          variant="ghost"
          size="sm"
          className="self-start h-8 px-2.5 text-xs sm:h-9 sm:px-3 sm:text-sm"
        >
          <Link href={ROUTES.categories}>
            <ArrowLeft
              className="size-3.5 sm:size-4 rtl:rotate-180"
              aria-hidden="true"
            />
            <span>{tCat("backToCategoriesButton")}</span>
          </Link>
        </Button>

        <nav
          aria-label={tCat("title")}
          className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0 max-w-full"
        >
          {allCategories.map((sibling) => {
            const siblingName =
              locale === "ar" ? sibling.nameAr : sibling.nameEn;
            const isCurrent = sibling.id === category.id;
            return (
              <Button
                key={sibling.id}
                asChild
                size="sm"
                variant={isCurrent ? "default" : "outline"}
                className="shrink-0 whitespace-nowrap h-8 px-2.5 text-xs sm:h-9 sm:px-3"
              >
                <Link
                  href={`${ROUTES.categories}/${sibling.slug}`}
                  aria-current={isCurrent ? "page" : undefined}
                >
                  <CategoryIcon
                    iconName={sibling.iconName}
                    className="size-3.5"
                  />
                  <span>{siblingName}</span>
                </Link>
              </Button>
            );
          })}
        </nav>
      </div>

      {/* Category Hero Banner */}
      <div>
        <Card className="relative overflow-hidden rounded-2xl sm:rounded-[24px] border-border/90 bg-emerald-card-gradient shadow-sm ring-1 ring-inset ring-brand/10">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-90 rtl:-scale-x-100"
            style={{ backgroundImage: visualTheme.cornerAuraStyle }}
          />
          <div
            aria-hidden="true"
            className={cn(
              "h-[2px] w-full bg-gradient-to-r rtl:bg-gradient-to-l",
              visualTheme.bannerClass,
            )}
          />
          <HoneycombAccentPattern
            variant="corner"
            className="pointer-events-none absolute top-0 end-0 w-36 opacity-55 rtl:-scale-x-100 sm:w-56 sm:opacity-80 lg:w-64"
          />
          <CardContent className="relative z-10 p-4 sm:p-6 lg:p-7">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3.5 sm:gap-5">
              <div className="flex items-start gap-3 sm:gap-5 min-w-0">
                <HexIconBadge size="xl" variant="subtle" layered className="mt-0.5">
                  <CategoryIcon
                    iconName={category.iconName}
                    className="size-6 sm:size-7 lg:size-8"
                  />
                </HexIconBadge>

                <div className="space-y-1 sm:space-y-2 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    <Badge
                      variant="outline"
                      className="font-mono text-[10px] sm:text-xs px-2 py-0.5"
                    >
                      {tCat("orderingBadge", { order: category.sortOrder })}
                    </Badge>
                    <Badge
                      variant={visualTheme.badgeVariant}
                      className="text-[10px] sm:text-xs px-2 py-0.5"
                    >
                      {category.subcategories.length > 0
                        ? tCat("subcategoriesCount", {
                            count: category.subcategories.length,
                          })
                        : tCat("noSubcategoriesBadge")}
                    </Badge>
                  </div>

                  <Heading
                    variant="page"
                    as="h1"
                    className="text-lg sm:text-2xl lg:text-3xl leading-snug"
                  >
                    {name}
                  </Heading>

                  {description && (
                    <Text
                      variant="muted"
                      className="max-w-2xl text-xs sm:text-sm lg:text-base leading-relaxed line-clamp-2 sm:line-clamp-none"
                    >
                      {description}
                    </Text>
                  )}
                </div>
              </div>

              <div className="pt-2.5 border-t border-border/60 md:pt-0 md:border-t-0 md:shrink-0">
                <Button
                  asChild
                  size="sm"
                  variant="brand"
                  className="w-full sm:w-auto h-9 px-3.5 text-xs sm:text-sm gap-1.5"
                >
                  <Link href={ROUTES.provider.root}>
                    <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
                    <span>{tCat("becomeProviderInCategoryCta")}</span>
                  </Link>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Subcategories Section */}
      <div className="space-y-3 sm:space-y-4">
        <div className="space-y-0.5 sm:space-y-1">
          <Heading
            variant="section"
            as="h2"
            className="text-base sm:text-xl lg:text-2xl"
          >
            {tCat("specializationsSectionTitle")}
          </Heading>
          <Text variant="muted" className="text-xs sm:text-sm">
            {tCat("specializationsSectionDesc")}
          </Text>
        </div>

        <SubcategoryList
          subcategories={category.subcategories}
          locale={locale}
          categorySlug={category.slug}
        />
      </div>

      <Separator />

      {/* Published Services in This Category (Independently Paginated) */}
      <section
        id="category-services"
        className="space-y-3 sm:space-y-4 scroll-mt-24"
      >
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2.5 sm:gap-4">
          <div className="space-y-0.5 sm:space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Heading
                variant="section"
                as="h2"
                className="text-base sm:text-xl lg:text-2xl"
              >
                {tCat("servicesInCategoryTitle")}
              </Heading>
              {totalServices > 0 && (
                <Badge
                  variant="secondary"
                  className="font-numeric text-[11px] sm:text-xs px-2 py-0.5"
                >
                  {tCat("servicesCountBadge", { count: totalServices })}
                </Badge>
              )}
            </div>
            <Text variant="muted" className="text-xs sm:text-sm">
              {tCat("servicesInCategoryDesc")}
            </Text>
          </div>

          {totalServices > 0 && (
            <Button
              asChild
              variant="outline"
              size="sm"
              className="self-start sm:self-auto h-8 sm:h-9 px-3 text-xs sm:text-sm gap-1.5 border-brand/30 hover:bg-brand-subtle hover:text-brand-text"
            >
              <Link
                href={`${ROUTES.search}?category=${encodeURIComponent(category.slug)}&scope=services`}
              >
                <span>{tCat("viewAllCategoryServicesCta")}</span>
                <ArrowRight
                  className="size-3.5 rtl:rotate-180"
                  aria-hidden="true"
                />
              </Link>
            </Button>
          )}
        </div>

        {services.length === 0 ? (
          <Card className="rounded-2xl border-dashed border-brand/30 bg-surface/40">
            <CardContent className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-5">
              <div className="flex items-start gap-3 min-w-0">
                <HexIconBadge size="md" variant="subtle" className="mt-0.5">
                  <Sparkles className="size-4 sm:size-5" aria-hidden="true" />
                </HexIconBadge>
                <div className="space-y-0.5 sm:space-y-1 min-w-0">
                  <Heading
                    variant="subsection"
                    as="h3"
                    className="text-sm sm:text-base leading-snug"
                  >
                    {totalServices > 0
                      ? tCat("emptyPageTitle")
                      : tCat("noServicesInCategoryTitle")}
                  </Heading>
                  <Text
                    variant="muted"
                    className="text-xs sm:text-sm leading-relaxed"
                  >
                    {totalServices > 0
                      ? tCat("emptyPageDesc")
                      : tCat("noServicesInCategoryDesc")}
                  </Text>
                </div>
              </div>
              <Button
                asChild
                variant="outline"
                size="sm"
                className="w-full sm:w-auto h-9 px-3.5 text-xs sm:text-sm shrink-0 border-brand/35 hover:bg-brand-subtle hover:text-brand-text"
              >
                {totalServices > 0 ? (
                  <Link
                    href={buildCategoryDetailHref(category.slug, {
                      servicesPage: 1,
                      providersPage,
                    })}
                  >
                    {tCat("backToFirstPageCta")}
                  </Link>
                ) : (
                  <Link href={ROUTES.provider.services}>
                    {tCat("becomeProviderInCategoryCta")}
                  </Link>
                )}
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3.5 sm:gap-5 lg:gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {services.map((service) => (
              <ServiceCard
                key={service.id}
                service={service}
                locale={locale}
              />
            ))}
          </div>
        )}

        {servicesTotalPages > 1 && (
          <div
            data-category-services-pagination="true"
            className="pt-2 flex justify-center"
          >
            <PaginationNav
              page={servicesPage}
              totalPages={servicesTotalPages}
              totalCount={totalServices}
              hrefForPage={(p: number) =>
                `${buildCategoryDetailHref(category.slug, {
                  servicesPage: p,
                  providersPage,
                })}#category-services`
              }
            />
          </div>
        )}
      </section>

      <Separator />

      {/* Published Providers in This Category (Independently Paginated & Harmonized Card) */}
      <section
        id="category-providers"
        className="space-y-3 sm:space-y-4 scroll-mt-24"
      >
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2.5 sm:gap-4">
          <div className="space-y-0.5 sm:space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Heading
                variant="section"
                as="h2"
                className="text-base sm:text-xl lg:text-2xl"
              >
                {tCat("providersInCategoryTitle")}
              </Heading>
              {totalProviders > 0 && (
                <Badge
                  variant="secondary"
                  className="font-numeric text-[11px] sm:text-xs px-2 py-0.5"
                >
                  {totalProviders}
                </Badge>
              )}
            </div>
            <Text variant="muted" className="text-xs sm:text-sm">
              {tCat("providersInCategoryDesc")}
            </Text>
          </div>
        </div>

        {providers.length === 0 ? (
          <Card className="rounded-2xl border-dashed border-brand/30 bg-surface/40">
            <CardContent className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-5">
              <div className="flex items-start gap-3 min-w-0">
                <HexIconBadge size="md" variant="subtle" className="mt-0.5">
                  <Sparkles className="size-4 sm:size-5" aria-hidden="true" />
                </HexIconBadge>
                <div className="space-y-0.5 sm:space-y-1 min-w-0">
                  <Heading
                    variant="subsection"
                    as="h3"
                    className="text-sm sm:text-base leading-snug"
                  >
                    {totalProviders > 0
                      ? tCat("emptyPageTitle")
                      : tCat("noProvidersInCategoryTitle")}
                  </Heading>
                  <Text
                    variant="muted"
                    className="text-xs sm:text-sm leading-relaxed"
                  >
                    {totalProviders > 0
                      ? tCat("emptyPageDesc")
                      : tCat("noProvidersInCategoryDesc")}
                  </Text>
                </div>
              </div>
              <Button
                asChild
                variant="outline"
                size="sm"
                className="w-full sm:w-auto h-9 px-3.5 text-xs sm:text-sm shrink-0 border-brand/35 hover:bg-brand-subtle hover:text-brand-text"
              >
                {totalProviders > 0 ? (
                  <Link
                    href={buildCategoryDetailHref(category.slug, {
                      servicesPage,
                      providersPage: 1,
                    })}
                  >
                    {tCat("backToFirstPageCta")}
                  </Link>
                ) : (
                  <Link href={ROUTES.provider.root}>
                    {tCat("becomeProviderInCategoryCta")}
                  </Link>
                )}
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-3.5 sm:gap-5 lg:gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {providers.map((provider) => {
              const headline =
                locale === "ar"
                  ? provider.headlineAr || provider.headlineEn
                  : provider.headlineEn || provider.headlineAr;

              return (
                <div key={provider.id} className="min-w-0">
                  <SharedProviderCardFrame
                    provider={{
                      id: provider.id,
                      slug: provider.slug,
                      displayName: provider.displayName,
                      avatarUrl: provider.avatarUrl,
                      headline,
                      primarySpecialization: provider.primarySpecialization,
                      city: provider.city,
                      area: provider.area,
                      yearsOfExperience: provider.yearsOfExperience,
                      isVerified: provider.isVerified,
                      isAvailable: provider.isAvailable,
                      rating: provider.rating,
                      reviewCount: provider.reviewCount,
                      trustMetrics: provider.trustMetrics,
                      skills: provider.skills,
                    }}
                    locale={locale}
                    headingAs="h3"
                    favoriteState={{
                      isFavorited: favoriteSet.has(provider.id),
                      isAuthenticated: Boolean(
                        favoriteContext?.isAuthenticated,
                      ),
                      currentUserId: favoriteContext?.currentUserId ?? null,
                      isOwnProfile:
                        Boolean(favoriteContext?.ownProviderId) &&
                        favoriteContext?.ownProviderId === provider.id,
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}

        {providersTotalPages > 1 && (
          <div
            data-category-providers-pagination="true"
            className="pt-2 flex justify-center"
          >
            <PaginationNav
              page={providersPage}
              totalPages={providersTotalPages}
              totalCount={totalProviders}
              hrefForPage={(p: number) =>
                `${buildCategoryDetailHref(category.slug, {
                  servicesPage,
                  providersPage: p,
                })}#category-providers`
              }
            />
          </div>
        )}
      </section>
    </div>
  );
}
