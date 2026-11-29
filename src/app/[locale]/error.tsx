"use client";

import { RouteErrorBoundary } from "@/components/shared/route-error-boundary";
import { ROUTES } from "@/lib/constants";

/**
 * Top-level localized Error Boundary (`/[locale]`).
 * Protects the Homepage (`/[locale]`) and any localized route without a closer
 * segment boundary, ensuring Dalilak's branded recovery UI is rendered instead
 * of Next.js's default browser exception screen.
 */
export default function LocaleSegmentError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-[75dvh] items-center justify-center bg-background">
      <RouteErrorBoundary
        error={error}
        reset={reset}
        routeContext="LocaleRoot"
        fallbackHref={ROUTES.home}
      />
    </div>
  );
}
