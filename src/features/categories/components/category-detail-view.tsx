"use client";

import * as React from "react";
import { ArrowLeft, Briefcase, CheckCircle2, MapPin } from "lucide-react";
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
 * Displays category header, sibling category navigation, associated
 * subcategories (handling categories without subcategories gracefully),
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
    <div className="space-y-8">
      {/* Top Navigation & Sibling Category Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <Button asChild variant="ghost" size="sm" className="self-start">
          <Link href={ROUTES.categories}>
            <ArrowLeft
              className="size-4 rtl:rotate-180"
              aria-hidden="true"
            />
            <span>{tCat("backToCategoriesButton")}</span>
          </Link>
        </Button>

        <div className="flex flex-wrap items-center gap-1.5">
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
              >
                <Link href={`${ROUTES.categories}/${sibling.slug}`}>
                  <CategoryIcon
                    iconName={sibling.iconName}
                    className="size-3.5"
                  />
                  <span>{siblingName}</span>
                </Link>
              </Button>
            );
          })}
        </div>
      </div>

      {/* Category Hero Card */}
      <FadeIn>
        <Card className="relative overflow-hidden rounded-[24px] border-border/90 bg-emerald-card-gradient shadow-sm ring-1 ring-inset ring-brand/10">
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
            className="pointer-events-none absolute top-0 end-0 w-64 opacity-80 rtl:-scale-x-100 sm:w-72"
          />
          <CardContent className="relative z-10 p-6 sm:p-8">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="flex flex-col sm:flex-row sm:items-start gap-5">
                <div className="relative shrink-0 self-start">
                  <div
                    aria-hidden="true"
                    className={cn(
                      "absolute inset-0 size-16 rotate-6 rtl:-rotate-6 rounded-2xl backdrop-blur-xs",
                      visualTheme.iconBackplateClass,
                    )}
                  />
                  <div
                    className={cn(
                      "relative flex size-16 items-center justify-center rounded-2xl shadow-xs backdrop-blur-sm",
                      visualTheme.iconContainerClass,
                    )}
                  >
                    <CategoryIcon
                      iconName={category.iconName}
                      className="size-8"
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="font-mono text-xs">
                      {tCat("orderingBadge", { order: category.sortOrder })}
                    </Badge>
                    <Badge variant={visualTheme.badgeVariant}>
                      {category.subcategories.length > 0
                        ? tCat("subcategoriesCount", {
                            count: category.subcategories.length,
                          })
                        : tCat("noSubcategoriesBadge")}
                    </Badge>
                  </div>

                  <Heading variant="page" as="h1">
                    {name}
                  </Heading>

                  {description && (
                    <Text
                      variant="muted"
                      className="max-w-2xl text-base leading-relaxed"
                    >
                      {description}
                    </Text>
                  )}
                </div>
              </div>

              <div className="shrink-0">
                <Button asChild size="sm">
                  <Link href={ROUTES.provider.root}>
                    {tCat("becomeProviderInCategoryCta")}
                  </Link>
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>
      </FadeIn>

      {/* Subcategories Section */}
      <FadeIn delay={0.06} className="space-y-4">
        <div className="space-y-1">
          <Heading variant="section" as="h2">
            {tCat("specializationsSectionTitle")}
          </Heading>
          <Text variant="muted" className="text-sm">
            {tCat("specializationsSectionDesc")}
          </Text>
        </div>

        <SubcategoryList
          subcategories={category.subcategories}
          locale={locale}
        />
      </FadeIn>

      <Separator />

      {/* Published Providers in This Category */}
      <FadeIn delay={0.12} className="space-y-4">
        <div className="space-y-1">
          <Heading variant="section" as="h2">
            {tCat("providersInCategoryTitle")}
          </Heading>
          <Text variant="muted" className="text-sm">
            {tCat("providersInCategoryDesc")}
          </Text>
        </div>

        {providers.length === 0 ? (
          <Card className="border-dashed bg-surface/30">
            <CardContent className="p-8 text-center space-y-3">
              <Heading variant="subsection" as="h3" className="text-base">
                {tCat("noProvidersInCategoryTitle")}
              </Heading>
              <Text variant="muted" className="text-sm max-w-md mx-auto">
                {tCat("noProvidersInCategoryDesc")}
              </Text>
              <div className="pt-1">
                <Button asChild variant="outline" size="sm">
                  <Link href={ROUTES.provider.root}>
                    {tCat("becomeProviderInCategoryCta")}
                  </Link>
                </Button>
              </div>
            </CardContent>
          </Card>
        ) : (
          <StaggerContainer
            staggerChildren={0.03}
            delayChildren={0.01}
            className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3"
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
                      <CardContent className="p-5 sm:p-6 space-y-4">
                        <div className="flex items-start gap-4">
                          <Avatar
                            size="lg"
                            className="ring-2 ring-border/80 group-hover/card:ring-brand/45 transition-colors shrink-0"
                          >
                            {provider.avatarUrl ? (
                              <AvatarImage
                                src={provider.avatarUrl}
                                alt={provider.displayName}
                              />
                            ) : null}
                            <AvatarFallback className="font-semibold">
                              {initials}
                            </AvatarFallback>
                          </Avatar>

                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <Heading
                                variant="subsection"
                                as="h3"
                                className="text-base font-semibold truncate"
                              >
                                <Link
                                  href={`${ROUTES.providers}/${provider.slug}`}
                                  className="hover:text-brand-text transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                                >
                                  {provider.displayName}
                                </Link>
                              </Heading>
                              {provider.isVerified && (
                                <Badge variant="success" className="text-[11px]">
                                  <CheckCircle2
                                    className="size-3 me-1"
                                    aria-hidden="true"
                                  />
                                  {tProvider("status.verified")}
                                </Badge>
                              )}
                            </div>

                            {provider.primarySpecialization && (
                              <Text variant="muted" className="text-xs truncate">
                                {provider.primarySpecialization}
                              </Text>
                            )}
                          </div>
                        </div>

                        {headline && (
                          <Text className="text-sm line-clamp-2 text-foreground/95 leading-relaxed">
                            {headline}
                          </Text>
                        )}

                        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                          {locationDisplay && (
                            <span className="inline-flex items-center gap-1">
                              <MapPin
                                className="size-3.5 text-brand shrink-0"
                                aria-hidden="true"
                              />
                              <span>{locationDisplay}</span>
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1 font-numeric">
                            <Briefcase
                              className="size-3.5 text-brand shrink-0"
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

                      <div className="px-5 sm:px-6 pb-4 pt-3 border-t border-border/70 bg-surface/35 flex items-center justify-between gap-2">
                        <Badge
                          variant={provider.isAvailable ? "brand" : "outline"}
                          className="text-[11px] font-medium"
                        >
                          {provider.isAvailable
                            ? tProvider("status.available")
                            : tProvider("status.unavailable")}
                        </Badge>

                        <Button
                          asChild
                          size="sm"
                          variant="ghost"
                          className="h-9 px-3 text-foreground hover:bg-brand-subtle hover:text-brand-text"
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
      </FadeIn>
    </div>
  );
}
