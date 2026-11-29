"use client";

import { useTranslations } from "next-intl";

import { RouteErrorBoundary } from "@/components/shared/route-error-boundary";

export default function AdminWorkspaceError({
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
      routeContext="AdminConsole"
      contained={false}
      fallbackHref="/admin/dashboard"
      fallbackLabel={tNav("adminConsole")}
    />
  );
}
