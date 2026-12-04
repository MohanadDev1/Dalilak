"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { FormFieldError } from "@/components/shared/form-field-error";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import {
  reviewProviderVerificationAction,
  reviewQualificationAction,
  setAdminProviderPublicationStatusAction,
  setAdminProviderServiceRestrictionAction,
} from "../actions/provider-review-actions";
import {
  MIN_REJECTION_REASON_LENGTH,
  MIN_RESTRICTION_REASON_LENGTH,
} from "../lib/provider-review-schemas";
import type {
  AdminProviderReviewDecision,
  AdminQualificationReviewDecision,
} from "../types";

export interface ProviderVerificationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providerId: string;
  providerName: string;
  decision: AdminProviderReviewDecision;
  initialNotes?: string | null;
  locale: Locale;
  onCompleted: (message: string) => void;
}

export function ProviderVerificationDialog({
  open,
  onOpenChange,
  providerId,
  providerName,
  decision,
  initialNotes,
  locale,
  onCompleted,
}: ProviderVerificationDialogProps) {
  const t = useTranslations("AdminProviders");
  const [reason, setReason] = React.useState("");
  const [notes, setNotes] = React.useState(initialNotes ?? "");
  const [reasonError, setReasonError] = React.useState<string | null>(null);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  const requiresReason = decision === "reject" || decision === "revoke";

  React.useEffect(() => {
    if (!open) return;
    setReason("");
    setNotes(initialNotes ?? "");
    setReasonError(null);
    setSubmitError(null);
  }, [decision, initialNotes, open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedReason = reason.trim();
    if (requiresReason) {
      if (!trimmedReason) {
        setReasonError(t("validation.rejectionReasonRequired"));
        return;
      }
      if (trimmedReason.length < MIN_REJECTION_REASON_LENGTH) {
        setReasonError(t("validation.rejectionReasonMinLength"));
        return;
      }
    }

    setIsSubmitting(true);
    setReasonError(null);
    setSubmitError(null);

    try {
      const res = await reviewProviderVerificationAction(
        {
          providerId,
          decision,
          rejectionReason: requiresReason ? trimmedReason : null,
          verificationNotes: notes.trim() || null,
        },
        locale,
      );

      if (!res.success) {
        if (res.error.fieldErrors?.rejectionReason?.[0]) {
          setReasonError(res.error.fieldErrors.rejectionReason[0]);
        } else {
          setSubmitError(res.error.message);
        }
        return;
      }

      onOpenChange(false);
      onCompleted(
        decision === "approve"
          ? t("feedback.providerApproved")
          : decision === "reject"
            ? t("feedback.providerRejected")
            : t("feedback.providerRevoked"),
      );
    } catch {
      setSubmitError(t("feedback.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const title =
    decision === "approve"
      ? t("dialogs.approveTitle")
      : decision === "reject"
        ? t("dialogs.rejectTitle")
        : t("dialogs.revokeTitle");

  const description =
    decision === "approve"
      ? t("dialogs.approveDesc", { name: providerName })
      : decision === "reject"
        ? t("dialogs.rejectDesc", { name: providerName })
        : t("dialogs.revokeDesc", { name: providerName });

  const confirmLabel =
    decision === "approve"
      ? t("dialogs.approveConfirm")
      : decision === "reject"
        ? t("dialogs.rejectConfirm")
        : t("dialogs.revokeConfirm");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2">
              <div
                className={cn(
                  "flex size-9 items-center justify-center rounded-lg",
                  decision === "approve"
                    ? "bg-success-subtle text-success-subtle-foreground"
                    : decision === "reject"
                      ? "bg-destructive-subtle text-destructive-subtle-foreground"
                      : "bg-warning-subtle text-warning-subtle-foreground",
                )}
              >
                {decision === "approve" ? (
                  <ShieldCheck className="size-5" />
                ) : decision === "reject" ? (
                  <XCircle className="size-5" />
                ) : (
                  <ShieldAlert className="size-5" />
                )}
              </div>
              <DialogTitle>{title}</DialogTitle>
            </div>
            <DialogDescription className="text-xs leading-relaxed">
              {description}
            </DialogDescription>
          </DialogHeader>

          {requiresReason && (
            <div className="space-y-1.5">
              <Label
                htmlFor="provider-review-reason"
                required
                className="text-xs font-medium"
              >
                {t("dialogs.reasonLabel")}
              </Label>
              <Textarea
                id="provider-review-reason"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (reasonError) setReasonError(null);
                }}
                placeholder={t("dialogs.reasonPlaceholder")}
                rows={3}
                disabled={isSubmitting}
                aria-invalid={Boolean(reasonError)}
                aria-describedby={
                  reasonError ? "provider-review-reason-error" : undefined
                }
              />
              <FormFieldError
                id="provider-review-reason-error"
                message={reasonError}
              />
            </div>
          )}

          <div className="space-y-1.5">
            <Label
              htmlFor="provider-review-notes"
              className="text-xs font-medium"
            >
              {t("dialogs.notesLabel")}
            </Label>
            <Textarea
              id="provider-review-notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t("dialogs.notesPlaceholder")}
              rows={2}
              disabled={isSubmitting}
            />
          </div>

          <p className="rounded-lg border border-border/70 bg-muted/35 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
            {t("dialogs.auditNotice")}
          </p>

          {submitError && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">
                {submitError}
              </AlertDescription>
            </Alert>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t("dialogs.cancel")}
            </Button>
            <Button
              type="submit"
              variant={decision === "approve" ? "default" : "destructive"}
              disabled={isSubmitting}
              className="gap-1.5"
            >
              {isSubmitting && <Loader2 className="size-4 animate-spin" />}
              <span>{isSubmitting ? t("dialogs.submitting") : confirmLabel}</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface QualificationReviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  qualificationId: string | null;
  qualificationTitle: string;
  decision: AdminQualificationReviewDecision;
  locale: Locale;
  onCompleted: (message: string) => void;
}

export function QualificationReviewDialog({
  open,
  onOpenChange,
  qualificationId,
  qualificationTitle,
  decision,
  locale,
  onCompleted,
}: QualificationReviewDialogProps) {
  const t = useTranslations("AdminProviders");
  const [reason, setReason] = React.useState("");
  const [reasonError, setReasonError] = React.useState<string | null>(null);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setReason("");
    setReasonError(null);
    setSubmitError(null);
  }, [decision, open, qualificationId]);

  if (!qualificationId) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedReason = reason.trim();
    if (decision === "reject") {
      if (!trimmedReason) {
        setReasonError(t("validation.rejectionReasonRequired"));
        return;
      }
      if (trimmedReason.length < MIN_REJECTION_REASON_LENGTH) {
        setReasonError(t("validation.rejectionReasonMinLength"));
        return;
      }
    }

    setIsSubmitting(true);
    setReasonError(null);
    setSubmitError(null);

    try {
      const res = await reviewQualificationAction(
        {
          qualificationId,
          decision,
          rejectionReason: decision === "reject" ? trimmedReason : null,
        },
        locale,
      );

      if (!res.success) {
        if (res.error.fieldErrors?.rejectionReason?.[0]) {
          setReasonError(res.error.fieldErrors.rejectionReason[0]);
        } else {
          setSubmitError(res.error.message);
        }
        return;
      }

      onOpenChange(false);
      onCompleted(
        decision === "approve"
          ? t("feedback.qualificationApproved")
          : t("feedback.qualificationRejected"),
      );
    } catch {
      setSubmitError(t("feedback.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2">
              <div
                className={cn(
                  "flex size-9 items-center justify-center rounded-lg",
                  decision === "approve"
                    ? "bg-success-subtle text-success-subtle-foreground"
                    : "bg-destructive-subtle text-destructive-subtle-foreground",
                )}
              >
                {decision === "approve" ? (
                  <CheckCircle2 className="size-5" />
                ) : (
                  <AlertTriangle className="size-5" />
                )}
              </div>
              <DialogTitle>
                {decision === "approve"
                  ? t("dialogs.approveQualTitle")
                  : t("dialogs.rejectQualTitle")}
              </DialogTitle>
            </div>
            <DialogDescription className="text-xs leading-relaxed">
              {decision === "approve"
                ? t("dialogs.approveQualDesc", { title: qualificationTitle })
                : t("dialogs.rejectQualDesc", { title: qualificationTitle })}
            </DialogDescription>
          </DialogHeader>

          {decision === "reject" && (
            <div className="space-y-1.5">
              <Label
                htmlFor="qualification-rejection-reason"
                required
                className="text-xs font-medium"
              >
                {t("dialogs.reasonLabel")}
              </Label>
              <Textarea
                id="qualification-rejection-reason"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (reasonError) setReasonError(null);
                }}
                placeholder={t("dialogs.reasonPlaceholder")}
                rows={3}
                disabled={isSubmitting}
                aria-invalid={Boolean(reasonError)}
                aria-describedby={
                  reasonError
                    ? "qualification-rejection-reason-error"
                    : undefined
                }
              />
              <FormFieldError
                id="qualification-rejection-reason-error"
                message={reasonError}
              />
            </div>
          )}

          <p className="rounded-lg border border-border/70 bg-muted/35 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
            {t("dialogs.auditNotice")}
          </p>

          {submitError && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">
                {submitError}
              </AlertDescription>
            </Alert>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t("dialogs.cancel")}
            </Button>
            <Button
              type="submit"
              variant={decision === "approve" ? "default" : "destructive"}
              disabled={isSubmitting}
              className="gap-1.5"
            >
              {isSubmitting && <Loader2 className="size-4 animate-spin" />}
              <span>
                {isSubmitting
                  ? t("dialogs.submitting")
                  : decision === "approve"
                    ? t("dialogs.approveQualConfirm")
                    : t("dialogs.rejectQualConfirm")}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface ProviderPublicationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providerId: string;
  providerName: string;
  targetIsPublished: boolean;
  locale: Locale;
  onCompleted: (message: string) => void;
}

export function ProviderPublicationDialog({
  open,
  onOpenChange,
  providerId,
  providerName,
  targetIsPublished,
  locale,
  onCompleted,
}: ProviderPublicationDialogProps) {
  const t = useTranslations("AdminProviders");
  const [reason, setReason] = React.useState("");
  const [reasonError, setReasonError] = React.useState<string | null>(null);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setReason("");
    setReasonError(null);
    setSubmitError(null);
  }, [open, targetIsPublished]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedReason = reason.trim();
    if (!targetIsPublished && trimmedReason.length < MIN_REJECTION_REASON_LENGTH) {
      setReasonError(t("validation.unpublishReasonRequired"));
      return;
    }

    setIsSubmitting(true);
    setReasonError(null);
    setSubmitError(null);

    try {
      const res = await setAdminProviderPublicationStatusAction(
        {
          providerId,
          isPublished: targetIsPublished,
          reason: trimmedReason || null,
        },
        locale,
      );

      if (!res.success) {
        if (res.error.fieldErrors?.reason?.[0]) {
          setReasonError(res.error.fieldErrors.reason[0]);
        } else {
          setSubmitError(res.error.message);
        }
        return;
      }

      onOpenChange(false);
      onCompleted(
        targetIsPublished
          ? t("feedback.profileRepublished")
          : t("feedback.profileUnpublished"),
      );
    } catch {
      setSubmitError(t("feedback.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2">
              <div
                className={cn(
                  "flex size-9 items-center justify-center rounded-lg",
                  targetIsPublished
                    ? "bg-info-subtle text-info-subtle-foreground"
                    : "bg-destructive-subtle text-destructive-subtle-foreground",
                )}
              >
                {targetIsPublished ? (
                  <Eye className="size-5" />
                ) : (
                  <EyeOff className="size-5" />
                )}
              </div>
              <DialogTitle>
                {targetIsPublished
                  ? t("dialogs.republishTitle")
                  : t("dialogs.unpublishTitle")}
              </DialogTitle>
            </div>
            <DialogDescription className="text-xs leading-relaxed">
              {targetIsPublished
                ? t("dialogs.republishDesc", { name: providerName })
                : t("dialogs.unpublishDesc", { name: providerName })}
            </DialogDescription>
          </DialogHeader>

          {!targetIsPublished && (
            <div className="space-y-1.5">
              <Label
                htmlFor="provider-unpublish-reason"
                required
                className="text-xs font-medium"
              >
                {t("dialogs.reasonLabel")}
              </Label>
              <Textarea
                id="provider-unpublish-reason"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (reasonError) setReasonError(null);
                }}
                placeholder={t("dialogs.reasonPlaceholder")}
                rows={3}
                disabled={isSubmitting}
                aria-invalid={Boolean(reasonError)}
                aria-describedby={
                  reasonError ? "provider-unpublish-reason-error" : undefined
                }
              />
              <FormFieldError
                id="provider-unpublish-reason-error"
                message={reasonError}
              />
            </div>
          )}

          {submitError && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">
                {submitError}
              </AlertDescription>
            </Alert>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t("dialogs.cancel")}
            </Button>
            <Button
              type="submit"
              variant={targetIsPublished ? "default" : "destructive"}
              disabled={isSubmitting}
              className="gap-1.5"
            >
              {isSubmitting && <Loader2 className="size-4 animate-spin" />}
              <span>
                {isSubmitting
                  ? t("dialogs.submitting")
                  : targetIsPublished
                    ? t("dialogs.republishConfirm")
                    : t("dialogs.unpublishConfirm")}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface ProviderServiceRestrictionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providerId: string;
  providerName: string;
  initialRestrictCreation: boolean;
  initialRestrictPublication: boolean;
  locale: Locale;
  onCompleted: (message: string) => void;
}

export function ProviderServiceRestrictionDialog({
  open,
  onOpenChange,
  providerId,
  providerName,
  initialRestrictCreation,
  initialRestrictPublication,
  locale,
  onCompleted,
}: ProviderServiceRestrictionDialogProps) {
  const t = useTranslations("AdminProviders");
  const [restrictCreation, setRestrictCreation] = React.useState(
    initialRestrictCreation,
  );
  const [restrictPublication, setRestrictPublication] = React.useState(
    initialRestrictPublication,
  );
  const [reason, setReason] = React.useState("");
  const [reasonError, setReasonError] = React.useState<string | null>(null);
  const [submitError, setSubmitError] = React.useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setRestrictCreation(initialRestrictCreation);
    setRestrictPublication(initialRestrictPublication);
    setReason("");
    setReasonError(null);
    setSubmitError(null);
  }, [initialRestrictCreation, initialRestrictPublication, open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    const trimmedReason = reason.trim();
    if (trimmedReason.length < MIN_RESTRICTION_REASON_LENGTH) {
      setReasonError(t("readiness.restrictionReasonRequired"));
      return;
    }

    setIsSubmitting(true);
    setReasonError(null);
    setSubmitError(null);

    try {
      const res = await setAdminProviderServiceRestrictionAction(
        {
          providerId,
          restrictCreation,
          restrictPublication,
          reason: trimmedReason,
        },
        locale,
      );

      if (!res.success) {
        if (res.error.fieldErrors?.reason?.[0]) {
          setReasonError(res.error.fieldErrors.reason[0]);
        } else {
          setSubmitError(res.error.message);
        }
        return;
      }

      onOpenChange(false);
      onCompleted(
        restrictCreation || restrictPublication
          ? t("readiness.restrictionAppliedFeedback")
          : t("readiness.restrictionLiftedFeedback"),
      );
    } catch {
      setSubmitError(t("feedback.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2">
              <div className="flex size-9 items-center justify-center rounded-lg bg-warning-subtle text-warning-subtle-foreground">
                <ShieldAlert className="size-5" />
              </div>
              <DialogTitle>{t("readiness.restrictionDialogTitle")}</DialogTitle>
            </div>
            <DialogDescription className="text-xs leading-relaxed">
              {t("readiness.restrictionDialogDesc", { name: providerName })}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface/65 p-3">
              <div className="space-y-0.5">
                <span className="block text-xs font-semibold text-foreground">
                  {t("readiness.restrictCreationLabel")}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {t("readiness.restrictCreationDesc")}
                </span>
              </div>
              <Switch
                aria-label={t("readiness.restrictCreationLabel")}
                checked={restrictCreation}
                disabled={isSubmitting}
                onCheckedChange={setRestrictCreation}
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface/65 p-3">
              <div className="space-y-0.5">
                <span className="block text-xs font-semibold text-foreground">
                  {t("readiness.restrictPublicationLabel")}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {t("readiness.restrictPublicationDesc")}
                </span>
              </div>
              <Switch
                aria-label={t("readiness.restrictPublicationLabel")}
                checked={restrictPublication}
                disabled={isSubmitting}
                onCheckedChange={setRestrictPublication}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label
              htmlFor="provider-service-restriction-reason"
              required
              className="text-xs font-medium"
            >
              {t("dialogs.reasonLabel")}
            </Label>
            <Textarea
              id="provider-service-restriction-reason"
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (reasonError) setReasonError(null);
              }}
              placeholder={t("readiness.restrictionReasonPlaceholder")}
              rows={3}
              disabled={isSubmitting}
              aria-invalid={Boolean(reasonError)}
              aria-describedby={
                reasonError
                  ? "provider-service-restriction-reason-error"
                  : undefined
              }
            />
            <FormFieldError
              id="provider-service-restriction-reason-error"
              message={reasonError}
            />
          </div>

          <p className="rounded-lg border border-border/70 bg-muted/35 p-2.5 text-[11px] leading-relaxed text-muted-foreground">
            {t("readiness.restrictionAuditNotice")}
          </p>

          {submitError && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">
                {submitError}
              </AlertDescription>
            </Alert>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t("dialogs.cancel")}
            </Button>
            <Button
              type="submit"
              variant={
                restrictCreation || restrictPublication
                  ? "destructive"
                  : "default"
              }
              disabled={isSubmitting}
              className="gap-1.5"
            >
              {isSubmitting && <Loader2 className="size-4 animate-spin" />}
              <span>
                {isSubmitting
                  ? t("dialogs.submitting")
                  : t("readiness.saveRestrictionsButton")}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
