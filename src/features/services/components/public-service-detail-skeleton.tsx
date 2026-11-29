import * as React from "react";

import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Loading skeleton placeholder for the public service details page (T-015).
 * Mirrors the visual hierarchy of `PublicServiceDetail` during server suspense.
 */
export function PublicServiceDetailSkeleton() {
  return (
    <div className="space-y-10" aria-busy="true" aria-live="polite">
      {/* Top Breadcrumb Skeleton */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Skeleton className="h-4 w-64 rounded-sm" />
        <Skeleton className="h-8 w-28 rounded-md" />
      </div>

      {/* Main 2-Column Grid */}
      <div className="grid gap-8 lg:grid-cols-3">
        {/* Main Details Column Skeleton */}
        <div className="lg:col-span-2 space-y-6">
          <Card className="overflow-hidden border-border/90 bg-emerald-card-gradient shadow-sm">
            <Skeleton className="aspect-[16/9] w-full rounded-none ring-0" />

            <CardContent className="p-6 sm:p-8 space-y-6">
              <div className="space-y-3">
                <div className="flex gap-2">
                  <Skeleton className="h-6 w-24 rounded-sm" />
                  <Skeleton className="h-6 w-32 rounded-sm" />
                </div>
                <Skeleton className="h-8 w-3/4 rounded-sm" />
              </div>

              <div className="h-px bg-border" />

              <div className="space-y-3">
                <Skeleton className="h-6 w-40 rounded-sm" />
                <Skeleton className="h-4 w-full rounded-sm" />
                <Skeleton className="h-4 w-5/6 rounded-sm" />
                <Skeleton className="h-4 w-4/6 rounded-sm" />
              </div>

              <div className="h-px bg-border" />

              <div className="grid gap-3 sm:grid-cols-2">
                {Array.from({ length: 4 }).map((_, idx) => (
                  <Skeleton key={idx} className="h-20 rounded-lg" />
                ))}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Sidebar Column Skeleton */}
        <div className="space-y-6">
          <Card>
            <CardHeader className="pb-3">
              <div className="flex justify-between items-center">
                <Skeleton className="h-5 w-20" />
                <Skeleton className="h-5 w-16" />
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <Skeleton className="h-20 rounded-xl" />
              <Skeleton className="h-11 w-full rounded-md" />
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <Skeleton className="h-5 w-24" />
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center gap-3">
                <Skeleton className="size-12 rounded-full" />
                <div className="space-y-1.5 flex-1">
                  <Skeleton className="h-4 w-32" />
                  <Skeleton className="h-3 w-24" />
                </div>
              </div>
              <Skeleton className="h-8 w-full" />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
