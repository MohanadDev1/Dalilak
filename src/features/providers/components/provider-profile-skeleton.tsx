import * as React from "react";

import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

/**
 * Loading skeleton placeholder for the public provider profile page (T-014).
 * Mirrors the visual hierarchy of `PublicProviderProfile` during server suspense.
 */
export function ProviderProfileSkeleton() {
  return (
    <div className="space-y-8" aria-busy="true" aria-live="polite">
      {/* Top Navigation Bar Skeleton */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Skeleton className="h-9 w-36 rounded-md" />
        <Skeleton className="h-8 w-28 rounded-md" />
      </div>

      {/* Hero Profile Header Card Skeleton */}
      <Card className="overflow-hidden border-border/90 bg-emerald-card-gradient shadow-sm">
        <div className="h-32 sm:h-40 bg-emerald-surface-gradient border-b border-border/75" />
        <CardContent className="p-6 sm:p-8 -mt-14 sm:-mt-16 space-y-6">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="flex flex-col sm:flex-row sm:items-end gap-5">
              <Skeleton className="size-24 sm:size-28 rounded-full ring-4 ring-card shrink-0" />

              <div className="space-y-2 pt-2 sm:pt-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Skeleton className="h-8 w-56 sm:w-72" />
                  <Skeleton className="h-6 w-20 rounded-sm" />
                  <Skeleton className="h-6 w-24 rounded-sm" />
                </div>

                <Skeleton className="h-5 w-80 max-w-full" />

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Skeleton className="h-6 w-32 rounded-sm" />
                  <Skeleton className="h-5 w-40" />
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <Skeleton className="h-10 w-32 rounded-md" />
              <Skeleton className="h-10 w-10 rounded-md" />
            </div>
          </div>

          {/* Metadata Highlights Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-4 border-t border-border/60">
            {Array.from({ length: 4 }).map((_, idx) => (
              <div
                key={idx}
                className="flex items-start gap-3 rounded-lg border border-border bg-surface/50 p-3.5"
              >
                <Skeleton className="size-4 rounded-full shrink-0 mt-0.5" />
                <div className="space-y-1.5 flex-1 min-w-0">
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-4 w-28" />
                </div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Main Content Grid */}
      <div className="grid gap-8 lg:grid-cols-3">
        {/* Primary Sections Column */}
        <div className="lg:col-span-2 space-y-6">
          {/* Biography Skeleton */}
          <Card>
            <CardHeader>
              <Skeleton className="h-5 w-40" />
            </CardHeader>
            <CardContent className="space-y-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-11/12" />
              <Skeleton className="h-4 w-4/5" />
            </CardContent>
          </Card>

          {/* Services Section Skeleton */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <Skeleton className="h-5 w-36" />
              <Skeleton className="h-5 w-16 rounded-sm" />
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 sm:grid-cols-2">
                {Array.from({ length: 2 }).map((_, i) => (
                  <div
                    key={i}
                    className="rounded-lg border border-border bg-surface/50 p-4 space-y-3"
                  >
                    <Skeleton className="h-4 w-3/4" />
                    <Skeleton className="h-3 w-full" />
                    <Skeleton className="h-3 w-4/5" />
                    <div className="pt-2 flex items-center justify-between">
                      <Skeleton className="h-4 w-20" />
                      <Skeleton className="h-6 w-16 rounded-sm" />
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          {/* Portfolio Section Skeleton */}
          <Card>
            <CardHeader>
              <Skeleton className="h-5 w-48" />
            </CardHeader>
            <CardContent>
              <div className="grid gap-4 sm:grid-cols-2">
                <Skeleton className="aspect-video w-full rounded-lg" />
                <Skeleton className="aspect-video w-full rounded-lg" />
              </div>
            </CardContent>
          </Card>

          {/* Experience Skeleton */}
          <Card>
            <CardHeader className="flex flex-row items-center justify-between">
              <Skeleton className="h-5 w-44" />
              <Skeleton className="h-5 w-20 rounded-sm" />
            </CardHeader>
            <CardContent className="space-y-2">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-3/4" />
            </CardContent>
          </Card>

          {/* Qualifications Skeleton */}
          <Card>
            <CardHeader>
              <Skeleton className="h-5 w-52" />
            </CardHeader>
            <CardContent className="space-y-3">
              <Skeleton className="h-16 w-full rounded-lg" />
              <Skeleton className="h-16 w-full rounded-lg" />
            </CardContent>
          </Card>

          {/* Reviews Skeleton */}
          <Card>
            <CardHeader>
              <Skeleton className="h-5 w-48" />
            </CardHeader>
            <CardContent>
              <Skeleton className="h-24 w-full rounded-lg" />
            </CardContent>
          </Card>
        </div>

        {/* Secondary Sidebar Column */}
        <div className="space-y-6">
          {/* Action / Contact Card Skeleton */}
          <Card className="border-primary/20">
            <CardHeader>
              <Skeleton className="h-5 w-36" />
            </CardHeader>
            <CardContent className="space-y-4">
              <Skeleton className="h-11 w-full rounded-md" />
              <Skeleton className="h-9 w-full rounded-md" />
              <Skeleton className="h-16 w-full rounded-md" />
            </CardContent>
          </Card>

          {/* Skills Card Skeleton */}
          <Card>
            <CardHeader>
              <Skeleton className="h-5 w-32" />
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              <Skeleton className="h-6 w-16 rounded-sm" />
              <Skeleton className="h-6 w-20 rounded-sm" />
              <Skeleton className="h-6 w-14 rounded-sm" />
              <Skeleton className="h-6 w-24 rounded-sm" />
            </CardContent>
          </Card>

          {/* Trust Card Skeleton */}
          <Card>
            <CardHeader>
              <Skeleton className="h-5 w-40" />
            </CardHeader>
            <CardContent className="space-y-3">
              <Skeleton className="h-4 w-full" />
              <Skeleton className="h-4 w-5/6" />
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

