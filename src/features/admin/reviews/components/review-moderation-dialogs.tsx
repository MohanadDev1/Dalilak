"use client";

import * as React from "react";
import {
  AlertTriangle,
  Eye,
  EyeOff,
  Loader2,
  ShieldAlert,
  Star,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { Locale } from "@/types";
import {
  deleteAdminReviewAction,
  hideAdminReviewAction,
  unhideAdminReviewAction,
} from "../actions/review-admin-actions";
import {
  ADMIN_REVIEW_REASON_MAX,
  ADMIN_REVIEW_REASON_MIN,
  isValidDeleteConfirmationToken,
} from "../lib/review-admin-schemas";
import type {
  AdminReviewListItem,
  DeleteAdminReviewResult,
  HideAdminReviewResult,
  UnhideAdminReviewResult,
} from "../types";

function ReviewReadOnlySnapshot({
  review,
  locale,
}: {
  review: AdminReviewListItem;
  locale: Locale;
}) {
  const t = useTranslations("AdminReviews");

  return (
    <div className="space-y-2 rounded-xl border border-border/80 bg-surface/65 p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="font-semibold text-foreground">
            {review.customer.fullName}
          </div>
          <div className="text-[11px] text-muted-foreground">
            {t("dialogs.providerLabel")}: {review.provider.displayName}
          </div>
        </div>
        <div className="flex items-center gap-1 rounded-full border border-warning/35 bg-warning-subtle/60 px-2 py-0.5 font-numeric text-xs font-semibold text-warning-subtle-foreground">
          <Star className="size-3.5 fill-current" aria-hidden="true" />
          <span>{review.rating} / 5</span>
        </div>
      </div>

      <p className="whitespace-pre-wrap break-words rounded-lg border border-border/60 bg-background/80 p-2.5 text-xs leading-relaxed text-foreground">
        {review.comment}
      </p>

      <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <span>{t("dialogs.immutableNotice")}</span>
        <span className="tabular-nums">
          {new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
            year: "numeric",
            month: "short",
            day: "numeric",
          }).format(new Date(review.createdAt))}
        </span>
      </div>
    </div>
  );
}

interface HideReviewDialogProps {
  review: AdminReviewListItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale: Locale;
  onSuccess: (result: HideAdminReviewResult) => void;
}

export function HideReviewDialog({
  review,
  open,
  onOpenChange,
  locale,
  onSuccess,
}: HideReviewDialogProps) {
  const t = useTranslations("AdminReviews");
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [isPending, setIsPending] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setReason("");
      setError(null);
      setIsPending(false);
    }
  }, [open, review?.id]);

  const trimmedLength = reason.trim().length;
  const isValid =
    trimmedLength >= ADMIN_REVIEW_REASON_MIN &&
    trimmedLength <= ADMIN_REVIEW_REASON_MAX;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!review || isPending) return;

    if (trimmedLength === 0) {
      setError(t("validation.reasonRequired"));
      return;
    }
    if (trimmedLength < ADMIN_REVIEW_REASON_MIN) {
      setError(t("validation.reasonMinLength"));
      return;
    }

    setError(null);
    setIsPending(true);
    try {
      const res = await hideAdminReviewAction(
        { reviewId: review.id, reason: reason.trim() },
        locale,
      );
      if (!res.success) {
        setError(res.error.message);
        return;
      }
      onOpenChange(false);
      onSuccess(res.data);
    } catch {
      setError(t("feedback.genericError"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <EyeOff
              className="size-4 text-warning-subtle-foreground"
              aria-hidden="true"
            />
            <span>{t("dialogs.hide.title")}</span>
          </DialogTitle>
          <DialogDescription>{t("dialogs.hide.description")}</DialogDescription>
        </DialogHeader>

        {review && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <ReviewReadOnlySnapshot review={review} locale={locale} />

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="hide-review-reason">
                  {t("dialogs.hide.reasonLabel")}
                </Label>
                <span className="font-numeric text-[11px] text-muted-foreground">
                  {trimmedLength} / {ADMIN_REVIEW_REASON_MAX}
                </span>
              </div>
              <Textarea
                id="hide-review-reason"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={t("dialogs.hide.reasonPlaceholder")}
                rows={3}
                maxLength={ADMIN_REVIEW_REASON_MAX}
                disabled={isPending}
                required
              />
              <p className="text-[11px] text-muted-foreground">
                {t("dialogs.hide.reasonHelp")}
              </p>
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertTriangle className="size-4" aria-hidden="true" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={isPending}
              >
                {t("actions.cancel")}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={isPending || !isValid}
                className="gap-1.5"
              >
                {isPending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <EyeOff className="size-4" aria-hidden="true" />
                )}
                <span>{t("dialogs.hide.confirm")}</span>
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

interface UnhideReviewDialogProps {
  review: AdminReviewListItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale: Locale;
  onSuccess: (result: UnhideAdminReviewResult) => void;
}

export function UnhideReviewDialog({
  review,
  open,
  onOpenChange,
  locale,
  onSuccess,
}: UnhideReviewDialogProps) {
  const t = useTranslations("AdminReviews");
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [isPending, setIsPending] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setReason("");
      setError(null);
      setIsPending(false);
    }
  }, [open, review?.id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!review || isPending) return;

    setError(null);
    setIsPending(true);
    try {
      const res = await unhideAdminReviewAction(
        {
          reviewId: review.id,
          reason: reason.trim() || undefined,
        },
        locale,
      );
      if (!res.success) {
        setError(res.error.message);
        return;
      }
      onOpenChange(false);
      onSuccess(res.data);
    } catch {
      setError(t("feedback.genericError"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Eye
              className="size-4 text-success-subtle-foreground"
              aria-hidden="true"
            />
            <span>{t("dialogs.unhide.title")}</span>
          </DialogTitle>
          <DialogDescription>
            {t("dialogs.unhide.description")}
          </DialogDescription>
        </DialogHeader>

        {review && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <ReviewReadOnlySnapshot review={review} locale={locale} />

            {review.moderationReason && (
              <div className="rounded-lg border border-warning/35 bg-warning-subtle/35 p-3 text-xs">
                <div className="font-semibold text-foreground">
                  {t("dialogs.unhide.previousReasonLabel")}
                </div>
                <p className="mt-1 text-muted-foreground">
                  {review.moderationReason}
                </p>
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="unhide-review-reason">
                  {t("dialogs.unhide.reasonLabel")}
                </Label>
                <span className="font-numeric text-[11px] text-muted-foreground">
                  {reason.trim().length} / {ADMIN_REVIEW_REASON_MAX}
                </span>
              </div>
              <Textarea
                id="unhide-review-reason"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={t("dialogs.unhide.reasonPlaceholder")}
                rows={2}
                maxLength={ADMIN_REVIEW_REASON_MAX}
                disabled={isPending}
              />
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertTriangle className="size-4" aria-hidden="true" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={isPending}
              >
                {t("actions.cancel")}
              </Button>
              <Button
                type="submit"
                disabled={isPending}
                className="gap-1.5"
              >
                {isPending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Eye className="size-4" aria-hidden="true" />
                )}
                <span>{t("dialogs.unhide.confirm")}</span>
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

interface DeleteReviewDialogProps {
  review: AdminReviewListItem | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  locale: Locale;
  onSuccess: (result: DeleteAdminReviewResult) => void;
}

export function DeleteReviewDialog({
  review,
  open,
  onOpenChange,
  locale,
  onSuccess,
}: DeleteReviewDialogProps) {
  const t = useTranslations("AdminReviews");
  const [reason, setReason] = React.useState("");
  const [confirmed, setConfirmed] = React.useState(false);
  const [confirmationText, setConfirmationText] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [isPending, setIsPending] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      setReason("");
      setConfirmed(false);
      setConfirmationText("");
      setError(null);
      setIsPending(false);
    }
  }, [open, review?.id]);

  const trimmedReason = reason.trim();
  const isReasonValid =
    trimmedReason.length >= ADMIN_REVIEW_REASON_MIN &&
    trimmedReason.length <= ADMIN_REVIEW_REASON_MAX;
  const isWordValid = isValidDeleteConfirmationToken(confirmationText);
  const canSubmit = isReasonValid && confirmed && isWordValid;

  const expectedWord = locale === "ar" ? "حذف" : "DELETE";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!review || isPending) return;

    if (!isReasonValid) {
      setError(
        trimmedReason.length === 0
          ? t("validation.reasonRequired")
          : t("validation.reasonMinLength"),
      );
      return;
    }
    if (!confirmed) {
      setError(t("validation.confirmationRequired"));
      return;
    }
    if (!isWordValid) {
      setError(t("validation.confirmationWordMismatch"));
      return;
    }

    setError(null);
    setIsPending(true);
    try {
      const res = await deleteAdminReviewAction(
        {
          reviewId: review.id,
          reason: trimmedReason,
          confirmed: true,
          confirmationText: confirmationText.trim(),
        },
        locale,
      );
      if (!res.success) {
        setError(res.error.message);
        return;
      }
      onOpenChange(false);
      onSuccess(res.data);
    } catch {
      setError(t("feedback.genericError"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-destructive">
            <ShieldAlert className="size-4" aria-hidden="true" />
            <span>{t("dialogs.delete.title")}</span>
          </DialogTitle>
          <DialogDescription>
            {t("dialogs.delete.description")}
          </DialogDescription>
        </DialogHeader>

        {review && (
          <form onSubmit={handleSubmit} className="space-y-4">
            <Alert variant="destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
              <AlertDescription className="text-xs">
                {t("dialogs.delete.irreversibleWarning")}
              </AlertDescription>
            </Alert>

            <ReviewReadOnlySnapshot review={review} locale={locale} />

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="delete-review-reason">
                  {t("dialogs.delete.reasonLabel")}
                </Label>
                <span className="font-numeric text-[11px] text-muted-foreground">
                  {trimmedReason.length} / {ADMIN_REVIEW_REASON_MAX}
                </span>
              </div>
              <Textarea
                id="delete-review-reason"
                value={reason}
                onChange={(e) => {
                  setReason(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={t("dialogs.delete.reasonPlaceholder")}
                rows={3}
                maxLength={ADMIN_REVIEW_REASON_MAX}
                disabled={isPending}
                required
              />
            </div>

            {/* Double Confirmation Step 1: Explicit acknowledgement checkbox */}
            <label
              htmlFor="delete-review-confirm-checkbox"
              className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs"
            >
              <input
                id="delete-review-confirm-checkbox"
                type="checkbox"
                checked={confirmed}
                onChange={(e) => {
                  setConfirmed(e.target.checked);
                  if (error) setError(null);
                }}
                disabled={isPending}
                className="mt-0.5 size-4 shrink-0 rounded border-destructive/60 accent-destructive"
              />
              <span className="leading-relaxed text-foreground">
                {t("dialogs.delete.checkboxLabel")}
              </span>
            </label>

            {/* Double Confirmation Step 2: Typed confirmation token */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label htmlFor="delete-review-confirm-word">
                  {t("dialogs.delete.typeWordLabel", { word: expectedWord })}
                </Label>
                <Badge variant="outline" className="font-mono text-[10px]">
                  {expectedWord}
                </Badge>
              </div>
              <Input
                id="delete-review-confirm-word"
                value={confirmationText}
                onChange={(e) => {
                  setConfirmationText(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={expectedWord}
                autoComplete="off"
                disabled={isPending}
                required
              />
            </div>

            {error && (
              <Alert variant="destructive">
                <AlertTriangle className="size-4" aria-hidden="true" />
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}

            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={isPending}
              >
                {t("actions.cancel")}
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={isPending || !canSubmit}
                className="gap-1.5"
              >
                {isPending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Trash2 className="size-4" aria-hidden="true" />
                )}
                <span>{t("dialogs.delete.confirm")}</span>
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
