"use server";

import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import {
  getAuthenticatedAccountContext,
  getCurrentAuthUser,
} from "@/features/authentication/queries";
import { getUserNotificationsAction } from "@/features/notifications/actions/notification-actions";
import { fetchPublicProviderTrustMetricsByIds } from "@/features/providers/queries";
import { evaluateProviderReadiness } from "@/features/providers/readiness";
import {
  getAuthoritativeProviderReadinessWithIdentityForUser,
} from "@/features/providers/server/readiness-server";
import { getPaginatedProviderRequests } from "@/features/requests/actions/request-actions";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR06AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase";
import type {
  ActionResult,
  Database,
  Locale,
  ProfileRow,
  ProviderProfileRow,
  ReviewRow,
  ServiceRow,
} from "@/types";
import {
  calculateProviderDashboardStats,
  calculateProviderProfileCompletion,
  deriveProviderActionableTasks,
  PROVIDER_ACTIONABLE_SCAN_LIMIT,
  PROVIDER_RECENT_NOTIFICATIONS_LIMIT,
  PROVIDER_RECENT_REQUESTS_LIMIT,
  PROVIDER_SERVICES_OVERVIEW_LIMIT,
  type ProviderDashboardData,
  type ProviderDashboardStatistics,
  type ProviderPerformanceMetrics,
  type ProviderProfileSummary,
  type ProviderServiceSummary,
} from "../lib/dashboard-data";

function getPortfolioItemsTable(supabase: SupabaseClient<Database>) {
  return supabase.from("portfolio_items");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

const EMPTY_PERFORMANCE: ProviderPerformanceMetrics = {
  rating: null,
  reviewCount: 0,
  trustMetrics: null,
};

/**
 * Server Action: Fetches the authenticated provider's complete dashboard dataset,
 * strictly scoped to their own provider profile, services, portfolio items,
 * incoming service requests, payment receipt reviews, real performance metrics,
 * and notifications.
 */
export async function getProviderDashboardDataAction(
  localeInput?: Locale,
): Promise<ActionResult<ProviderDashboardData>> {
  const locale = resolveSafeLocale(localeInput);
  const tDash = await getTranslations({
    locale,
    namespace: "ProviderDashboard",
  });

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: "PROVIDER_DASHBOARD_UNAUTHORIZED",
          message: tDash("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<ProviderDashboardData>(
      `/api/v1/provider/dashboard?locale=${encodeURIComponent(locale)}`,
      {
        method: "GET",
        bearerToken: token,
        locale,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code:
            res.status === 401
              ? "PROVIDER_DASHBOARD_UNAUTHORIZED"
              : res.error.code || "PROVIDER_DASHBOARD_LOAD_FAILED",
          message: res.error.message || tDash("feedback.loadError"),
        },
      };
    }

    return {
      success: true,
      data: res.data,
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      success: false,
      error: {
        code: "PROVIDER_DASHBOARD_UNAUTHORIZED",
        message: tDash("feedback.unauthorizedError"),
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: true,
      data: {
        hasProviderProfile: false,
        provider: null,
        profileCompletion: calculateProviderProfileCompletion(null, 0, 0),
        readiness: evaluateProviderReadiness({
          hasProviderProfile: false,
          isAccountActive: false,
        }),
        ownIdentityStatus: null,
        stats: calculateProviderDashboardStats([], [], 0),
        performance: EMPTY_PERFORMANCE,
        actionableTasks: [],
        services: [],
        recentRequests: [],
        recentNotifications: [],
        unreadNotificationsCount: 0,
      },
    };
  }

  try {
    const [authContext, supabase] = await Promise.all([
      getAuthenticatedAccountContext(),
      createSupabaseServerClient(),
    ]);

    let providerRow: ProviderProfileRow | null =
      authContext?.providerProfile ?? null;
    let userProfileRow: Pick<
      ProfileRow,
      "id" | "full_name" | "avatar_url" | "is_active" | "account_status"
    > | null = authContext?.profile ?? null;

    if (!authContext) {
      const [fallbackProviderRes, fallbackUserProfileRes] = await Promise.all([
        supabase
          .from("provider_profiles")
          .select("*")
          .eq("user_id", user.id)
          .maybeSingle<ProviderProfileRow>(),
        supabase
          .from("profiles")
          .select("id, full_name, avatar_url, is_active, account_status")
          .eq("id", user.id)
          .maybeSingle<
            Pick<
              ProfileRow,
              "id" | "full_name" | "avatar_url" | "is_active" | "account_status"
            >
          >(),
      ]);
      providerRow = fallbackProviderRes.data ?? null;
      userProfileRow = fallbackUserProfileRes.data ?? null;
    }

    if (!providerRow) {
      const [notificationsRes, readinessBundle] = await Promise.all([
        getUserNotificationsAction(PROVIDER_RECENT_NOTIFICATIONS_LIMIT, locale),
        getAuthoritativeProviderReadinessWithIdentityForUser(
          user.id,
          supabase,
          { profile: userProfileRow, provider: null },
        ),
      ]);

      const recentNotifications = notificationsRes.success
        ? notificationsRes.data.notifications
        : [];
      const unreadNotificationsCount = notificationsRes.success
        ? notificationsRes.data.unreadCount
        : 0;

      return {
        success: true,
        data: {
          hasProviderProfile: false,
          provider: null,
          profileCompletion: calculateProviderProfileCompletion(null, 0, 0),
          readiness: readinessBundle.readiness,
          ownIdentityStatus: readinessBundle.ownIdentityStatus,
          stats: calculateProviderDashboardStats([], [], 0),
          performance: EMPTY_PERFORMANCE,
          actionableTasks: [],
          services: [],
          recentRequests: [],
          recentNotifications,
          unreadNotificationsCount,
        },
      };
    }

    // Single parallel tier: fetch services, portfolio flags, qualifications count,
    // active payment methods, paginated requests, pending receipts, reviews,
    // trust metrics, and notifications concurrently — then feed preloaded rows
    // into readiness so zero tables are queried twice.
    const [
      servicesRes,
      portfolioRowsRes,
      qualificationsCountRes,
      activePaymentMethodsRes,
      paginatedRequests,
      pendingReceiptsCountRes,
      reviewsRes,
      trustMetricsMap,
      notificationsRes,
    ] = await Promise.all([
      supabase
        .from("services")
        .select(
          "id, slug, title_ar, title_en, pricing_model, price_amount, currency_code, pricing_unit, status, is_active, created_at",
        )
        .eq("provider_id", providerRow.id)
        .order("created_at", { ascending: false }),
      getPortfolioItemsTable(supabase)
        .select("is_published")
        .eq("provider_id", providerRow.id)
        .returns<Array<{ is_published: boolean | null }>>(),
      supabase
        .from("qualifications")
        .select("id", { count: "exact", head: true })
        .eq("provider_id", providerRow.id),
      supabase
        .from("provider_payment_methods")
        .select(
          "id, method_type, provider_name, beneficiary_name, account_identifier, is_active",
        )
        .eq("provider_id", providerRow.id)
        .eq("is_active", true),
      getPaginatedProviderRequests({
        status: "all",
        page: 1,
        pageSize: PROVIDER_ACTIONABLE_SCAN_LIMIT,
      }),
      supabase
        .from("payment_receipts")
        .select("id", { count: "exact", head: true })
        .eq("provider_id", providerRow.id)
        .eq("status", "pending_review")
        .then(
          (res) => res,
          () => ({ count: 0, error: null }),
        ),
      supabase
        .from("reviews")
        .select("rating")
        .eq("provider_id", providerRow.id)
        .eq("is_visible", true)
        .returns<Array<Pick<ReviewRow, "rating">>>(),
      fetchPublicProviderTrustMetricsByIds(supabase, [providerRow.id]),
      getUserNotificationsAction(PROVIDER_RECENT_NOTIFICATIONS_LIMIT, locale),
    ]);

    const rawServices = (servicesRes.data ?? []) as Array<
      Pick<
        ServiceRow,
        | "id"
        | "slug"
        | "title_ar"
        | "title_en"
        | "pricing_model"
        | "price_amount"
        | "currency_code"
        | "pricing_unit"
        | "status"
        | "is_active"
        | "created_at"
      >
    >;

    const portfolioFlags = portfolioRowsRes.data ?? [];
    const totalPortfolioCount = portfolioFlags.length;
    const publishedPortfolioCount = portfolioFlags.filter((item) =>
      Boolean(item.is_published),
    ).length;

    const { readiness, ownIdentityStatus } =
      await getAuthoritativeProviderReadinessWithIdentityForUser(
        user.id,
        supabase,
        {
          profile: userProfileRow,
          provider: providerRow,
          paymentMethods: activePaymentMethodsRes.data ?? [],
          qualificationsCount: qualificationsCountRes.count ?? 0,
          portfolioCount: totalPortfolioCount,
          services: rawServices,
        },
      );

    const recentNotifications = notificationsRes.success
      ? notificationsRes.data.notifications
      : [];
    const unreadNotificationsCount = notificationsRes.success
      ? notificationsRes.data.unreadCount
      : 0;

    const allServices: ProviderServiceSummary[] = rawServices.map(
      (s): ProviderServiceSummary => ({
        id: s.id,
        slug: s.slug,
        title_ar: s.title_ar,
        title_en: s.title_en,
        pricing_model: s.pricing_model,
        price_amount: s.price_amount,
        currency_code: s.currency_code,
        pricing_unit: s.pricing_unit,
        is_active: s.is_active,
        created_at: s.created_at,
      }),
    );

    const scannedRequests = paginatedRequests.requests;
    const activeRequestIds = scannedRequests
      .filter(
        (r) =>
          r.status === "accepted" ||
          r.status === "in_progress" ||
          r.status === "delivered" ||
          r.status === "revision_requested",
      )
      .map((r) => r.id);

    const pendingCustomerExtensionIds = new Set<string>();
    if (activeRequestIds.length > 0) {
      try {
        const { data: extRows } = await supabase
          .from("request_deadline_extensions")
          .select("request_id")
          .in("request_id", activeRequestIds)
          .eq("status", "pending")
          .eq("requested_by_role", "customer")
          .returns<Array<{ request_id: string }>>();

        for (const row of extRows ?? []) {
          if (row?.request_id) {
            pendingCustomerExtensionIds.add(row.request_id);
          }
        }
      } catch {
        // Safe fallback when extension table is unavailable
      }
    }

    const actionableTasks = deriveProviderActionableTasks(
      scannedRequests,
      pendingCustomerExtensionIds,
      locale,
    );

    const pendingPaymentReviewsCount =
      typeof pendingReceiptsCountRes.count === "number"
        ? pendingReceiptsCountRes.count
        : scannedRequests.filter((r) => r.payment_status === "pending_review")
            .length;

    // Actual verified rating & trust metrics (zero fabricated numbers)
    const visibleReviews = reviewsRes.data ?? [];
    const reviewCount = visibleReviews.length;
    let rating: number | null = null;
    if (reviewCount > 0) {
      const sum = visibleReviews.reduce(
        (acc, r) => acc + (Number(r.rating) || 0),
        0,
      );
      rating = Math.round((sum / reviewCount) * 10) / 10;
    }

    const performance: ProviderPerformanceMetrics = {
      rating,
      reviewCount,
      trustMetrics: trustMetricsMap.get(providerRow.id) ?? null,
    };

    const { statusCounts } = paginatedRequests;

    const provider: ProviderProfileSummary = {
      id: providerRow.id,
      user_id: providerRow.user_id,
      slug: providerRow.slug,
      display_name:
        providerRow.display_name ||
        userProfileRow?.full_name ||
        user.email?.split("@")[0] ||
        "",
      headline_ar: providerRow.headline_ar,
      headline_en: providerRow.headline_en,
      bio_ar: providerRow.bio_ar,
      bio_en: providerRow.bio_en,
      city: providerRow.city,
      area: providerRow.area,
      skills: Array.isArray(providerRow.skills) ? providerRow.skills : [],
      is_available: providerRow.is_available,
      is_published: providerRow.is_published,
      avatar_url: userProfileRow?.avatar_url ?? null,
    };

    const publishedServicesCount = allServices.filter((s) => s.is_active).length;
    const activeWorkCount =
      statusCounts.accepted +
      statusCounts.in_progress +
      statusCounts.delivered +
      statusCounts.revision_requested;

    const stats: ProviderDashboardStatistics = {
      publishedServicesCount,
      totalServicesCount: allServices.length,
      pendingRequestsCount: statusCounts.pending,
      acceptedRequestsCount: statusCounts.accepted,
      inProgressRequestsCount:
        statusCounts.in_progress +
        statusCounts.delivered +
        statusCounts.revision_requested,
      activeWorkCount,
      pendingPaymentReviewsCount,
      actionRequiredCount: actionableTasks.length,
      deliveredRequestsCount: statusCounts.delivered,
      revisionRequestedRequestsCount: statusCounts.revision_requested,
      completedRequestsCount: statusCounts.completed,
      totalRequestsCount: statusCounts.all,
      publishedPortfolioCount,
    };

    const profileCompletion = calculateProviderProfileCompletion(
      provider,
      stats.publishedServicesCount,
      publishedPortfolioCount,
    );

    return {
      success: true,
      data: {
        hasProviderProfile: true,
        provider,
        profileCompletion,
        readiness,
        ownIdentityStatus,
        stats,
        performance,
        actionableTasks,
        services: allServices.slice(0, PROVIDER_SERVICES_OVERVIEW_LIMIT),
        recentRequests: scannedRequests.slice(0, PROVIDER_RECENT_REQUESTS_LIMIT),
        recentNotifications,
        unreadNotificationsCount,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: "PROVIDER_DASHBOARD_LOAD_FAILED",
        message: tDash("feedback.loadError"),
      },
    };
  }
}
