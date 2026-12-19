"use client";

import * as React from "react";
import dynamic from "next/dynamic";

import { ComponentErrorBoundary } from "@/components/shared/component-error-boundary";
import {
  getLaravelReverbPublicConfig,
  type LaravelReverbPublicConfig,
} from "@/lib/env";
import { logFrontendError } from "@/lib/errors";
import { getLaravelEchoClient } from "@/lib/laravel/echo-client";
import type { Locale } from "@/types";
import type { NotificationItem } from "@/types/notification";
import { NotificationBell } from "./notification-bell";

const loadNotificationDropdown = () =>
  import("./notification-dropdown").then((mod) => mod.NotificationDropdown);

const LazyNotificationDropdown = dynamic(loadNotificationDropdown, {
  ssr: false,
});

export interface NotificationBellLazyProps {
  initialNotifications?: NotificationItem[];
  initialUnreadCount: number;
  realtimeUserId?: string | null;
  reverbConfig?: LaravelReverbPublicConfig | null;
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
  initialNotifications,
  initialUnreadCount,
  realtimeUserId = null,
  reverbConfig = null,
  locale,
  className,
}: NotificationBellLazyProps) {
  const [hasActivated, setHasActivated] = React.useState(false);
  const [liveUnreadCount, setLiveUnreadCount] = React.useState(initialUnreadCount);

  React.useEffect(() => {
    setLiveUnreadCount(initialUnreadCount);
  }, [initialUnreadCount]);

  // Subscribe to recipient-scoped Reverb notification updates when enabled
  React.useEffect(() => {
    const activeReverbConfig = reverbConfig ?? getLaravelReverbPublicConfig();
    if (!realtimeUserId || !activeReverbConfig) {
      return;
    }
    const echo = getLaravelEchoClient(activeReverbConfig);
    if (!echo) return;

    const channelName = `user-notifications.${realtimeUserId}`;
    const channel = echo.private(channelName);
    channel.listen(
      ".UserNotificationCreated",
      (payload: { unreadCount?: number }) => {
        if (typeof payload?.unreadCount === "number") {
          setLiveUnreadCount(Math.max(0, payload.unreadCount));
        }
      },
    );

    return () => {
      echo.leave(channelName);
    };
  }, [realtimeUserId, reverbConfig]);

  const prefetchDropdown = React.useCallback(() => {
    void loadNotificationDropdown().catch((err) => {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "NotificationBellLazy.prefetch",
      });
    });
  }, []);

  if (hasActivated) {
    return (
      <ComponentErrorBoundary
        componentName="NotificationDropdown"
        variant="inline"
      >
        <LazyNotificationDropdown
          initialNotifications={initialNotifications}
          initialUnreadCount={liveUnreadCount}
          realtimeUserId={realtimeUserId}
          reverbConfig={reverbConfig}
          deferInitialFetch
          initialOpen
          locale={locale}
          className={className}
        />
      </ComponentErrorBoundary>
    );
  }

  return (
    <div
      className={className}
      onPointerEnter={prefetchDropdown}
      onFocus={prefetchDropdown}
    >
      <NotificationBell
        unreadCount={liveUnreadCount}
        isOpen={false}
        onClick={() => setHasActivated(true)}
      />
    </div>
  );
}
