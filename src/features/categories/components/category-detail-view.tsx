"use client";

import * as React from "react";
import {
  ArrowLeft,
  Briefcase,
  CheckCircle2,
  MapPin,
  Sparkles,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FadeIn,
  InteractiveCardSurface,
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
  Button,
  Card,
  CardContent,
  Heading,
  Separator,
  Text,
} from "@/components/ui";
import { PaginationNav } from "@/components/shared/pagination-nav";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { CategoryDetailViewModel } from "../types";
import { resolveLocalizedCategoryText } from "../utils";
import {
  CategoryIcon,
  CategoryVisualArtwork,
  getCategoryVisualTheme,
} from "./category-icon";
import { SubcategoryList } from "./subcategory-list";

export interface CategoryDetailViewProps {
  detail: CategoryDetailViewModel;
  locale: Locale;
}

/**
 * Category Detail Page view (`/[locale]/categories/[slug]`).
 * Displays a compact, sleek category banner on mobile, horizontally scrollable
 * sibling category navigation, a 2-column faceted subcategory tile grid,
 * and published providers in this category.
 */
export function CategoryDetailView({
  detail,
  locale,
}: CategoryDetailViewProps) {
  const tCat = useTranslations("Categories");
  const tProvider = useTranslations("ProviderProfile");

  const { category, allCategories, providers } = detail;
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

      {/* Category Hero Banner — Compact & Sleek on Mobile, Editorial on Desktop */}
      <FadeIn>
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
          <CategoryVisualArtwork
            motif={visualTheme.motif}
            className="pointer-events-none absolute top-0 end-0 w-36 opacity-45 rtl:-scale-x-100 sm:w-64 sm:opacity-80 lg:w-72"
          />
          <CardContent className="relative z-10 p-4 sm:p-6 lg:p-7">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3.5 sm:gap-5">
              <div className="flex items-start gap-3 sm:gap-5 min-w-0">
                <div className="relative shrink-0 mt-0.5">
                  <div
                    aria-hidden="true"
                    className={cn(
                      "absolute inset-0 size-11 sm:size-14 lg:size-16 rotate-6 rtl:-rotate-6 rounded-xl sm:rounded-2xl backdrop-blur-xs",
                      visualTheme.iconBackplateClass,
                    )}
                  />
                  <div
                    className={cn(
                      "relative flex size-11 sm:size-14 lg:size-16 items-center justify-center rounded-xl sm:rounded-2xl shadow-xs backdrop-blur-sm",
                      visualTheme.iconContainerClass,
                    )}
                  >
                    <CategoryIcon
                      iconName={category.iconName}
                      className="size-5 sm:size-7 lg:size-8"
                    />
                  </div>
                </div>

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
      </FadeIn>

      {/* Subcategories Section — Modern 2-Column Mobile Grid */}
      <FadeIn delay={0.06} className="space-y-3 sm:space-y-4">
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
      </FadeIn>

      <Separator />

      {/* Published Providers in This Category */}
      <FadeIn delay={0.12} className="space-y-3 sm:space-y-4">
        <div className="space-y-0.5 sm:space-y-1">
          <Heading
            variant="section"
            as="h2"
            className="text-base sm:text-xl lg:text-2xl"
          >
            {tCat("providersInCategoryTitle")}
          </Heading>
          <Text variant="muted" className="text-xs sm:text-sm">
            {tCat("providersInCategoryDesc")}
          </Text>
        </div>

        {providers.length === 0 ? (
          <Card className="rounded-2xl border-dashed border-brand/30 bg-surface/40">
            <CardContent className="p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-5">
              <div className="flex items-start gap-3 min-w-0">
                <div className="flex size-9 sm:size-11 shrink-0 items-center justify-center rounded-xl bg-brand-subtle text-brand ring-1 ring-brand/25 mt-0.5">
                  <Sparkles className="size-4 sm:size-5" aria-hidden="true" />
                </div>
                <div className="space-y-0.5 sm:space-y-1 min-w-0">
                  <Heading
                    variant="subsection"
                    as="h3"
                    className="text-sm sm:text-base leading-snug"
                  >
                    {tCat("noProvidersInCategoryTitle")}
                  </Heading>
                  <Text variant="muted" className="text-xs sm:text-sm leading-relaxed">
                    {tCat("noProvidersInCategoryDesc")}
                  </Text>
                </div>
              </div>
              <Button
                asChild
                variant="outline"
                size="sm"
                className="w-full sm:w-auto h-9 px-3.5 text-xs sm:text-sm shrink-0 border-brand/35 hover:bg-brand-subtle hover:text-brand-text"
              >
                <Link href={ROUTES.provider.root}>
                  {tCat("becomeProviderInCategoryCta")}
                </Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <StaggerContainer
            staggerChildren={0.03}
            delayChildren={0.01}
            className="grid gap-3.5 sm:gap-5 lg:gap-6 sm:grid-cols-2 lg:grid-cols-3"
          >
            {providers.map((provider) => {
              const initials = getProfileInitials(provider.displayName);
              const headline =
                locale === "ar"
                  ? provider.headlineAr || provider.headlineEn
                  : provider.headlineEn || provider.headlineAr;
              const locationDisplay = [provider.city, provider.area]
                .filter(Boolean)
                .join(" — ");

              return (
                <StaggerItem key={provider.id}>
                  <InteractiveCardSurface className="h-full">
                    <Card className="relative h-full flex flex-col justify-between overflow-hidden border-border/90 bg-emerald-card-gradient shadow-xs transition-[border-color,box-shadow] duration-200 group-hover/card:border-brand/45 group-hover/card:shadow-lg">
                      <CardContent className="p-3.5 sm:p-5 space-y-2.5 sm:space-y-3.5">
                        <div className="flex items-start gap-3 sm:gap-4">
                          <Avatar
                            size="lg"
                            className="size-10 sm:size-12 ring-2 ring-border/80 group-hover/card:ring-brand/45 transition-colors shrink-0"
                          >
                            {provider.avatarUrl ? (
                              <AvatarImage
                                src={provider.avatarUrl}
                                alt={provider.displayName}
                              />
                            ) : null}
                            <AvatarFallback className="text-xs sm:text-sm font-semibold">
                              {initials}
                            </AvatarFallback>
                          </Avatar>

                          <div className="space-y-0.5 sm:space-y-1 min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <Heading
                                variant="subsection"
                                as="h3"
                                className="text-sm sm:text-base font-semibold truncate"
                              >
                                <Link
                                  href={`${ROUTES.providers}/${provider.slug}`}
                                  className="hover:text-brand-text transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                                >
                                  {provider.displayName}
                                </Link>
                              </Heading>
                              {provider.isVerified && (
                                <Badge
                                  variant="success"
                                  className="text-[10px] sm:text-[11px] px-1.5 sm:px-2 py-0.5"
                                >
                                  <CheckCircle2
                                    className="size-3 me-1"
                                    aria-hidden="true"
                                  />
                                  {tProvider("status.verified")}
                                </Badge>
                              )}
                            </div>

                            {provider.primarySpecialization && (
                              <Text
                                variant="muted"
                                className="text-[11px] sm:text-xs truncate"
                              >
                                {provider.primarySpecialization}
                              </Text>
                            )}
                          </div>
                        </div>

                        {headline && (
                          <Text className="text-xs sm:text-sm line-clamp-2 text-foreground/95 leading-snug sm:leading-relaxed">
                            {headline}
                          </Text>
                        )}

                        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 text-[11px] sm:text-xs text-muted-foreground">
                          {locationDisplay && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin
                                className="size-3 sm:size-3.5 text-brand shrink-0"
                                aria-hidden="true"
                              />
                              <span className="truncate max-w-[160px] sm:max-w-[180px]">
                                {locationDisplay}
                              </span>
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1 font-numeric">
                            <Briefcase
                              className="size-3 sm:size-3.5 text-brand shrink-0"
                              aria-hidden="true"
                            />
                            <span>
                              {tProvider("form.yearsOfExperienceUnit", {
                                years: provider.yearsOfExperience,
                              })}
                            </span>
                          </span>
                        </div>
                      </CardContent>

                      <div className="px-3.5 sm:px-5 py-2.5 sm:py-3.5 border-t border-border/70 bg-surface/35 flex items-center justify-between gap-2">
                        <Badge
                          variant={provider.isAvailable ? "brand" : "outline"}
                          className="text-[10px] sm:text-[11px] font-medium"
                        >
                          {provider.isAvailable
                            ? tProvider("status.available")
                            : tProvider("status.unavailable")}
                        </Badge>

                        <Button
                          asChild
                          size="sm"
                          variant="ghost"
                          className="h-8 sm:h-9 px-2.5 sm:px-3 text-xs sm:text-sm text-foreground hover:bg-brand-subtle hover:text-brand-text"
                        >
                          <Link href={`${ROUTES.providers}/${provider.slug}`}>
                            {tProvider("viewPublicProfileButton")}
                          </Link>
                        </Button>
                      </div>
                    </Card>
                  </InteractiveCardSurface>
                </StaggerItem>
              );
            })}
          </StaggerContainer>
        )}

        {typeof detail.totalPages === "number" && detail.totalPages > 1 && (
          <div className="pt-3 sm:pt-4 flex justify-center">
            <PaginationNav
              page={detail.page ?? 1}
              totalPages={detail.totalPages}
              totalCount={detail.totalProviders}
              hrefForPage={(p: number) =>
                p === 1
                  ? `${ROUTES.categories}/${category.slug}`
                  : `${ROUTES.categories}/${category.slug}?page=${p}`
              }
            />
          </div>
        )}
      </FadeIn>
    </div>
  );
}
