"use client";

import * as React from "react";
import { Star } from "lucide-react";
import { useTranslations } from "next-intl";

import { Heading, Text } from "@/components/ui/typography";
import type { Locale } from "@/types";
import type { Review, ReviewSummary as ReviewSummaryType } from "@/types/review";
import { calculateReviewSummary } from "../lib/review-validation";
import { ReviewCard } from "./review-card";
import { ReviewSummary } from "./review-summary";

export interface ReviewListProps {
  reviews: readonly Review[];
  summary?: ReviewSummaryType;
  locale?: Locale;
  currentUserId?: string;
  onEdit?: (review: Review) => void;
  onDelete?: (id: string) => void | Promise<void>;
}

export function ReviewList({
  reviews,
  summary: propSummary,
  locale = "ar",
  currentUserId,
  onEdit,
  onDelete,
}: ReviewListProps) {
  const t = useTranslations("Reviews");

  // Only calculate ratings from actual reviews
  const calculatedSummary = React.useMemo(() => {
    return propSummary ?? calculateReviewSummary(reviews);
  }, [propSummary, reviews]);

  if (!reviews || reviews.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-border/80 bg-surface/30 p-10 text-center space-y-2">
        <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-brand-subtle text-brand-text mb-2">
          <Star className="size-6 stroke-[1.5]" aria-hidden="true" />
        </div>
        <Heading variant="subsection" as="h3" className="text-base font-semibold text-foreground">
          {t("emptyReviewsTitle")}
        </Heading>
        <Text variant="muted" className="text-xs max-w-md mx-auto leading-relaxed">
          {t("emptyReviewsDesc")}
        </Text>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 1. Review Summary & Breakdown */}
      <ReviewSummary summary={calculatedSummary} locale={locale} />

      {/* 2. Reviews Individual Cards */}
      <div className="space-y-4">
        {reviews.map((rev) => (
          <ReviewCard
            key={rev.id}
            review={rev}
            locale={locale}
            currentUserId={currentUserId}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        ))}
      </div>
    </div>
  );
}
