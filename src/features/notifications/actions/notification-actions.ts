"use server";

import { cache } from "react";
import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import { getCurrentAuthUser } from "@/features/authentication/queries";
import { DEFAULT_LOCALE } from "@/lib/constants";
import { isLaravelR06AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase";
import type { ActionResult, Database, Locale } from "@/types";
import type {
  NotificationItem,
  NotificationsSummary,
} from "@/types/notification";

function getNotificationsTable(supabase: SupabaseClient<Database>) {
  return supabase.from("notifications");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

/**
 * Per-request memoized unread count (`React.cache` — strictly isolated per HTTP
 * request and keyed by `userId`, never shared across requests or accounts) so
 * layout `NotificationBellSlot` and dashboard page data share one DB query.
 */
const getPerRequestUnreadCount = cache(
  async (userId: string): Promise<number | null> => {
    const supabase = await createSupabaseServerClient();
    const { count } = await getNotificationsTable(supabase)
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", userId)
      .eq("is_read", false);
    return typeof count === "number" ? count : null;
  },
);

const getPerRequestNotificationsList = cache(
  async (userId: string, safeLimit: number): Promise<NotificationItem[]> => {
    const supabase = await createSupabaseServerClient();
    const { data } = await getNotificationsTable(supabase)
      .select(
        "id, recipient_id, type, title, message, related_entity_id, is_read, created_at",
      )
      .eq("recipient_id", userId)
      .order("created_at", { ascending: false })
      .limit(safeLimit);
    return (data ?? []) as NotificationItem[];
  },
);

function revalidateNotificationRoutes(): void {
  revalidatePath("/ar/customer/dashboard");
  revalidatePath("/en/customer/dashboard");
  revalidatePath("/ar/account");
  revalidatePath("/en/account");
  revalidatePath("/ar/customer/requests");
  revalidatePath("/en/customer/requests");
  revalidatePath("/ar/provider/dashboard");
  revalidatePath("/en/provider/dashboard");
  revalidatePath("/ar/workspace");
  revalidatePath("/en/workspace");
  revalidatePath("/ar/provider/requests");
  revalidatePath("/en/provider/requests");
}

/**
 * Fetches the authenticated user's notifications and unread count.
 * Enforces recipient ownership (`recipient_id = user.id`).
 */
export async function getUserNotificationsAction(
  limit = 25,
  localeInput?: Locale,
): Promise<ActionResult<NotificationsSummary>> {
  const locale = resolveSafeLocale(localeInput);
  const tNotif = await getTranslations({ locale, namespace: "Notifications" });

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: "NOTIFICATION_UNAUTHORIZED",
          message: tNotif("feedback.unauthorizedError"),
        },
      };
    }

    const safeLimit = Math.min(Math.max(1, limit), 50);
    const res = await laravelFetch<NotificationsSummary>(
      `/api/v1/notifications?limit=${safeLimit}`,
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
          code: res.error.code || "NOTIFICATION_FETCH_FAILED",
          message: res.error.message || tNotif("feedback.genericError"),
        },
      };
    }

    return {
      success: true,
      data: {
        notifications: Array.isArray(res.data.notifications)
          ? res.data.notifications
          : [],
        unreadCount: Number(res.data.unreadCount ?? 0),
      },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: true,
      data: { notifications: [], unreadCount: 0 },
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      success: false,
      error: {
        code: "NOTIFICATION_UNAUTHORIZED",
        message: tNotif("feedback.unauthorizedError"),
      },
    };
  }

  try {
    const safeLimit = Math.min(Math.max(1, limit), 50);

    const [notifications, exactUnreadCount] = await Promise.all([
      getPerRequestNotificationsList(user.id, safeLimit),
      getPerRequestUnreadCount(user.id),
    ]);

    const unreadCount =
      typeof exactUnreadCount === "number"
        ? exactUnreadCount
        : notifications.filter((n) => !n.is_read).length;

    return {
      success: true,
      data: {
        notifications,
        unreadCount,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: "NOTIFICATION_FETCH_FAILED",
        message: tNotif("feedback.genericError"),
      },
    };
  }
}

/**
 * Returns the unread notification count for the authenticated user.
 */
export async function getUnreadNotificationCountAction(): Promise<number> {
  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return 0;
    }

    const res = await laravelFetch<NotificationsSummary>(
      "/api/v1/notifications?limit=1",
      {
        method: "GET",
        bearerToken: token,
      },
    );
    return res.ok ? Math.max(0, Number(res.data.unreadCount ?? 0)) : 0;
  }

  if (!isSupabaseConfigured()) {
    return 0;
  }

  try {
    const user = await getCurrentAuthUser();
    if (!user) {
      return 0;
    }

    const count = await getPerRequestUnreadCount(user.id);
    return typeof count === "number" ? count : 0;
  } catch {
    return 0;
  }
}

/**
 * Marks a single notification as read for the authenticated recipient.
 */
export async function markNotificationAsReadAction(
  notificationId: string,
  localeInput?: Locale,
): Promise<ActionResult<NotificationItem>> {
  const locale = resolveSafeLocale(localeInput);
  const tNotif = await getTranslations({ locale, namespace: "Notifications" });

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: "NOTIFICATION_UNAUTHORIZED",
          message: tNotif("feedback.unauthorizedError"),
        },
      };
    }

    const trimmedId = notificationId?.trim();
    if (!trimmedId) {
      return {
        success: false,
        error: {
          code: "NOTIFICATION_INVALID_ID",
          message: tNotif("feedback.genericError"),
        },
      };
    }

    const res = await laravelFetch<{ notification: NotificationItem }>(
      `/api/v1/notifications/${encodeURIComponent(trimmedId)}/read`,
      {
        method: "POST",
        bearerToken: token,
        locale,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || "NOTIFICATION_UPDATE_FAILED",
          message: res.error.message || tNotif("feedback.genericError"),
        },
      };
    }

    revalidateNotificationRoutes();
    return { success: true, data: res.data.notification };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: "NOTIFICATION_SUPABASE_NOT_CONFIGURED",
        message: tNotif("feedback.genericError"),
      },
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      success: false,
      error: {
        code: "NOTIFICATION_UNAUTHORIZED",
        message: tNotif("feedback.unauthorizedError"),
      },
    };
  }

  const trimmedId = notificationId?.trim();
  if (!trimmedId) {
    return {
      success: false,
      error: {
        code: "NOTIFICATION_INVALID_ID",
        message: tNotif("feedback.genericError"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: updated, error } = await getNotificationsTable(supabase)
    .update({ is_read: true })
    .eq("id", trimmedId)
    .eq("recipient_id", user.id)
    .select(
      "id, recipient_id, type, title, message, related_entity_id, is_read, created_at",
    )
    .maybeSingle();

  if (error || !updated) {
    return {
      success: false,
      error: {
        code: "NOTIFICATION_UPDATE_FAILED",
        message: tNotif("feedback.genericError"),
      },
    };
  }

  revalidateNotificationRoutes();

  return {
    success: true,
    data: updated as NotificationItem,
  };
}

/**
 * Marks all unread notifications as read for the authenticated recipient.
 */
export async function markAllNotificationsAsReadAction(
  localeInput?: Locale,
): Promise<ActionResult<{ updatedCount: number }>> {
  const locale = resolveSafeLocale(localeInput);
  const tNotif = await getTranslations({ locale, namespace: "Notifications" });

  if (isLaravelR06AdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: "NOTIFICATION_UNAUTHORIZED",
          message: tNotif("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ updatedCount: number }>(
      "/api/v1/notifications/read-all",
      {
        method: "POST",
        bearerToken: token,
        locale,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code || "NOTIFICATION_UPDATE_ALL_FAILED",
          message: res.error.message || tNotif("feedback.genericError"),
        },
      };
    }

    revalidateNotificationRoutes();
    return {
      success: true,
      data: { updatedCount: Number(res.data.updatedCount ?? 0) },
    };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: "NOTIFICATION_SUPABASE_NOT_CONFIGURED",
        message: tNotif("feedback.genericError"),
      },
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      success: false,
      error: {
        code: "NOTIFICATION_UNAUTHORIZED",
        message: tNotif("feedback.unauthorizedError"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await getNotificationsTable(supabase)
    .update({ is_read: true })
    .eq("recipient_id", user.id)
    .eq("is_read", false)
    .select("id");

  if (error) {
    return {
      success: false,
      error: {
        code: "NOTIFICATION_UPDATE_ALL_FAILED",
        message: tNotif("feedback.genericError"),
      },
    };
  }

  revalidateNotificationRoutes();

  return {
    success: true,
    data: { updatedCount: Array.isArray(data) ? data.length : 0 },
  };
}
