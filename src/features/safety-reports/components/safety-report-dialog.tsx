"use client";

import * as React from "react";
import { AlertCircle, CheckCircle2, Flag, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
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
import type { Locale } from "@/types";
import type {
  SafetyReportCategory,
  SafetyReportTargetType,
} from "@/types/dispute";
import { submitSafetyReportAction } from "../actions";
import {
  SAFETY_REPORT_CATEGORIES,
  SAFETY_REPORT_MIN_DESC_LENGTH,
} from "../constants";

export interface SafetyReportDialogProps {
  targetType: SafetyReportTargetType;
  targetId?: string | null;
  locale: Locale;
  className?: string;
}

/**
 * Subtle, non-dominant general safety reporting dialog (WP05).
 * Clearly separates platform safety reports from transaction disputes and
 * communicates that reports are reviewed neutrally with zero automatic penalties.
 */
export function SafetyReportDialog({
  targetType,
  targetId = null,
  locale,
  className,
}: SafetyReportDialogProps) {
  const t = useTranslations("SafetyReports");

  const [open, setOpen] = React.useState(false);
  const [category, setCategory] =
    React.useState<SafetyReportCategory>("misleading_service");
  const [description, setDescription] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [submittedCaseNumber, setSubmittedCaseNumber] = React.useState<
    string | null
  >(null);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;
    setErrorMessage(null);

    if (description.trim().length < SAFETY_REPORT_MIN_DESC_LENGTH) {
      setErrorMessage(t("feedback.descriptionRequired"));
      return;
    }

    setIsSubmitting(true);
    try {
      const result = await submitSafetyReportAction(
        {
          targetType,
          targetId,
          category,
          description: description.trim(),
        },
        locale,
      );
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }
      setSubmittedCaseNumber(result.data.caseNumber);
      setDescription("");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          setErrorMessage(null);
          setSubmittedCaseNumber(null);
        }
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={
            className ??
            "gap-1.5 text-xs text-muted-foreground hover:text-foreground h-8 px-2.5"
          }
          data-safety-report-trigger="true"
        >
          <Flag className="size-3.5" aria-hidden="true" />
          <span>{t("triggerLabel")}</span>
        </Button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
            <span>{t("dialogTitle")}</span>
          </DialogTitle>
          <DialogDescription className="text-xs leading-relaxed">
            {t("dialogDescription")}
          </DialogDescription>
        </DialogHeader>

        {submittedCaseNumber ? (
          <div className="space-y-3 py-2">
            <Alert variant="success">
              <CheckCircle2 className="size-4" aria-hidden="true" />
              <AlertDescription className="text-xs leading-relaxed">
                {t("feedback.submittedSuccess", {
                  caseNumber: submittedCaseNumber,
                })}
              </AlertDescription>
            </Alert>
            <DialogFooter>
              <Button
                type="button"
                size="sm"
                onClick={() => setOpen(false)}
              >
                {t("closeButton")}
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            {errorMessage && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" aria-hidden="true" />
                <AlertDescription className="text-xs">
                  {errorMessage}
                </AlertDescription>
              </Alert>
            )}

            <div className="rounded-lg border border-border/75 bg-muted/30 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
              {t("neutralReviewNotice")}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="safety-report-category" className="text-xs font-medium">
                {t("categoryLabel")}
              </Label>
              <Select
                value={category}
                onValueChange={(v) => setCategory(v as SafetyReportCategory)}
                disabled={isSubmitting}
              >
                <SelectTrigger id="safety-report-category" className="text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {SAFETY_REPORT_CATEGORIES.map((cat) => (
                    <SelectItem key={cat} value={cat} className="text-xs">
                      {t(`categories.${cat}`)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="safety-report-desc" className="text-xs font-medium">
                {t("descriptionLabel")}
              </Label>
              <Textarea
                id="safety-report-desc"
                rows={4}
                minLength={SAFETY_REPORT_MIN_DESC_LENGTH}
                maxLength={2000}
                required
                disabled={isSubmitting}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t("descriptionPlaceholder")}
                className="text-xs"
              />
            </div>

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isSubmitting}
                onClick={() => setOpen(false)}
              >
                {t("cancelButton")}
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={isSubmitting}
                data-submit-safety-report="true"
              >
                {t("submitButton")}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
