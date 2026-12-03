import * as React from "react";
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  Layers,
  MapPin,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { CardHoverSurface } from "@/components/shared/card-hover-surface";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { CategoryIcon } from "@/features/categories/components/category-icon";
import { ProviderFavoriteButton } from "@/features/favorites/components/provider-favorite-button";
import type { ProviderCardFavoriteState } from "@/features/providers/components/provider-card";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { SearchProviderResultItem } from "../types";

export interface ProviderSearchCardProps {
  provider: SearchProviderResultItem;
  locale: Locale;
  className?: string;
  favoriteState?: ProviderCardFavoriteState;
}

/**
 * Reusable Provider Search Result Card for `/[locale]/search` (upgraded in T-038).
 * Displays sanitized public provider profile details, skills, and matching
 * published services without fabricating ratings or exposing private fields.
 */
export function ProviderSearchCard({
  provider,
  locale,
  className,
  favoriteState,
}: ProviderSearchCardProps) {
  const tProvider = useTranslations("ProviderProfile");
  const tSearch = useTranslations("Search");

  const initials = getProfileInitials(provider.displayName);

  const headline =
    locale === "ar"
      ? provider.headlineAr || provider.headlineEn
      : provider.headlineEn || provider.headlineAr;

  const categoryName = provider.primaryCategory
    ? locale === "ar"
      ? provider.primaryCategory.nameAr
      : provider.primaryCategory.nameEn
    : null;

  const locationDisplay = [provider.city, provider.area]
    .filter(Boolean)
    .join(" — ");

  return (
    <CardHoverSurface className={cn("h-full", className)}>
      <Card className="relative h-full flex flex-col justify-between overflow-hidden border-border/90 bg-emerald-card-gradient shadow-xs transition-[border-color,box-shadow] duration-200 group-hover/card:border-brand/45 group-hover/card:shadow-lg">
        {/* Subtle luminous emerald top rim on hover */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand/55 to-transparent opacity-0 transition-opacity duration-200 group-hover/card:opacity-100"
        />

        {/* Subtle pointer-following emerald sheen (desktop hover only) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/card:opacity-100"
          style={{
            background:
              "radial-gradient(300px circle at var(--card-spot-x, 50%) var(--card-spot-y, 20%), color-mix(in srgb, var(--brand) 9%, transparent), transparent 65%)",
          }}
        />

        <CardContent className="relative z-10 p-3.5 sm:p-5 lg:p-6 space-y-2.5 sm:space-y-4">
          {/* Header: Avatar, Display Name, Verification & Specialization */}
          <div className="flex items-start gap-3 sm:gap-4">
            <Avatar
              size="lg"
              className="size-10 sm:size-12 ring-2 ring-border/80 transition-colors group-hover/card:ring-brand/45 shrink-0"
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
                    className="inline-block py-0.5 text-foreground transition-colors hover:text-brand-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                  >
                    {provider.displayName}
                  </Link>
                </Heading>

                {provider.isVerified && (
                  <Badge
                    variant="success"
                    className="px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] gap-1"
                  >
                    <CheckCircle2 className="size-3" aria-hidden="true" />
                    <span>{tProvider("status.verified")}</span>
                  </Badge>
                )}
              </div>

              {provider.primarySpecialization && (
                <Text
                  variant="muted"
                  className="text-[11px] sm:text-xs truncate font-medium"
                >
                  {provider.primarySpecialization}
                </Text>
              )}

              {categoryName && (
                <div className="pt-0.5">
                  <Badge
                    variant="outline"
                    className="border-brand/25 bg-brand-subtle/50 px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] gap-1 font-normal text-brand-text"
                  >
                    <CategoryIcon
                      iconName={provider.primaryCategory?.iconName}
                      className="size-2.5 sm:size-3 text-brand"
                    />
                    <span>{categoryName}</span>
                  </Badge>
                </div>
              )}
            </div>

            {favoriteState && (
              <ProviderFavoriteButton
                providerId={provider.id}
                providerName={provider.displayName}
                initialIsFavorited={favoriteState.isFavorited}
                isAuthenticated={favoriteState.isAuthenticated}
                currentUserId={favoriteState.currentUserId}
                isOwnProfile={favoriteState.isOwnProfile}
                locale={locale}
                variant="icon"
                onFavoriteChange={favoriteState.onFavoriteChange}
              />
            )}
          </div>

          {/* Headline */}
          {headline && (
            <Text className="text-xs sm:text-sm line-clamp-2 text-foreground/95 leading-snug sm:leading-relaxed">
              {headline}
            </Text>
          )}

          {/* Location, Experience & Services Count */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11px] sm:text-xs text-muted-foreground">
            {locationDisplay && (
              <span className="inline-flex items-center gap-1">
                <MapPin
                  className="size-3 sm:size-3.5 text-brand shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate max-w-[155px] sm:max-w-[180px]">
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
            {provider.publishedServicesCount > 0 && (
              <span className="inline-flex items-center gap-1 font-numeric">
                <Layers
                  className="size-3 sm:size-3.5 text-brand shrink-0"
                  aria-hidden="true"
                />
                <span>
                  {tSearch("sections.providerServicesCount", {
                    count: provider.publishedServicesCount,
                  })}
                </span>
              </span>
            )}
          </div>

          {/* Skills */}
          {provider.skills.length > 0 && (
            <div className="flex flex-wrap gap-1 sm:gap-1.5">
              {provider.skills.slice(0, 4).map((skill) => (
                <Badge
                  key={skill}
                  variant="secondary"
                  className="border border-border/60 bg-surface/85 px-2 py-0.5 text-[10px] sm:text-[11px] font-normal text-foreground/90"
                >
                  {skill}
                </Badge>
              ))}
            </div>
          )}

          {/* Matching Services Links */}
          {provider.matchingServices.length > 0 && (
            <div className="rounded-lg border border-border/75 bg-surface/55 p-2.5 sm:p-3 space-y-1 sm:space-y-1.5">
              <span className="text-[10px] sm:text-[11px] font-medium text-muted-foreground block">
                {tSearch("sections.providerMatchingServicesLabel")}
              </span>
              <div className="space-y-0.5 sm:space-y-1">
                {provider.matchingServices.map((svc) => {
                  const svcTitle =
                    locale === "ar"
                      ? svc.titleAr
                      : svc.titleEn || svc.titleAr;
                  return (
                    <Link
                      key={svc.id}
                      href={`${ROUTES.services}/${svc.id}`}
                      className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 -mx-1.5 text-[11px] sm:text-xs font-medium text-foreground transition-colors hover:bg-brand-subtle/60 hover:text-brand-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <span className="truncate">{svcTitle}</span>
                      <ArrowRight
                        className="size-3 shrink-0 rtl:rotate-180"
                        aria-hidden="true"
                      />
                    </Link>
                  );
                })}
              </div>
            </div>
          )}
        </CardContent>

        {/* Footer */}
        <div className="relative z-10 px-3.5 sm:px-5 lg:px-6 py-2.5 sm:py-3.5 border-t border-border/70 bg-surface/35 flex items-center justify-between gap-2">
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
            className="h-8 sm:h-9 gap-1 sm:gap-1.5 px-2.5 sm:px-3 text-xs sm:text-sm text-foreground hover:bg-brand-subtle hover:text-brand-text"
          >
            <Link href={`${ROUTES.providers}/${provider.slug}`}>
              <span>{tProvider("viewPublicProfileButton")}</span>
              <ArrowRight
                className="size-3 sm:size-3.5 transition-transform duration-200 group-hover/card:translate-x-0.5 rtl:rotate-180 rtl:group-hover/card:-translate-x-0.5"
                aria-hidden="true"
              />
            </Link>
          </Button>
        </div>
      </Card>
    </CardHoverSurface>
  );
}
