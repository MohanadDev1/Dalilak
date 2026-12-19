import * as React from "react";
import { Bell } from "lucide-react";

import { getCurrentAuthUser } from "@/features/authentication/queries";
import {
  getLaravelReverbPublicConfig,
  isLaravelR06AdapterEnabled,
} from "@/lib/env";
import { getUnreadNotificationCountAction } from "../actions/notification-actions";
import { NotificationBellLazy } from "./notification-bell-lazy";
import type { Locale } from "@/types";
import type {
  NotificationItem,
  NotificationsSummary,
} from "@/types/notification";

export interface NotificationBellSlotProps {
  locale: Locale;
  /** Optional server-resolved initial notifications to avoid any client Server Action fetch. */
  initialNotifications?: NotificationItem[];
  /** Optional server-resolved unread count paired with `initialNotifications`. */
  initialUnreadCount?: number;
  /**
   * Optional non-blocking server promise started in the parent route (e.g. homepage)
   * and awaited strictly inside `<Suspense>` so the header streams immediately.
   */
  initialSummaryPromise?: Promise<NotificationsSummary | null>;
}

/**
 * Lightweight streamed Server Component slot for the header notification bell.
 * When `initialSummaryPromise` or `initialNotifications` is passed, streams the
 * initial items and unread count directly from the server inside `<Suspense>`
 * (zero mount-time or first-open client Server Actions). Otherwise falls back to
 * fetching ONLY the unread count (`head: true`, zero row payload).
 */
async function NotificationBellSlotInner({
  locale,
  initialNotifications,
  initialUnreadCount,
  initialSummaryPromise,
}: NotificationBellSlotProps) {
  let resolvedNotifications = initialNotifications;
  let resolvedUnreadCount = initialUnreadCount;

  if (initialSummaryPromise) {
    const summary = await initialSummaryPromise;
    if (summary) {
      resolvedNotifications = summary.notifications;
      resolvedUnreadCount = summary.unreadCount;
    } else {
      resolvedUnreadCount = resolvedUnreadCount ?? 0;
    }
  } else if (resolvedUnreadCount === undefined) {
    resolvedUnreadCount = resolvedNotifications
      ? resolvedNotifications.filter((n) => !n.is_read).length
      : await getUnreadNotificationCountAction();
  }

  const realtimeUserId = isLaravelR06AdapterEnabled()
    ? ((await getCurrentAuthUser())?.id ?? null)
    : null;
  const reverbConfig = realtimeUserId ? getLaravelReverbPublicConfig() : null;

  return (
    <NotificationBellLazy
      initialNotifications={resolvedNotifications}
      initialUnreadCount={resolvedUnreadCount}
      realtimeUserId={realtimeUserId}
      reverbConfig={reverbConfig}
      locale={locale}
    />
  );
}

function NotificationBellFallback() {
  return (
    <span
      aria-hidden="true"
      className="inline-flex size-9 items-center justify-center rounded-full text-muted-foreground/70"
    >
      <Bell className="size-4.5" />
    </span>
  );
}

export function NotificationBellSlot({
  locale,
  initialNotifications,
  initialUnreadCount,
  initialSummaryPromise,
}: NotificationBellSlotProps) {
  return (
    <React.Suspense fallback={<NotificationBellFallback />}>
      <NotificationBellSlotInner
        locale={locale}
        initialNotifications={initialNotifications}
        initialUnreadCount={initialUnreadCount}
        initialSummaryPromise={initialSummaryPromise}
      />
    </React.Suspense>
  );
}
