"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Check,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  FileSignature,
  PackageCheck,
  PlayCircle,
  RotateCcw,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { RequestStatus } from "@/types/request-status";
import type {
  OrderStepDefinition,
  OrderStepId,
} from "../lib/order-steps";

export interface OrderStepIndicatorProps {
  status: RequestStatus;
  steps: OrderStepDefinition[];
  currentStepId: OrderStepId;
  activeStepId: OrderStepId;
  isClosedEarly: boolean;
  contextualHint: string;
  locale: Locale;
  onSelectStep: (stepId: OrderStepId) => void;
  className?: string;
}

const STEP_ICONS: Record<
  OrderStepId,
  React.ComponentType<{ className?: string }>
> = {
  request: ClipboardList,
  agreement: FileSignature,
  payment: CreditCard,
  execution: PlayCircle,
  delivery: PackageCheck,
  receipt: CheckCircle2,
};

export function OrderStepIndicator({
  status,
  steps,
  currentStepId,
  activeStepId,
  isClosedEarly,
  contextualHint,
  locale,
  onSelectStep,
  className,
}: OrderStepIndicatorProps) {
  const tReq = useTranslations("Requests");

  const activeStep = steps.find((s) => s.id === activeStepId) ?? steps[0];
  const activeStepNumber = (activeStep?.index ?? 0) + 1;
  const activeStepLabelId: OrderStepId = activeStep?.id ?? activeStepId;
  const completedCount = steps.filter((s) => s.status === "completed").length;
  const progressPercent = isClosedEarly
    ? 100
    : status === "completed"
      ? 100
      : Math.round(((completedCount + 0.5) / steps.length) * 100);

  const isViewingDifferentStep = activeStepId !== currentStepId;
  const ReturnIcon = locale === "ar" ? ArrowLeft : ArrowRight;

  return (
    <Card
      data-request-lifecycle-banner="true"
      data-request-status={status}
      data-order-step-indicator="true"
      className={cn(
        "min-w-0 border shadow-2xs",
        status === "rejected"
          ? "border-destructive/35 bg-destructive-subtle/35"
          : status === "cancelled"
            ? "border-border bg-muted/40"
            : status === "completed"
              ? "border-success/40 bg-success-subtle/30"
              : "border-brand/25 bg-emerald-card-gradient",
        className,
      )}
    >
      <CardContent className="p-3.5 sm:p-4 space-y-3">
        {/* Compact Progress Summary Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {isClosedEarly ? (
              <span
                className={cn(
                  "flex size-6 shrink-0 items-center justify-center rounded-full",
                  status === "rejected"
                    ? "bg-destructive/15 text-destructive"
                    : "bg-muted text-muted-foreground",
                )}
              >
                {status === "rejected" ? (
                  <XCircle className="size-3.5" aria-hidden="true" />
                ) : (
                  <Ban className="size-3.5" aria-hidden="true" />
                )}
              </span>
            ) : (
              <span className="inline-flex h-6 shrink-0 items-center rounded-full bg-primary/12 px-2 text-[11px] font-bold text-primary font-numeric">
                {tReq("steps.progressCounter", {
                  current: activeStepNumber,
                  total: steps.length,
                })}
              </span>
            )}
            <p className="min-w-0 truncate text-xs sm:text-sm font-bold text-foreground">
              {tReq(`steps.labels.${activeStepLabelId}`)}
            </p>
          </div>

          {isViewingDifferentStep && !isClosedEarly && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => onSelectStep(currentStepId)}
              className="h-7 shrink-0 gap-1 border-primary/35 bg-card/90 px-2.5 text-[11px] font-semibold text-primary hover:bg-primary/5"
              data-jump-current-step="true"
            >
              <RotateCcw className="size-3" aria-hidden="true" />
              <span>{tReq("steps.backToCurrentStep")}</span>
              <ReturnIcon className="size-3" aria-hidden="true" />
            </Button>
          )}
        </div>

        {/* Thin Linear Progress Track (especially scannable on mobile) */}
        {!isClosedEarly && (
          <div
            className="h-1.5 w-full overflow-hidden rounded-full bg-border/70"
            aria-hidden="true"
          >
            <div
              className={cn(
                "h-full rounded-full transition-all duration-300",
                status === "completed" ? "bg-success" : "bg-primary",
              )}
              style={{ width: `${Math.min(100, Math.max(8, progressPercent))}%` }}
            />
          </div>
        )}

        {/* Clickable 6-Step Strip (Horizontal Scrollable Pills on Mobile, 6-Col Bar on md+) */}
        <nav aria-label={tReq("journey.lifecycleAriaLabel")} className="min-w-0">
          <ol className="flex gap-1.5 overflow-x-auto pb-1 md:grid md:grid-cols-6 md:gap-2 md:overflow-visible md:pb-0">
            {steps.map((step) => {
              const StepIcon =
                step.status === "completed" ? Check : STEP_ICONS[step.id];
              const isSelected = step.id === activeStepId;
              const isCurrent = step.id === currentStepId && !isClosedEarly;
              const isCompleted = step.status === "completed";

              return (
                <li
                  key={step.id}
                  className="shrink-0 md:min-w-0 md:shrink"
                >
                  <button
                    type="button"
                    disabled={!step.selectable}
                    onClick={() => {
                      if (step.selectable) {
                        onSelectStep(step.id);
                      }
                    }}
                    aria-current={isSelected ? "step" : undefined}
                    data-order-step-tab={step.id}
                    data-step-state={step.status}
                    className={cn(
                      "group flex w-full items-center gap-1.5 rounded-lg border px-2.5 py-2 text-start transition-all md:flex-col md:items-center md:justify-center md:px-2 md:py-2 md:text-center",
                      isSelected
                        ? "border-primary bg-card shadow-xs ring-2 ring-primary/15"
                        : step.selectable
                          ? "border-border/70 bg-card/65 hover:border-primary/40 hover:bg-card"
                          : "cursor-not-allowed border-border/45 bg-muted/35 opacity-60",
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-bold transition-colors",
                        isCompleted
                          ? "border-success bg-success text-success-foreground"
                          : isCurrent
                            ? "border-primary bg-primary text-primary-foreground"
                            : isSelected
                              ? "border-primary/70 bg-primary/10 text-primary"
                              : "border-border bg-background text-muted-foreground",
                      )}
                    >
                      <StepIcon className="size-3.5" aria-hidden="true" />
                    </span>

                    <span
                      className={cn(
                        "whitespace-nowrap text-[11px] leading-tight md:whitespace-normal",
                        isSelected || isCurrent
                          ? "font-bold text-foreground"
                          : isCompleted
                            ? "font-semibold text-foreground/85"
                            : "font-medium text-muted-foreground",
                      )}
                    >
                      {tReq(`steps.shortLabels.${step.id}`)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Concise Single-Line Contextual Guidance */}
        {contextualHint && (
          <p className="rounded-lg border border-border/65 bg-card/85 px-3 py-2 text-xs leading-relaxed text-foreground/90">
            {contextualHint}
          </p>
        )}
      </CardContent>
    </Card>
  );
}
