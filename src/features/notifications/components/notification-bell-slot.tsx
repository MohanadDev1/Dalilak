import * as React from "react";
import { Bell } from "lucide-react";

import { getUnreadNotificationCountAction } from "../actions/notification-actions";
import { NotificationBellLazy } from "./notification-bell-lazy";
import type { Locale } from "@/types";

export interface NotificationBellSlotProps {
  locale: Locale;
}

/**
 * Lightweight streamed Server Component slot for the header notification bell.
 * Fetches ONLY the unread count (`head: true`, zero row payload) inside a
 * `<Suspense>` boundary so layouts stream immediately without blocking on
 * notifications, and defers loading full notification items & dropdown JS until
 * the user interacts with the bell.
 */
async function NotificationBellSlotInner({ locale }: NotificationBellSlotProps) {
  const unreadCount = await getUnreadNotificationCountAction();

  return (
    <NotificationBellLazy
      initialUnreadCount={unreadCount}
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

export function NotificationBellSlot({ locale }: NotificationBellSlotProps) {
  return (
    <React.Suspense fallback={<NotificationBellFallback />}>
      <NotificationBellSlotInner locale={locale} />
    </React.Suspense>
  );
}
