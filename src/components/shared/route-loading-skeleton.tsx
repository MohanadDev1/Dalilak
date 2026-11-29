import { useTranslations } from "next-intl";

import { Container } from "@/components/layout/container";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";

export interface RouteLoadingSkeletonProps {
  /** Renders without an outer Container when already inside a max-w-7xl layout (e.g. AdminLayout). */
  contained?: boolean;
  /** Number of stat placeholder cards to show above the content rows. */
  cardsCount?: number;
}

/**
 * Accessible, engaging route-level loading skeleton (`role="status"`).
 * Pairs a compact Dalilak Petrol Blue status header & indeterminate progress
 * shimmer with structured skeleton cards so transitions feel alive and smooth.
 * Renders `<Container as="div">` so it never nests a `<main>` inside a layout `<main>`.
 */
export function RouteLoadingSkeleton({
  contained = true,
  cardsCount = 3,
}: RouteLoadingSkeletonProps) {
  const tCommon = useTranslations("Common");

  const body = (
    <div
      role="status"
      aria-live="polite"
      aria-label={tCommon("loading")}
      className="space-y-5 sm:space-y-6"
    >
      {/* Engaging Dalilak Petrol Blue Loading Header Strip */}
      <div className="relative overflow-hidden rounded-2xl border border-brand/25 bg-card/90 px-4 py-3 shadow-xs ring-1 ring-inset ring-brand/10">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2.5px] overflow-hidden bg-brand/15"
        >
          <div className="dalilak-indeterminate-bar h-full w-2/5 rounded-full bg-gradient-to-r rtl:bg-gradient-to-l from-transparent via-brand to-accent" />
        </div>

        <div className="flex items-center gap-3">
          <div className="relative flex size-8 shrink-0 items-center justify-center rounded-xl border border-brand/30 bg-brand-subtle text-sm font-bold text-brand-text shadow-2xs">
            <span
              aria-hidden="true"
              className="dalilak-pulse-ring absolute -inset-0.5 rounded-xl border border-brand/40"
            />
            <span aria-hidden="true">{tCommon("brandMonogram")}</span>
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-xs sm:text-sm font-semibold text-foreground">
              {tCommon("loadingExperience.preparingPage")}
            </p>
            <p className="text-[11px] text-muted-foreground">
              {tCommon("loading")}
            </p>
          </div>

          <div
            aria-hidden="true"
            className="flex items-center gap-1 shrink-0"
          >
            <span className="dalilak-dot-bounce size-1.5 rounded-full bg-brand" />
            <span
              className="dalilak-dot-bounce size-1.5 rounded-full bg-brand/80"
              style={{ animationDelay: "140ms" }}
            />
            <span
              className="dalilak-dot-bounce size-1.5 rounded-full bg-accent"
              style={{ animationDelay: "280ms" }}
            />
          </div>
        </div>
      </div>

      <div className="space-y-2">
        <Skeleton className="h-6 sm:h-7 w-48 sm:w-56 rounded-lg" />
        <Skeleton className="h-3.5 sm:h-4 w-72 sm:w-80 max-w-full rounded-md" />
      </div>

      <div className="grid gap-3.5 sm:gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {Array.from({ length: cardsCount }).map((_, idx) => (
          <Card key={idx} className="border-border/80">
            <CardContent className="space-y-2.5 sm:space-y-3 p-4 sm:p-5">
              <Skeleton className="h-3.5 w-24 sm:w-28 rounded-md" />
              <Skeleton className="h-6 sm:h-7 w-20 rounded-md" />
              <Skeleton className="h-3 w-36 sm:w-40 rounded-md" />
            </CardContent>
          </Card>
        ))}
      </div>

      <Card className="border-border/80">
        <CardContent className="space-y-3.5 sm:space-y-4 p-4 sm:p-6">
          <Skeleton className="h-4 sm:h-5 w-40 sm:w-44 rounded-md" />
          <div className="space-y-2.5 sm:space-y-3">
            <Skeleton className="h-12 sm:h-14 w-full rounded-lg" />
            <Skeleton className="h-12 sm:h-14 w-full rounded-lg" />
            <Skeleton className="h-12 sm:h-14 w-full rounded-lg" />
          </div>
        </CardContent>
      </Card>
    </div>
  );

  if (!contained) {
    return body;
  }

  return (
    <Container as="div" className="min-h-[75dvh] py-5 sm:py-8 lg:py-10">
      {body}
    </Container>
  );
}
