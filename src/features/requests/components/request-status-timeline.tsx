"use client";

import * as React from "react";
import { Bot, History, User } from "lucide-react";
import { useTranslations } from "next-intl";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import {
  normalizeRequestStatus,
  type RequestStatus,
  type RequestStatusHistoryItem,
} from "@/types/request-status";
import { RequestStatusBadge } from "./request-status-badge";

export interface RequestStatusTimelineProps {
  history?: RequestStatusHistoryItem[];
  currentStatus: RequestStatus;
  createdAt: string;
  locale?: Locale;
}

function formatHistoryDateTime(isoDate: string, locale: Locale): string {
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

export function RequestStatusTimeline({
  history = [],
  currentStatus,
  createdAt,
  locale = "ar",
}: RequestStatusTimelineProps) {
  const tReq = useTranslations("Requests");

  const statusLabels: Record<RequestStatus, string> = {
    pending: tReq("statusPending"),
    accepted: tReq("statusAccepted"),
    rejected: tReq("statusRejected"),
    in_progress: tReq("statusInProgress"),
    delivered: tReq("statusDelivered"),
    revision_requested: tReq("statusRevisionRequested"),
    completed: tReq("statusCompleted"),
    cancelled: tReq("statusCancelled"),
  };

  // Ensure at least the initial creation event is displayed even if history rows were not backfilled
  const timelineItems: RequestStatusHistoryItem[] = React.useMemo(() => {
    if (history.length > 0) {
      return history;
    }
    return [
      {
        id: "initial-submission",
        request_id: "",
        previous_status: null,
        new_status: "pending",
        changed_by: "",
        created_at: createdAt,
        actor: {
          id: "",
          full_name: null,
          role: "customer",
        },
      },
    ];
  }, [history, createdAt]);

  return (
    <Card className="min-w-0 border border-border/80 bg-surface shadow-2xs">
      <CardHeader className="px-4 pt-4 pb-2.5 sm:px-6 sm:pt-6 sm:pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-primary">
            <History className="size-4 shrink-0" aria-hidden="true" />
            <CardTitle className="text-sm font-semibold">
              {tReq("timelineTitle")}
            </CardTitle>
          </div>
          <RequestStatusBadge status={currentStatus} size="sm" />
        </div>
      </CardHeader>

      <CardContent className="px-4 pb-4 pt-2 sm:px-6 sm:pb-6">
        <ol className="relative ms-2.5 sm:ms-3 border-s border-border/80 space-y-4 sm:space-y-5">
          {timelineItems.map((item, idx) => {
            const isLatest = idx === timelineItems.length - 1;
            const prevNorm = item.previous_status
              ? normalizeRequestStatus(item.previous_status)
              : null;
            const nextNorm = normalizeRequestStatus(item.new_status);

            const isSystemActor =
              item.actor_type === "system" ||
              item.actor?.role === "system" ||
              item.changed_by === null;

            const roleLabel = isSystemActor
              ? tReq("actorSystem")
              : item.actor_type === "admin" || item.actor?.role === "admin"
                ? tReq("actorAdmin")
                : item.actor_type === "provider" ||
                    item.actor?.role === "provider"
                  ? tReq("actorProvider")
                  : tReq("actorCustomer");

            const actorDisplay = isSystemActor
              ? roleLabel
              : item.actor?.full_name
                ? `${item.actor.full_name} (${roleLabel})`
                : roleLabel;

            const rawMetaDays = item.metadata?.expiration_days;
            const autoCancelDays =
              typeof rawMetaDays === "number" &&
              Number.isInteger(rawMetaDays) &&
              rawMetaDays > 0
                ? rawMetaDays
                : null;

            const reasonNote =
              item.reason_code === "auto_cancelled_unaccepted"
                ? autoCancelDays
                  ? tReq("timelineAutoCancelledReasonDays", {
                      days: autoCancelDays,
                    })
                  : tReq("timelineAutoCancelledReason")
                : item.reason;

            return (
              <li key={item.id} className="ms-4">
                <span
                  className={cn(
                    "absolute -start-1.5 mt-1.5 size-3 rounded-full border-2",
                    isLatest
                      ? "border-primary bg-primary ring-4 ring-primary/15"
                      : "border-muted-foreground/40 bg-background",
                  )}
                  aria-hidden="true"
                />

                <div className="min-w-0 flex flex-col gap-1">
                  <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2">
                    <span className="text-xs font-semibold text-foreground break-words">
                      {prevNorm === null
                        ? tReq("timelineInitialSubmitted")
                        : tReq("timelineTransition", {
                            from: statusLabels[prevNorm],
                            to: statusLabels[nextNorm],
                          })}
                    </span>
                    <RequestStatusBadge status={nextNorm} size="sm" />
                  </div>

                  {reasonNote && (
                    <p className="rounded-md border border-border/70 bg-muted/45 px-2.5 py-1.5 text-[11px] leading-relaxed text-foreground/90 break-words">
                      {reasonNote}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-muted-foreground">
                    <span className="inline-flex min-w-0 items-center gap-1">
                      {isSystemActor ? (
                        <Bot className="size-3 shrink-0 text-primary" aria-hidden="true" />
                      ) : (
                        <User className="size-3 shrink-0" aria-hidden="true" />
                      )}
                      <span className="break-words">
                        {tReq("timelineChangedBy", { actor: actorDisplay })}
                      </span>
                    </span>
                    <span aria-hidden="true">•</span>
                    <time dateTime={item.created_at}>
                      {formatHistoryDateTime(item.created_at, locale)}
                    </time>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </CardContent>
    </Card>
  );
}
