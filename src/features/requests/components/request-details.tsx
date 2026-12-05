"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  FileText,
  Globe,
  History,
  LifeBuoy,
  Lock,
  MapPin,
  MessageSquare,
  RotateCcw,
  ShieldAlert,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Heading } from "@/components/ui/typography";
import { PaymentStatusBadge } from "@/features/payments/components/payment-status-badge";
import { RequestPaymentPanel } from "@/features/payments/components/request-payment-panel";
import type {
  OverallRequestPaymentStatus,
  RequestPaymentCoordinationData,
  RequestPaymentGateSnapshot,
} from "@/features/payments/types";
import { formatTransferAmount } from "@/features/payments/utils";
import { getServicePricingPresentation } from "@/features/services/utils";
import { formatProfileDate } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { Locale, ServicePricingModel } from "@/types";
import {
  normalizeRequestStatus,
  type RequestActorRole,
} from "@/types/request-status";
import type { ServiceRequest } from "@/types/service-request";
import { countUnreadMessages, isOrderChatOpenStatus } from "../chat/schemas";
import { DeadlineExtensionPanel } from "../deadlines/components/deadline-extension-panel";
import { StageCountdownBanner } from "../deadlines/components/stage-countdown-banner";
import {
  canActorRequestStageExtension,
  canActorRespondToExtension,
  resolveDeadlineStageOrderStep,
} from "../deadlines/deadline-engine";
import { RequestDeliveryPanel } from "../delivery/components/request-delivery-panel";
import {
  ORDER_STEP_IDS,
  parseOrderStepParam,
  resolveOrderSteps,
  type OrderStepId,
} from "../lib/order-steps";
import { OrderStepIndicator } from "./order-step-indicator";
import { RequestActions } from "./request-actions";
import { RequestContactSummary } from "./request-contact-summary";
import { RequestReviewSection } from "./request-review-section";
import { RequestStatusBadge } from "./request-status-badge";
import { RequestStatusTimeline } from "./request-status-timeline";

export interface RequestDetailsProps {
  request: ServiceRequest;
  role: RequestActorRole;
  locale?: Locale;
  initialStep?: OrderStepId | null;
}

const DISPUTE_ELIGIBLE_STATUSES = new Set([
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
  "completed",
  "cancelled",
]);

export function RequestDetails({
  request: initialRequest,
  role,
  locale = "ar",
  initialStep = null,
}: RequestDetailsProps) {
  const tReq = useTranslations("Requests");
  const tPay = useTranslations("Payments");
  const router = useRouter();

  const [request, setRequest] = React.useState<ServiceRequest>(initialRequest);
  const [livePaymentStatus, setLivePaymentStatus] =
    React.useState<OverallRequestPaymentStatus>(
      initialRequest.payment_coordination?.overallPaymentStatus ??
        initialRequest.payment_status ??
        "not_uploaded",
    );
  const [livePaymentGate, setLivePaymentGate] =
    React.useState<RequestPaymentGateSnapshot | null>(
      initialRequest.payment_coordination?.paymentGate ?? null,
    );
  const [showTimeline, setShowTimeline] = React.useState(false);

  React.useEffect(() => {
    setRequest(initialRequest);
    setLivePaymentStatus(
      initialRequest.payment_coordination?.overallPaymentStatus ??
        initialRequest.payment_status ??
        "not_uploaded",
    );
    setLivePaymentGate(
      initialRequest.payment_coordination?.paymentGate ?? null,
    );
  }, [initialRequest]);

  const status = normalizeRequestStatus(request.status);
  const orderBaseHref =
    role === "customer"
      ? `/customer/requests/${request.id}`
      : `/provider/requests/${request.id}`;
  const chatHref = `${orderBaseHref}/chat`;
  const disputesHref = `${orderBaseHref}/disputes`;

  // Preserve compatibility with existing notification deep links (`#order-chat-panel` / `#request-dispute-section`)
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const hash = window.location.hash;
    if (hash === "#order-chat-panel") {
      router.replace(chatHref);
    } else if (hash === "#request-dispute-section") {
      router.replace(disputesHref);
    }
  }, [chatHref, disputesHref, router]);

  const resolvedSteps = React.useMemo(
    () =>
      resolveOrderSteps({
        rawStatus: status,
        viewerRole: role,
        paymentCoordination: request.payment_coordination,
        paymentGate: livePaymentGate,
        overallPaymentStatus: livePaymentStatus,
        deliveriesData: request.deliveries_data,
      }),
    [
      livePaymentGate,
      livePaymentStatus,
      request.deliveries_data,
      request.payment_coordination,
      role,
      status,
    ],
  );

  const [activeStepId, setActiveStepId] = React.useState<OrderStepId>(() => {
    if (initialStep) {
      const requested = resolvedSteps.steps.find((s) => s.id === initialStep);
      if (requested?.selectable) return requested.id;
    }
    return resolvedSteps.currentStepId;
  });

  // Auto-advance the focused step when the order transitions to a new lifecycle stage
  const prevCurrentStepRef = React.useRef<OrderStepId>(
    resolvedSteps.currentStepId,
  );
  React.useEffect(() => {
    if (prevCurrentStepRef.current !== resolvedSteps.currentStepId) {
      prevCurrentStepRef.current = resolvedSteps.currentStepId;
      setActiveStepId(resolvedSteps.currentStepId);
    }
  }, [resolvedSteps.currentStepId]);

  const handleSelectStep = React.useCallback((stepId: OrderStepId) => {
    setActiveStepId(stepId);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.set("step", stepId);
      window.history.replaceState(null, "", url.toString());
    }
  }, []);

  // Sync if user arrives with `?step=` on client navigation
  React.useEffect(() => {
    if (typeof window === "undefined") return;
    const parsed = parseOrderStepParam(
      new URLSearchParams(window.location.search).get("step"),
    );
    if (!parsed) return;
    const match = resolvedSteps.steps.find((s) => s.id === parsed);
    if (match?.selectable) {
      setActiveStepId(parsed);
    }
    // Only evaluate once on initial mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const autoCancellationInfo = React.useMemo(() => {
    if (status !== "cancelled") {
      return { isAutoCancelled: false, days: null as number | null };
    }
    const autoCancelEntry = [...(request.status_history ?? [])]
      .reverse()
      .find(
        (item) =>
          normalizeRequestStatus(item.new_status) === "cancelled" &&
          (item.reason_code === "auto_cancelled_unaccepted" ||
            item.actor_type === "system" ||
            item.changed_by === null),
      );
    if (!autoCancelEntry) {
      return { isAutoCancelled: false, days: null as number | null };
    }
    const rawDays = autoCancelEntry.metadata?.expiration_days;
    const parsedDays =
      typeof rawDays === "number" && Number.isInteger(rawDays) && rawDays > 0
        ? rawDays
        : null;
    return { isAutoCancelled: true, days: parsedDays };
  }, [request.status_history, status]);

  const serviceTitle = request.service
    ? locale === "ar"
      ? request.service.title_ar
      : request.service.title_en || request.service.title_ar
    : tReq("serviceInfoSection");

  const pricing = request.service
    ? getServicePricingPresentation(
        {
          pricingModel: request.service.pricing_model as ServicePricingModel,
          priceAmount: request.service.price_amount,
          currencyCode: request.service.currency_code,
          pricingUnit: request.service.pricing_unit,
        },
        locale,
      )
    : null;

  const deliveryLabel =
    request.delivery_type === "in_person"
      ? tReq("deliveryInPerson")
      : request.delivery_type === "remote"
        ? tReq("deliveryRemote")
        : tReq("deliveryBoth");

  const createdDate = formatProfileDate(request.created_at, locale);
  const backHref =
    role === "customer" ? "/customer/requests" : "/provider/requests";
  const backLabel =
    role === "customer"
      ? tReq("backToCustomerRequests")
      : tReq("backToProviderRequests");

  const BackIcon = locale === "ar" ? ArrowRight : ArrowLeft;
  const PrevStepIcon = locale === "ar" ? ChevronRight : ChevronLeft;
  const NextStepIcon = locale === "ar" ? ChevronLeft : ChevronRight;

  const isChatOpen = isOrderChatOpenStatus(status);
  const unreadChatCount = React.useMemo(() => {
    if (!isChatOpen) return 0;
    if (request.chat_data?.isAvailable && request.chat_data.currentUserId) {
      return countUnreadMessages(
        request.chat_data.messages,
        request.chat_data.currentUserId,
        request.chat_data.ownReadState,
      );
    }
    return Math.max(0, request.unread_chat_count ?? 0);
  }, [isChatOpen, request.chat_data, request.unread_chat_count]);

  const canAccessDisputes =
    DISPUTE_ELIGIBLE_STATUSES.has(status) ||
    Boolean(request.has_active_dispute) ||
    Boolean(request.evidence_preservation_hold) ||
    (request.disputes_data?.disputes.length ?? 0) > 0;

  const latestDelivery = React.useMemo(() => {
    const deliveries = request.deliveries_data?.deliveries ?? [];
    if (deliveries.length === 0) return null;
    return (
      deliveries.find(
        (d) => d.id === request.deliveries_data?.currentDeliveryId,
      ) ?? deliveries[0]
    );
  }, [request.deliveries_data]);

  const actorUserId =
    request.chat_data?.currentUserId ??
    (role === "customer" ? request.customer_id : "");

  const deadlineStageStep = React.useMemo(
    () =>
      resolveDeadlineStageOrderStep(request.deadline_data?.currentStageType),
    [request.deadline_data?.currentStageType],
  );

  const hasVisibleExtensionPanel = React.useMemo(() => {
    const snap = request.deadline_data;
    if (!snap) return false;
    const activeDispute = Boolean(request.has_active_dispute);
    const canReq = canActorRequestStageExtension({
      snapshot: snap,
      actorRole: role,
      hasActiveDispute: activeDispute,
    });
    const pendingExt =
      snap.extensions.find((e) => e.status === "pending_approval") ?? null;
    const canResp = pendingExt
      ? canActorRespondToExtension({
          extension: pendingExt,
          actorUserId,
          actorRole: role,
          hasActiveDispute: activeDispute,
        })
      : false;
    return (
      canReq || Boolean(pendingExt) || canResp || snap.extensions.length > 0
    );
  }, [actorUserId, request.deadline_data, request.has_active_dispute, role]);

  const eligibleExtensionStep: OrderStepId | null = React.useMemo(() => {
    if (!hasVisibleExtensionPanel) return null;
    if (deadlineStageStep) return deadlineStageStep;
    return resolvedSteps.currentStepId;
  }, [
    deadlineStageStep,
    hasVisibleExtensionPanel,
    resolvedSteps.currentStepId,
  ]);

  // Concise single-line contextual guidance tailored to the active lifecycle stage
  const contextualHint = React.useMemo(() => {
    if (status === "rejected") return tReq("journey.closedBannerRejected");
    if (status === "cancelled") {
      if (autoCancellationInfo.isAutoCancelled) {
        return autoCancellationInfo.days
          ? tReq("journey.closedBannerAutoCancelledDays", {
              days: autoCancellationInfo.days,
            })
          : tReq("journey.closedBannerAutoCancelled");
      }
      return tReq("journey.closedBannerCancelled");
    }

    if (status === "pending") {
      return role === "provider"
        ? tReq("steps.hints.pendingProvider")
        : tReq("steps.hints.pendingCustomer");
    }

    if (status === "accepted") {
      if (resolvedSteps.currentStepId === "agreement") {
        return role === "provider"
          ? tReq("steps.hints.agreementProvider")
          : tReq("steps.hints.agreementCustomer");
      }
      if (resolvedSteps.currentStepId === "payment") {
        return role === "customer"
          ? tReq("steps.hints.paymentCustomer")
          : tReq("steps.hints.paymentProvider");
      }
      return role === "provider"
        ? tReq("steps.hints.readyExecutionProvider")
        : tReq("steps.hints.readyExecutionCustomer");
    }

    if (status === "in_progress") {
      return role === "provider"
        ? tReq("steps.hints.inProgressProvider")
        : tReq("steps.hints.inProgressCustomer");
    }

    if (status === "revision_requested") {
      return role === "provider"
        ? tReq("steps.hints.revisionProvider")
        : tReq("steps.hints.revisionCustomer");
    }

    if (status === "delivered") {
      return role === "customer"
        ? tReq("steps.hints.deliveredCustomer")
        : tReq("steps.hints.deliveredProvider");
    }

    return role === "customer"
      ? tReq("steps.hints.completedCustomer")
      : tReq("steps.hints.completedProvider");
  }, [
    autoCancellationInfo.days,
    autoCancellationInfo.isAutoCancelled,
    resolvedSteps.currentStepId,
    role,
    status,
    tReq,
  ]);

  const activeStepIndex = ORDER_STEP_IDS.indexOf(activeStepId);
  const prevSelectableStep = React.useMemo(() => {
    for (let i = activeStepIndex - 1; i >= 0; i -= 1) {
      const candidate = resolvedSteps.steps[i];
      if (candidate?.selectable) return candidate;
    }
    return null;
  }, [activeStepIndex, resolvedSteps.steps]);

  const nextSelectableStep = React.useMemo(() => {
    for (let i = activeStepIndex + 1; i < resolvedSteps.steps.length; i += 1) {
      const candidate = resolvedSteps.steps[i];
      if (candidate?.selectable) return candidate;
    }
    return null;
  }, [activeStepIndex, resolvedSteps.steps]);

  return (
    <div className="min-w-0 space-y-4">
      {/* Compact Top Header + Dedicated Chat & Problem Actions */}
      <div className="space-y-2.5 border-b border-border/80 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href={backHref}
            className="inline-flex min-h-10 sm:min-h-0 items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <BackIcon className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{backLabel}</span>
          </Link>

          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            {/* Dedicated Order Chat Entry with Unread Indicator */}
            <Button
              asChild
              variant={unreadChatCount > 0 ? "brand" : "outline"}
              size="sm"
              className={
                unreadChatCount > 0
                  ? "relative min-h-9 gap-1.5 px-3 text-xs"
                  : isChatOpen
                    ? "relative min-h-9 gap-1.5 px-3 text-xs border-brand/45 text-brand-text hover:bg-brand-subtle/40"
                    : "relative min-h-9 gap-1.5 px-3 text-xs"
              }
              data-order-chat-link="true"
            >
              <Link href={chatHref}>
                <MessageSquare className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{tReq("steps.openChatButton")}</span>
                {unreadChatCount > 0 && (
                  <Badge
                    variant="secondary"
                    className="h-4.5 px-1.5 text-[10px] font-bold"
                    data-order-chat-unread-badge="true"
                  >
                    {unreadChatCount}
                  </Badge>
                )}
              </Link>
            </Button>

            {/* Contextual Problem / Dispute Action */}
            {canAccessDisputes && (
              <Button
                asChild
                variant={request.has_active_dispute ? "destructive" : "outline"}
                size="sm"
                className="min-h-9 gap-1.5 px-3 text-xs"
                data-order-disputes-link="true"
              >
                <Link href={disputesHref}>
                  <LifeBuoy className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {request.has_active_dispute
                      ? tReq("steps.manageActiveDispute")
                      : tReq("dispute.openTriggerButton")}
                  </span>
                </Link>
              </Button>
            )}

            {/* On-Demand Status History Toggle */}
            <Button
              type="button"
              variant={showTimeline ? "secondary" : "ghost"}
              size="sm"
              onClick={() => setShowTimeline((prev) => !prev)}
              aria-expanded={showTimeline}
              className="min-h-9 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground"
              data-toggle-order-timeline="true"
            >
              <History className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{tReq("timelineTitle")}</span>
            </Button>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Heading
              variant="page"
              as="h1"
              className="text-lg sm:text-2xl font-bold tracking-tight break-words"
            >
              {serviceTitle}
            </Heading>
            <RequestStatusBadge status={status} role={role} />
            {request.has_active_dispute && (
              <Badge variant="destructive" className="text-[11px]">
                {tReq("dispute.statusBadgeOpen")}
              </Badge>
            )}
            {(status === "accepted" ||
              status === "in_progress" ||
              status === "delivered" ||
              status === "revision_requested" ||
              status === "completed") && (
              <PaymentStatusBadge status={livePaymentStatus} />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
            <span className="font-mono">#{request.id.slice(0, 8)}</span>
            <span aria-hidden="true">•</span>
            <span className="inline-flex items-center gap-1">
              <Calendar className="size-3.5 shrink-0" aria-hidden="true" />
              <span>{createdDate}</span>
            </span>
          </div>
        </div>
      </div>

      {/* Essential Active Dispute / Evidence-Preservation Hold Alert Strip */}
      {(request.has_active_dispute || request.evidence_preservation_hold) && (
        <div
          data-order-dispute-alert-strip="true"
          className={
            request.has_active_dispute
              ? "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-destructive/45 bg-destructive-subtle/40 px-4 py-3 text-xs"
              : "flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/45 bg-warning-subtle/40 px-4 py-3 text-xs"
          }
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            {request.has_active_dispute ? (
              <ShieldAlert
                className="mt-0.5 size-4 shrink-0 text-destructive-subtle-foreground"
                aria-hidden="true"
              />
            ) : (
              <Lock
                className="mt-0.5 size-4 shrink-0 text-warning-subtle-foreground"
                aria-hidden="true"
              />
            )}
            <div className="min-w-0 space-y-0.5">
              <p className="font-bold text-foreground">
                {request.has_active_dispute
                  ? tReq("dispute.activeHoldTitle")
                  : tReq("dispute.evidenceHoldOnlyTitle")}
              </p>
              <p className="text-muted-foreground leading-relaxed">
                {request.has_active_dispute
                  ? tReq("dispute.activeHoldDesc")
                  : tReq("dispute.evidenceHoldOnlyDesc")}
              </p>
            </div>
          </div>

          <Button
            asChild
            size="sm"
            variant={request.has_active_dispute ? "destructive" : "outline"}
            className="min-h-9 shrink-0 text-xs"
          >
            <Link href={disputesHref}>{tReq("steps.openDisputesCenter")}</Link>
          </Button>
        </div>
      )}

      {/* Collapsible On-Demand Status History */}
      {showTimeline && (
        <RefreshableSectionBoundary
          componentName="RequestStatusTimeline"
          sectionKey="requestTimeline"
          variant="card"
        >
          <RequestStatusTimeline
            history={request.status_history}
            currentStatus={status}
            createdAt={request.created_at}
            locale={locale}
          />
        </RefreshableSectionBoundary>
      )}

      {/* Compact 6-Stage Progress Indicator */}
      <OrderStepIndicator
        status={status}
        steps={resolvedSteps.steps}
        currentStepId={resolvedSteps.currentStepId}
        activeStepId={activeStepId}
        isClosedEarly={resolvedSteps.isClosedEarly}
        contextualHint={contextualHint}
        locale={locale}
        onSelectStep={handleSelectStep}
      />

      {/* Server-Authoritative Stage Countdown when inspecting a non-deadline stage */}
      {request.deadline_data?.currentStageType &&
        activeStepId !== deadlineStageStep && (
          <RefreshableSectionBoundary
            componentName="StageCountdownBanner"
            sectionKey="dashboard"
            variant="card"
          >
            <StageCountdownBanner
              snapshot={request.deadline_data}
              actorRole={role}
              locale={locale}
              hasActiveDispute={Boolean(request.has_active_dispute)}
              compact
            />
          </RefreshableSectionBoundary>
        )}

      {/* Provider Top Action Shortcut when a Pending Payment Receipt Awaits Review on Another Step */}
      {role === "provider" &&
        activeStepId !== "payment" &&
        (request.payment_coordination?.pendingReceiptsCount ?? 0) > 0 && (
          <div
            data-provider-pending-receipt-shortcut="true"
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-info/45 bg-info-subtle/75 px-4 py-2.5 text-xs"
          >
            <div className="flex items-center gap-2 font-bold text-info-subtle-foreground">
              <Clock className="size-4 shrink-0" aria-hidden="true" />
              <span>
                {tReq("steps.providerPendingReceiptShortcut", {
                  count: request.payment_coordination?.pendingReceiptsCount ?? 1,
                })}
              </span>
            </div>
            <Button
              type="button"
              variant="brand"
              size="sm"
              onClick={() => handleSelectStep("payment")}
              className="min-h-9 shrink-0 text-xs"
            >
              {tReq("steps.reviewPendingReceiptAction")}
            </Button>
          </div>
        )}

      {/* Focused Active Stage View */}
      <div
        data-active-order-step={activeStepId}
        className="min-w-0 space-y-4"
      >
        {/* Eligible Stage Countdown + Counterparty Deadline Extension Panel Side-by-Side */}
        {((request.deadline_data?.currentStageType &&
          activeStepId === deadlineStageStep) ||
          activeStepId === eligibleExtensionStep) && (
          <div
            data-stage-deadline-row="true"
            data-deadline-step={activeStepId}
            className={
              request.deadline_data?.currentStageType &&
              activeStepId === deadlineStageStep &&
              activeStepId === eligibleExtensionStep
                ? "grid gap-3 lg:grid-cols-12 lg:items-start"
                : "space-y-3"
            }
          >
            {request.deadline_data?.currentStageType &&
              activeStepId === deadlineStageStep && (
                <div
                  className={
                    activeStepId === eligibleExtensionStep
                      ? "min-w-0 lg:col-span-7"
                      : "min-w-0"
                  }
                >
                  <RefreshableSectionBoundary
                    componentName="StageCountdownBanner"
                    sectionKey="dashboard"
                    variant="card"
                  >
                    <StageCountdownBanner
                      snapshot={request.deadline_data}
                      actorRole={role}
                      locale={locale}
                      hasActiveDispute={Boolean(request.has_active_dispute)}
                      compact
                    />
                  </RefreshableSectionBoundary>
                </div>
              )}

            {activeStepId === eligibleExtensionStep && (
              <div
                className={
                  request.deadline_data?.currentStageType &&
                  activeStepId === deadlineStageStep
                    ? "min-w-0 lg:col-span-5"
                    : "min-w-0"
                }
              >
                <RefreshableSectionBoundary
                  componentName="DeadlineExtensionPanel"
                  sectionKey="dashboard"
                  variant="card"
                >
                  <DeadlineExtensionPanel
                    requestId={request.id}
                    snapshot={request.deadline_data}
                    actorRole={role}
                    actorUserId={actorUserId}
                    hasActiveDispute={Boolean(request.has_active_dispute)}
                    compact
                    locale={locale}
                    onSnapshotUpdated={(nextDeadline) =>
                      setRequest((prev) => ({
                        ...prev,
                        deadline_data: nextDeadline,
                      }))
                    }
                  />
                </RefreshableSectionBoundary>
              </div>
            )}
          </div>
        )}

        {/* STEP 1: REQUEST & ACCEPTANCE */}
        {activeStepId === "request" && (
          <div className="min-w-0 space-y-4">
            {status === "pending" ? (
              <RefreshableSectionBoundary
                componentName="RequestActions"
                sectionKey="dashboard"
                variant="card"
              >
                <RequestActions
                  requestId={request.id}
                  currentStatus={status}
                  role={role}
                  locale={locale}
                  paymentGate={livePaymentGate}
                  chatHref={chatHref}
                  unreadChatCount={unreadChatCount}
                  compact
                  onNavigateStep={handleSelectStep}
                  onStatusUpdated={(updated) => setRequest(updated)}
                />
              </RefreshableSectionBoundary>
            ) : (
              <div
                data-request-acceptance-summary="true"
                className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border/80 bg-card px-4 py-3 text-xs"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <CheckCircle2
                    className="size-4 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span className="font-semibold text-foreground">
                    {tReq("steps.labels.request")}:
                  </span>
                  <RequestStatusBadge status={status} role={role} />
                </div>
                {isChatOpen && (
                  <Button
                    asChild
                    variant={unreadChatCount > 0 ? "brand" : "outline"}
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                  >
                    <Link href={chatHref}>
                      <MessageSquare
                        className="size-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{tReq("steps.openChatButton")}</span>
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
              </div>
            )}

            <Card className="border border-border/80 bg-surface shadow-2xs">
              <CardHeader className="px-4 pt-4 pb-2.5 sm:px-6 sm:pt-5 sm:pb-3">
                <div className="flex items-center gap-2 text-primary">
                  <FileText className="size-4 shrink-0" aria-hidden="true" />
                  <CardTitle className="text-sm font-semibold">
                    {tReq("requirementsSection")}
                  </CardTitle>
                </div>
              </CardHeader>
              <CardContent className="px-4 pb-4 sm:px-6 sm:pb-5 space-y-3.5">
                <div className="rounded-lg border border-border/60 bg-background/60 p-3.5 text-sm leading-relaxed text-foreground whitespace-pre-line break-words">
                  {request.description}
                </div>

                <Separator />

                <div className="grid gap-3 sm:grid-cols-2 text-xs">
                  <div className="min-w-0 space-y-1">
                    <span className="text-muted-foreground block font-medium">
                      {tReq("summaryDelivery")}
                    </span>
                    <div className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                      <Globe
                        className="size-3.5 text-primary shrink-0"
                        aria-hidden="true"
                      />
                      <span className="break-words">{deliveryLabel}</span>
                    </div>
                  </div>

                  <div className="min-w-0 space-y-1">
                    <span className="text-muted-foreground block font-medium">
                      {tReq("summaryLocation")}
                    </span>
                    <div className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                      <MapPin
                        className="size-3.5 text-primary shrink-0"
                        aria-hidden="true"
                      />
                      <span className="break-words">
                        {request.location ||
                          (request.delivery_type === "remote"
                            ? tReq("journey.reviewLocationRemoteNone")
                            : tReq("notSpecified"))}
                      </span>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>

            <div className="grid gap-4 sm:grid-cols-2">
              <Card className="min-w-0 border border-border/80 bg-surface shadow-2xs">
                <CardHeader className="px-4 pt-4 pb-2 sm:px-6 sm:pt-5">
                  <div className="flex items-center gap-2 text-primary">
                    <Briefcase className="size-4 shrink-0" aria-hidden="true" />
                    <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                      {tReq("serviceInfoSection")}
                    </CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="px-4 pb-4 sm:px-6 sm:pb-5 space-y-3">
                  <p className="text-sm font-semibold text-foreground line-clamp-2 break-words">
                    {serviceTitle}
                  </p>

                  {pricing && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-muted-foreground">
                        {pricing.modelBadgeLabel}
                      </span>
                      <Badge
                        variant="secondary"
                        className="font-numeric font-bold text-xs"
                      >
                        {pricing.displayPrice}
                      </Badge>
                    </div>
                  )}

                  {request.service?.slug && (
                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      className="w-full min-h-10 gap-1.5 text-xs"
                    >
                      <Link href={`${ROUTES.services}/${request.service.slug}`}>
                        <span>{tReq("viewServicePage")}</span>
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                      </Link>
                    </Button>
                  )}
                </CardContent>
              </Card>

              <RequestContactSummary
                request={request}
                role={role}
                serviceTitle={serviceTitle}
                locale={locale}
              />
            </div>
          </div>
        )}

        {/* STEP 2: FINANCIAL AGREEMENT */}
        {activeStepId === "agreement" && (
          <RefreshableSectionBoundary
            componentName="RequestPaymentPanel"
            sectionKey="paymentPanel"
            variant="card"
          >
            <RequestPaymentPanel
              requestId={request.id}
              requestStatus={status}
              role={role}
              locale={locale}
              section="agreement"
              initialData={request.payment_coordination}
              customerDefaultName={request.customer?.full_name}
              serviceReferencePrice={
                request.service && pricing
                  ? {
                      amount: request.service.price_amount,
                      currencyCode: request.service.currency_code,
                      displayLabel: pricing.displayPrice,
                    }
                  : null
              }
              onNavigateStep={handleSelectStep}
              onPaymentStatusChange={(nextStatus) =>
                setLivePaymentStatus(nextStatus)
              }
              onCoordinationDataChange={(
                nextData: RequestPaymentCoordinationData,
              ) => {
                setLivePaymentStatus(nextData.overallPaymentStatus);
                setLivePaymentGate(nextData.paymentGate);
                setRequest((prev) => ({
                  ...prev,
                  payment_coordination: nextData,
                }));
              }}
            />
          </RefreshableSectionBoundary>
        )}

        {/* STEP 3: PAYMENT */}
        {activeStepId === "payment" && (
          <RefreshableSectionBoundary
            componentName="RequestPaymentPanel"
            sectionKey="paymentPanel"
            variant="card"
          >
            <RequestPaymentPanel
              requestId={request.id}
              requestStatus={status}
              role={role}
              locale={locale}
              section="payment"
              initialData={request.payment_coordination}
              customerDefaultName={request.customer?.full_name}
              serviceReferencePrice={
                request.service && pricing
                  ? {
                      amount: request.service.price_amount,
                      currencyCode: request.service.currency_code,
                      displayLabel: pricing.displayPrice,
                    }
                  : null
              }
              onNavigateStep={handleSelectStep}
              onPaymentStatusChange={(nextStatus) =>
                setLivePaymentStatus(nextStatus)
              }
              onCoordinationDataChange={(
                nextData: RequestPaymentCoordinationData,
              ) => {
                setLivePaymentStatus(nextData.overallPaymentStatus);
                setLivePaymentGate(nextData.paymentGate);
                setRequest((prev) => ({
                  ...prev,
                  payment_coordination: nextData,
                }));
              }}
            />
          </RefreshableSectionBoundary>
        )}

        {/* STEP 4: EXECUTION */}
        {activeStepId === "execution" && (
          <div className="min-w-0 space-y-4">
            {/* Revision Feedback Notice (role-aware copy) */}
            {status === "revision_requested" &&
              latestDelivery?.customerFeedback && (
                <div className="rounded-xl border border-warning/45 bg-warning-subtle/60 p-4 space-y-2 text-xs">
                  <div className="flex items-center gap-2 font-bold text-warning-subtle-foreground">
                    <RotateCcw className="size-4 shrink-0" aria-hidden="true" />
                    <span>
                      {role === "customer"
                        ? tReq("delivery.customerRevisionBannerTitle")
                        : tReq("delivery.providerRevisionBannerTitle")}
                    </span>
                  </div>
                  <p className="rounded-lg border border-border/70 bg-card p-3 leading-relaxed text-foreground whitespace-pre-line break-words">
                    {latestDelivery.customerFeedback}
                  </p>
                </div>
              )}

            {/* Primary Execution Action Card for Provider (Start / Resume / Proceed to Delivery) */}
            {role === "provider" &&
              (status === "accepted" ||
                status === "in_progress" ||
                status === "revision_requested") && (
                <RefreshableSectionBoundary
                  componentName="RequestActions"
                  sectionKey="dashboard"
                  variant="card"
                >
                  <RequestActions
                    requestId={request.id}
                    currentStatus={status}
                    role={role}
                    locale={locale}
                    paymentGate={livePaymentGate}
                    chatHref={chatHref}
                    unreadChatCount={unreadChatCount}
                    compact
                    onNavigateStep={handleSelectStep}
                    onStatusUpdated={(updated) => setRequest(updated)}
                  />
                </RefreshableSectionBoundary>
              )}

            {/* Compact Execution Summary & Permitted Actions Card */}
            <Card
              data-execution-summary-card="true"
              className="border border-border/80 bg-surface shadow-2xs"
            >
              <CardContent className="p-4 sm:p-5 space-y-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 font-semibold text-foreground">
                    <Clock className="size-4 text-primary shrink-0" aria-hidden="true" />
                    <span>{tReq("steps.executionSummaryTitle")}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {typeof request.payment_coordination?.terms
                      .executionDurationHours === "number" &&
                      request.payment_coordination.terms.executionDurationHours >
                        0 && (
                        <Badge variant="secondary" className="font-numeric text-[11px]">
                          {tPay("terms.executionDurationHoursValue", {
                            hours:
                              request.payment_coordination.terms
                                .executionDurationHours,
                          })}
                        </Badge>
                      )}
                    {role === "customer" && isChatOpen && (
                      <Button
                        asChild
                        variant={unreadChatCount > 0 ? "brand" : "outline"}
                        size="sm"
                        className="h-8 gap-1.5 px-2.5 text-xs"
                      >
                        <Link href={chatHref}>
                          <MessageSquare
                            className="size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{tReq("steps.openChatButton")}</span>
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
                  </div>
                </div>

                {role === "customer" &&
                  (status === "accepted" ||
                    status === "in_progress" ||
                    status === "revision_requested") && (
                    <p className="text-muted-foreground leading-relaxed">
                      {status === "accepted"
                        ? tReq("steps.hints.readyExecutionCustomer")
                        : status === "revision_requested"
                          ? tReq("steps.hints.revisionCustomer")
                          : tReq("steps.hints.inProgressCustomer")}
                    </p>
                  )}

                {livePaymentGate &&
                  !livePaymentGate.agreementIsFree &&
                  livePaymentGate.remainingAmount !== null &&
                  livePaymentGate.remainingAmount > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-card px-3 py-2.5">
                      <span className="text-muted-foreground">
                        {tPay("terms.remainingBalanceLabel")}:{" "}
                        <strong className="font-mono text-foreground">
                          {formatTransferAmount(
                            livePaymentGate.remainingAmount,
                            livePaymentGate.agreedCurrency,
                            locale,
                          )}
                        </strong>
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => handleSelectStep("payment")}
                        className="h-7 px-2.5 text-[11px]"
                      >
                        {tReq("steps.actions.goToPayment")}
                      </Button>
                    </div>
                  )}

                {status === "delivered" || status === "completed" ? (
                  <p className="text-muted-foreground leading-relaxed">
                    {tReq("steps.executionCompletedNote")}
                  </p>
                ) : null}
              </CardContent>
            </Card>
          </div>
        )}

        {/* STEP 5: DELIVERY */}
        {activeStepId === "delivery" && (
          <RefreshableSectionBoundary
            componentName="RequestDeliveryPanel"
            sectionKey="dashboard"
            variant="card"
          >
            <RequestDeliveryPanel
              requestId={request.id}
              requestStatus={status}
              role={role}
              locale={locale}
              section="delivery"
              initialData={request.deliveries_data}
              paymentGate={livePaymentGate}
              hasActiveDispute={Boolean(request.has_active_dispute)}
              evidencePreservationHold={Boolean(
                request.evidence_preservation_hold,
              )}
              disputesHref={disputesHref}
              onNavigateStep={handleSelectStep}
              onStatusChanged={(nextStatus) =>
                setRequest((prev) => ({ ...prev, status: nextStatus }))
              }
            />
          </RefreshableSectionBoundary>
        )}

        {/* STEP 6: RECEIPT CONFIRMATION (+ Post-Completion Review) */}
        {activeStepId === "receipt" && (
          <div className="min-w-0 space-y-4">
            <RefreshableSectionBoundary
              componentName="RequestDeliveryPanel"
              sectionKey="dashboard"
              variant="card"
            >
              <RequestDeliveryPanel
                requestId={request.id}
                requestStatus={status}
                role={role}
                locale={locale}
                section="receipt"
                initialData={request.deliveries_data}
                paymentGate={livePaymentGate}
                hasActiveDispute={Boolean(request.has_active_dispute)}
                evidencePreservationHold={Boolean(
                  request.evidence_preservation_hold,
                )}
                disputesHref={disputesHref}
                onNavigateStep={handleSelectStep}
                onStatusChanged={(nextStatus) =>
                  setRequest((prev) => ({ ...prev, status: nextStatus }))
                }
              />
            </RefreshableSectionBoundary>

            {status === "completed" && (
              <RefreshableSectionBoundary
                componentName="RequestReviewSection"
                sectionKey="reviews"
                variant="card"
              >
                <RequestReviewSection
                  requestId={request.id}
                  providerId={request.provider_id}
                  requestStatus={status}
                  role={role}
                  initialReview={request.review}
                  locale={locale}
                  onReviewChanged={(updatedReview) =>
                    setRequest((prev) => ({ ...prev, review: updatedReview }))
                  }
                />
              </RefreshableSectionBoundary>
            )}
          </div>
        )}
      </div>

      {/* Compact Step Footer Navigation (Review Previous / Advance Without Scrolling) */}
      {(prevSelectableStep || nextSelectableStep) && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
          {prevSelectableStep ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleSelectStep(prevSelectableStep.id)}
              className="min-h-10 gap-1.5 text-xs"
              data-prev-order-step="true"
            >
              <PrevStepIcon className="size-3.5 shrink-0" aria-hidden="true" />
              <span>
                {tReq("steps.prevStepLabel", {
                  step: tReq(`steps.shortLabels.${prevSelectableStep.id}`),
                })}
              </span>
            </Button>
          ) : (
            <span />
          )}

          {nextSelectableStep && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => handleSelectStep(nextSelectableStep.id)}
              className="min-h-10 gap-1.5 text-xs"
              data-next-order-step="true"
            >
              <span>
                {tReq("steps.nextStepLabel", {
                  step: tReq(`steps.shortLabels.${nextSelectableStep.id}`),
                })}
              </span>
              <NextStepIcon className="size-3.5 shrink-0" aria-hidden="true" />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
