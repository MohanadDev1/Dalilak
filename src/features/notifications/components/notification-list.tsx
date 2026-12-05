"use client";

import * as React from "react";
import { BellOff, CheckCheck, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { StateTransition } from "@/components/shared/motion-primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Heading, Text } from "@/components/ui/typography";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { NotificationItem as NotificationItemData } from "@/types/notification";
import { NotificationItem } from "./notification-item";

export interface NotificationListProps {
  notifications: NotificationItemData[];
  unreadCount: number;
  locale?: Locale;
  isLoading?: boolean;
  isMarkingAll?: boolean;
  onMarkAsRead?: (notificationId: string) => void;
  onMarkAllAsRead?: () => void;
  onNavigate?: (
    href: string,
    notificationId: string,
    isRead: boolean,
  ) => void;
  className?: string;
}

export function NotificationList({
  notifications,
  unreadCount,
  locale = "ar",
  isLoading = false,
  isMarkingAll = false,
  onMarkAsRead,
  onMarkAllAsRead,
  onNavigate,
  className,
}: NotificationListProps) {
  const tNotif = useTranslations("Notifications");
  const bodyStateKey = isLoading
    ? "loading"
    : notifications.length === 0
      ? "empty"
      : "list";

  return (
    <div className={cn("flex flex-col", className)}>
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/80 bg-surface/65 px-3.5 py-2.5 sm:px-4 sm:py-3">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5 sm:gap-2">
          <Heading
            variant="subsection"
            as="h3"
            className="text-sm font-semibold text-foreground"
          >
            {tNotif("title")}
          </Heading>
          {unreadCount > 0 && (
            <Badge
              variant="outline"
              className="font-numeric shrink-0 whitespace-nowrap border-brand/30 bg-brand-subtle px-2 py-0.5 text-[11px] font-semibold text-brand-text"
            >
              {tNotif("unreadBadge", { count: unreadCount })}
            </Badge>
          )}
        </div>

        {unreadCount > 0 && onMarkAllAsRead && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isMarkingAll}
            onClick={onMarkAllAsRead}
            className="h-7 shrink-0 gap-1.5 px-2 text-xs text-brand-text hover:bg-brand-subtle/70 hover:text-brand-text sm:px-2.5"
          >
            {isMarkingAll ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <CheckCheck className="size-3.5" />
            )}
            <span>
              {isMarkingAll ? tNotif("markingAll") : tNotif("markAllAsRead")}
            </span>
          </Button>
        )}
      </div>

      {/* Body */}
      <StateTransition stateKey={bodyStateKey}>
        {isLoading ? (
          <div className="divide-y divide-border/50 p-3.5 space-y-3" aria-busy="true">
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="flex items-start gap-3 pt-3 first:pt-0"
              >
                <Skeleton className="size-9 shrink-0 rounded-full" />
                <div className="flex-1 space-y-2">
                  <Skeleton className="h-3.5 w-3/4 rounded-md" />
                  <Skeleton className="h-3 w-full rounded-md" />
                  <Skeleton className="h-2.5 w-1/3 rounded-md" />
                </div>
              </div>
            ))}
          </div>
        ) : notifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center space-y-2 px-6 py-10 text-center">
            <div className="flex size-11 items-center justify-center rounded-full border border-border/80 bg-surface text-muted-foreground">
              <BellOff className="size-5" aria-hidden="true" />
            </div>
            <p className="text-xs font-semibold text-foreground">
              {tNotif("emptyTitle")}
            </p>
            <Text variant="muted" className="max-w-xs text-[11px] leading-relaxed">
              {tNotif("emptyDescription")}
            </Text>
          </div>
        ) : (
          <div
            data-lenis-prevent=""
            className="max-h-[380px] overflow-y-auto divide-y divide-border/50"
          >
            {notifications.map((item) => (
              <NotificationItem
                key={item.id}
                notification={item}
                locale={locale}
                onMarkAsRead={onMarkAsRead}
                onNavigate={onNavigate}
              />
            ))}
          </div>
        )}
      </StateTransition>
    </div>
  );
}
