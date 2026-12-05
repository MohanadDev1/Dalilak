"use client";

import * as React from "react";
import {
  AlertCircle,
  CalendarPlus,
  CheckCircle2,
  Clock,
  History,
  Loader2,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type {
  DeadlineExtensionStatus,
  Locale,
  RequestDeadlineSnapshot,
} from "@/types";
import type { RequestActorRole } from "@/types/request-status";
import {
  requestStageDeadlineExtensionAction,
  respondStageDeadlineExtensionAction,
} from "../actions";
import {
  canActorRequestStageExtension,
  canActorRespondToExtension,
  formatLocalizedDeadlineTimestamp,
} from "../deadline-engine";

export interface DeadlineExtensionPanelProps {
  requestId: string;
  snapshot: RequestDeadlineSnapshot | null | undefined;
  actorRole: RequestActorRole;
  actorUserId?: string;
  hasActiveDispute?: boolean;
  compact?: boolean;
  locale: Locale;
  onSnapshotUpdated?: (next: RequestDeadlineSnapshot) => void;
}

function getExtensionStatusBadge(
  status: DeadlineExtensionStatus,
  t: ReturnType<typeof useTranslations<"Requests">>,
) {
  switch (status) {
    case "pending_approval":
      return {
        label: t("deadlines.extensions.status.pending_approval"),
        variant: "outline" as const,
        className:
          "border-warning/60 bg-warning-subtle/40 text-warning-subtle-foreground",
      };
    case "approved":
      return {
        label: t("deadlines.extensions.status.approved"),
        variant: "secondary" as const,
        className:
          "border-success/50 bg-success-subtle/40 text-success-subtle-foreground",
      };
    case "rejected":
      return {
        label: t("deadlines.extensions.status.rejected"),
        variant: "destructive" as const,
        className: "",
      };
    case "cancelled":
    default:
      return {
        label: t("deadlines.extensions.status.cancelled"),
        variant: "secondary" as const,
        className: "text-muted-foreground",
      };
  }
}

export function DeadlineExtensionPanel({
  requestId,
  snapshot,
  actorRole,
  actorUserId = "",
  hasActiveDispute = false,
  compact = false,
  locale,
  onSnapshotUpdated,
}: DeadlineExtensionPanelProps) {
  const t = useTranslations("Requests");

  const [isFormOpen, setIsFormOpen] = React.useState(false);
  const [hoursInput, setHoursInput] = React.useState<string>("24");
  const [reasonInput, setReasonInput] = React.useState<string>("");
  const [reviewNoteInput, setReviewNoteInput] = React.useState<string>("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  if (!snapshot) return null;

  const canRequest = canActorRequestStageExtension({
    snapshot,
    actorRole,
    hasActiveDispute,
  });

  const pendingExt =
    snapshot.extensions.find((e) => e.status === "pending_approval") ?? null;

  const canRespond = pendingExt
    ? canActorRespondToExtension({
        extension: pendingExt,
        actorUserId,
        actorRole,
        hasActiveDispute,
      })
    : false;

  const hasHistory = snapshot.extensions.length > 0;

  if (!canRequest && !pendingExt && !hasHistory) {
    return null;
  }

  async function handleRequestSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!snapshot) return;
    setFeedback(null);

    const parsedHours = Number(hoursInput);
    if (
      !Number.isInteger(parsedHours) ||
      parsedHours < 1 ||
      parsedHours > snapshot.maxExtensionHours
    ) {
      setFeedback({
        type: "error",
        message: t("deadlines.extensions.hoursBoundsError", {
          max: snapshot.maxExtensionHours,
        }),
      });
      return;
    }

    if (reasonInput.trim().length < 5) {
      setFeedback({
        type: "error",
        message: t("deadlines.extensions.reasonMinError"),
      });
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await requestStageDeadlineExtensionAction(
        {
          requestId,
          extensionHours: parsedHours,
          reason: reasonInput.trim(),
        },
        locale,
      );
      if (!result.success) {
        setFeedback({ type: "error", message: result.error.message });
        return;
      }
      setReasonInput("");
      setIsFormOpen(false);
      setFeedback({
        type: "success",
        message: t("deadlines.extensions.requestedSuccess"),
      });
      onSnapshotUpdated?.(result.data);
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRespond(decision: "approved" | "rejected") {
    if (!pendingExt) return;
    setFeedback(null);
    setIsSubmitting(true);
    try {
      const result = await respondStageDeadlineExtensionAction(
        {
          extensionId: pendingExt.id,
          decision,
          reviewNote: reviewNoteInput.trim() || null,
        },
        locale,
      );
      if (!result.success) {
        setFeedback({ type: "error", message: result.error.message });
        return;
      }
      setReviewNoteInput("");
      setFeedback({
        type: "success",
        message:
          decision === "approved"
            ? t("deadlines.extensions.approvedSuccess")
            : t("deadlines.extensions.rejectedSuccess"),
      });
      onSnapshotUpdated?.(result.data);
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <Card
      className="border border-border/80 bg-surface shadow-2xs"
      data-deadline-extension-panel="true"
    >
      <CardHeader className="px-4 pt-4 pb-3 sm:px-6 sm:pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-primary">
            <CalendarPlus className="size-4 shrink-0" aria-hidden="true" />
            <CardTitle className="text-sm font-semibold">
              {t("deadlines.extensions.title")}
            </CardTitle>
          </div>
          {canRequest && !isFormOpen && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setFeedback(null);
                setIsFormOpen(true);
              }}
              className="gap-1.5 text-xs"
              data-open-extension-form="true"
            >
              <CalendarPlus className="size-3.5" aria-hidden="true" />
              <span>{t("deadlines.extensions.requestButton")}</span>
            </Button>
          )}
        </div>
        {!compact && (
          <CardDescription className="text-xs leading-relaxed">
            {t("deadlines.extensions.description")}
          </CardDescription>
        )}
      </CardHeader>

      <CardContent className="space-y-4 px-4 pb-4 sm:px-6 sm:pb-5">
        {feedback && (
          <Alert
            variant={feedback.type === "error" ? "destructive" : "default"}
            className={cn(
              feedback.type === "success" &&
                "border-success/40 bg-success-subtle/40 text-success-subtle-foreground",
            )}
          >
            {feedback.type === "success" ? (
              <CheckCircle2 className="size-4" aria-hidden="true" />
            ) : (
              <AlertCircle className="size-4" aria-hidden="true" />
            )}
            <AlertDescription className="text-xs">
              {feedback.message}
            </AlertDescription>
          </Alert>
        )}

        {pendingExt && (
          <div
            className="rounded-lg border border-warning/45 bg-warning-subtle/25 p-3.5 space-y-3"
            data-pending-extension-card="true"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                <Clock className="size-3.5 text-warning" aria-hidden="true" />
                <span>{t("deadlines.extensions.pendingHeading")}</span>
              </div>
              <Badge
                variant="outline"
                className="border-warning/60 bg-warning-subtle/40 text-[11px] font-numeric"
              >
                +{pendingExt.extensionHours}{" "}
                {t("deadlines.extensions.hoursUnit")}
              </Badge>
            </div>

            <div className="grid gap-2 text-xs sm:grid-cols-2">
              <div>
                <span className="text-muted-foreground block text-[11px]">
                  {t("deadlines.extensions.previousDeadline")}
                </span>
                <span className="font-medium font-numeric text-foreground">
                  {formatLocalizedDeadlineTimestamp(
                    pendingExt.previousDeadlineAt,
                    locale,
                  )}
                </span>
              </div>
              <div>
                <span className="text-muted-foreground block text-[11px]">
                  {t("deadlines.extensions.proposedDeadline")}
                </span>
                <span className="font-semibold font-numeric text-primary">
                  {formatLocalizedDeadlineTimestamp(
                    pendingExt.proposedDeadlineAt,
                    locale,
                  )}
                </span>
              </div>
            </div>

            <p className="rounded-md bg-background/70 p-2.5 text-xs leading-relaxed text-foreground">
              {pendingExt.reason}
            </p>

            {canRespond ? (
              <div className="space-y-2.5 pt-1">
                <div className="space-y-1">
                  <Label
                    htmlFor="extension-review-note"
                    className="text-xs text-muted-foreground"
                  >
                    {t("deadlines.extensions.reviewNoteLabel")}
                  </Label>
                  <Textarea
                    id="extension-review-note"
                    rows={2}
                    maxLength={500}
                    value={reviewNoteInput}
                    onChange={(e) => setReviewNoteInput(e.target.value)}
                    placeholder={t("deadlines.extensions.reviewNotePlaceholder")}
                    disabled={isSubmitting}
                    className="text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={isSubmitting}
                    onClick={() => void handleRespond("approved")}
                    className="gap-1.5"
                    data-approve-extension="true"
                  >
                    {isSubmitting ? (
                      <Loader2
                        className="size-3.5 animate-spin"
                        aria-hidden="true"
                      />
                    ) : (
                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    )}
                    <span>{t("deadlines.extensions.approveButton")}</span>
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={isSubmitting}
                    onClick={() => void handleRespond("rejected")}
                    className="gap-1.5 text-destructive hover:text-destructive"
                    data-reject-extension="true"
                  >
                    <XCircle className="size-3.5" aria-hidden="true" />
                    <span>{t("deadlines.extensions.rejectButton")}</span>
                  </Button>
                </div>
              </div>
            ) : (
              <p className="text-[11px] text-muted-foreground">
                {t("deadlines.extensions.awaitingCounterpartyApproval")}
              </p>
            )}
          </div>
        )}

        {canRequest && isFormOpen && (
          <form
            onSubmit={handleRequestSubmit}
            className="space-y-3 rounded-lg border border-border/80 bg-background/60 p-3.5"
            data-extension-request-form="true"
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="extension-hours" className="text-xs font-medium">
                  {t("deadlines.extensions.hoursLabel")}
                </Label>
                <Input
                  id="extension-hours"
                  type="number"
                  min={1}
                  max={snapshot.maxExtensionHours}
                  step={1}
                  required
                  disabled={isSubmitting}
                  value={hoursInput}
                  onChange={(e) => setHoursInput(e.target.value)}
                  className="font-numeric"
                />
                <p className="text-[11px] text-muted-foreground font-numeric">
                  {t("deadlines.extensions.hoursMaxHint", {
                    max: snapshot.maxExtensionHours,
                  })}
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="extension-reason" className="text-xs font-medium">
                {t("deadlines.extensions.reasonLabel")}
              </Label>
              <Textarea
                id="extension-reason"
                rows={3}
                minLength={5}
                maxLength={1000}
                required
                disabled={isSubmitting}
                value={reasonInput}
                onChange={(e) => setReasonInput(e.target.value)}
                placeholder={t("deadlines.extensions.reasonPlaceholder")}
                className="text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isSubmitting}
                onClick={() => setIsFormOpen(false)}
              >
                {t("deadlines.extensions.cancelButton")}
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isSubmitting}
                className="gap-1.5"
                data-submit-extension-request="true"
              >
                {isSubmitting ? (
                  <Loader2
                    className="size-3.5 animate-spin"
                    aria-hidden="true"
                  />
                ) : (
                  <CalendarPlus className="size-3.5" aria-hidden="true" />
                )}
                <span>{t("deadlines.extensions.submitButton")}</span>
              </Button>
            </div>
          </form>
        )}

        {hasHistory && (
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <History className="size-3.5" aria-hidden="true" />
              <span>{t("deadlines.extensions.historyTitle")}</span>
            </div>
            <ul className="space-y-2">
              {snapshot.extensions.map((item) => {
                const badge = getExtensionStatusBadge(item.status, t);
                return (
                  <li
                    key={item.id}
                    className="rounded-lg border border-border/60 bg-background/50 p-2.5 text-xs space-y-1"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium font-numeric text-foreground">
                        +{item.extensionHours}{" "}
                        {t("deadlines.extensions.hoursUnit")}
                      </span>
                      <Badge
                        variant={badge.variant}
                        className={cn("text-[10px]", badge.className)}
                      >
                        {badge.label}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground leading-relaxed">
                      {item.reason}
                    </p>
                    <div className="text-[11px] text-muted-foreground font-numeric">
                      {formatLocalizedDeadlineTimestamp(
                        item.previousDeadlineAt,
                        locale,
                      )}{" "}
                      →{" "}
                      {formatLocalizedDeadlineTimestamp(
                        item.proposedDeadlineAt,
                        locale,
                      )}
                    </div>
                    {item.reviewNote && (
                      <p className="text-[11px] text-foreground/80">
                        {t("deadlines.extensions.reviewNotePrefix")}:{" "}
                        {item.reviewNote}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
