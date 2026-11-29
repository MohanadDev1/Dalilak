"use client";

import * as React from "react";
import { Star } from "lucide-react";
import { useTranslations } from "next-intl";

import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import type { Locale } from "@/types";
import type { ReviewSummary as ReviewSummaryType } from "@/types/review";

export interface ReviewSummaryProps {
  summary: ReviewSummaryType;
  locale?: Locale;
}

export function ReviewSummary({ summary }: ReviewSummaryProps) {
  const t = useTranslations("Reviews");

  const { averageRating, totalReviews, ratingDistribution } = summary;

  if (totalReviews === 0) {
    return null;
  }

  const starLevels: Array<5 | 4 | 3 | 2 | 1> = [5, 4, 3, 2, 1];

  return (
    <Card className="border border-border/80 bg-surface/50 shadow-2xs">
      <CardContent className="p-6">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
          {/* Average Rating Score Column */}
          <div className="md:col-span-4 flex flex-col items-center justify-center text-center p-4 border-b md:border-b-0 md:border-e border-border/60">
            <span className="text-4xl font-bold tracking-tight font-mono text-foreground">
              {averageRating.toFixed(1)}
            </span>

            {/* Stars row */}
            <div className="flex items-center gap-1 my-2">
              {[1, 2, 3, 4, 5].map((star) => (
                <Star
                  key={star}
                  className={`size-5 ${
                    star <= Math.round(averageRating)
                      ? "fill-brand text-brand"
                      : "text-muted-foreground/30 fill-transparent"
                  }`}
                  aria-hidden="true"
                />
              ))}
            </div>

            <Text variant="muted" className="text-xs">
              {t("totalReviews", { count: totalReviews })}
            </Text>
          </div>

          {/* Star Breakdown Progress Bars */}
          <div className="md:col-span-8 space-y-2">
            <Heading
              variant="subsection"
              as="h4"
              className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3"
            >
              {t("ratingBreakdownTitle")}
            </Heading>

            {starLevels.map((star) => {
              const count = ratingDistribution[star] ?? 0;
              const percentage =
                totalReviews > 0 ? Math.round((count / totalReviews) * 100) : 0;

              return (
                <div key={star} className="flex items-center gap-3 text-xs">
                  <span className="flex items-center gap-1 w-12 text-muted-foreground font-medium">
                    <span>{star}</span>
                    <Star
                      className="size-3 fill-brand text-brand"
                      aria-hidden="true"
                    />
                  </span>

                  <div className="flex-1 h-2 rounded-full bg-muted/60 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-brand transition-[width] duration-500"
                      style={{ width: `${percentage}%` }}
                    />
                  </div>

                  <span className="w-12 text-end text-muted-foreground font-mono tabular-nums">
                    {percentage}%
                  </span>
                  <span className="w-8 text-end text-muted-foreground/70 font-mono text-[11px] tabular-nums">
                    ({count})
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
