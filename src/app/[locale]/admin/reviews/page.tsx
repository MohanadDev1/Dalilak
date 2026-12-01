import type { Metadata } from "next";
import { AlertCircle, ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { listAdminReviewsAction } from "@/features/admin/reviews/actions/review-admin-actions";
import { AdminReviewsManager } from "@/features/admin/reviews/components/admin-reviews-manager";
import {
  normalizeRatingFilter,
  normalizeVisibilityFilter,
} from "@/features/admin/reviews/lib/review-admin-schemas";
import type { AdminReviewRatingFilter } from "@/features/admin/reviews/types";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminReviewsPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    q?: string;
    rating?: string;
    visibility?: string;
    providerId?: string;
    customerId?: string;
    page?: string;
  }>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeUuid(raw?: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  return UUID_REGEX.test(trimmed) ? trimmed : "";
}

function normalizePage(raw?: string): number {
  const num = Number(raw);
  return Number.isInteger(num) && num >= 1 && num <= 1000 ? num : 1;
}

export async function generateMetadata({
  params,
}: Omit<AdminReviewsPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminReviews",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminReviewsPage({
  params,
  searchParams,
}: AdminReviewsPageProps) {
  const [{ locale }, sp] = await Promise.all([params, searchParams]);
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/reviews");
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminReviews",
  });

  const canReadReviews = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REVIEWS_READ,
  );
  if (!canReadReviews) {
    return (
      <Alert variant="destructive">
        <ShieldAlert className="size-4" aria-hidden="true" />
        <AlertTitle>{t("feedback.forbiddenTitle")}</AlertTitle>
        <AlertDescription>{t("feedback.forbidden")}</AlertDescription>
      </Alert>
    );
  }

  const search = typeof sp.q === "string" ? sp.q.trim().slice(0, 120) : "";
  const parsedRating = normalizeRatingFilter(sp.rating);
  const initialRating: AdminReviewRatingFilter = parsedRating
    ? (String(parsedRating) as AdminReviewRatingFilter)
    : "all";
  const visibility = normalizeVisibilityFilter(sp.visibility);
  const providerId = normalizeUuid(sp.providerId);
  const customerId = normalizeUuid(sp.customerId);
  const page = normalizePage(sp.page);

  const listResult = await listAdminReviewsAction(
    {
      search: search || undefined,
      rating: parsedRating,
      visibility,
      providerId: providerId || undefined,
      customerId: customerId || undefined,
      page,
    },
    resolvedLocale,
  );

  if (!listResult.success) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" aria-hidden="true" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{listResult.error.message}</AlertDescription>
      </Alert>
    );
  }

  const canManageReviews = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.REVIEWS_MANAGE,
  );

  return (
    <AdminReviewsManager
      data={listResult.data}
      canManageReviews={canManageReviews}
      initialSearch={search}
      initialRating={initialRating}
      initialVisibility={visibility}
      initialProviderId={providerId}
      initialCustomerId={customerId}
      locale={resolvedLocale}
    />
  );
}
