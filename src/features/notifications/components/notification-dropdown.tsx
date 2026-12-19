"use client";

import * as React from "react";
import { RotateCcw, WifiOff } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  getLaravelReverbPublicConfig,
  type LaravelReverbPublicConfig,
} from "@/lib/env";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import { useRouter } from "@/lib/i18n/navigation";
import { getLaravelEchoClient } from "@/lib/laravel/echo-client";
import {
  MOTION_DURATION,
  MOTION_EASING,
  REDUCED_MOTION_TRANSITION,
} from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { NotificationItem } from "@/types/notification";
import {
  getUserNotificationsAction,
  markAllNotificationsAsReadAction,
  markNotificationAsReadAction,
} from "../actions/notification-actions";
import { NotificationBell } from "./notification-bell";
import { NotificationList } from "./notification-list";

export interface NotificationDropdownProps {
  initialNotifications?: NotificationItem[];
  initialUnreadCount?: number;
  realtimeUserId?: string | null;
  reverbConfig?: LaravelReverbPublicConfig | null;
  /** When true, skips the automatic mount-time Server Action POST and loads list items strictly on click. */
  deferInitialFetch?: boolean;
  /** When true, mounts in the open state and immediately loads notifications. */
  initialOpen?: boolean;
  locale?: Locale;
  className?: string;
}

export function NotificationDropdown({
  initialNotifications,
  initialUnreadCount = 0,
  realtimeUserId = null,
  reverbConfig = null,
  deferInitialFetch = false,
  initialOpen = false,
  locale = "ar",
  className,
}: NotificationDropdownProps) {
  const tNotifications = useTranslations("Notifications");
  const tErrors = useTranslations("Errors");
  const router = useRouter();
  const containerRef = React.useRef<HTMLDivElement>(null);
  const prefersReducedMotion = Boolean(useReducedMotion());

  const [isOpen, setIsOpen] = React.useState(initialOpen);
  const [notifications, setNotifications] = React.useState<NotificationItem[]>(
    () => initialNotifications ?? [],
  );
  const [unreadCount, setUnreadCount] = React.useState<number>(
    () =>
      initialNotifications
        ? initialNotifications.filter((n) => !n.is_read).length
        : initialUnreadCount,
  );
  const [isLoading, setIsLoading] = React.useState(
    () => initialOpen && !initialNotifications,
  );
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [isMarkingAll, setIsMarkingAll] = React.useState(false);
  const [panelLayout, setPanelLayout] = React.useState<{
    width: number;
    left: number;
  } | null>(null);

  // Clamp dropdown horizontally within the viewport across 320px–1440px in both RTL and LTR
  React.useLayoutEffect(() => {
    if (!isOpen) {
      setPanelLayout(null);
      return;
    }

    const updatePanelPosition = () => {
      const container = containerRef.current;
      if (!container) return;

      const viewportWidth = document.documentElement.clientWidth;
      const edgeMargin = 12;
      const maxPreferredWidth = viewportWidth >= 640 ? 384 : 360;
      const width = Math.max(
        240,
        Math.min(maxPreferredWidth, viewportWidth - edgeMargin * 2),
      );
      const rect = container.getBoundingClientRect();
      const isRtl = getComputedStyle(container).direction === "rtl";

      // Default alignment: anchor to trigger's end edge (left in RTL, right in LTR)
      const desiredLeft = isRtl ? rect.left : rect.right - width;
      const clampedLeft = Math.max(
        edgeMargin,
        Math.min(desiredLeft, viewportWidth - edgeMargin - width),
      );

      setPanelLayout({
        width,
        left: Math.round(clampedLeft - rect.left),
      });
    };

    updatePanelPosition();
    window.addEventListener("resize", updatePanelPosition);
    return () => {
      window.removeEventListener("resize", updatePanelPosition);
    };
  }, [isOpen]);

  const refreshNotifications = React.useCallback(
    async (showLoader = false) => {
      if (showLoader) {
        setIsLoading(true);
      }
      setLoadError(null);
      try {
        const result = await getUserNotificationsAction(25, locale);
        if (result.success) {
          setNotifications(result.data.notifications);
          setUnreadCount(result.data.unreadCount);
        } else {
          setLoadError(
            resolveUserFacingErrorMessage(result.error, locale, {
              domainMessage: result.error.message,
              fallback: tErrors("sections.notifications"),
            }),
          );
        }
      } catch (err) {
        logFrontendError(err, {
          boundaryLevel: "async",
          component: "NotificationDropdown.refresh",
        });
        setLoadError(
          resolveUserFacingErrorMessage(err, locale, {
            fallback: tErrors("sections.notifications"),
          }),
        );
      } finally {
        if (showLoader) {
          setIsLoading(false);
        }
      }
    },
    [locale, tErrors],
  );

  // Load initial notifications only when opened on mount or when not deferred
  React.useEffect(() => {
    if (!initialNotifications && (initialOpen || !deferInitialFetch)) {
      void refreshNotifications(initialOpen);
    }
  }, [initialNotifications, initialOpen, deferInitialFetch, refreshNotifications]);

  // Live Reverb notification stream when enabled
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
      (payload: {
        unreadCount?: number;
        notification?: NotificationItem | null;
      }) => {
        if (typeof payload?.unreadCount === "number") {
          setUnreadCount(Math.max(0, payload.unreadCount));
        }
        if (payload?.notification && typeof payload.notification.id === "string") {
          const incoming = payload.notification;
          setNotifications((prev) => {
            if (prev.some((n) => n.id === incoming.id)) {
              return prev;
            }
            return [incoming, ...prev].slice(0, 25);
          });
        }
      },
    );

    return () => {
      echo.leave(channelName);
    };
  }, [realtimeUserId, reverbConfig]);

  // Close dropdown on outside click or Escape key
  React.useEffect(() => {
    if (!isOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const handleToggle = () => {
    const nextOpen = !isOpen;
    setIsOpen(nextOpen);
    if (nextOpen) {
      void refreshNotifications(notifications.length === 0);
    }
  };

  const handleMarkAsRead = async (notificationId: string) => {
    // Optimistically update local state
    setNotifications((prev) =>
      prev.map((item) =>
        item.id === notificationId ? { ...item, is_read: true } : item,
      ),
    );
    setUnreadCount((prev) => Math.max(0, prev - 1));

    try {
      const res = await markNotificationAsReadAction(notificationId, locale);
      if (!res.success) {
        void refreshNotifications(false);
      }
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "NotificationDropdown.markAsRead",
      });
    }
  };

  const handleMarkAllAsRead = async () => {
    if (isMarkingAll || unreadCount === 0) return;
    setIsMarkingAll(true);

    // Optimistic update
    setNotifications((prev) =>
      prev.map((item) => ({ ...item, is_read: true })),
    );
    setUnreadCount(0);

    try {
      const res = await markAllNotificationsAsReadAction(locale);
      if (!res.success) {
        await refreshNotifications(false);
      }
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "NotificationDropdown.markAllAsRead",
      });
      setLoadError(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setIsMarkingAll(false);
    }
  };

  const handleNavigate = (
    href: string,
    notificationId: string,
    isRead: boolean,
  ) => {
    setIsOpen(false);
    if (!isRead) {
      void handleMarkAsRead(notificationId);
    }
    router.push(href);
  };

  return (
    <div ref={containerRef} className={cn("relative inline-block", className)}>
      <NotificationBell
        unreadCount={unreadCount}
        isOpen={isOpen}
        onClick={handleToggle}
      />

      <AnimatePresence>
        {isOpen && (
          <motion.div
            key="notification-panel"
            role="dialog"
            aria-modal="false"
            aria-label={tNotifications("title")}
            initial={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 0, scale: 0.96, y: -6 }
            }
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, scale: 0.96, y: -6 }
            }
            transition={
              prefersReducedMotion
                ? REDUCED_MOTION_TRANSITION
                : {
                    duration: MOTION_DURATION.fast,
                    ease: MOTION_EASING.standard,
                  }
            }
            style={
              panelLayout
                ? {
                    width: `${panelLayout.width}px`,
                    insetInlineStart: "auto",
                    insetInlineEnd: "auto",
                    left: `${panelLayout.left}px`,
                    right: "auto",
                  }
                : undefined
            }
            className="absolute end-0 z-50 mt-2 w-80 max-w-[calc(100vw-1.5rem)] sm:w-96 origin-top ltr:origin-top-right rtl:origin-top-left overflow-hidden rounded-2xl border border-brand/25 bg-card/96 shadow-xl backdrop-blur-xl"
          >
            <div
              aria-hidden="true"
              className="h-px w-full bg-gradient-to-r from-transparent via-brand/55 to-transparent"
            />
            {loadError && notifications.length === 0 ? (
              <div
                role="alert"
                className="flex flex-col items-center gap-3 px-5 py-7 text-center"
              >
                <span className="inline-flex size-10 items-center justify-center rounded-xl border border-brand/25 bg-brand-subtle/75 text-brand-text">
                  <WifiOff className="size-4.5" aria-hidden="true" />
                </span>
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-foreground">
                    {tErrors("sections.notifications")}
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {loadError}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  isLoading={isLoading}
                  disabled={isLoading}
                  onClick={() => void refreshNotifications(true)}
                  className="min-h-8 text-xs"
                >
                  {!isLoading && (
                    <RotateCcw className="size-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {isLoading
                      ? tErrors("retryingButton")
                      : tErrors("retryButton")}
                  </span>
                </Button>
              </div>
            ) : (
              <NotificationList
                notifications={notifications}
                unreadCount={unreadCount}
                locale={locale}
                isLoading={isLoading}
                isMarkingAll={isMarkingAll}
                onMarkAsRead={handleMarkAsRead}
                onMarkAllAsRead={handleMarkAllAsRead}
                onNavigate={handleNavigate}
              />
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
