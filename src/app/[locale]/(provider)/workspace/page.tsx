import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { resolveOnboardingStageParam } from "@/features/providers/onboarding";
import { requireProviderWorkspaceContext } from "@/features/providers/queries";
import { ROUTES } from "@/lib/constants";
import { redirect } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface ProviderWorkspacePageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ step?: string; tab?: string; mode?: string }>;
}

export async function generateMetadata({
  params,
}: Omit<ProviderWorkspacePageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tProvider = await getTranslations({
    locale: resolvedLocale,
    namespace: "ProviderProfile",
  });

  return {
    title: tProvider("workspaceTitle"),
    description: tProvider("workspaceSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.provider.dashboard}`,
      languages: {
        ar: `/ar${ROUTES.provider.dashboard}`,
        en: `/en${ROUTES.provider.dashboard}`,
      },
    },
  };
}

/**
 * Legacy `/[locale]/workspace` Entry Route.
 *
 * UX06 Consolidation Rule:
 * Eliminates redundant navigation between onboarding, the legacy workspace, and
 * `/provider/dashboard` while preserving every deep link:
 * - Explicit `?step=` links route directly to `/workspace/profile?step=<stage>`.
 * - Explicit `?tab=` / `?mode=full` links route directly to `/workspace/profile`.
 * - Existing provider accounts route directly to `/provider/dashboard` (when published)
 *   or `/workspace/profile` (to resume saved onboarding progress).
 */
export default async function ProviderWorkspacePage({
  params,
  searchParams,
}: ProviderWorkspacePageProps) {
  const [{ locale }, resolvedSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const workspace = await requireProviderWorkspaceContext(
    resolvedLocale,
    ROUTES.provider.workspace,
  );

  const initialStage = resolveOnboardingStageParam(resolvedSearchParams.step);
  if (initialStage) {
    return redirect({
      href: `${ROUTES.provider.profile}?step=${initialStage}`,
      locale: resolvedLocale,
    });
  }

  if (resolvedSearchParams.tab || resolvedSearchParams.mode === "full") {
    const query = new URLSearchParams();
    query.set("mode", "full");
    if (resolvedSearchParams.tab) {
      query.set("tab", resolvedSearchParams.tab);
    }
    return redirect({
      href: `${ROUTES.provider.profile}?${query.toString()}`,
      locale: resolvedLocale,
    });
  }

  if (workspace.hasProviderProfile && workspace.isPublished) {
    return redirect({
      href: ROUTES.provider.dashboard,
      locale: resolvedLocale,
    });
  }

  return redirect({
    href: ROUTES.provider.profile,
    locale: resolvedLocale,
  });
}
