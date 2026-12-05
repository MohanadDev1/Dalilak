"use client";

import * as React from "react";
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  Clock,
  Lock,
  MessageSquare,
  PackageCheck,
  PlayCircle,
  ShieldAlert,
  ThumbsUp,
  XCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Text } from "@/components/ui/typography";
import { formatTransferAmount } from "@/features/payments/utils";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import type { Locale } from "@/types";
import type { RequestPaymentGateSnapshot } from "@/types/payment";
import {
  getAllowedStatusTransitions,
  isTerminalRequestStatus,
  normalizeRequestStatus,
  type RequestActorRole,
  type RequestStatus,
} from "@/types/request-status";
import type { ServiceRequest } from "@/types/service-request";
import type { OrderStepId } from "../lib/order-steps";
import {
  startProviderRequestProgressAction,
  updateRequestStatusAction,
} from "../actions/request-status-actions";

export interface RequestActionsProps {
  requestId: string;
  currentStatus: RequestStatus;
  role: RequestActorRole;
  locale?: Locale;
  paymentGate?: RequestPaymentGateSnapshot | null;
  chatHref?: string;
  unreadChatCount?: number;
  compact?: boolean;
  onNavigateStep?: (step: OrderStepId) => void;
  onStatusUpdated?: (updated: ServiceRequest) => void;
}

export function RequestActions({
  requestId,
  currentStatus,
  role,
  locale = "ar",
  paymentGate,
  chatHref,
  unreadChatCount = 0,
  compact = false,
  onNavigateStep,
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
    delivered:
      role === "provider"
        ? tReq("statusDeliveredProvider")
        : tReq("statusDeliveredCustomer"),
    revision_requested: tReq("statusRevisionRequested"),
    completed: tReq("statusCompleted"),
    cancelled: tReq("statusCancelled"),
  };

  const canStartExecution =
    status === "revision_requested" ||
    Boolean(paymentGate?.canStartExecution);

  const startGateBlockerText = React.useMemo(() => {
    if (status !== "accepted" || !paymentGate || paymentGate.canStartExecution) {
      return null;
    }
    switch (paymentGate.startBlockReason) {
      case "agreement_not_configured":
      case "missing_agreed_amount":
        return tReq("paymentGate.agreementNotConfigured");
      case "agreement_pending_customer_approval":
        return tReq("paymentGate.agreementPendingApproval");
      case "deposit_payment_required":
        return paymentGate.remainingBeforeStart && paymentGate.remainingBeforeStart > 0
          ? tReq("paymentGate.depositRequiredWithAmount", {
              amount: formatTransferAmount(
                paymentGate.remainingBeforeStart,
                paymentGate.agreedCurrency,
                locale,
              ),
            })
          : tReq("paymentGate.depositRequired");
      default:
        return paymentGate.remainingBeforeStart && paymentGate.remainingBeforeStart > 0
          ? tReq("paymentGate.upfrontRequiredWithAmount", {
              amount: formatTransferAmount(
                paymentGate.remainingBeforeStart,
                paymentGate.agreedCurrency,
                locale,
              ),
            })
          : tReq("paymentGate.upfrontRequired");
    }
  }, [status, paymentGate, tReq, locale]);

  const handleOpenDeliveryStep = () => {
    if (onNavigateStep) {
      onNavigateStep(role === "customer" ? "receipt" : "delivery");
      return;
    }
    const el = document.getElementById("request-delivery-panel");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const blockedGateTargetStep: OrderStepId | null =
    status === "accepted" && paymentGate && !paymentGate.canStartExecution
      ? paymentGate.startBlockReason === "agreement_not_configured" ||
        paymentGate.startBlockReason === "missing_agreed_amount" ||
        paymentGate.startBlockReason === "agreement_pending_customer_approval"
        ? "agreement"
        : "payment"
      : null;

  const updateLockRef = React.useRef(false);

  const executeTransition = async (targetStatus: RequestStatus) => {
    if (isUpdating || updateLockRef.current) return;
    updateLockRef.current = true;
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsUpdating(true);

    try {
      const result =
        targetStatus === "in_progress" && role === "provider"
          ? await startProviderRequestProgressAction(requestId, locale)
          : await updateRequestStatusAction(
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
      <CardHeader className="px-4 pt-4 pb-2.5 sm:px-6 sm:pt-5 sm:pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-sm font-semibold text-foreground">
            {tReq("actionsCardTitle")}
          </CardTitle>
          {status === "pending" && (
            <Badge
              variant="outline"
              className="gap-1 border-warning/45 bg-warning-subtle/60 text-[11px] font-semibold text-warning-subtle-foreground"
              data-pending-acceptance-status="true"
            >
              <Clock className="size-3" aria-hidden="true" />
              <span>{statusLabels.pending}</span>
            </Badge>
          )}
        </div>
        {!compact && (
          <Text variant="muted" className="text-xs">
            {role === "customer"
              ? tReq("actionsCardDescCustomer")
              : tReq("actionsCardDescProvider")}
          </Text>
        )}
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
                {(confirmingTarget === "cancelled" ||
                  confirmingTarget === "rejected" ||
                  confirmingTarget === "completed") && (
                  <p className="text-[11px] font-medium text-warning-subtle-foreground leading-relaxed pt-0.5">
                    {tReq("chat.closeDeletesChatWarning")}
                  </p>
                )}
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
                <div className="grid gap-2 sm:grid-cols-2">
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
                </div>

                {chatHref && (
                  <Button
                    asChild
                    variant={unreadChatCount > 0 ? "brand" : "outline"}
                    className="w-full min-h-10 gap-2 text-xs"
                    data-pending-stage-chat-cta="true"
                  >
                    <Link href={chatHref}>
                      <MessageSquare className="size-4 shrink-0" aria-hidden="true" />
                      <span>{tReq("steps.pendingDiscussInChatButton")}</span>
                      {unreadChatCount > 0 && (
                        <Badge
                          variant="secondary"
                          className="h-4.5 px-1.5 text-[10px] font-bold"
                        >
                          {unreadChatCount}
                        </Badge>
                      )}
                    </Link>
                  </Button>
                )}
              </>
            )}

            {role === "provider" && status === "accepted" && (
              <div className="space-y-2.5">
                {startGateBlockerText && (
                  <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-warning/40 bg-warning-subtle p-3 text-xs leading-relaxed text-foreground">
                    <div className="flex items-start gap-2 min-w-0 flex-1">
                      <Lock
                        className="mt-0.5 size-4 shrink-0 text-warning-subtle-foreground"
                        aria-hidden="true"
                      />
                      <span>{startGateBlockerText}</span>
                    </div>
                    {onNavigateStep && blockedGateTargetStep && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => onNavigateStep(blockedGateTargetStep)}
                        className="h-8 shrink-0 bg-card text-xs"
                      >
                        {blockedGateTargetStep === "agreement"
                          ? tReq("steps.actions.goToAgreement")
                          : tReq("steps.actions.goToPayment")}
                      </Button>
                    )}
                  </div>
                )}

                <Button
                  type="button"
                  isLoading={isUpdating}
                  disabled={isUpdating || !canStartExecution}
                  onClick={() => executeTransition("in_progress")}
                  className="w-full min-h-11 gap-2"
                >
                  {!isUpdating && (
                    <PlayCircle className="size-4" aria-hidden="true" />
                  )}
                  <span>{tReq("startProgress")}</span>
                </Button>
              </div>
            )}

            {role === "provider" && status === "in_progress" && (
              <Button
                type="button"
                variant="brand"
                onClick={handleOpenDeliveryStep}
                className="w-full min-h-11 gap-2"
              >
                <PackageCheck className="size-4" aria-hidden="true" />
                <span>{tReq("delivery.goToSubmitDeliveryButton")}</span>
              </Button>
            )}

            {role === "provider" && status === "revision_requested" && (
              <Button
                type="button"
                isLoading={isUpdating}
                onClick={() => executeTransition("in_progress")}
                className="w-full min-h-11 gap-2"
              >
                {!isUpdating && (
                  <PlayCircle className="size-4" aria-hidden="true" />
                )}
                <span>{tReq("delivery.resumeWorkButton")}</span>
              </Button>
            )}

            {role === "customer" && status === "delivered" && (
              <Button
                type="button"
                variant="brand"
                onClick={handleOpenDeliveryStep}
                className="w-full min-h-11 gap-2"
              >
                <PackageCheck className="size-4" aria-hidden="true" />
                <span>{tReq("delivery.goToReviewDeliveryButton")}</span>
              </Button>
            )}

            {role === "customer" && status === "pending" && (
              <div className="space-y-2.5">
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {tReq("steps.hints.pendingCustomer")}
                </p>

                <div className="flex flex-col sm:flex-row gap-2">
                  {chatHref && (
                    <Button
                      asChild
                      variant="brand"
                      className="flex-1 min-h-11 gap-2"
                      data-pending-stage-chat-cta="true"
                    >
                      <Link href={chatHref}>
                        <MessageSquare className="size-4 shrink-0" aria-hidden="true" />
                        <span>{tReq("steps.pendingDiscussInChatButton")}</span>
                        {unreadChatCount > 0 && (
                          <Badge
                            variant="secondary"
                            className="h-4.5 px-1.5 text-[10px] font-bold"
                          >
                            {unreadChatCount}
                          </Badge>
                        )}
                      </Link>
                    </Button>
                  )}

                  <Button
                    type="button"
                    variant="outline"
                    disabled={isUpdating}
                    onClick={() => setConfirmingTarget("cancelled")}
                    className="sm:w-auto min-h-11 gap-2 border-destructive/40 text-destructive-subtle-foreground hover:border-destructive/60 hover:bg-destructive-subtle hover:text-destructive-subtle-foreground"
                  >
                    <Ban className="size-4" aria-hidden="true" />
                    <span>{tReq("cancelRequest")}</span>
                  </Button>
                </div>
              </div>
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
