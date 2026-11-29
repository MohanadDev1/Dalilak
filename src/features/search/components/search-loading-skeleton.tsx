import * as React from "react";

import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface SearchLoadingSkeletonProps {
  includeHeader?: boolean;
  cardsCount?: number;
  className?: string;
}

/**
 * Theme-consistent emerald Skeleton loading state for the unified search page
 * and client filter/scope transitions (T-038).
 */
export function SearchLoadingSkeleton({
  includeHeader = false,
  cardsCount = 6,
  className,
}: SearchLoadingSkeletonProps) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className={cn("space-y-8", className)}
    >
      {includeHeader && (
        <div className="space-y-4">
          <Skeleton className="h-6 w-40 rounded-full" />
          <Skeleton className="h-10 w-80 max-w-full rounded-lg" />
          <Skeleton className="h-5 w-96 max-w-full rounded-md" />
          <Card className="border-border/90 bg-emerald-card-gradient p-5 sm:p-6">
            <div className="flex flex-col sm:flex-row gap-3">
              <Skeleton className="h-12 flex-1 rounded-xl" />
              <Skeleton className="h-12 w-28 rounded-xl" />
            </div>
          </Card>
        </div>
      )}

      {/* Filter & Tabs bar skeleton */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Skeleton className="h-5 w-48 rounded-md" />
        <div className="flex flex-wrap items-center gap-2">
          <Skeleton className="h-9 w-28 rounded-lg" />
          <Skeleton className="h-9 w-28 rounded-lg" />
          <Skeleton className="h-9 w-32 rounded-lg" />
        </div>
      </div>

      {/* Results cards grid skeleton mirroring upgraded ServiceCard anatomy */}
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: cardsCount }).map((_, index) => (
          <Card
            key={index}
            className="overflow-hidden border-border/90 bg-emerald-card-gradient shadow-xs"
          >
            <Skeleton className="aspect-[16/9] w-full rounded-none ring-0" />
            <CardContent className="p-5 space-y-3.5">
              <Skeleton className="h-5 w-24 rounded-full" />
              <Skeleton className="h-5 w-4/5 rounded-md" />
              <Skeleton className="h-3.5 w-full rounded-sm" />
              <div className="flex items-center gap-2.5 pt-1">
                <Skeleton className="size-8 rounded-full shrink-0" />
                <Skeleton className="h-4 w-32 rounded-sm" />
              </div>
              <div className="flex items-center gap-3">
                <Skeleton className="h-3.5 w-24 rounded-sm" />
                <Skeleton className="h-3.5 w-20 rounded-sm" />
              </div>
            </CardContent>
            <div className="px-5 pb-4 pt-3 border-t border-border/70 bg-surface/35 flex items-center justify-between">
              <Skeleton className="h-5 w-24 rounded-md" />
              <Skeleton className="h-9 w-24 rounded-lg" />
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
