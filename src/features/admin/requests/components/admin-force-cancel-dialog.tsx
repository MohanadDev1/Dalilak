"use client";

import * as React from "react";
import { AlertTriangle, Ban, Loader2 } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import type { Locale } from "@/types";
import { forceCancelAdminServiceRequestAction } from "../actions/request-admin-actions";
import { MIN_ADMIN_FORCE_CANCEL_REASON_LENGTH } from "../lib/request-admin-schemas";
import type { AdminRequestStatus } from "../types";

export interface AdminForceCancelTarget {
  id: string;
  status: AdminRequestStatus;
  serviceTitle: string;
  customerName: string;
  providerName: string;
}

export interface AdminForceCancelDialogProps {
  open: boolean;
  target: AdminForceCancelTarget | null;
  locale: Locale;
  onOpenChange: (open: boolean) => void;
  onSuccess: (message: string) => void;
}

export function AdminForceCancelDialog({
  open,
  target,
  locale,
  onOpenChange,
  onSuccess,
}: AdminForceCancelDialogProps) {
  const t = useTranslations("AdminRequests");
  const [reason, setReason] = React.useState("");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [isPending, startTransition] = React.useTransition();

  React.useEffect(() => {
    if (open) {
      setReason("");
      setErrorMessage(null);
    }
  }, [open, target?.id]);

  if (!target) return null;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (isPending) return;
    setErrorMessage(null);

    const trimmed = reason.trim();
    if (!trimmed) {
      setErrorMessage(t("validation.reasonRequired"));
      return;
    }
    if (trimmed.length < MIN_ADMIN_FORCE_CANCEL_REASON_LENGTH) {
      setErrorMessage(t("validation.reasonMinLength"));
      return;
    }

    startTransition(async () => {
      const res = await forceCancelAdminServiceRequestAction(
        { requestId: target.id, reason: trimmed },
        locale,
      );
      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }
      onOpenChange(false);
      onSuccess(t("feedback.forceCancelledSuccess"));
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isPending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Ban className="size-5 shrink-0" aria-hidden="true" />
              {t("forceCancel.dialogTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("forceCancel.dialogDescription", {
                service: target.serviceTitle,
                customer: target.customerName,
                provider: target.providerName,
              })}
            </DialogDescription>
          </DialogHeader>

          <Alert variant="destructive">
            <AlertTriangle className="size-4" aria-hidden="true" />
            <AlertTitle>{t("forceCancel.warningTitle")}</AlertTitle>
            <AlertDescription className="space-y-1.5">
              <p>{t("forceCancel.warningDescription")}</p>
              <p className="font-medium">{t("forceCancel.chatDeletionWarning")}</p>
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
            <Label htmlFor="admin-force-cancel-reason">
              {t("forceCancel.reasonLabel")}{" "}
              <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="admin-force-cancel-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("forceCancel.reasonPlaceholder")}
              rows={4}
              maxLength={500}
              disabled={isPending}
              required
            />
            <p className="text-xs text-muted-foreground">
              {t("forceCancel.auditAndNotifyHint")}
            </p>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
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
              disabled={isPending}
              className="gap-2"
            >
              {isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Ban className="size-4" aria-hidden="true" />
              )}
              {t("forceCancel.confirmButton")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
