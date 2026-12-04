"use client";

import * as React from "react";
import { AlertTriangle, Gavel, Loader2, ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type {
  DisputeResolutionOutcome,
  Locale,
  RequestDisputeItem,
} from "@/types";
import { adminResolveRequestDisputeAction } from "../actions/request-admin-actions";
import {
  MAX_ADMIN_DISPUTE_NOTE_LENGTH,
  MIN_ADMIN_DISPUTE_NOTE_LENGTH,
} from "../lib/request-admin-schemas";

export interface AdminDisputeResolutionDialogProps {
  open: boolean;
  dispute: RequestDisputeItem | null;
  canExceptionalComplete: boolean;
  canCancelOrder: boolean;
  locale: Locale;
  onOpenChange: (open: boolean) => void;
  onSuccess: (message: string) => void;
}

export function AdminDisputeResolutionDialog({
  open,
  dispute,
  canExceptionalComplete,
  canCancelOrder,
  locale,
  onOpenChange,
  onSuccess,
}: AdminDisputeResolutionDialogProps) {
  const t = useTranslations("AdminRequests");
  const [outcome, setOutcome] = React.useState<DisputeResolutionOutcome>(
    "resume_normal_workflow",
  );
  const [resolutionNote, setResolutionNote] = React.useState("");
  const [keepEvidenceHold, setKeepEvidenceHold] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [isPending, startTransition] = React.useTransition();

  React.useEffect(() => {
    if (open) {
      setOutcome("resume_normal_workflow");
      setResolutionNote("");
      setKeepEvidenceHold(false);
      setErrorMessage(null);
    }
  }, [open, dispute?.id]);

  if (!dispute) return null;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (isPending) return;
    setErrorMessage(null);

    const trimmed = resolutionNote.trim();
    if (!trimmed) {
      setErrorMessage(t("validation.disputeNoteRequired"));
      return;
    }
    if (trimmed.length < MIN_ADMIN_DISPUTE_NOTE_LENGTH) {
      setErrorMessage(t("validation.disputeNoteMinLength"));
      return;
    }

    startTransition(async () => {
      const res = await adminResolveRequestDisputeAction(
        {
          disputeId: dispute.id,
          resolutionOutcome: outcome,
          resolutionNote: trimmed,
          keepEvidenceHold,
        },
        locale,
      );
      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }
      onOpenChange(false);
      onSuccess(t("feedback.disputeResolvedSuccess"));
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isPending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-foreground">
              <Gavel className="size-5 shrink-0 text-primary" aria-hidden="true" />
              {t("disputes.resolveDialogTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("disputes.resolveDialogDesc")}
            </DialogDescription>
          </DialogHeader>

          <Alert className="border-warning/50 bg-warning-subtle/30">
            <ShieldAlert
              className="size-4 text-warning-subtle-foreground"
              aria-hidden="true"
            />
            <AlertTitle className="text-xs font-semibold">
              {t("disputes.auditedWorkflowTitle")}
            </AlertTitle>
            <AlertDescription className="text-xs">
              {t("disputes.auditedWorkflowDesc")}
            </AlertDescription>
          </Alert>

          {errorMessage ? (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
              <AlertTitle>{t("feedback.errorBannerTitle")}</AlertTitle>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="admin-dispute-outcome">
              {t("disputes.outcomeLabel")}{" "}
              <span className="text-destructive">*</span>
            </Label>
            <Select
              value={outcome}
              onValueChange={(val) =>
                setOutcome(val as DisputeResolutionOutcome)
              }
              disabled={isPending}
            >
              <SelectTrigger id="admin-dispute-outcome">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="resume_normal_workflow">
                  {t("disputes.outcomes.resume_normal_workflow")}
                </SelectItem>
                <SelectItem value="dismiss_dispute">
                  {t("disputes.outcomes.dismiss_dispute")}
                </SelectItem>
                {canCancelOrder ? (
                  <SelectItem value="admin_cancel_order">
                    {t("disputes.outcomes.admin_cancel_order")}
                  </SelectItem>
                ) : null}
                <SelectItem
                  value="exceptional_complete_order"
                  disabled={!canExceptionalComplete}
                >
                  {t("disputes.outcomes.exceptional_complete_order")}
                </SelectItem>
              </SelectContent>
            </Select>
            {!canExceptionalComplete ? (
              <p className="text-[11px] text-muted-foreground">
                {t("disputes.exceptionalCompleteRequirementsHint")}
              </p>
            ) : null}
          </div>

          <div className="space-y-2">
            <Label htmlFor="admin-dispute-note">
              {t("disputes.resolutionNoteLabel")}{" "}
              <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="admin-dispute-note"
              value={resolutionNote}
              onChange={(e) => setResolutionNote(e.target.value)}
              placeholder={t("disputes.resolutionNotePlaceholder")}
              rows={4}
              maxLength={MAX_ADMIN_DISPUTE_NOTE_LENGTH}
              disabled={isPending}
              required
            />
          </div>

          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border/75 bg-muted/20 p-3 text-xs">
            <input
              type="checkbox"
              checked={keepEvidenceHold}
              onChange={(e) => setKeepEvidenceHold(e.target.checked)}
              disabled={isPending}
              className="mt-0.5 size-4 rounded border-border accent-primary"
            />
            <span className="leading-relaxed text-foreground">
              {t("disputes.keepEvidenceHoldCheckbox")}
            </span>
          </label>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isPending}
            >
              {t("actions.cancel")}
            </Button>
            <Button type="submit" disabled={isPending} className="gap-2">
              {isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Gavel className="size-4" aria-hidden="true" />
              )}
              {t("disputes.confirmResolutionButton")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
