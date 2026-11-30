import "server-only";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import { DEFAULT_LOCALE } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import {
  createSupabaseAdminClient,
  isSupabaseAdminConfigured,
} from "@/lib/supabase/admin";
import type { ActionResult, Database, Locale } from "@/types";
import type {
  CreateNotificationInput,
  NotificationItem,
} from "@/types/notification";

function getNotificationsTable(supabase: SupabaseClient<Database>) {
  return supabase.from("notifications");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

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
 * Internal server-only notification creator with built-in 5-minute deduplication.
 *
 * Security:
 * - Lives in a `server-only` module (NEVER `"use server"`), so external clients
 *   cannot invoke it directly as a Next.js Server Action.
 * - Uses `createSupabaseAdminClient()` (`service_role`) because direct `INSERT`
 *   on `public.notifications` is revoked from `anon` and `authenticated`.
 * - Callers MUST verify authentication and business authorization before invoking.
 */
export async function createNotification(
  input: CreateNotificationInput,
  localeInput?: Locale,
): Promise<ActionResult<NotificationItem>> {
  const locale = resolveSafeLocale(localeInput);
  const tNotif = await getTranslations({ locale, namespace: "Notifications" });

  if (!isSupabaseConfigured() || !isSupabaseAdminConfigured()) {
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

  const admin = createSupabaseAdminClient();

  // Deduplication check: prevent duplicate notifications during retries (5-minute window)
  const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
  let dedupQuery = getNotificationsTable(admin)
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
    admin,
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
        message: tNotif("feedback.genericError"),
      },
    };
  }

  revalidateNotificationRoutes();

  return {
    success: true,
    data: inserted as NotificationItem,
  };
}
