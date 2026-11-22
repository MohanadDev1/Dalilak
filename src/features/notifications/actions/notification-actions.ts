"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { getCurrentAuthUser } from "@/features/authentication";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase";
import type { ActionResult, Locale } from "@/types";
import type {
  CreateNotificationInput,
  NotificationEventType,
  NotificationItem,
  NotificationsSummary,
} from "@/types/notification";
import {
  normalizeRequestStatus,
  type RequestStatus,
} from "@/types/request-status";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function getNotificationsTable(supabase: any) {
  return supabase.from("notifications");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function revalidateNotificationRoutes(): void {
  revalidatePath(`/ar${ROUTES.customer.root}`);
  revalidatePath(`/en${ROUTES.customer.root}`);
  revalidatePath("/ar/customer/requests");
  revalidatePath("/en/customer/requests");
  revalidatePath(`/ar${ROUTES.provider.root}`);
  revalidatePath(`/en${ROUTES.provider.root}`);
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
    const supabase = await createSupabaseServerClient();
    const safeLimit = Math.min(Math.max(1, limit), 50);

    const [listRes, countRes] = await Promise.all([
      getNotificationsTable(supabase)
        .select(
          "id, recipient_id, type, title, message, related_entity_id, is_read, created_at",
        )
        .eq("recipient_id", user.id)
        .order("created_at", { ascending: false })
        .limit(safeLimit),
      getNotificationsTable(supabase)
        .select("id", { count: "exact", head: true })
        .eq("recipient_id", user.id)
        .eq("is_read", false),
    ]);

    const notifications = (listRes.data ?? []) as NotificationItem[];
    const unreadCount =
      typeof countRes.count === "number"
        ? countRes.count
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
  if (!isSupabaseConfigured()) {
    return 0;
  }

  try {
    const user = await getCurrentAuthUser();
    if (!user) {
      return 0;
    }

    const supabase = await createSupabaseServerClient();
    const { count } = await getNotificationsTable(supabase)
      .select("id", { count: "exact", head: true })
      .eq("recipient_id", user.id)
      .eq("is_read", false);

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
        message: error?.message ?? tNotif("feedback.genericError"),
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
        message: error.message || tNotif("feedback.genericError"),
      },
    };
  }

  revalidateNotificationRoutes();

  return {
    success: true,
    data: { updatedCount: Array.isArray(data) ? data.length : 0 },
  };
}

/**
 * Creates a notification with built-in idempotency / retry deduplication.
 * Prevents duplicate notifications for the same `(recipient_id, type, related_entity_id)`
 * within a 5-minute window.
 */
export async function createNotificationAction(
  input: CreateNotificationInput,
  localeInput?: Locale,
): Promise<ActionResult<NotificationItem>> {
  const locale = resolveSafeLocale(localeInput);
  const tNotif = await getTranslations({ locale, namespace: "Notifications" });

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: "NOTIFICATION_SUPABASE_NOT_CONFIGURED",
        message: tNotif("feedback.genericError"),
      },
    };
  }

  const recipientId = input.recipient_id?.trim();
  const title = input.title?.trim();
  const message = input.message?.trim();
  const relatedEntityId = input.related_entity_id?.trim() || null;

  if (!recipientId || !title || !message) {
    return {
      success: false,
      error: {
        code: "NOTIFICATION_VALIDATION_ERROR",
        message: tNotif("feedback.genericError"),
      },
    };
  }

  const supabase = await createSupabaseServerClient();

  // Deduplication check: prevent duplicate notifications during retries (5-minute window)
  const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  let dedupQuery = getNotificationsTable(supabase)
    .select(
      "id, recipient_id, type, title, message, related_entity_id, is_read, created_at",
    )
    .eq("recipient_id", recipientId)
    .eq("type", input.type)
    .gte("created_at", fiveMinutesAgo)
    .order("created_at", { ascending: false })
    .limit(1);

  if (relatedEntityId) {
    dedupQuery = dedupQuery.eq("related_entity_id", relatedEntityId);
  } else {
    dedupQuery = dedupQuery.is("related_entity_id", null);
  }

  const { data: existingRows } = await dedupQuery;
  const existing = Array.isArray(existingRows) ? existingRows[0] : null;
  if (existing) {
    return {
      success: true,
      data: existing as NotificationItem,
    };
  }

  const { data: inserted, error: insertError } = await getNotificationsTable(
    supabase,
  )
    .insert({
      recipient_id: recipientId,
      type: input.type,
      title: title.slice(0, 250),
      message: message.slice(0, 1000),
      related_entity_id: relatedEntityId,
      is_read: false,
    })
    .select(
      "id, recipient_id, type, title, message, related_entity_id, is_read, created_at",
    )
    .single();

  if (insertError || !inserted) {
    return {
      success: false,
      error: {
        code: "NOTIFICATION_INSERT_FAILED",
        message: insertError?.message ?? tNotif("feedback.genericError"),
      },
    };
  }

  revalidateNotificationRoutes();

  return {
    success: true,
    data: inserted as NotificationItem,
  };
}

/**
 * Creates a privacy-safe notification when a provider receives a new request.
 */
export async function notifyNewRequestReceivedAction(params: {
  requestId: string;
  providerProfileId: string;
  serviceId: string;
  locale?: Locale;
}): Promise<ActionResult<NotificationItem | null>> {
  const locale = resolveSafeLocale(params.locale);
  const tNotif = await getTranslations({ locale, namespace: "Notifications" });

  if (!isSupabaseConfigured()) {
    return { success: true, data: null };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const [providerRes, serviceRes] = await Promise.all([
      supabase
        .from("provider_profiles")
        .select("user_id")
        .eq("id", params.providerProfileId)
        .maybeSingle<{ user_id: string }>(),
      supabase
        .from("services")
        .select("title_ar, title_en")
        .eq("id", params.serviceId)
        .maybeSingle<{ title_ar: string; title_en: string | null }>(),
    ]);

    const providerUserId = providerRes.data?.user_id;
    if (!providerUserId) {
      return { success: true, data: null };
    }

    const serviceTitle = serviceRes.data
      ? locale === "ar"
        ? serviceRes.data.title_ar
        : serviceRes.data.title_en || serviceRes.data.title_ar
      : "";

    const result = await createNotificationAction(
      {
        recipient_id: providerUserId,
        type: "request_received",
        title: tNotif("events.requestReceivedTitle"),
        message: tNotif("events.requestReceivedMessage", {
          service: serviceTitle,
        }),
        related_entity_id: params.requestId,
      },
      locale,
    );

    return result.success
      ? { success: true, data: result.data }
      : { success: false, error: result.error };
  } catch {
    return { success: true, data: null };
  }
}

/**
 * Creates a privacy-safe notification when a service request status changes
 * (`accepted`, `rejected`, `in_progress`, `completed`, or `cancelled`).
 */
export async function notifyRequestStatusChangedAction(params: {
  requestId: string;
  newStatus: RequestStatus;
  customerId: string;
  providerProfileId: string;
  serviceId: string;
  locale?: Locale;
}): Promise<ActionResult<NotificationItem | null>> {
  const locale = resolveSafeLocale(params.locale);
  const tNotif = await getTranslations({ locale, namespace: "Notifications" });

  if (!isSupabaseConfigured()) {
    return { success: true, data: null };
  }

  try {
    const supabase = await createSupabaseServerClient();
    const normalizedStatus = normalizeRequestStatus(params.newStatus);

    const [providerRes, serviceRes] = await Promise.all([
      supabase
        .from("provider_profiles")
        .select("user_id")
        .eq("id", params.providerProfileId)
        .maybeSingle<{ user_id: string }>(),
      supabase
        .from("services")
        .select("title_ar, title_en")
        .eq("id", params.serviceId)
        .maybeSingle<{ title_ar: string; title_en: string | null }>(),
    ]);

    const serviceTitle = serviceRes.data
      ? locale === "ar"
        ? serviceRes.data.title_ar
        : serviceRes.data.title_en || serviceRes.data.title_ar
      : "";

    let recipientId = params.customerId;
    let eventType: NotificationEventType = "request_status_changed";
    let title = tNotif("events.requestStatusChangedTitle");
    let message = tNotif("events.requestStatusChangedMessage", {
      service: serviceTitle,
    });

    if (normalizedStatus === "cancelled") {
      // Customer cancelled -> notify provider
      const providerUserId = providerRes.data?.user_id;
      if (!providerUserId) {
        return { success: true, data: null };
      }
      recipientId = providerUserId;
      eventType = "request_cancelled";
      title = tNotif("events.requestCancelledTitle");
      message = tNotif("events.requestCancelledMessage", {
        service: serviceTitle,
      });
    } else if (normalizedStatus === "accepted") {
      recipientId = params.customerId;
      eventType = "request_accepted";
      title = tNotif("events.requestAcceptedTitle");
      message = tNotif("events.requestAcceptedMessage", {
        service: serviceTitle,
      });
    } else if (normalizedStatus === "rejected") {
      recipientId = params.customerId;
      eventType = "request_rejected";
      title = tNotif("events.requestRejectedTitle");
      message = tNotif("events.requestRejectedMessage", {
        service: serviceTitle,
      });
    } else if (normalizedStatus === "in_progress") {
      recipientId = params.customerId;
      eventType = "request_in_progress";
      title = tNotif("events.requestInProgressTitle");
      message = tNotif("events.requestInProgressMessage", {
        service: serviceTitle,
      });
    } else if (normalizedStatus === "completed") {
      recipientId = params.customerId;
      eventType = "request_completed";
      title = tNotif("events.requestCompletedTitle");
      message = tNotif("events.requestCompletedMessage", {
        service: serviceTitle,
      });
    }

    const result = await createNotificationAction(
      {
        recipient_id: recipientId,
        type: eventType,
        title,
        message,
        related_entity_id: params.requestId,
      },
      locale,
    );

    return result.success
      ? { success: true, data: result.data }
      : { success: false, error: result.error };
  } catch {
    return { success: true, data: null };
  }
}
