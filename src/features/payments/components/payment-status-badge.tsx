"use client";

import * as React from "react";
import { CheckCircle2, Clock, FileWarning, UploadCloud } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui";
import { cn } from "@/lib/utils";
import type {
  OverallRequestPaymentStatus,
  PaymentReceiptStatus,
} from "../types";

export interface PaymentStatusBadgeProps {
  status: OverallRequestPaymentStatus;
  className?: string;
}

export function PaymentStatusBadge({
  status,
  className,
}: PaymentStatusBadgeProps) {
  const tPay = useTranslations("Payments");

  if (status === "confirmed") {
    return (
      <Badge
        variant="success"
        className={cn("gap-1.5 text-[11px] font-medium", className)}
      >
        <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{tPay("status.confirmed")}</span>
      </Badge>
    );
  }

  if (status === "pending_review") {
    return (
      <Badge
        variant="warning"
        className={cn("gap-1.5 text-[11px] font-medium", className)}
      >
        <Clock className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{tPay("status.pending_review")}</span>
      </Badge>
    );
  }

  if (status === "rejected") {
    return (
      <Badge
        variant="destructive"
        className={cn("gap-1.5 text-[11px] font-medium", className)}
      >
        <FileWarning className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{tPay("status.rejected")}</span>
      </Badge>
    );
  }

  return (
    <Badge
      variant="outline"
      className={cn(
        "gap-1.5 border-border/80 bg-muted/50 text-[11px] font-medium text-muted-foreground",
        className,
      )}
    >
      <UploadCloud className="size-3.5 shrink-0" aria-hidden="true" />
      <span>{tPay("status.not_uploaded")}</span>
    </Badge>
  );
}

export function ReceiptItemStatusBadge({
  status,
  className,
}: {
  status: PaymentReceiptStatus;
  className?: string;
}) {
  const tPay = useTranslations("Payments");

  if (status === "confirmed") {
    return (
      <Badge
        variant="success"
        className={cn("gap-1 text-[11px] font-medium", className)}
      >
        <CheckCircle2 className="size-3 shrink-0" aria-hidden="true" />
        <span>{tPay("status.confirmed")}</span>
      </Badge>
    );
  }

  if (status === "rejected") {
    return (
      <Badge
        variant="destructive"
        className={cn("gap-1 text-[11px] font-medium", className)}
      >
        <FileWarning className="size-3 shrink-0" aria-hidden="true" />
        <span>{tPay("status.rejected")}</span>
      </Badge>
    );
  }

  return (
    <Badge
      variant="warning"
      className={cn("gap-1 text-[11px] font-medium", className)}
    >
      <Clock className="size-3 shrink-0" aria-hidden="true" />
      <span>{tPay("status.pending_review")}</span>
    </Badge>
  );
}
