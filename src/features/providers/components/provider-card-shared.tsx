import * as React from "react";
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  MapPin,
  Star,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { CardHoverSurface } from "@/components/shared/card-hover-surface";
import { HexAvatarFrame } from "@/components/shared/geometric/hex-surface";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { CategoryIcon } from "@/features/categories/components/category-icon";
import { ProviderFavoriteButton } from "@/features/favorites/components/provider-favorite-button";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { PublicProviderTrustMetrics } from "@/types/trust";

export interface ProviderCardFavoriteState {
  isFavorited: boolean;
  isAuthenticated: boolean;
  currentUserId?: string | null;
  isOwnProfile?: boolean;
  onFavoriteChange?: (providerId: string, isFavorited: boolean) => void;
}

export interface UnifiedProviderCardData {
  id: string;
  slug: string;
  displayName: string;
  avatarUrl: string | null;
  headline: string | null;
  primarySpecialization: string | null;
  category?: {
    name: string;
    iconName?: string | null;
  } | null;
  city: string | null;
  area: string | null;
  yearsOfExperience: number;
  isVerified: boolean;
  isAvailable: boolean;
  rating?: number | null;
  reviewCount?: number;
  trustMetrics?: PublicProviderTrustMetrics | null;
  skills?: readonly string[];
}

export interface SharedProviderCardFrameProps {
  provider: UnifiedProviderCardData;
  locale: Locale;
  headingAs?: "h2" | "h3";
  favoriteState?: ProviderCardFavoriteState;
  extraMeta?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}

/**
 * Shared visual pattern for Provider discovery cards across:
 * - `/providers` (`ProviderCard`)
 * - `/search` (`ProviderSearchCard`)
 * - `/categories/[slug]` (category providers grid)
 *
 * Displays only real ratings, identity verification, transaction success
 * metrics, availability, skills, and favorites without fabricating data.
 */
export function SharedProviderCardFrame({
  provider,
  locale,
  headingAs = "h2",
  favoriteState,
  extraMeta,
  children,
  className,
}: SharedProviderCardFrameProps) {
  const tProvider = useTranslations("ProviderProfile");

  const initials = getProfileInitials(provider.displayName);
  const locationDisplay = [provider.city, provider.area]
    .filter(Boolean)
    .join(" — ");

  const hasReviews =
    typeof provider.rating === "number" &&
    provider.rating > 0 &&
    typeof provider.reviewCount === "number" &&
    provider.reviewCount > 0;

  const skills = provider.skills ?? [];

  return (
    <CardHoverSurface className={cn("h-full w-full min-w-0", className)}>
      <Card
        data-unified-provider-card="true"
        className="relative h-full w-full min-w-0 flex flex-col justify-between overflow-hidden border-border/90 bg-emerald-card-gradient shadow-xs transition-[border-color,box-shadow] duration-200 group-hover/card:border-brand/45 group-hover/card:shadow-lg"
      >
        {/* Subtle luminous top rim on hover */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand/55 to-transparent opacity-0 transition-opacity duration-200 group-hover/card:opacity-100"
        />

        {/* Subtle pointer-following sheen (desktop hover only) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover/card:opacity-100"
          style={{
            background:
              "radial-gradient(300px circle at var(--card-spot-x, 50%) var(--card-spot-y, 20%), color-mix(in srgb, var(--brand) 9%, transparent), transparent 65%)",
          }}
        />

        <CardContent className="relative z-10 p-3.5 sm:p-5 lg:p-6 space-y-2.5 sm:space-y-3.5">
          {/* Header Row: Hexagonal Avatar, Name, Verification, Specialty, Favorite */}
          <div className="flex items-start gap-2.5 sm:gap-4 min-w-0">
            <HexAvatarFrame size="md" verified={provider.isVerified}>
              <Avatar size="lg" className="size-full rounded-none">
                {provider.avatarUrl ? (
                  <AvatarImage
                    src={provider.avatarUrl}
                    alt={provider.displayName}
                  />
                ) : null}
                <AvatarFallback className="rounded-none text-xs sm:text-sm font-semibold">
                  {initials}
                </AvatarFallback>
              </Avatar>
            </HexAvatarFrame>

            <div className="space-y-0.5 sm:space-y-1 min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                <Heading
                  variant="subsection"
                  as={headingAs}
                  className="text-sm sm:text-base font-semibold truncate max-w-full"
                >
                  <Link
                    href={`${ROUTES.providers}/${provider.slug}`}
                    prefetch={false}
                    className="inline-block py-0.5 text-foreground transition-colors hover:text-brand-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                  >
                    {provider.displayName}
                  </Link>
                </Heading>

                {provider.isVerified && (
                  <Badge
                    variant="success"
                    className="max-w-full px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] gap-1"
                  >
                    <CheckCircle2
                      className="size-3 shrink-0"
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {tProvider("status.verified")}
                    </span>
                  </Badge>
                )}
              </div>

              {(provider.primarySpecialization || provider.category) && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5 min-w-0">
                  {provider.primarySpecialization && (
                    <Text
                      variant="muted"
                      className="text-[11px] sm:text-xs truncate font-medium max-w-full"
                    >
                      {provider.primarySpecialization}
                    </Text>
                  )}
                  {provider.category && (
                    <Badge
                      variant="outline"
                      className="max-w-full border-brand/25 bg-brand-subtle/50 px-1.5 sm:px-2 py-0.5 text-[10px] sm:text-[11px] gap-1 font-normal text-brand-text"
                    >
                      <CategoryIcon
                        iconName={provider.category.iconName}
                        className="size-2.5 sm:size-3 text-brand shrink-0"
                      />
                      <span className="truncate">{provider.category.name}</span>
                    </Badge>
                  )}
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
          {provider.headline && (
            <Text className="text-xs sm:text-sm line-clamp-2 text-foreground/95 leading-snug sm:leading-relaxed">
              {provider.headline}
            </Text>
          )}

          {/* Location, Experience, Extra Meta & Honest Ratings */}
          <div className="flex flex-wrap items-center gap-x-3 sm:gap-x-4 gap-y-1.5 text-[11px] sm:text-xs text-muted-foreground">
            {locationDisplay && (
              <span className="inline-flex items-center gap-1">
                <MapPin
                  className="size-3 sm:size-3.5 text-brand shrink-0"
                  aria-hidden="true"
                />
                <span className="truncate max-w-[155px] sm:max-w-[175px]">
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

            {extraMeta}

            {hasReviews ? (
              <span className="inline-flex items-center gap-1 text-[11px] sm:text-xs font-semibold text-brand-text font-numeric">
                <Star
                  className="size-3 sm:size-3.5 fill-brand text-brand shrink-0"
                  aria-hidden="true"
                />
                <span>{provider.rating?.toFixed(1)}</span>
                <span className="text-muted-foreground font-normal">
                  ({provider.reviewCount})
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] sm:text-xs text-muted-foreground">
                <Star
                  className="size-3 sm:size-3.5 text-muted-foreground/45 shrink-0"
                  aria-hidden="true"
                />
                <span className="text-[10px] sm:text-[11px]">
                  {tProvider("directory.noReviewsYet")}
                </span>
              </span>
            )}
          </div>

          {/* Real WP06 Public Trust Dimensions (Success Rate + Confirmed Orders) */}
          {provider.trustMetrics && (
            <div
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground"
              data-provider-trust-metrics="true"
            >
              {provider.trustMetrics.hasSufficientSample &&
              provider.trustMetrics.successRatePercent !== null ? (
                <span className="inline-flex items-center gap-1 font-semibold text-success-subtle-foreground font-numeric">
                  <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
                  <span>
                    {tProvider("trustMetrics.successRateCompact", {
                      rate: provider.trustMetrics.successRatePercent,
                      count: provider.trustMetrics.eligibleFinalizedCount,
                    })}
                  </span>
                </span>
              ) : (
                <span className="text-[10px] sm:text-[11px] text-muted-foreground">
                  {tProvider("trustMetrics.insufficientSample")}
                </span>
              )}
              {provider.trustMetrics.successfulCount > 0 && (
                <span className="font-numeric text-[10px] sm:text-[11px]">
                  {tProvider("trustMetrics.completedOrdersCount", {
                    count: provider.trustMetrics.successfulCount,
                  })}
                </span>
              )}
            </div>
          )}

          {/* Optional Card-Specific Body (e.g., Experience Summary or Matching Services) */}
          {children}

          {/* Skills Badges */}
          {skills.length > 0 && (
            <div className="flex flex-wrap gap-1 sm:gap-1.5">
              {skills.slice(0, 4).map((skill) => (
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
        </CardContent>

        {/* Card Footer: Availability Status & Profile Link */}
        <div className="relative z-10 px-3.5 sm:px-5 lg:px-6 py-2.5 sm:py-3.5 border-t border-border/70 bg-surface/35 flex flex-wrap items-center justify-between gap-2">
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
            <Link
              href={`${ROUTES.providers}/${provider.slug}`}
              prefetch={false}
            >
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
