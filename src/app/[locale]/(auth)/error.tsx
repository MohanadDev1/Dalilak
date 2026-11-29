"use client";

import { useTranslations } from "next-intl";

import { RouteErrorBoundary } from "@/components/shared/route-error-boundary";
import { ROUTES } from "@/lib/constants";

/**
 * Route-segment Error Boundary for authentication flows
 * (`/login`, `/register`, `/forgot-password`, `/reset-password`).
 */
export default function AuthSegmentError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const tErrors = useTranslations("Errors");

  return (
    <RouteErrorBoundary
      error={error}
      reset={reset}
      routeContext="AuthRoutes"
      title={tErrors("sections.authPage")}
      fallbackHref={ROUTES.home}
      contained={false}
    />
  );
}
