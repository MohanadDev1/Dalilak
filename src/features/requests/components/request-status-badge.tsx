import * as React from "react";
import {
  Ban,
  CheckCircle2,
  Clock,
  PackageCheck,
  PlayCircle,
  RotateCcw,
  ThumbsUp,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  normalizeRequestStatus,
  type RequestActorRole,
  type RequestStatus,
} from "@/types/request-status";

export interface RequestStatusBadgeProps {
  status: RequestStatus | string;
  role?: RequestActorRole;
  size?: "sm" | "md";
  className?: string;
}

const STATUS_STYLE_MAP: Readonly<
  Record<
    RequestStatus,
    {
      className: string;
      icon: React.ComponentType<{ className?: string }>;
    }
  >
> = {
  pending: {
    className:
      "border-warning/40 bg-warning-subtle text-warning-subtle-foreground",
    icon: Clock,
  },
  accepted: {
    className:
      "border-info/40 bg-info-subtle text-info-subtle-foreground",
    icon: ThumbsUp,
  },
  in_progress: {
    className:
      "border-primary/40 bg-primary-subtle text-primary text-primary",
    icon: PlayCircle,
  },
  delivered: {
    className:
      "border-brand/45 bg-brand-subtle text-brand-text",
    icon: PackageCheck,
  },
  revision_requested: {
    className:
      "border-warning/50 bg-warning-subtle text-warning-subtle-foreground",
    icon: RotateCcw,
  },
  completed: {
    className:
      "border-success/40 bg-success-subtle text-success-subtle-foreground",
    icon: CheckCircle2,
  },
  rejected: {
    className:
      "border-destructive/40 bg-destructive-subtle text-destructive-subtle-foreground",
    icon: XCircle,
  },
  cancelled: {
    className:
      "border-border bg-muted/60 text-muted-foreground",
    icon: Ban,
  },
};

export function RequestStatusBadge({
  status,
  role,
  size = "md",
  className,
}: RequestStatusBadgeProps) {
  const tReq = useTranslations("Requests");
  const normalized = normalizeRequestStatus(status);
  const config = STATUS_STYLE_MAP[normalized];
  const Icon = config.icon;

  const deliveredLabel =
    role === "provider"
      ? tReq("statusDeliveredProvider")
      : role === "customer"
        ? tReq("statusDeliveredCustomer")
        : tReq("statusDelivered");

  const labelMap: Record<RequestStatus, string> = {
    pending: tReq("statusPending"),
    accepted: tReq("statusAccepted"),
    rejected: tReq("statusRejected"),
    in_progress: tReq("statusInProgress"),
    delivered: deliveredLabel,
    revision_requested: tReq("statusRevisionRequested"),
    completed: tReq("statusCompleted"),
    cancelled: tReq("statusCancelled"),
  };

  return (
    <Badge
      variant="outline"
      className={cn(
        "inline-flex items-center gap-1.5 font-medium",
        size === "sm" ? "px-2 py-0.5 text-[11px]" : "px-2.5 py-1 text-xs",
        config.className,
        className,
      )}
    >
      <Icon
        className={cn(
          "shrink-0",
          size === "sm" ? "size-3" : "size-3.5",
        )}
        aria-hidden="true"
      />
      <span>{labelMap[normalized]}</span>
    </Badge>
  );
}
