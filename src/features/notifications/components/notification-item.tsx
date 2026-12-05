"use client";

import * as React from "react";
import {
  Ban,
  Bell,
  Check,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileCheck2,
  Inbox,
  MessageSquare,
  PackageCheck,
  PlayCircle,
  Receipt,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Star,
  ThumbsUp,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import {
  resolveNotificationHref,
  type NotificationItem as NotificationItemData,
} from "@/types/notification";

export interface NotificationItemProps {
  notification: NotificationItemData;
  locale?: Locale;
  onMarkAsRead?: (notificationId: string) => void;
  onNavigate?: (
    href: string,
    notificationId: string,
    isRead: boolean,
  ) => void;
}

function getNotificationVisualConfig(type: string) {
  switch (type) {
    case "request_received":
      return {
        icon: Inbox,
        iconBg: "bg-primary/10 text-primary",
      };
    case "request_accepted":
      return {
        icon: ThumbsUp,
        iconBg: "bg-info-subtle text-info-subtle-foreground",
      };
    case "request_in_progress":
      return {
        icon: PlayCircle,
        iconBg: "bg-primary-subtle text-primary text-primary",
      };
    case "request_delivered":
      return {
        icon: PackageCheck,
        iconBg: "bg-brand-subtle text-brand-text",
      };
    case "delivery_revision_requested":
      return {
        icon: RotateCcw,
        iconBg: "bg-warning-subtle text-warning-subtle-foreground",
      };
    case "delivery_confirmed":
    case "request_completed":
      return {
        icon: CheckCircle2,
        iconBg: "bg-success-subtle text-success-subtle-foreground",
      };
    case "agreement_approved":
      return {
        icon: FileCheck2,
        iconBg: "bg-success-subtle text-success-subtle-foreground",
      };
    case "request_rejected":
      return {
        icon: XCircle,
        iconBg: "bg-destructive-subtle text-destructive-subtle-foreground",
      };
    case "request_cancelled":
      return {
        icon: Ban,
        iconBg: "bg-muted text-muted-foreground",
      };
    case "request_auto_cancelled":
      return {
        icon: Clock,
        iconBg: "bg-warning-subtle text-warning-subtle-foreground",
      };
    case "payment_receipt_uploaded":
    case "payment_terms_updated":
      return {
        icon: Receipt,
        iconBg: "bg-warning-subtle text-warning-subtle-foreground",
      };
    case "payment_confirmed":
      return {
        icon: FileCheck2,
        iconBg: "bg-success-subtle text-success-subtle-foreground",
      };
    case "payment_rejected":
      return {
        icon: XCircle,
        iconBg: "bg-destructive-subtle text-destructive-subtle-foreground",
      };
    case "order_message_for_customer":
    case "order_message_for_provider":
      return {
        icon: MessageSquare,
        iconBg: "bg-primary/10 text-primary",
      };
    case "dispute_opened_for_customer":
    case "dispute_opened_for_provider":
    case "dispute_queue_alert_for_admin":
    case "trust_violation_finalized":
    case "trust_restriction_started":
      return {
        icon: ShieldAlert,
        iconBg: "bg-destructive-subtle text-destructive-subtle-foreground",
      };
    case "dispute_resolved_for_customer":
    case "dispute_resolved_for_provider":
    case "dispute_response_for_customer":
    case "dispute_response_for_provider":
    case "dispute_appeal_for_customer":
    case "dispute_appeal_for_provider":
    case "safety_report_updated":
    case "trust_restriction_expired":
    case "trust_appeal_resolved":
      return {
        icon: ShieldCheck,
        iconBg: "bg-info-subtle text-info-subtle-foreground",
      };
    case "deadline_reminder_for_customer":
    case "deadline_reminder_for_provider":
      return {
        icon: Clock,
        iconBg: "bg-warning-subtle text-warning-subtle-foreground",
      };
    case "deadline_overdue_for_customer":
    case "deadline_overdue_for_provider":
      return {
        icon: ShieldAlert,
        iconBg: "bg-destructive-subtle text-destructive-subtle-foreground",
      };
    case "deadline_extension_for_customer":
    case "deadline_extension_for_provider":
      return {
        icon: Clock,
        iconBg: "bg-info-subtle text-info-subtle-foreground",
      };
    case "review_received":
      return {
        icon: Star,
        iconBg: "bg-brand/15 text-brand",
      };
    case "verification_updated":
      return {
        icon: ShieldCheck,
        iconBg: "bg-success-subtle text-success-subtle-foreground",
      };
    default:
      return {
        icon: Bell,
        iconBg: "bg-primary/10 text-primary",
      };
  }
}

function formatNotificationTime(isoDate: string, locale: Locale): string {
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) {
      return isoDate;
    }
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return isoDate;
  }
}

export function NotificationItem({
  notification,
  locale = "ar",
  onMarkAsRead,
  onNavigate,
}: NotificationItemProps) {
  const tNotif = useTranslations("Notifications");
  const { icon: Icon, iconBg } = getNotificationVisualConfig(notification.type);
  const targetHref = resolveNotificationHref(notification);

  const handleRowClick = () => {
    if (targetHref && onNavigate) {
      onNavigate(targetHref, notification.id, notification.is_read);
    } else if (!notification.is_read && onMarkAsRead) {
      onMarkAsRead(notification.id);
    }
  };

  return (
    <div
      className={cn(
        "group relative flex items-start gap-3 p-3.5 transition-colors border-b border-border/60 last:border-b-0",
        !notification.is_read
          ? "bg-primary/[0.04] hover:bg-primary/[0.08]"
          : "bg-transparent hover:bg-muted/40",
        targetHref && "cursor-pointer",
      )}
      onClick={handleRowClick}
      role={targetHref ? "button" : undefined}
      tabIndex={targetHref ? 0 : undefined}
      onKeyDown={(e) => {
        if (targetHref && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          handleRowClick();
        }
      }}
    >
      {/* Event Icon */}
      <div
        className={cn(
          "mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full",
          iconBg,
        )}
      >
        <Icon className="size-4" aria-hidden="true" />
      </div>

      {/* Content */}
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-start justify-between gap-2">
          <p
            className={cn(
              "min-w-0 break-words text-xs leading-snug",
              !notification.is_read
                ? "font-semibold text-foreground"
                : "font-medium text-foreground/90",
            )}
          >
            {notification.title}
          </p>

          {!notification.is_read && (
            <span
              className="mt-1 size-2 shrink-0 rounded-full bg-primary"
              aria-label={tNotif("unreadStatus")}
            />
          )}
        </div>

        <p className="break-words text-xs text-muted-foreground leading-relaxed line-clamp-2">
          {notification.message}
        </p>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <time
            dateTime={notification.created_at}
            className="text-[11px] text-muted-foreground/80"
          >
            {formatNotificationTime(notification.created_at, locale)}
          </time>

          <div
            className="flex flex-wrap items-center gap-1.5"
            onClick={(e) => e.stopPropagation()}
          >
            {targetHref && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px] gap-1 text-primary hover:text-primary"
                onClick={() =>
                  onNavigate?.(targetHref, notification.id, notification.is_read)
                }
              >
                <span>{tNotif("viewRequest")}</span>
                <ExternalLink className="size-3" />
              </Button>
            )}

            {!notification.is_read && onMarkAsRead && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 px-2 text-[11px] gap-1 text-muted-foreground hover:text-foreground"
                onClick={() => onMarkAsRead(notification.id)}
              >
                <Check className="size-3" />
                <span>{tNotif("markAsRead")}</span>
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
