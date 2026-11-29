"use client";

import { useTranslations } from "next-intl";

import { RouteErrorBoundary } from "@/components/shared/route-error-boundary";
import { ROUTES } from "@/lib/constants";

export default function CustomerWorkspaceError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const tNav = useTranslations("Navigation");

  return (
    <RouteErrorBoundary
      error={error}
      reset={reset}
      routeContext="CustomerDashboard"
      fallbackHref={ROUTES.customer.dashboard}
      fallbackLabel={tNav("customerDashboard")}
    />
  );
}
