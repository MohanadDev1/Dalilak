import type { Metadata } from "next";
import { AlertCircle } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { AdminAccessDeniedState } from "@/features/admin/components/admin-access-denied-state";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import {
  listAdminProvidersAction,
  listPendingQualificationsAction,
} from "@/features/admin/providers/actions/provider-review-actions";
import { ProviderDirectory } from "@/features/admin/providers/components/provider-directory";
import {
  listAdminIdentitySubmissionsAction,
  type AdminIdentityQueueResult,
} from "@/features/identity-verification";
import type {
  AdminProviderAvailabilityFilter,
  AdminProviderPublicationFilter,
  AdminProviderVerificationFilter,
  AdminProviderViewTab,
} from "@/features/admin/providers/types";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminProvidersPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    tab?: string;
    q?: string;
    status?: string;
    verification?: string;
    publication?: string;
    availability?: string;
    category?: string;
    city?: string;
    page?: string;
    submission?: string;
  }>;
}

export async function generateMetadata({
  params,
}: AdminProvidersPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminProviders",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminProvidersPage({
  params,
  searchParams,
}: AdminProvidersPageProps) {
  const [{ locale }, sp] = await Promise.all([params, searchParams]);
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/providers");
  const canReadProviders = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PROVIDERS_READ,
  );
  const canVerifyProviders = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PROVIDERS_VERIFY,
  );
  const canManageProviders = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PROVIDERS_MANAGE,
  );
  const canReviewIdentity = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.IDENTITY_REVIEW,
  );

  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminProviders",
  });

  if (!canReadProviders && !canReviewIdentity) {
    return <AdminAccessDeniedState description={t("feedback.forbidden")} />;
  }

  const activeTab: AdminProviderViewTab = !canReadProviders
    ? "identity"
    : sp.tab === "queue" ||
        sp.tab === "qualifications" ||
        sp.tab === "identity"
      ? sp.tab
      : "directory";
  const initialSubmissionId =
    typeof sp.submission === "string" ? sp.submission.trim() : null;
  const initialSearch =
    typeof sp.q === "string" ? sp.q.trim().slice(0, 120) : "";
  const rawVerification = sp.verification ?? sp.status;
  const initialVerificationStatus: AdminProviderVerificationFilter =
    rawVerification === "pending" ||
    rawVerification === "unverified" ||
    rawVerification === "verified" ||
    rawVerification === "rejected"
      ? rawVerification
      : "all";
  const initialPublicationStatus: AdminProviderPublicationFilter =
    sp.publication === "published" || sp.publication === "draft"
      ? sp.publication
      : "all";
  const initialAvailability: AdminProviderAvailabilityFilter =
    sp.availability === "available" || sp.availability === "unavailable"
      ? sp.availability
      : "all";
  const initialCategoryId =
    typeof sp.category === "string" ? sp.category.trim() : "";
  const initialCity = typeof sp.city === "string" ? sp.city.trim() : "";
  const parsedPage = Number.parseInt(sp.page ?? "1", 10);
  const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;

  const [listResult, pendingQualsResult, identityQueueResult] =
    await Promise.all([
      canReadProviders
        ? listAdminProvidersAction(
            {
              search: initialSearch,
              verificationStatus:
                activeTab === "queue" ? "all" : initialVerificationStatus,
              publicationStatus: initialPublicationStatus,
              availability: initialAvailability,
              categoryId: initialCategoryId,
              city: initialCity,
              queueOnly: activeTab === "queue",
              page,
            },
            resolvedLocale,
          )
        : Promise.resolve({
            success: true as const,
            data: {
              items: [],
              totalCount: 0,
              page: 1,
              pageSize: 20,
              totalPages: 0,
              categories: [],
              cities: [],
              summary: {
                totalProviders: 0,
                pendingProviders: 0,
                unverifiedProviders: 0,
                verifiedProviders: 0,
                rejectedProviders: 0,
                publishedProviders: 0,
                pendingQualifications: 0,
              },
            },
          }),
      canReadProviders
        ? listPendingQualificationsAction({ limit: 50, offset: 0 }, resolvedLocale)
        : Promise.resolve({
            success: true as const,
            data: { items: [], totalCount: 0 },
          }),
      canReviewIdentity
        ? listAdminIdentitySubmissionsAction(
            { status: "pending_review", page: 1, pageSize: 20 },
            resolvedLocale,
          )
        : Promise.resolve(null),
    ]);

  if (!listResult.success) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{listResult.error.message}</AlertDescription>
      </Alert>
    );
  }

  const pendingQualifications = pendingQualsResult.success
    ? pendingQualsResult.data
    : { items: [], totalCount: 0 };

  const identityQueue: AdminIdentityQueueResult | null =
    identityQueueResult && identityQueueResult.success
      ? identityQueueResult.data
      : null;
  const identityLoadError =
    identityQueueResult && !identityQueueResult.success
      ? identityQueueResult.error.message
      : null;

  return (
    <ProviderDirectory
      data={listResult.data}
      pendingQualifications={pendingQualifications}
      identityQueue={identityQueue}
      identityLoadError={identityLoadError}
      canReadProviders={canReadProviders}
      canVerifyProviders={canVerifyProviders}
      canManageProviders={canManageProviders}
      canReviewIdentity={canReviewIdentity}
      currentAdminId={admin.userId}
      initialSubmissionId={initialSubmissionId}
      activeTab={activeTab}
      initialSearch={initialSearch}
      initialVerificationStatus={initialVerificationStatus}
      initialPublicationStatus={initialPublicationStatus}
      initialAvailability={initialAvailability}
      initialCategoryId={initialCategoryId}
      initialCity={initialCity}
      locale={resolvedLocale}
    />
  );
}
