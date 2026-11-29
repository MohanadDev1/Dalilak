"use client";

import { RouteErrorBoundary } from "@/components/shared/route-error-boundary";
import { ROUTES } from "@/lib/constants";

export default function PublicGroupError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <RouteErrorBoundary
      error={error}
      reset={reset}
      routeContext="PublicRoutes"
      fallbackHref={ROUTES.home}
    />
  );
}
