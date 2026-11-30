"use client";

import * as React from "react";
import { AlertTriangle, Ban, CheckCircle2, ShieldCheck } from "lucide-react";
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
import { Textarea } from "@/components/ui/textarea";
import { useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale, UpdateUserStatusResult, UserAccountStatus } from "@/types";
import { updateUserAccountStatusAction } from "../actions/user-management-actions";
import { MAX_SUSPENSION_REASON_LENGTH } from "../lib/user-management-validation";

export interface UserStatusControlProps {
  targetUserId: string;
  targetUserName: string;
  currentStatus: UserAccountStatus;
  currentAdminId: string;
  locale?: Locale;
  compact?: boolean;
  className?: string;
  onStatusChanged?: (result: UpdateUserStatusResult) => void;
}

export function UserStatusControl({
  targetUserId,
  targetUserName,
  currentStatus,
  currentAdminId,
  locale = "ar",
  compact = false,
  className,
  onStatusChanged,
}: UserStatusControlProps) {
  const t = useTranslations("AdminUsers");
  const router = useRouter();

  const [open, setOpen] = React.useState(false);
  const [reason, setReason] = React.useState("");
  const [isPending, setIsPending] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const isSuspended = currentStatus === "suspended";
  const nextStatus: UserAccountStatus = isSuspended ? "active" : "suspended";
  const isSelfSuspendBlocked =
    targetUserId === currentAdminId && nextStatus === "suspended";

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setErrorMsg(null);
      setReason("");
    }
  };

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isPending || isSelfSuspendBlocked) return;

    setIsPending(true);
    setErrorMsg(null);

    try {
      const response = await updateUserAccountStatusAction(
        {
          targetUserId,
          newStatus: nextStatus,
          reason: reason.trim() || undefined,
        },
        locale,
      );

      if (!response.success) {
        setErrorMsg(response.error.message);
        return;
      }

      setOpen(false);
      setReason("");
      onStatusChanged?.(response.data);
      router.refresh();
    } catch {
      setErrorMsg(t("feedback.statusUpdateError"));
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {isSuspended ? (
          <Button
            type="button"
            variant="outline"
            size={compact ? "sm" : "default"}
            className={cn(
              "gap-1.5 border-success/40 bg-success-subtle text-success-subtle-foreground hover:bg-success/20",
              className,
            )}
          >
            <CheckCircle2 className="size-4" />
            <span>{t("statusControl.reactivateButton")}</span>
          </Button>
        ) : (
          <Button
            type="button"
            variant="destructive"
            size={compact ? "sm" : "default"}
            disabled={isSelfSuspendBlocked}
            title={
              isSelfSuspendBlocked
                ? t("statusControl.selfSuspendDisabledHint")
                : undefined
            }
            className={cn("gap-1.5", className)}
          >
            <Ban className="size-4" />
            <span>{t("statusControl.suspendButton")}</span>
          </Button>
        )}
      </DialogTrigger>

      <DialogContent className="sm:max-w-md">
        <form onSubmit={handleConfirm} className="space-y-4">
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2">
              {isSuspended ? (
                <div className="flex size-9 items-center justify-center rounded-lg bg-success-subtle text-success-subtle-foreground">
                  <ShieldCheck className="size-5" />
                </div>
              ) : (
                <div className="flex size-9 items-center justify-center rounded-lg bg-destructive/15 text-destructive">
                  <AlertTriangle className="size-5" />
                </div>
              )}
              <DialogTitle>
                {isSuspended
                  ? t("statusControl.reactivateDialogTitle")
                  : t("statusControl.suspendDialogTitle")}
              </DialogTitle>
            </div>
            <DialogDescription>
              {isSuspended
                ? t("statusControl.reactivateDialogDesc", { name: targetUserName })
                : t("statusControl.suspendDialogDesc", { name: targetUserName })}
            </DialogDescription>
          </DialogHeader>

          {!isSuspended ? (
            <Alert variant="warning">
              <AlertTriangle className="size-4" />
              <AlertDescription className="text-xs">
                {t("statusControl.suspendEffectsNotice")}
              </AlertDescription>
            </Alert>
          ) : (
            <Alert variant="info">
              <ShieldCheck className="size-4" />
              <AlertDescription className="text-xs">
                {t("statusControl.reactivateEffectsNotice")}
              </AlertDescription>
            </Alert>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor={`status-reason-${targetUserId}`} className="text-xs font-medium">
                {t("statusControl.reasonLabel")}
              </Label>
              <span className="text-[11px] tabular-nums text-muted-foreground">
                {reason.length}/{MAX_SUSPENSION_REASON_LENGTH}
              </span>
            </div>
            <Textarea
              id={`status-reason-${targetUserId}`}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={MAX_SUSPENSION_REASON_LENGTH}
              rows={3}
              placeholder={
                isSuspended
                  ? t("statusControl.reactivateReasonPlaceholder")
                  : t("statusControl.suspendReasonPlaceholder")
              }
              disabled={isPending}
            />
            <p className="text-[11px] text-muted-foreground">
              {t("statusControl.auditTrailNotice")}
            </p>
          </div>

          {errorMsg && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{errorMsg}</AlertDescription>
            </Alert>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => handleOpenChange(false)}
              disabled={isPending}
              className="min-h-11 sm:min-h-10"
            >
              {t("statusControl.cancelButton")}
            </Button>
            <Button
              type="submit"
              variant={isSuspended ? "default" : "destructive"}
              isLoading={isPending}
              disabled={isPending || isSelfSuspendBlocked}
              className="min-h-11 gap-1.5 sm:min-h-10"
            >
              <span>
                {isPending
                  ? t("statusControl.submitting")
                  : isSuspended
                    ? t("statusControl.confirmReactivate")
                    : t("statusControl.confirmSuspend")}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
