"use client";

import { useTranslations } from "next-intl";

import { RouteErrorBoundary } from "@/components/shared/route-error-boundary";
import { ROUTES } from "@/lib/constants";

/**
 * Route-level error boundary for `/[locale]/search`.
 */
export default function SearchErrorBoundary({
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
      routeContext="SearchPage"
      title={tErrors("sections.searchPage")}
      fallbackHref={ROUTES.home}
    />
  );
}
