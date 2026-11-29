import * as React from "react";

import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export interface ProviderDirectorySkeletonProps {
  cardsCount?: number;
}

/**
 * Theme-consistent emerald loading skeleton placeholder for the public
 * provider discovery directory (T-012, upgraded in T-038).
 */
export function ProviderDirectorySkeleton({
  cardsCount = 6,
}: ProviderDirectorySkeletonProps) {
  return (
    <div className="space-y-8" aria-busy="true" aria-live="polite">
      {/* Page Header Skeleton */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-2">
          <Skeleton className="h-9 w-64 sm:w-80 rounded-lg" />
          <Skeleton className="h-5 w-72 sm:w-96 max-w-full rounded-md" />
        </div>
        <Skeleton className="h-9 w-40 shrink-0 rounded-lg" />
      </div>

      {/* Search Bar Skeleton */}
      <Card className="border-border/90 bg-emerald-card-gradient p-4 space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <Skeleton className="h-11 flex-1 rounded-xl" />
          <Skeleton className="h-11 w-24 shrink-0 rounded-xl" />
        </div>
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Skeleton className="h-5 w-28 rounded-sm" />
          <Skeleton className="h-6 w-20 rounded-full" />
          <Skeleton className="h-6 w-24 rounded-full" />
          <Skeleton className="h-6 w-20 rounded-full" />
        </div>
      </Card>

      {/* Provider Cards Skeleton Grid mirroring upgraded ProviderCard anatomy */}
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: cardsCount }).map((_, index) => (
          <Card
            key={index}
            className="h-full flex flex-col justify-between overflow-hidden border-border/90 bg-emerald-card-gradient shadow-xs"
          >
            <CardContent className="p-5 sm:p-6 space-y-4">
              <div className="flex items-start gap-4">
                <Skeleton className="size-12 rounded-full shrink-0" />
                <div className="space-y-2 flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <Skeleton className="h-5 w-32 rounded-md" />
                    <Skeleton className="h-5 w-16 rounded-full" />
                  </div>
                  <Skeleton className="h-4 w-28 rounded-sm" />
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                <Skeleton className="h-4 w-full rounded-sm" />
                <Skeleton className="h-4 w-4/5 rounded-sm" />
              </div>

              <div className="flex items-center gap-3 pt-1">
                <Skeleton className="h-4 w-28 rounded-sm" />
                <Skeleton className="h-4 w-20 rounded-sm" />
              </div>

              <Skeleton className="h-14 w-full rounded-lg" />

              <div className="flex items-center gap-1.5 pt-1">
                <Skeleton className="h-5 w-16 rounded-full" />
                <Skeleton className="h-5 w-14 rounded-full" />
                <Skeleton className="h-5 w-20 rounded-full" />
              </div>
            </CardContent>

            <div className="px-5 sm:px-6 pb-4 pt-3 border-t border-border/70 bg-surface/35 flex items-center justify-between">
              <Skeleton className="h-5 w-24 rounded-full" />
              <Skeleton className="h-9 w-28 rounded-lg" />
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
