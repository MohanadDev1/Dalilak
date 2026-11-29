"use client";

import { useTranslations } from "next-intl";

import { RouteErrorBoundary } from "@/components/shared/route-error-boundary";
import { ROUTES } from "@/lib/constants";

/**
 * Route-level error boundary for `/[locale]/providers`.
 * Strictly uses `BASE_CLIENT_NAMESPACES` (`Errors`, `Common`, `Navigation`) so
 * it never throws `MISSING_MESSAGE` outside `providers/page.tsx`'s ScopedIntlProvider.
 */
export default function ProvidersErrorBoundary({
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
      routeContext="ProvidersDirectory"
      title={tErrors("sections.providersDirectoryPage")}
      fallbackHref={ROUTES.home}
    />
  );
}
