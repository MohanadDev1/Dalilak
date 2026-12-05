import * as React from "react";
import { ArrowRight, Layers } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  SharedProviderCardFrame,
  type ProviderCardFavoriteState,
} from "@/features/providers/components/provider-card-shared";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { SearchProviderResultItem } from "../types";

export interface ProviderSearchCardProps {
  provider: SearchProviderResultItem;
  locale: Locale;
  className?: string;
  favoriteState?: ProviderCardFavoriteState;
}

/**
 * Reusable Provider Search Result Card for `/[locale]/search` (harmonized in UX02).
 * Shares visual hierarchy, hexagonal avatar, real ratings, and WP06 trust metrics
 * with `ProviderCard` and category provider cards, plus matching service links.
 */
export function ProviderSearchCard({
  provider,
  locale,
  className,
  favoriteState,
}: ProviderSearchCardProps) {
  const tSearch = useTranslations("Search");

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
        iconName: provider.primaryCategory.iconName,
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
        isVerified: provider.isVerified,
        isAvailable: provider.isAvailable,
        rating: provider.averageRating ?? null,
        reviewCount: provider.reviewCount ?? 0,
        trustMetrics: provider.trustMetrics ?? null,
        skills: provider.skills,
      }}
      locale={locale}
      headingAs="h3"
      favoriteState={favoriteState}
      className={className}
      extraMeta={
        provider.publishedServicesCount > 0 ? (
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
        ) : null
      }
    >
      {provider.matchingServices.length > 0 && (
        <div className="rounded-lg border border-border/75 bg-surface/55 p-2.5 sm:p-3 space-y-1 sm:space-y-1.5">
          <span className="text-[10px] sm:text-[11px] font-medium text-muted-foreground block">
            {tSearch("sections.providerMatchingServicesLabel")}
          </span>
          <div className="space-y-0.5 sm:space-y-1">
            {provider.matchingServices.map((svc) => {
              const svcTitle =
                locale === "ar" ? svc.titleAr : svc.titleEn || svc.titleAr;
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
    </SharedProviderCardFrame>
  );
}
