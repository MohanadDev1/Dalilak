"use client";

import { CheckCircle2, Circle } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Text } from "@/components/ui/typography";
import { cn } from "@/lib/utils";
import type {
  ProfileCompletionStepKey,
  ProfileCompletionSummary,
} from "../types";

export interface ProfileCompletionCardProps {
  completion: ProfileCompletionSummary;
  className?: string;
}

const STEP_TRANSLATION_MAP: Readonly<
  Record<
    ProfileCompletionStepKey,
    | "completion.stepFullName"
    | "completion.stepAvatar"
    | "completion.stepBio"
    | "completion.stepLocation"
    | "completion.stepContact"
  >
> = {
  fullName: "completion.stepFullName",
  avatar: "completion.stepAvatar",
  bio: "completion.stepBio",
  location: "completion.stepLocation",
  contact: "completion.stepContact",
};

export function ProfileCompletionCard({
  completion,
  className,
}: ProfileCompletionCardProps) {
  const tProfile = useTranslations("UserProfile");

  const badgeVariant =
    completion.state === "complete"
      ? "success"
      : completion.state === "in_progress"
        ? "warning"
        : "secondary";

  const statusLabel =
    completion.state === "complete"
      ? tProfile("completion.statusComplete")
      : completion.state === "in_progress"
        ? tProfile("completion.statusInProgress")
        : tProfile("completion.statusIncomplete");

  return (
    <Card className={cn("border-border", className)}>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">
            {tProfile("completion.cardTitle")}
          </CardTitle>
          <Badge variant={badgeVariant}>{statusLabel}</Badge>
        </div>
        <CardDescription>
          {tProfile("completion.cardDescription")}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs font-medium">
            <span className="text-foreground">
              {tProfile("completion.progressLabel", {
                percentage: completion.percentage,
                completed: completion.completedCount,
                total: completion.totalCount,
              })}
            </span>
            <span className="font-mono font-semibold text-primary">
              {completion.percentage}%
            </span>
          </div>

          <div
            role="progressbar"
            aria-valuenow={completion.percentage}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={tProfile("completion.cardTitle")}
            className="h-2.5 w-full overflow-hidden rounded-full bg-surface border border-border"
          >
            <div
              className={cn(
                "h-full rounded-full transition-[width,background-color] duration-300",
                completion.state === "complete" ? "bg-success" : "bg-primary",
              )}
              style={{ width: `${completion.percentage}%` }}
            />
          </div>

          <Text variant="muted" className="text-xs">
            {completion.state === "complete"
              ? tProfile("completion.completeCallout")
              : tProfile("completion.incompleteCallout")}
          </Text>
        </div>

        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {completion.steps.map((step) => {
            const labelKey = STEP_TRANSLATION_MAP[step.key];
            return (
              <li
                key={step.key}
                className={cn(
                  "flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium transition-colors",
                  step.isComplete
                    ? "border-success/30 bg-success-subtle/60 text-foreground"
                    : "border-border bg-surface/60 text-muted-foreground",
                )}
              >
                {step.isComplete ? (
                  <CheckCircle2
                    className="size-4 shrink-0 text-success"
                    aria-hidden="true"
                  />
                ) : (
                  <Circle
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                )}
                <span className="truncate">{tProfile(labelKey)}</span>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
