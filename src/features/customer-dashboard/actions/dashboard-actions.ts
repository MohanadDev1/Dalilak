"use server";

import { getTranslations } from "next-intl/server";

import {
  getAuthenticatedAccountContext,
  getCurrentAuthUser,
} from "@/features/authentication/queries";
import { getUserNotificationsAction } from "@/features/notifications/actions/notification-actions";
import { getPaginatedCustomerRequests } from "@/features/requests/actions/request-actions";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR06AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase";
import type { ActionResult, Locale, ProfileRow } from "@/types";
import {
  calculateCustomerRequestStats,
  calculateProfileCompletion,
  deriveCustomerActionableTasks,
  RECENT_NOTIFICATIONS_LIMIT,
  RECENT_REQUESTS_LIMIT,
  type CustomerDashboardData,
  type CustomerProfileSummary,
  type CustomerRequestStatistics,
} from "../lib/dashboard-data";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

/**
 * Server Action: Fetches the authenticated customer's complete dashboard dataset,
 * including profile details, completion progress, request statistics, recent requests,
 * and recent notifications.
 */
export async function getCustomerDashboardDataAction(
  localeInput?: Locale,
): Promise<ActionResult<CustomerDashboardData>> {
  const locale = resolveSafeLocale(localeInput);
  const tDash = await getTranslations({
    locale,
    namespace: "CustomerDashboard",
  });

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: "DASHBOARD_UNAUTHORIZED",
          message: tDash("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<CustomerDashboardData>(
      `/api/v1/customer/dashboard?locale=${encodeURIComponent(locale)}`,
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
              ? "DASHBOARD_UNAUTHORIZED"
              : res.error.code || "DASHBOARD_LOAD_FAILED",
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
        code: "DASHBOARD_UNAUTHORIZED",
        message: tDash("feedback.unauthorizedError"),
      },
    };
  }

  const fallbackName =
    (typeof user.user_metadata?.full_name === "string" &&
      user.user_metadata.full_name.trim()) ||
    user.email?.split("@")[0] ||
    tDash("welcomeFallbackName");

  if (!isSupabaseConfigured()) {
    const fallbackProfile: CustomerProfileSummary = {
      id: user.id,
      full_name: fallbackName,
      email: user.email ?? null,
      avatar_url: null,
      bio: null,
      city: null,
      area: null,
      phone: null,
    };

    return {
      success: true,
      data: {
        profile: fallbackProfile,
        profileCompletion: calculateProfileCompletion(fallbackProfile),
        stats: calculateCustomerRequestStats([]),
        actionableTasks: [],
        favoriteProvidersCount: 0,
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

    const profilePromise = authContext?.profile
      ? Promise.resolve({ data: authContext.profile })
      : supabase
          .from("profiles")
          .select(
            "id, full_name, avatar_url, bio, city, area, phone, contact_email, created_at",
          )
          .eq("id", user.id)
          .maybeSingle<
            Pick<
              ProfileRow,
              | "id"
              | "full_name"
              | "avatar_url"
              | "bio"
              | "city"
              | "area"
              | "phone"
              | "contact_email"
              | "created_at"
            >
          >();

    const [profileRes, paginatedRequests, notificationsRes, favoritesCountRes] =
      await Promise.all([
        profilePromise,
        getPaginatedCustomerRequests({
          status: "all",
          page: 1,
          pageSize: 20,
        }),
        getUserNotificationsAction(RECENT_NOTIFICATIONS_LIMIT, locale),
        supabase
          .from("provider_favorites")
          .select("provider_id", { count: "exact", head: true })
          .eq("user_id", user.id),
      ]);

    const profileRow = profileRes.data;

    const profile: CustomerProfileSummary = {
      id: user.id,
      full_name: profileRow?.full_name?.trim() || fallbackName,
      email: user.email ?? null,
      contact_email: profileRow?.contact_email ?? null,
      avatar_url: profileRow?.avatar_url ?? null,
      bio: profileRow?.bio ?? null,
      city: profileRow?.city ?? null,
      area: profileRow?.area ?? null,
      phone: profileRow?.phone ?? null,
      created_at: profileRow?.created_at,
    };

    const profileCompletion = calculateProfileCompletion(profile);
    const allRecentRequests = paginatedRequests.requests;
    const activeRequestIds = allRecentRequests
      .filter(
        (r) =>
          r.status === "accepted" ||
          r.status === "in_progress" ||
          r.status === "delivered" ||
          r.status === "revision_requested",
      )
      .map((r) => r.id);

    // Single batched query for pending provider deadline extension requests (zero N+1)
    const pendingExtensionRequestIds = new Set<string>();
    if (activeRequestIds.length > 0) {
      try {
        const { data: extRows } = await supabase
          .from("request_deadline_extensions")
          .select("request_id")
          .in("request_id", activeRequestIds)
          .eq("status", "pending")
          .eq("requested_by_role", "provider")
          .returns<Array<{ request_id: string }>>();

        for (const row of extRows ?? []) {
          if (row?.request_id) {
            pendingExtensionRequestIds.add(row.request_id);
          }
        }
      } catch {
        // Safe fallback when extension table is not yet applied
      }
    }

    const actionableTasks = deriveCustomerActionableTasks(
      allRecentRequests,
      pendingExtensionRequestIds,
      locale,
    );

    const favoriteProvidersCount = favoritesCountRes.error
      ? 0
      : (favoritesCountRes.count ?? 0);

    const { statusCounts } = paginatedRequests;
    const activeRequestsCount =
      statusCounts.pending +
      statusCounts.accepted +
      statusCounts.in_progress +
      statusCounts.delivered +
      statusCounts.revision_requested;

    const stats: CustomerRequestStatistics = {
      totalRequests: statusCounts.all,
      activeRequests: activeRequestsCount,
      actionRequiredCount: actionableTasks.length,
      favoriteProvidersCount,
      pendingRequests: statusCounts.pending,
      acceptedRequests: statusCounts.accepted,
      inProgressRequests:
        statusCounts.in_progress +
        statusCounts.delivered +
        statusCounts.revision_requested,
      deliveredRequests: statusCounts.delivered,
      revisionRequestedRequests: statusCounts.revision_requested,
      completedRequests: statusCounts.completed,
      rejectedRequests: statusCounts.rejected,
      cancelledRequests: statusCounts.cancelled,
    };
    const recentRequests = allRecentRequests.slice(0, RECENT_REQUESTS_LIMIT);

    const recentNotifications = notificationsRes.success
      ? notificationsRes.data.notifications
      : [];
    const unreadNotificationsCount = notificationsRes.success
      ? notificationsRes.data.unreadCount
      : 0;

    return {
      success: true,
      data: {
        profile,
        profileCompletion,
        stats,
        actionableTasks,
        favoriteProvidersCount,
        recentRequests,
        recentNotifications,
        unreadNotificationsCount,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: "DASHBOARD_LOAD_FAILED",
        message: tDash("feedback.loadError"),
      },
    };
  }
}
