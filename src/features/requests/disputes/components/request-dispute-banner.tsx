"use client";

import * as React from "react";
import {
  AlertCircle,
  CheckCircle2,
  LifeBuoy,
  Lock,
  ShieldAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatProfileDate } from "@/features/users/utils";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import { useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type {
  DisputeReasonCategory,
  RequestDisputesData,
} from "@/types/dispute";
import type { RequestStatus } from "@/types/request-status";
import { openRequestDisputeAction } from "../actions";
import {
  DISPUTE_MIN_SUMMARY_LENGTH,
  DISPUTE_REASON_CATEGORIES,
} from "../constants";

export interface RequestDisputeBannerProps {
  requestId: string;
  requestStatus: RequestStatus;
  initialData?: RequestDisputesData | null;
  hasActiveDispute?: boolean;
  evidencePreservationHold?: boolean;
  locale?: Locale;
  onDisputesChanged?: (nextData: RequestDisputesData) => void;
}

const DISPUTE_ELIGIBLE_STATUSES: ReadonlySet<RequestStatus> = new Set([
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
]);

export function RequestDisputeBanner({
  requestId,
  requestStatus,
  initialData,
  hasActiveDispute: propHasActiveDispute,
  evidencePreservationHold: propEvidenceHold,
  locale = "ar",
  onDisputesChanged,
}: RequestDisputeBannerProps) {
  const tReq = useTranslations("Requests");
  const router = useRouter();

  const [data, setData] = React.useState<RequestDisputesData>(() => ({
    requestId,
    hasActiveDispute:
      initialData?.hasActiveDispute ?? Boolean(propHasActiveDispute),
    evidencePreservationHold:
      initialData?.evidencePreservationHold ?? Boolean(propEvidenceHold),
    activeDisputeId: initialData?.activeDisputeId ?? null,
    disputes: initialData?.disputes ?? [],
  }));

  React.useEffect(() => {
    setData({
      requestId,
      hasActiveDispute:
        initialData?.hasActiveDispute ?? Boolean(propHasActiveDispute),
      evidencePreservationHold:
        initialData?.evidencePreservationHold ?? Boolean(propEvidenceHold),
      activeDisputeId: initialData?.activeDisputeId ?? null,
      disputes: initialData?.disputes ?? [],
    });
  }, [initialData, propEvidenceHold, propHasActiveDispute, requestId]);

  const [isFormOpen, setIsFormOpen] = React.useState(false);
  const [reasonCategory, setReasonCategory] =
    React.useState<DisputeReasonCategory>("delivery_quality");
  const [summary, setSummary] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null,
  );

  const canOpenDispute =
    DISPUTE_ELIGIBLE_STATUSES.has(requestStatus) && !data.hasActiveDispute;

  const activeDispute = data.disputes.find(
    (d) => d.status === "open" || d.status === "under_review",
  );
  const resolvedDisputes = data.disputes.filter(
    (d) => d.status !== "open" && d.status !== "under_review",
  );

  const shouldRender =
    data.hasActiveDispute ||
    data.evidencePreservationHold ||
    data.disputes.length > 0 ||
    canOpenDispute;

  if (!shouldRender) {
    return null;
  }

  const handleOpenDispute = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);
    setSuccessMessage(null);

    if (summary.trim().length < DISPUTE_MIN_SUMMARY_LENGTH) {
      setErrorMessage(tReq("dispute.feedback.summaryRequired"));
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await openRequestDisputeAction(
        {
          requestId,
          reasonCategory,
          summary: summary.trim(),
        },
        locale,
      );

      if (!result.success) {
        setErrorMessage(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
          }),
        );
        return;
      }

      setData(result.data);
      setSummary("");
      setIsFormOpen(false);
      setSuccessMessage(tReq("dispute.feedback.openedSuccess"));
      onDisputesChanged?.(result.data);
      router.refresh();
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestDisputeBanner.openDispute",
      });
      setErrorMessage(resolveUserFacingErrorMessage(err, locale));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Card
      id="request-dispute-section"
      data-request-dispute-section="true"
      className={
        data.hasActiveDispute
          ? "scroll-mt-24 border-destructive/45 bg-destructive-subtle/35 shadow-2xs"
          : data.evidencePreservationHold
            ? "scroll-mt-24 border-warning/45 bg-warning-subtle/35 shadow-2xs"
            : "scroll-mt-24 border-border/80 bg-surface shadow-2xs"
      }
    >
      <CardContent className="p-4 sm:p-5 space-y-3.5">
        {errorMessage && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        )}

        {successMessage && (
          <Alert variant="success">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            <AlertDescription>{successMessage}</AlertDescription>
          </Alert>
        )}

        {/* Active Dispute Hold Callout */}
        {data.hasActiveDispute && (
          <div
            data-active-dispute-hold="true"
            className="space-y-2.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-destructive-subtle-foreground">
                <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
                <span className="text-sm font-bold">
                  {tReq("dispute.activeHoldTitle")}
                </span>
              </div>
              <Badge variant="destructive" className="text-[11px]">
                {tReq("dispute.statusBadgeOpen")}
              </Badge>
            </div>

            <p className="text-xs leading-relaxed text-foreground/90">
              {tReq("dispute.activeHoldDesc")}
            </p>

            {activeDispute && (
              <div className="rounded-lg border border-destructive/30 bg-card/85 p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge variant="outline" className="text-[11px]">
                    {tReq(`dispute.categories.${activeDispute.reasonCategory}`)}
                  </Badge>
                  <span className="text-[11px] text-muted-foreground">
                    {formatProfileDate(activeDispute.createdAt, locale)}
                  </span>
                </div>
                <p className="leading-relaxed text-foreground whitespace-pre-line break-words">
                  {activeDispute.summary}
                </p>
              </div>
            )}
          </div>
        )}

        {/* Evidence-Preservation Hold Notice (even after dispute closes) */}
        {!data.hasActiveDispute && data.evidencePreservationHold && (
          <div
            data-evidence-preservation-hold="true"
            className="flex items-start gap-2.5 text-xs leading-relaxed text-foreground"
          >
            <Lock
              className="mt-0.5 size-4 shrink-0 text-warning-subtle-foreground"
              aria-hidden="true"
            />
            <div className="space-y-0.5">
              <p className="font-semibold text-warning-subtle-foreground">
                {tReq("dispute.evidenceHoldOnlyTitle")}
              </p>
              <p className="text-muted-foreground">
                {tReq("dispute.evidenceHoldOnlyDesc")}
              </p>
            </div>
          </div>
        )}

        {/* Resolved Disputes Summary */}
        {resolvedDisputes.length > 0 && (
          <div className="space-y-2">
            {resolvedDisputes.map((d) => (
              <div
                key={d.id}
                className="rounded-lg border border-border/75 bg-card p-3 text-xs space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant="outline" className="text-[11px]">
                      {tReq(`dispute.statuses.${d.status}`)}
                    </Badge>
                    <Badge variant="secondary" className="text-[11px]">
                      {tReq(`dispute.categories.${d.reasonCategory}`)}
                    </Badge>
                  </div>
                  {d.resolvedAt && (
                    <span className="text-[11px] text-muted-foreground">
                      {formatProfileDate(d.resolvedAt, locale)}
                    </span>
                  )}
                </div>
                {d.resolutionNote && (
                  <p className="leading-relaxed text-foreground/90 whitespace-pre-line break-words">
                    <span className="font-semibold">
                      {tReq("dispute.resolutionNoteLabel")}:{" "}
                    </span>
                    {d.resolutionNote}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Participant Request Administrative Assistance Trigger & Form */}
        {canOpenDispute && (
          <div className="space-y-3">
            {!isFormOpen ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2 min-w-0 flex-1 text-xs">
                  <LifeBuoy
                    className="mt-0.5 size-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <div className="space-y-0.5">
                    <p className="font-semibold text-foreground">
                      {tReq("dispute.assistanceCardTitle")}
                    </p>
                    <p className="text-muted-foreground leading-relaxed">
                      {tReq("dispute.assistanceCardDesc")}
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-open-dispute-trigger="true"
                  onClick={() => {
                    setErrorMessage(null);
                    setIsFormOpen(true);
                  }}
                  className="w-full sm:w-auto min-h-10 gap-1.5"
                >
                  <LifeBuoy className="size-3.5" aria-hidden="true" />
                  <span>{tReq("dispute.requestAssistanceButton")}</span>
                </Button>
              </div>
            ) : (
              <form
                onSubmit={handleOpenDispute}
                data-open-dispute-form="true"
                className="space-y-3 rounded-xl border border-border/80 bg-card p-3.5 sm:p-4"
              >
                <div className="space-y-0.5">
                  <p className="text-xs font-bold text-foreground">
                    {tReq("dispute.formTitle")}
                  </p>
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {tReq("dispute.formSubtitle")}
                  </p>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="dispute-category" className="text-xs font-semibold">
                    {tReq("dispute.categoryLabel")}
                  </Label>
                  <Select
                    value={reasonCategory}
                    onValueChange={(v) =>
                      setReasonCategory(v as DisputeReasonCategory)
                    }
                    disabled={isSubmitting}
                  >
                    <SelectTrigger
                      id="dispute-category"
                      className="min-h-10 bg-surface"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {DISPUTE_REASON_CATEGORIES.map((cat) => (
                        <SelectItem key={cat} value={cat}>
                          {tReq(`dispute.categories.${cat}`)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="dispute-summary" className="text-xs font-semibold">
                    {tReq("dispute.summaryLabel")}
                  </Label>
                  <Textarea
                    id="dispute-summary"
                    rows={3}
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                    placeholder={tReq("dispute.summaryPlaceholder")}
                    disabled={isSubmitting}
                  />
                </div>

                <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isSubmitting}
                    onClick={() => {
                      setIsFormOpen(false);
                      setErrorMessage(null);
                    }}
                    className="w-full sm:w-auto min-h-10"
                  >
                    {tReq("keepRequest")}
                  </Button>
                  <Button
                    type="submit"
                    variant="destructive"
                    size="sm"
                    isLoading={isSubmitting}
                    className="w-full sm:w-auto min-h-10 gap-1.5"
                  >
                    <ShieldAlert className="size-3.5" aria-hidden="true" />
                    <span>{tReq("dispute.submitAssistanceButton")}</span>
                  </Button>
                </div>
              </form>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
