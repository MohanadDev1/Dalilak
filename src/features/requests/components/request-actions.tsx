"use client";

import * as React from "react";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  PlayCircle,
  ShieldAlert,
  ThumbsUp,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/typography";
import { useRouter } from "@/lib/i18n/navigation";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import type { Locale } from "@/types";
import {
  getAllowedStatusTransitions,
  isTerminalRequestStatus,
  normalizeRequestStatus,
  type RequestActorRole,
  type RequestStatus,
} from "@/types/request-status";
import type { ServiceRequest } from "@/types/service-request";
import { updateRequestStatusAction } from "../actions/request-status-actions";

export interface RequestActionsProps {
  requestId: string;
  currentStatus: RequestStatus;
  role: RequestActorRole;
  locale?: Locale;
  onStatusUpdated?: (updated: ServiceRequest) => void;
}

export function RequestActions({
  requestId,
  currentStatus,
  role,
  locale = "ar",
  onStatusUpdated,
}: RequestActionsProps) {
  const tReq = useTranslations("Requests");
  const router = useRouter();

  const [status, setStatus] = React.useState<RequestStatus>(() =>
    normalizeRequestStatus(currentStatus),
  );
  const [confirmingTarget, setConfirmingTarget] =
    React.useState<RequestStatus | null>(null);
  const [isUpdating, setIsUpdating] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null,
  );

  // Sync local status if prop updates from server refresh
  React.useEffect(() => {
    setStatus(normalizeRequestStatus(currentStatus));
  }, [currentStatus]);

  const allowedTransitions = getAllowedStatusTransitions(status, role);
  const isTerminal = isTerminalRequestStatus(status);

  const statusLabels: Record<RequestStatus, string> = {
    pending: tReq("statusPending"),
    accepted: tReq("statusAccepted"),
    rejected: tReq("statusRejected"),
    in_progress: tReq("statusInProgress"),
    completed: tReq("statusCompleted"),
    cancelled: tReq("statusCancelled"),
  };

  const updateLockRef = React.useRef(false);

  const executeTransition = async (targetStatus: RequestStatus) => {
    if (isUpdating || updateLockRef.current) return;
    updateLockRef.current = true;
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsUpdating(true);

    try {
      const result = await updateRequestStatusAction(
        { request_id: requestId, new_status: targetStatus },
        locale,
        role,
      );

      if (!result.success) {
        setErrorMessage(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
            fallback: tReq("feedback.genericError"),
          }),
        );
        return;
      }

      const nextStatus = normalizeRequestStatus(result.data.status);
      setStatus(nextStatus);
      setConfirmingTarget(null);
      setSuccessMessage(
        nextStatus === "cancelled"
          ? tReq("feedback.requestCancelled")
          : tReq("feedback.statusUpdated"),
      );
      onStatusUpdated?.(result.data);
      router.refresh();
    } catch (err: unknown) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestActions.updateStatus",
      });
      setErrorMessage(
        resolveUserFacingErrorMessage(err, locale, {
          fallback: tReq("feedback.genericError"),
        }),
      );
    } finally {
      updateLockRef.current = false;
      setIsUpdating(false);
    }
  };

  return (
    <Card
      id="request-actions-panel"
      className="scroll-mt-24 border border-border/90 bg-emerald-card-gradient shadow-xs"
    >
      <CardHeader className="px-4 pt-4 pb-2.5 sm:px-6 sm:pt-6 sm:pb-3">
        <CardTitle className="text-sm font-semibold text-foreground">
          {tReq("actionsCardTitle")}
        </CardTitle>
        <Text variant="muted" className="text-xs">
          {role === "customer"
            ? tReq("actionsCardDescCustomer")
            : tReq("actionsCardDescProvider")}
        </Text>
      </CardHeader>

      <CardContent className="px-4 pb-4 sm:px-6 sm:pb-6 space-y-3.5 sm:space-y-4">
        {errorMessage && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" />
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        )}

        {successMessage && (
          <div className="flex items-center gap-2 rounded-lg border border-success/40 bg-success-subtle p-3 text-xs font-medium text-success-subtle-foreground">
            <CheckCircle2 className="size-4 shrink-0 text-success-subtle-foreground" />
            <span>{successMessage}</span>
          </div>
        )}

        {/* Confirmation Dialog Box for destructive/final transitions */}
        {confirmingTarget && (
          <div className="rounded-xl border border-warning/40 bg-warning-subtle p-4 space-y-3">
            <div className="flex items-start gap-2.5">
              <ShieldAlert className="size-4 text-warning-subtle-foreground shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-xs font-semibold text-foreground">
                  {confirmingTarget === "cancelled"
                    ? tReq("confirmCancelTitle")
                    : confirmingTarget === "rejected"
                      ? tReq("confirmRejectTitle")
                      : tReq("confirmCompleteTitle")}
                </p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {confirmingTarget === "cancelled"
                    ? tReq("confirmCancelDesc")
                    : confirmingTarget === "rejected"
                      ? tReq("confirmRejectDesc")
                      : tReq("confirmCompleteDesc")}
                </p>
              </div>
            </div>

            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isUpdating}
                onClick={() => setConfirmingTarget(null)}
                className="w-full sm:w-auto min-h-11 sm:min-h-9"
              >
                {tReq("keepRequest")}
              </Button>
              <Button
                type="button"
                variant={
                  confirmingTarget === "cancelled" ||
                  confirmingTarget === "rejected"
                    ? "destructive"
                    : "default"
                }
                size="sm"
                isLoading={isUpdating}
                onClick={() => executeTransition(confirmingTarget)}
                className="w-full sm:w-auto min-h-11 sm:min-h-9 gap-1.5"
              >
                <span>
                  {isUpdating
                    ? tReq("updatingStatus")
                    : tReq("confirmAction")}
                </span>
              </Button>
            </div>
          </div>
        )}

        {/* Primary Action Buttons */}
        {!confirmingTarget && allowedTransitions.length > 0 && (
          <div className="flex flex-col gap-2.5">
            {role === "provider" && status === "pending" && (
              <>
                <Button
                  type="button"
                  isLoading={isUpdating}
                  onClick={() => executeTransition("accepted")}
                  className="w-full min-h-11 gap-2"
                >
                  {!isUpdating && (
                    <ThumbsUp className="size-4" aria-hidden="true" />
                  )}
                  <span>{tReq("acceptRequest")}</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  disabled={isUpdating}
                  onClick={() => setConfirmingTarget("rejected")}
                  className="w-full min-h-11 gap-2 border-destructive/40 text-destructive-subtle-foreground hover:border-destructive/60 hover:bg-destructive-subtle hover:text-destructive-subtle-foreground"
                >
                  <XCircle className="size-4" aria-hidden="true" />
                  <span>{tReq("rejectRequest")}</span>
                </Button>
              </>
            )}

            {role === "provider" && status === "accepted" && (
              <>
                <Button
                  type="button"
                  isLoading={isUpdating}
                  onClick={() => executeTransition("in_progress")}
                  className="w-full min-h-11 gap-2"
                >
                  {!isUpdating && (
                    <PlayCircle className="size-4" aria-hidden="true" />
                  )}
                  <span>{tReq("startProgress")}</span>
                </Button>

                <Button
                  type="button"
                  variant="outline"
                  disabled={isUpdating}
                  onClick={() => setConfirmingTarget("completed")}
                  className="w-full min-h-11 gap-2 border-success/40 text-success-subtle-foreground hover:border-success/60 hover:bg-success-subtle hover:text-success-subtle-foreground"
                >
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                  <span>{tReq("markCompleted")}</span>
                </Button>
              </>
            )}

            {role === "provider" && status === "in_progress" && (
              <Button
                type="button"
                isLoading={isUpdating}
                onClick={() => setConfirmingTarget("completed")}
                className="w-full min-h-11 gap-2"
              >
                {!isUpdating && (
                  <CheckCircle2 className="size-4" aria-hidden="true" />
                )}
                <span>{tReq("markCompleted")}</span>
              </Button>
            )}

            {role === "customer" && status === "pending" && (
              <Button
                type="button"
                variant="outline"
                disabled={isUpdating}
                onClick={() => setConfirmingTarget("cancelled")}
                className="w-full min-h-11 gap-2 border-destructive/40 text-destructive-subtle-foreground hover:border-destructive/60 hover:bg-destructive-subtle hover:text-destructive-subtle-foreground"
              >
                <Ban className="size-4" aria-hidden="true" />
                <span>{tReq("cancelRequest")}</span>
              </Button>
            )}
          </div>
        )}

        {/* Read-only notice when no transitions are permitted */}
        {allowedTransitions.length === 0 && (
          <div className="rounded-lg border border-border/70 bg-muted/40 p-3 text-xs text-muted-foreground leading-relaxed">
            {isTerminal
              ? tReq("terminalStatusNotice", { status: statusLabels[status] })
              : tReq("customerCannotCancelNotice", {
                  status: statusLabels[status],
                })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
