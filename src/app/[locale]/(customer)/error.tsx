"use client";

import { useTranslations } from "next-intl";

import { RouteErrorBoundary } from "@/components/shared/route-error-boundary";
import { ROUTES } from "@/lib/constants";

export default function CustomerAccountGroupError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const tNav = useTranslations("Navigation");

  return (
    <RouteErrorBoundary
      reset={reset}
      fallbackHref={ROUTES.customer.dashboard}
      fallbackLabel={tNav("customerDashboard")}
    />
  );
}
