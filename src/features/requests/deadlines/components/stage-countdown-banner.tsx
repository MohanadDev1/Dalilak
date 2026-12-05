"use client";

import * as React from "react";
import {
  AlertTriangle,
  CalendarClock,
  Clock,
  PauseCircle,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type {
  Locale,
  RequestDeadlineSnapshot,
  TransactionDeadlineStageType,
} from "@/types";
import type { RequestActorRole } from "@/types/request-status";
import {
  computeServerClockOffsetMs,
  computeServerSyncedCountdown,
  formatLocalizedDeadlineTimestamp,
  type ComputedCountdownState,
} from "../deadline-engine";

export interface StageCountdownBannerProps {
  snapshot: RequestDeadlineSnapshot | null | undefined;
  actorRole: RequestActorRole | "admin";
  locale: Locale;
  hasActiveDispute?: boolean;
  compact?: boolean;
  className?: string;
}

const RESYNC_MIN_HIDDEN_MS = 30_000;

function formatDurationParts(
  state: Pick<ComputedCountdownState, "days" | "hours" | "minutes" | "seconds">,
  t: ReturnType<typeof useTranslations<"Requests">>,
): string {
  const segments: string[] = [];
  if (state.days > 0) {
    segments.push(t("deadlines.units.days", { count: state.days }));
  }
  if (state.hours > 0 || state.days > 0) {
    segments.push(t("deadlines.units.hours", { count: state.hours }));
  }
  segments.push(t("deadlines.units.minutes", { count: state.minutes }));
  if (state.days === 0) {
    segments.push(t("deadlines.units.seconds", { count: state.seconds }));
  }
  return segments.join(" · ");
}

function getStageLabelKey(stage: TransactionDeadlineStageType) {
  switch (stage) {
    case "provider_response":
      return "deadlines.stages.provider_response" as const;
    case "customer_payment":
      return "deadlines.stages.customer_payment" as const;
    case "provider_payment_review":
      return "deadlines.stages.provider_payment_review" as const;
    case "service_execution":
      return "deadlines.stages.service_execution" as const;
    case "delivery_review":
      return "deadlines.stages.delivery_review" as const;
    case "revision_delivery":
      return "deadlines.stages.revision_delivery" as const;
  }
}

function getNextActionKey(
  stage: TransactionDeadlineStageType,
  actorRole: RequestActorRole | "admin",
) {
  if (actorRole === "admin") return null;
  switch (stage) {
    case "provider_response":
      return actorRole === "provider"
        ? ("deadlines.nextAction.providerResponseProvider" as const)
        : ("deadlines.nextAction.providerResponseCustomer" as const);
    case "customer_payment":
      return actorRole === "customer"
        ? ("deadlines.nextAction.customerPaymentCustomer" as const)
        : ("deadlines.nextAction.customerPaymentProvider" as const);
    case "provider_payment_review":
      return actorRole === "provider"
        ? ("deadlines.nextAction.paymentReviewProvider" as const)
        : ("deadlines.nextAction.paymentReviewCustomer" as const);
    case "service_execution":
      return actorRole === "provider"
        ? ("deadlines.nextAction.executionProvider" as const)
        : ("deadlines.nextAction.executionCustomer" as const);
    case "delivery_review":
      return actorRole === "customer"
        ? ("deadlines.nextAction.deliveryReviewCustomer" as const)
        : ("deadlines.nextAction.deliveryReviewProvider" as const);
    case "revision_delivery":
      return actorRole === "provider"
        ? ("deadlines.nextAction.revisionProvider" as const)
        : ("deadlines.nextAction.revisionCustomer" as const);
  }
}

export function StageCountdownBanner({
  snapshot,
  actorRole,
  locale,
  hasActiveDispute = false,
  compact = false,
  className,
}: StageCountdownBannerProps) {
  const t = useTranslations("Requests");

  const [clockOffsetMs, setClockOffsetMs] = React.useState<number>(() =>
    snapshot ? computeServerClockOffsetMs(snapshot.serverNowIso) : 0,
  );
  const [clientNowMs, setClientNowMs] = React.useState<number>(() =>
    Date.now(),
  );
  const [isResyncing, setIsResyncing] = React.useState(false);
  const hiddenAtRef = React.useRef<number | null>(null);

  const serverNowIso = snapshot?.serverNowIso ?? null;
  const stageDeadlineAt = snapshot?.stageDeadlineAt ?? null;
  const deadlinePausedAt = snapshot?.deadlinePausedAt ?? null;

  React.useEffect(() => {
    if (!serverNowIso) return;
    setClockOffsetMs(computeServerClockOffsetMs(serverNowIso));
    setClientNowMs(Date.now());
  }, [serverNowIso, stageDeadlineAt, deadlinePausedAt]);

  const shouldTick = Boolean(
    snapshot &&
      snapshot.currentStageType &&
      snapshot.stageDeadlineAt &&
      !snapshot.deadlinePausedAt &&
      !hasActiveDispute,
  );

  React.useEffect(() => {
    if (!shouldTick) return;
    const id = window.setInterval(() => {
      setClientNowMs(Date.now());
    }, 1_000);
    return () => window.clearInterval(id);
  }, [shouldTick]);

  const resyncServerClock = React.useCallback(async () => {
    setIsResyncing(true);
    try {
      const response = await fetch("/api/time", {
        method: "GET",
        cache: "no-store",
      });
      if (!response.ok) return;
      const data = (await response.json()) as { serverNow?: string };
      if (typeof data.serverNow === "string") {
        setClockOffsetMs(computeServerClockOffsetMs(data.serverNow));
        setClientNowMs(Date.now());
      }
    } catch {
      // Offline or transient failure: retain last trusted server offset
    } finally {
      setIsResyncing(false);
    }
  }, []);

  React.useEffect(() => {
    if (!snapshot?.currentStageType) return;

    const handleOnline = () => {
      void resyncServerClock();
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        hiddenAtRef.current = Date.now();
      } else if (document.visibilityState === "visible") {
        const hiddenAt = hiddenAtRef.current;
        hiddenAtRef.current = null;
        if (
          hiddenAt !== null &&
          Date.now() - hiddenAt >= RESYNC_MIN_HIDDEN_MS
        ) {
          void resyncServerClock();
        }
      }
    };

    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [snapshot?.currentStageType, resyncServerClock]);

  if (!snapshot || !snapshot.currentStageType) {
    return null;
  }

  const isPaused = Boolean(snapshot.deadlinePausedAt || hasActiveDispute);
  const countdown = computeServerSyncedCountdown({
    stageDeadlineAt: snapshot.stageDeadlineAt,
    deadlinePausedAt: isPaused
      ? (snapshot.deadlinePausedAt ?? snapshot.serverNowIso)
      : null,
    deadlineRemainingSeconds: snapshot.deadlineRemainingSeconds,
    reminderBeforeHours: snapshot.reminderBeforeHours,
    clockOffsetMs,
    clientNowMs,
  });

  if (!countdown) {
    return null;
  }

  const stageLabel = t(getStageLabelKey(snapshot.currentStageType));
  const nextActionKey = getNextActionKey(snapshot.currentStageType, actorRole);
  const exactDeadlineLabel = snapshot.stageDeadlineAt
    ? formatLocalizedDeadlineTimestamp(snapshot.stageDeadlineAt, locale)
    : null;
  const originalDeadlineLabel =
    snapshot.originalStageDeadlineAt &&
    snapshot.originalStageDeadlineAt !== snapshot.stageDeadlineAt
      ? formatLocalizedDeadlineTimestamp(
          snapshot.originalStageDeadlineAt,
          locale,
        )
      : null;

  const isOverdue = countdown.urgency === "overdue";
  const isWarning = countdown.urgency === "warning";

  const containerStyle = isPaused
    ? "border-info/40 bg-info-subtle/35 text-foreground"
    : isOverdue
      ? "border-destructive/45 bg-destructive-subtle/40 text-foreground"
      : isWarning
        ? "border-warning/45 bg-warning-subtle/40 text-foreground"
        : "border-primary/25 bg-primary/5 text-foreground";

  const statusBadgeVariant = isPaused
    ? "secondary"
    : isOverdue
      ? "destructive"
      : isWarning
        ? "outline"
        : "secondary";

  const StatusIcon = isPaused
    ? PauseCircle
    : isOverdue
      ? ShieldAlert
      : isWarning
        ? AlertTriangle
        : Clock;

  const statusBadgeText = isPaused
    ? t("deadlines.status.paused")
    : isOverdue
      ? t("deadlines.status.overdue")
      : isWarning
        ? t("deadlines.status.approaching")
        : t("deadlines.status.active");

  return (
    <section
      role="status"
      aria-live="polite"
      aria-label={t("deadlines.ariaLabel")}
      data-stage-countdown-banner="true"
      data-countdown-state={countdown.urgency}
      data-stage-type={snapshot.currentStageType}
      className={cn(
        "rounded-xl border px-4 py-3.5 sm:px-5 sm:py-4 transition-colors",
        containerStyle,
        className,
      )}
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <StatusIcon
              className={cn(
                "size-4 shrink-0",
                isPaused
                  ? "text-info"
                  : isOverdue
                    ? "text-destructive"
                    : isWarning
                      ? "text-warning"
                      : "text-primary",
              )}
              aria-hidden="true"
            />
            <span className="text-xs font-bold tracking-tight text-foreground">
              {stageLabel}
            </span>
            <Badge
              variant={statusBadgeVariant}
              className={cn(
                "text-[11px] font-semibold",
                isWarning &&
                  "border-warning/60 bg-warning-subtle text-warning-subtle-foreground",
              )}
            >
              {statusBadgeText}
            </Badge>
            {isResyncing && (
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <RefreshCw className="size-3 animate-spin" aria-hidden="true" />
                {t("deadlines.syncing")}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-baseline gap-2">
            {isPaused ? (
              <p className="text-sm font-semibold text-foreground">
                {t("deadlines.pausedSummary", {
                  duration: formatDurationParts(countdown, t),
                })}
              </p>
            ) : isOverdue ? (
              <p className="text-sm font-bold text-destructive font-numeric">
                {t("deadlines.overdueBy", {
                  duration: formatDurationParts(countdown, t),
                })}
              </p>
            ) : (
              <p className="text-sm font-bold text-foreground font-numeric">
                {t("deadlines.remainingPrefix")}{" "}
                <span className="tabular-nums">
                  {formatDurationParts(countdown, t)}
                </span>
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {exactDeadlineLabel && !isPaused && (
              <span className="inline-flex items-center gap-1.5">
                <CalendarClock className="size-3.5 shrink-0" aria-hidden="true" />
                <span>
                  {t("deadlines.exactDeadlineLabel")}:{" "}
                  <time
                    dateTime={snapshot.stageDeadlineAt ?? undefined}
                    className="font-medium text-foreground font-numeric"
                  >
                    {exactDeadlineLabel}
                  </time>
                </span>
              </span>
            )}
            {originalDeadlineLabel && (
              <span className="text-[11px]">
                {t("deadlines.originalDeadlineLabel")}:{" "}
                <span className="font-numeric">{originalDeadlineLabel}</span>
              </span>
            )}
            {snapshot.deadlineExtensionsUsed > 0 && (
              <span className="text-[11px] font-numeric">
                {t("deadlines.extensionsUsedLabel", {
                  used: snapshot.deadlineExtensionsUsed,
                  max: snapshot.maxExtensionsAllowed,
                })}
              </span>
            )}
          </div>

          {isPaused && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t("deadlines.pausedDisputeNote")}
            </p>
          )}

          {isOverdue && !isPaused && (
            <p className="text-xs leading-relaxed text-muted-foreground">
              {snapshot.currentStageType === "provider_response"
                ? t("deadlines.overduePendingNote")
                : t("deadlines.overdueActiveSafeguardNote")}
            </p>
          )}

          {nextActionKey && !isPaused && !compact && (
            <p className="text-xs font-medium text-foreground/90">
              {t(nextActionKey)}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
