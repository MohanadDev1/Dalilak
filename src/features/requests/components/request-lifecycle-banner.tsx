"use client";

import * as React from "react";
import {
  ArrowDown,
  Ban,
  Check,
  CheckCircle2,
  Clock,
  Info,
  PackageCheck,
  PlayCircle,
  ThumbsUp,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import {
  getAllowedStatusTransitions,
  normalizeRequestStatus,
  type RequestActorRole,
  type RequestStatus,
} from "@/types/request-status";

export interface RequestLifecycleBannerProps {
  status: RequestStatus;
  role: RequestActorRole;
  isAutoCancelled?: boolean;
  autoCancellationDays?: number | null;
  actionsSectionId?: string;
  className?: string;
}

const ACTIVE_LIFECYCLE_STEPS: readonly {
  status: RequestStatus;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { status: "pending", icon: Clock },
  { status: "accepted", icon: ThumbsUp },
  { status: "in_progress", icon: PlayCircle },
  { status: "delivered", icon: PackageCheck },
  { status: "completed", icon: CheckCircle2 },
] as const;

const ACTIVE_STEP_INDEX: Partial<Record<RequestStatus, number>> = {
  pending: 0,
  accepted: 1,
  in_progress: 2,
  delivered: 3,
  revision_requested: 3,
  completed: 4,
};

/**
 * Displays a scannable lifecycle progress strip using ONLY the existing
 * request statuses (`pending` -> `accepted` -> `in_progress` -> `completed`,
 * or closed state for `rejected` / `cancelled`) alongside a role-specific
 * plain-language explanation of what to expect or do next.
 */
export function RequestLifecycleBanner({
  status: rawStatus,
  role,
  isAutoCancelled = false,
  autoCancellationDays = null,
  actionsSectionId = "request-actions-panel",
  className,
}: RequestLifecycleBannerProps) {
  const tReq = useTranslations("Requests");
  const status = normalizeRequestStatus(rawStatus);
  const isClosed = status === "rejected" || status === "cancelled";
  const currentStepIdx = ACTIVE_STEP_INDEX[status] ?? 0;
  const hasAvailableActions =
    getAllowedStatusTransitions(status, role).length > 0;

  const stepLabels: Record<RequestStatus, string> = {
    pending: tReq("statusPending"),
    accepted: tReq("statusAccepted"),
    in_progress: tReq("statusInProgress"),
    delivered:
      role === "provider"
        ? tReq("statusDeliveredProvider")
        : tReq("statusDeliveredCustomer"),
    revision_requested: tReq("statusRevisionRequested"),
    completed: tReq("statusCompleted"),
    rejected: tReq("statusRejected"),
    cancelled: tReq("statusCancelled"),
  };

  const nextStepGuidance = (() => {
    if (status === "rejected") return tReq("journey.closedBannerRejected");
    if (status === "cancelled") {
      if (isAutoCancelled) {
        return autoCancellationDays
          ? tReq("journey.closedBannerAutoCancelledDays", {
              days: autoCancellationDays,
            })
          : tReq("journey.closedBannerAutoCancelled");
      }
      return tReq("journey.closedBannerCancelled");
    }

    if (role === "customer") {
      if (status === "pending") return tReq("journey.nextStepCustomerPending");
      if (status === "accepted") return tReq("journey.nextStepCustomerAccepted");
      if (status === "in_progress") {
        return tReq("journey.nextStepCustomerInProgress");
      }
      if (status === "delivered") {
        return tReq("journey.nextStepCustomerDelivered");
      }
      if (status === "revision_requested") {
        return tReq("journey.nextStepCustomerRevisionRequested");
      }
      return tReq("journey.nextStepCustomerCompleted");
    }

    if (status === "pending") return tReq("journey.nextStepProviderPending");
    if (status === "accepted") return tReq("journey.nextStepProviderAccepted");
    if (status === "in_progress") {
      return tReq("journey.nextStepProviderInProgress");
    }
    if (status === "delivered") {
      return tReq("journey.nextStepProviderDelivered");
    }
    if (status === "revision_requested") {
      return tReq("journey.nextStepProviderRevisionRequested");
    }
    return tReq("journey.nextStepProviderCompleted");
  })();

  const handleJumpToActions = () => {
    const el = document.getElementById(actionsSectionId);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <Card
      data-request-lifecycle-banner="true"
      data-request-status={status}
      className={cn(
        "border shadow-2xs",
        status === "rejected"
          ? "border-destructive/35 bg-destructive-subtle/45"
          : status === "cancelled"
            ? "border-border bg-muted/45"
            : status === "completed"
              ? "border-success/40 bg-success-subtle/35"
              : "border-brand/25 bg-emerald-card-gradient",
        className,
      )}
    >
      <CardContent className="p-4 sm:p-5 space-y-4">
        {!isClosed ? (
          <nav aria-label={tReq("journey.lifecycleAriaLabel")}>
            <ol className="grid grid-cols-5 gap-1 sm:gap-2">
              {ACTIVE_LIFECYCLE_STEPS.map((step, index) => {
                const isDone =
                  index < currentStepIdx || status === "completed";
                const isCurrent =
                  index === currentStepIdx && status !== "completed";
                const StepIcon = isDone ? Check : step.icon;

                return (
                  <li
                    key={step.status}
                    aria-current={isCurrent ? "step" : undefined}
                    className="relative flex flex-col items-center text-center gap-1.5"
                  >
                    {/* Connector bar between steps */}
                    {index > 0 && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          "pointer-events-none absolute top-3.5 -start-1/2 w-full h-0.5 -translate-y-1/2",
                          index <= currentStepIdx
                            ? "bg-primary/65"
                            : "bg-border",
                        )}
                      />
                    )}

                    <span
                      className={cn(
                        "relative z-10 flex size-7 items-center justify-center rounded-full border text-xs font-bold transition-colors",
                        isDone
                          ? "border-success bg-success text-success-foreground"
                          : isCurrent
                            ? "border-primary bg-primary text-primary-foreground ring-4 ring-primary/15"
                            : "border-border bg-card text-muted-foreground",
                      )}
                    >
                      <StepIcon className="size-3.5" aria-hidden="true" />
                    </span>

                    <span
                      className={cn(
                        "text-[11px] sm:text-xs leading-tight",
                        isCurrent || isDone
                          ? "font-semibold text-foreground"
                          : "font-medium text-muted-foreground",
                      )}
                    >
                      {stepLabels[step.status]}
                    </span>
                  </li>
                );
              })}
            </ol>
          </nav>
        ) : (
          <div className="flex items-center gap-2.5">
            <div
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-full",
                status === "rejected"
                  ? "bg-destructive/15 text-destructive"
                  : "bg-muted text-muted-foreground",
              )}
            >
              {status === "rejected" ? (
                <XCircle className="size-4" aria-hidden="true" />
              ) : (
                <Ban className="size-4" aria-hidden="true" />
              )}
            </div>
            <span className="text-sm font-bold text-foreground">
              {stepLabels[status]}
            </span>
          </div>
        )}

        {/* Role-tailored Next-Step Guidance Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-border/70 bg-card/85 px-3.5 py-2.5 text-xs">
          <div className="flex items-start gap-2 min-w-0">
            <Info
              className="mt-0.5 size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <p className="leading-relaxed text-foreground/90">
              {nextStepGuidance}
            </p>
          </div>

          {hasAvailableActions && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleJumpToActions}
              className="lg:hidden h-8 shrink-0 gap-1.5 text-xs border-primary/35 text-primary hover:bg-primary/5"
            >
              <span>{tReq("journey.jumpToActionsButton")}</span>
              <ArrowDown className="size-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
