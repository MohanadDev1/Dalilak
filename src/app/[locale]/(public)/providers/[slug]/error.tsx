"use client";

import { useTranslations } from "next-intl";

import { RouteErrorBoundary } from "@/components/shared/route-error-boundary";
import { ROUTES } from "@/lib/constants";

/**
 * Route-level error boundary for `/[locale]/providers/[slug]`.
 * Strictly uses `BASE_CLIENT_NAMESPACES` (`Errors`, `Navigation`) so it never
 * throws `MISSING_MESSAGE` outside the page's inner ScopedIntlProvider.
 */
export default function ProviderProfileErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const tErrors = useTranslations("Errors");
  const tNav = useTranslations("Navigation");

  return (
    <RouteErrorBoundary
      error={error}
      reset={reset}
      routeContext="ProviderPublicProfile"
      title={tErrors("sections.providerProfilePage")}
      fallbackHref={ROUTES.providers}
      fallbackLabel={tNav("providers")}
    />
  );
}
