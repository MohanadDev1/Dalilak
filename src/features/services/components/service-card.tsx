import * as React from "react";
import Image from "next/image";
import {
  ArrowRight,
  CheckCircle2,
  MapPin,
  Sparkles,
  Tag,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { CardHoverSurface } from "@/components/shared/card-hover-surface";
import {
  HexIconBadge,
  HoneycombAccentPattern,
} from "@/components/shared/geometric/hex-surface";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { CategoryIcon } from "@/features/categories/components/category-icon";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import { shouldBypassImageOptimization } from "@/lib/utils/image";
import type { Locale } from "@/types";
import type { ServiceItemViewModel } from "../types";
import { formatServicePrice, resolveLocalizedServiceText } from "../utils";

export interface ServiceCardProps {
  service: ServiceItemViewModel;
  locale: Locale;
  className?: string;
}

/**
 * Reusable Marketplace Service Card (T-038):
 * - Consistent 16:9 cover image presentation (or refined emerald category artwork)
 * - Service title, provider identity, category/subcategory, location, delivery mode, and price
 * - Refined dark-emerald surface, subtle emerald border, controlled turquoise accents,
 *   and pointer-only subtle 3D tilt depth.
 *
 * Strictly avoids fabricating ratings or completed order counts.
 */
export function ServiceCard({ service, locale, className }: ServiceCardProps) {
  const tServices = useTranslations("Services");
  const { title, description } = resolveLocalizedServiceText(service, locale);

  const categoryName = service.category
    ? locale === "ar"
      ? service.category.nameAr
      : service.category.nameEn
    : null;

  const subcategoryName = service.subcategory
    ? locale === "ar"
      ? service.subcategory.nameAr
      : service.subcategory.nameEn
    : null;

  const deliveryLabel =
    service.deliveryType === "in_person"
      ? tServices("deliveryTypes.in_person")
      : service.deliveryType === "remote"
        ? tServices("deliveryTypes.remote")
        : tServices("deliveryTypes.both");

  const locationDisplay =
    [service.city, service.area].filter(Boolean).join(" — ") ||
    (service.deliveryType === "remote"
      ? tServices("details.remoteAnywhere")
      : "");

  const formattedPrice = formatServicePrice(
    service.priceAmount,
    service.currencyCode,
    service.pricingUnit,
    locale,
    service.pricingModel,
  );

  const providerInitials = getProfileInitials(service.provider.displayName);

  return (
    <CardHoverSurface className={cn("h-full min-w-0", className)}>
      <Card className="relative h-full min-w-0 flex flex-col justify-between overflow-hidden border-border/90 bg-emerald-card-gradient shadow-xs transition-[border-color,box-shadow] duration-200 group-hover/card:border-brand/45 group-hover/card:shadow-lg">
        {/* Subtle pointer-following emerald sheen (desktop hover only) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20 opacity-0 transition-opacity duration-300 group-hover/card:opacity-100"
          style={{
            background:
              "radial-gradient(320px circle at var(--card-spot-x, 50%) var(--card-spot-y, 20%), color-mix(in srgb, var(--brand) 9%, transparent), transparent 65%)",
          }}
        />

        <div className="relative z-10">
          {/* Responsive Cover Image (compact on mobile, 16:9 on sm+) or Hexagonal Category Artwork */}
          <Link
            href={`${ROUTES.services}/${service.id}`}
            prefetch={false}
            className="block relative h-32 sm:h-auto sm:aspect-[16/9] w-full overflow-hidden bg-surface border-b border-border/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
          >
            {service.coverImageUrl ? (
              <>
                <Image
                  src={service.coverImageUrl}
                  alt={title}
                  fill
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                  unoptimized={shouldBypassImageOptimization(service.coverImageUrl)}
                  className="object-cover transition-transform duration-300 motion-reduce:transition-none group-hover/card:scale-[1.03]"
                />
                {/* Subtle edge scrim ensuring consistent contrast for overlay badges */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-t from-background/55 via-transparent to-background/25"
                />
              </>
            ) : (
              <div
                className="relative flex h-full w-full flex-col items-center justify-center gap-1.5 sm:gap-2 p-3.5 sm:p-5 text-center bg-emerald-surface-gradient"
              >
                <div
                  aria-hidden="true"
                  className="dalilak-honeycomb-pattern pointer-events-none absolute inset-0 opacity-[0.09] dark:opacity-[0.14]"
                />
                <HoneycombAccentPattern
                  variant="corner"
                  className="pointer-events-none absolute top-0 end-0 w-28 opacity-55 rtl:-scale-x-100"
                />
                <HexIconBadge
                  size="lg"
                  variant="elevated"
                  layered
                  className="relative z-10 transition-transform duration-200 group-hover/card:-translate-y-0.5 motion-reduce:transform-none"
                >
                  <CategoryIcon
                    iconName={service.category?.iconName}
                    className="size-5 sm:size-6"
                  />
                </HexIconBadge>
                {categoryName && (
                  <span className="relative z-10 text-[11px] sm:text-xs font-medium text-muted-foreground">
                    {categoryName}
                  </span>
                )}
              </div>
            )}

            {/* Category Overlay Badge with Miniature Hexagonal Icon Accent */}
            {categoryName && (
              <div className="absolute top-2 start-2 sm:top-3 sm:start-3 flex flex-wrap gap-1.5">
                <Badge
                  variant="secondary"
                  className="border border-border/75 bg-card/92 text-foreground backdrop-blur-sm shadow-xs ps-1 pe-2 py-0.5 text-[11px] sm:text-xs font-medium gap-1.5"
                >
                  <HexIconBadge size="xs" variant="subtle" className="size-5">
                    {service.category?.iconName ? (
                      <CategoryIcon
                        iconName={service.category.iconName}
                        className="size-2.5"
                      />
                    ) : (
                      <Tag className="size-2.5" aria-hidden="true" />
                    )}
                  </HexIconBadge>
                  <span>{categoryName}</span>
                </Badge>
              </div>
            )}
          </Link>

          <CardContent className="p-3 sm:p-5 space-y-2 sm:space-y-3">
            {subcategoryName && (
              <Badge
                variant="outline"
                className="max-w-full truncate border-brand/25 bg-brand-subtle/60 px-2 py-0.5 text-[10px] sm:text-[11px] font-medium text-brand-text"
              >
                {subcategoryName}
              </Badge>
            )}

            {/* Service Title & Short Description */}
            <div className="space-y-1 sm:space-y-1.5">
              <Heading
                variant="subsection"
                as="h3"
                className="text-sm sm:text-base font-semibold leading-snug line-clamp-2"
              >
                <Link
                  href={`${ROUTES.services}/${service.id}`}
                  prefetch={false}
                  className="text-foreground transition-colors hover:text-brand-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                >
                  {title}
                </Link>
              </Heading>

              <Text variant="muted" className="text-[11px] sm:text-xs leading-relaxed line-clamp-2">
                {description}
              </Text>
            </div>

            {/* Provider Identity Row */}
            <div className="flex items-center gap-2 sm:gap-2.5 pt-0.5 sm:pt-1">
              <Avatar
                size="sm"
                className="size-6 sm:size-8 ring-1 ring-border/80 group-hover/card:ring-brand/40 transition-colors"
              >
                {service.provider.avatarUrl ? (
                  <AvatarImage
                    src={service.provider.avatarUrl}
                    alt={service.provider.displayName}
                  />
                ) : null}
                <AvatarFallback className="text-[10px] sm:text-[11px] font-semibold">
                  {providerInitials}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <Link
                  href={`${ROUTES.providers}/${service.provider.slug}`}
                  prefetch={false}
                  className="inline-flex max-w-full items-center gap-1.5 py-0.5 text-[11px] sm:text-xs font-medium text-foreground/95 transition-colors hover:text-brand-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-xs"
                >
                  <span className="truncate">
                    {service.provider.displayName}
                  </span>
                  {service.provider.isVerified && (
                    <CheckCircle2
                      className="size-3 sm:size-3.5 text-brand shrink-0"
                      aria-hidden="true"
                    />
                  )}
                </Link>
              </div>
            </div>

            {/* Location & Delivery Type */}
            <div className="flex flex-wrap items-center gap-x-2.5 sm:gap-x-3.5 gap-y-1 text-[11px] sm:text-xs text-muted-foreground">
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
              <span className="inline-flex items-center gap-1">
                <Sparkles
                  className="size-3 sm:size-3.5 text-brand shrink-0"
                  aria-hidden="true"
                />
                <span>{deliveryLabel}</span>
              </span>
            </div>
          </CardContent>
        </div>

        {/* Footer Price & Comfortable Tap-Target Details Action */}
        <div className="relative z-10 px-3.5 sm:px-5 py-2.5 sm:py-3.5 border-t border-border/70 bg-surface/35 flex items-center justify-between gap-2">
          <span className="min-w-0 truncate font-numeric text-[13px] sm:text-[15px] font-bold text-brand-text">
            {formattedPrice}
          </span>

          <Button
            asChild
            size="sm"
            variant="ghost"
            className="shrink-0 h-8 sm:h-9 gap-1 sm:gap-1.5 px-2.5 sm:px-3 text-xs sm:text-sm text-foreground hover:bg-brand-subtle hover:text-brand-text"
          >
            <Link href={`${ROUTES.services}/${service.id}`} prefetch={false}>
              <span>{tServices("viewServiceDetails")}</span>
              <ArrowRight
                className="size-3 sm:size-3.5 transition-transform duration-150 group-hover/card:translate-x-0.5 group-hover/btn:translate-x-0.5 rtl:rotate-180 rtl:group-hover/card:-translate-x-0.5 rtl:group-hover/btn:-translate-x-0.5 motion-reduce:transform-none"
                aria-hidden="true"
              />
            </Link>
          </Button>
        </div>
      </Card>
    </CardHoverSurface>
  );
}
