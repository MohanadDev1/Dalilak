"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  BellRing,
  CheckCircle2,
  Clock,
  CreditCard,
  FileCheck2,
  PackageCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/typography";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type {
  CustomerActionableTask,
  CustomerActionableTaskKind,
} from "../lib/dashboard-data";

export interface ActionRequiredSectionProps {
  tasks: readonly CustomerActionableTask[];
  locale?: Locale;
}

const TASK_ICON_MAP: Record<
  CustomerActionableTaskKind,
  React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>
> = {
  approve_agreement: FileCheck2,
  submit_payment: CreditCard,
  review_delivery: PackageCheck,
  decide_extension: Clock,
};

/**
 * Prioritized "مطلوب منك الآن" actionable tasks section for Customer Dashboard.
 * Surfaces only real pending actions (agreement approval, required payment,
 * delivery review, deadline extension decision) with direct order links.
 */
export function ActionRequiredSection({
  tasks,
  locale = "ar",
}: ActionRequiredSectionProps) {
  const tDash = useTranslations("CustomerDashboard");
  const ForwardIcon = locale === "ar" ? ArrowLeft : ArrowRight;

  if (tasks.length === 0) {
    return (
      <Card
        data-customer-action-required="empty"
        className="border border-border/80 bg-surface/60 shadow-2xs"
      >
        <CardContent className="flex items-center gap-3 p-4 sm:px-5">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-success-subtle text-success-subtle-foreground">
            <CheckCircle2 className="size-4.5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-semibold text-foreground">
              {tDash("actionRequired.title")}
            </p>
            <p className="text-xs text-muted-foreground">
              {tDash("actionRequired.emptyMessage")}
            </p>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card
      data-customer-action-required="active"
      className="min-w-0 border border-brand/35 bg-emerald-card-gradient shadow-xs"
    >
      <CardHeader className="flex flex-row items-center justify-between gap-3 p-4 pb-3 sm:p-6 sm:pb-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-brand/30 bg-brand-subtle text-brand-text">
            <BellRing className="size-4.5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <CardTitle className="text-base font-bold text-foreground">
              {tDash("actionRequired.title")}
            </CardTitle>
            <Text variant="muted" className="text-xs">
              {tDash("actionRequired.subtitle")}
            </Text>
          </div>
        </div>
        <Badge
          variant="brand"
          className="font-numeric shrink-0 text-xs font-semibold"
        >
          {tasks.length}
        </Badge>
      </CardHeader>

      <CardContent className="space-y-2.5 p-4 pt-1 sm:p-6 sm:pt-1">
        {tasks.map((task) => {
          const Icon = TASK_ICON_MAP[task.kind];
          return (
            <div
              key={`${task.requestId}:${task.kind}`}
              className="flex flex-col gap-3 rounded-xl border border-border/80 bg-card/85 p-3.5 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-warning/30 bg-warning-subtle/75 text-warning-subtle-foreground">
                  <Icon className="size-4" aria-hidden={true} />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant="outline"
                      className="border-brand/30 bg-brand-subtle/60 text-[11px] font-semibold text-brand-text"
                    >
                      {tDash(`actionRequired.kinds.${task.kind}.label`)}
                    </Badge>
                  </div>
                  <p className="truncate text-sm font-semibold text-foreground">
                    {task.serviceTitle}
                  </p>
                  {task.providerName && (
                    <p className="truncate text-xs text-muted-foreground">
                      {task.providerName}
                    </p>
                  )}
                </div>
              </div>

              <Button
                asChild
                size="sm"
                variant="brand"
                className="w-full sm:w-auto shrink-0 gap-1.5 min-h-9"
              >
                <Link href={task.href}>
                  <span>{tDash(`actionRequired.kinds.${task.kind}.cta`)}</span>
                  <ForwardIcon className="size-3.5" aria-hidden="true" />
                </Link>
              </Button>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
