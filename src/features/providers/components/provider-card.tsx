import * as React from "react";
import { useTranslations } from "next-intl";

import type { Locale } from "@/types";
import type { PublicProviderProfileViewModel } from "../types";
import {
  SharedProviderCardFrame,
  type ProviderCardFavoriteState,
} from "./provider-card-shared";

export type { ProviderCardFavoriteState };

export interface ProviderCardProps {
  provider: PublicProviderProfileViewModel;
  locale: Locale;
  className?: string;
  favoriteState?: ProviderCardFavoriteState;
}

/**
 * Reusable Marketplace Provider Discovery Card (T-012, harmonized in UX02).
 * Uses `SharedProviderCardFrame` to present real ratings, verification,
 * transaction trust metrics, experience summary, skills, and availability.
 */
export function ProviderCard({
  provider,
  locale,
  className,
  favoriteState,
}: ProviderCardProps) {
  const tProvider = useTranslations("ProviderProfile");

  const headline =
    locale === "ar"
      ? provider.headlineAr || provider.headlineEn
      : provider.headlineEn || provider.headlineAr;

  const category = provider.primaryCategory
    ? {
        name:
          locale === "ar"
            ? provider.primaryCategory.nameAr
            : provider.primaryCategory.nameEn,
        iconName: provider.primaryCategory.slug,
      }
    : null;

  return (
    <SharedProviderCardFrame
      provider={{
        id: provider.id,
        slug: provider.slug,
        displayName: provider.displayName,
        avatarUrl: provider.avatarUrl,
        headline,
        primarySpecialization: provider.primarySpecialization,
        category,
        city: provider.city,
        area: provider.area,
        yearsOfExperience: provider.yearsOfExperience,
        isVerified: provider.verificationStatus === "verified",
        isAvailable: provider.isAvailable,
        rating: provider.rating,
        reviewCount: provider.reviewCount,
        trustMetrics: provider.trustMetrics,
        skills: provider.skills,
      }}
      locale={locale}
      headingAs="h2"
      favoriteState={favoriteState}
      className={className}
    >
      {provider.experienceSummary && (
        <div className="rounded-lg border border-border/75 bg-surface/55 p-2.5 sm:p-3 text-[11px] sm:text-xs text-muted-foreground space-y-0.5 sm:space-y-1">
          <span className="font-medium text-foreground block text-[10px] sm:text-[11px]">
            {tProvider("directory.experienceSummaryLabel")}
          </span>
          <p className="line-clamp-2 leading-relaxed">
            {provider.experienceSummary}
          </p>
        </div>
      )}
    </SharedProviderCardFrame>
  );
}
