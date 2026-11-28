"use client";

import { useTranslations } from "next-intl";

import { RouteErrorBoundary } from "@/components/shared/route-error-boundary";

export default function AdminWorkspaceError({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const tAdmin = useTranslations("Admin");

  return (
    <RouteErrorBoundary
      reset={reset}
      contained={false}
      fallbackHref="/admin/dashboard"
      fallbackLabel={tAdmin("dashboardTitle")}
    />
  );
}
