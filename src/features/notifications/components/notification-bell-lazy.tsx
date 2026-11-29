"use client";

import * as React from "react";
import dynamic from "next/dynamic";

import type { Locale } from "@/types";
import { NotificationBell } from "./notification-bell";

const loadNotificationDropdown = () =>
  import("./notification-dropdown").then((mod) => mod.NotificationDropdown);

const LazyNotificationDropdown = dynamic(loadNotificationDropdown, {
  ssr: false,
});

export interface NotificationBellLazyProps {
  initialUnreadCount: number;
  locale: Locale;
  className?: string;
}

/**
 * Lightweight client shell for the header notification bell.
 * Renders the pure-CSS `<NotificationBell>` immediately and code-splits the
 * interactive `<NotificationDropdown>` (and its `motion/react` dependency) so
 * layouts and pages that don't otherwise use Motion never ship it on initial load.
 */
export function NotificationBellLazy({
  initialUnreadCount,
  locale,
  className,
}: NotificationBellLazyProps) {
  const [hasActivated, setHasActivated] = React.useState(false);

  const prefetchDropdown = React.useCallback(() => {
    void loadNotificationDropdown();
  }, []);

  if (hasActivated) {
    return (
      <LazyNotificationDropdown
        initialUnreadCount={initialUnreadCount}
        deferInitialFetch
        initialOpen
        locale={locale}
        className={className}
      />
    );
  }

  return (
    <div
      className={className}
      onPointerEnter={prefetchDropdown}
      onFocus={prefetchDropdown}
    >
      <NotificationBell
        unreadCount={initialUnreadCount}
        isOpen={false}
        onClick={() => setHasActivated(true)}
      />
    </div>
  );
}
