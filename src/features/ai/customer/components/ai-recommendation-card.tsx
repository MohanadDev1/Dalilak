"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Flame,
  Globe,
  MapPin,
  Send,
  Star,
  User,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import type { RankedRecommendationItem } from "@/features/ai/recommendations/types";
import { formatServicePrice } from "@/features/services/utils";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";

export interface AiRecommendationCardProps {
  item: RankedRecommendationItem;
  locale: Locale;
}

/**
 * Real-data Recommendation Card aligned with Dalilak's Petrol Blue & Silver design system.
 *
 * Truthfulness guarantees:
 * - Renders ONLY real database attributes (service, provider, real reviews, real verification).
 * - Keeps Verification (`isVerified`) visually distinct from Customer Rating (`averageRating`).
 * - Shows High Demand badge ONLY when `hasHighDemandBadge` is backed by real `service_requests`.
 * - Clearly flags near-match differences when `matchTier === "near"`.
 */
export function AiRecommendationCard({
  item,
  locale,
}: AiRecommendationCardProps) {
  const tAi = useTranslations("Ai");
  const tProvider = useTranslations("ProviderProfile");

  const title =
    locale === "ar" ? item.titleAr : item.titleEn || item.titleAr;
  const description =
    locale === "ar"
      ? item.descriptionAr
      : item.descriptionEn || item.descriptionAr;
  const categoryName =
    locale === "ar"
      ? item.categoryNameAr
      : item.categoryNameEn || item.categoryNameAr;
  const subcategoryName =
    locale === "ar"
      ? item.subcategoryNameAr
      : item.subcategoryNameEn || item.subcategoryNameAr;

  const formattedPrice = formatServicePrice(
    item.priceAmount,
    item.currencyCode,
    item.pricingUnit,
    locale,
    item.pricingModel,
  );

  const locationDisplay = [item.city, item.area].filter(Boolean).join(" — ");
  const initials = getProfileInitials(item.provider.displayName);

  return (
    <Card className="flex h-full flex-col justify-between overflow-hidden border-border/90 bg-card shadow-xs transition-[border-color,box-shadow] duration-200 hover:border-brand/45 hover:shadow-md">
      <CardContent className="space-y-3.5 p-4 sm:p-5">
        {/* Provider Identity Row */}
        <div className="flex items-start gap-3">
          <Avatar size="md" className="size-11 shrink-0 ring-1 ring-border">
            {item.provider.avatarUrl ? (
              <AvatarImage
                src={item.provider.avatarUrl}
                alt={item.provider.displayName}
              />
            ) : null}
            <AvatarFallback className="bg-brand-subtle text-xs font-semibold text-brand-text">
              {initials}
            </AvatarFallback>
          </Avatar>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Link
                href={`${ROUTES.providers}/${item.provider.slug}`}
                className="truncate text-sm font-semibold text-foreground hover:text-brand-text transition-colors"
              >
                {item.provider.displayName}
              </Link>

              {item.provider.isVerified && (
                <Badge
                  variant="success"
                  className="gap-1 px-1.5 py-0.5 text-[10px]"
                >
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  <span>{tProvider("status.verified")}</span>
                </Badge>
              )}

              {item.hasHighDemandBadge && (
                <Badge
                  variant="brand"
                  className="gap-1 px-1.5 py-0.5 text-[10px]"
                >
                  <Flame className="size-3" aria-hidden="true" />
                  <span>{tAi("recommendations.highDemandBadge")}</span>
                </Badge>
              )}
            </div>

            {item.provider.primarySpecialization && (
              <p className="truncate text-xs text-muted-foreground">
                {item.provider.primarySpecialization}
              </p>
            )}

            {/* Real Rating — strictly separate from Verification & only shown if real reviews exist */}
            {item.averageRating !== null && item.reviewCount > 0 && (
              <div className="inline-flex items-center gap-1 text-xs font-medium text-foreground font-numeric">
                <Star
                  className="size-3.5 fill-current text-brand"
                  aria-hidden="true"
                />
                <span>{item.averageRating.toFixed(1)}</span>
                <span className="text-muted-foreground">
                  ({tAi("recommendations.reviewsCount", { count: item.reviewCount })})
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Service Title, Category & Brief Description */}
        <div className="space-y-1.5">
          {(categoryName || subcategoryName) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {categoryName && (
                <Badge variant="secondary" className="text-[10px]">
                  {categoryName}
                </Badge>
              )}
              {subcategoryName && (
                <Badge variant="outline" className="text-[10px] text-brand-text border-brand/25">
                  {subcategoryName}
                </Badge>
              )}
            </div>
          )}

          <Heading
            variant="subsection"
            as="h3"
            className="text-sm sm:text-base font-semibold leading-snug line-clamp-2"
          >
            <Link
              href={`${ROUTES.services}/${item.serviceId}`}
              className="hover:text-brand-text transition-colors"
            >
              {title}
            </Link>
          </Heading>

          <Text
            variant="muted"
            className="text-xs leading-relaxed line-clamp-2"
          >
            {description}
          </Text>
        </div>

        {/* Delivery Mode, Location & Real Price */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Globe className="size-3.5 text-brand shrink-0" aria-hidden="true" />
            <span>{tAi(`delivery.${item.deliveryType}`)}</span>
          </span>

          {locationDisplay && (
            <span className="inline-flex items-center gap-1">
              <MapPin
                className="size-3.5 text-brand shrink-0"
                aria-hidden="true"
              />
              <span className="truncate max-w-[180px]">{locationDisplay}</span>
            </span>
          )}
        </div>

        {/* Transparent Near-Match Differences Notice */}
        {item.matchTier === "near" && item.differences.length > 0 && (
          <div className="rounded-lg border border-warning/40 bg-warning-subtle/50 px-2.5 py-2 text-[11px] space-y-1">
            <span className="inline-flex items-center gap-1 font-semibold text-foreground">
              <AlertTriangle className="size-3 shrink-0" aria-hidden="true" />
              <span>{tAi("recommendations.nearMatchLabel")}</span>
            </span>
            <div className="flex flex-wrap gap-1">
              {item.differences.map((diff) => (
                <Badge key={diff} variant="outline" className="text-[10px]">
                  {tAi(`recommendations.differences.${diff}`)}
                </Badge>
              ))}
            </div>
          </div>
        )}

        {/* Transparent Match Reasons */}
        {item.matchReasons.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {item.matchReasons.slice(0, 3).map((reason) => (
              <Badge
                key={reason}
                variant="outline"
                className="border-brand/20 bg-brand-subtle/40 text-[10px] font-normal text-brand-text"
              >
                {tAi(`recommendations.reasons.${reason}`)}
              </Badge>
            ))}
          </div>
        )}
      </CardContent>

      {/* Footer Price + Direct Actions */}
      <div className="border-t border-border/75 bg-surface/45 px-4 py-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-numeric text-sm font-bold text-brand-text truncate">
            {formattedPrice}
          </span>
          <Badge
            variant={item.provider.isAvailable ? "outline" : "secondary"}
            className="text-[10px]"
          >
            {item.provider.isAvailable
              ? tProvider("status.available")
              : tProvider("status.unavailable")}
          </Badge>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <Button
            asChild
            variant="outline"
            size="sm"
            className="h-8 px-2 text-[11px] gap-1"
          >
            <Link href={`${ROUTES.providers}/${item.provider.slug}`}>
              <User className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{tAi("recommendations.viewProfile")}</span>
            </Link>
          </Button>

          <Button
            asChild
            variant="secondary"
            size="sm"
            className="h-8 px-2 text-[11px] gap-1"
          >
            <Link href={`${ROUTES.services}/${item.serviceId}`}>
              <span className="truncate">{tAi("recommendations.viewService")}</span>
              <ArrowRight
                className="size-3 shrink-0 rtl:rotate-180"
                aria-hidden="true"
              />
            </Link>
          </Button>

          <Button
            asChild
            variant="brand"
            size="sm"
            className="h-8 px-2 text-[11px] gap-1"
          >
            <Link href={`/customer/requests/new?serviceId=${item.serviceId}`}>
              <Send className="size-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{tAi("recommendations.requestService")}</span>
            </Link>
          </Button>
        </div>
      </div>
    </Card>
  );
}
