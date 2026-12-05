"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Calendar,
  ExternalLink,
  FileText,
  Globe,
  MapPin,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Heading } from "@/components/ui/typography";
import { CustomerReplyAssistant } from "@/features/ai/provider/components/customer-reply-assistant";
import { PaymentStatusBadge } from "@/features/payments/components/payment-status-badge";
import { RequestPaymentPanel } from "@/features/payments/components/request-payment-panel";
import type {
  OverallRequestPaymentStatus,
  RequestPaymentCoordinationData,
  RequestPaymentGateSnapshot,
} from "@/features/payments/types";
import { getServicePricingPresentation } from "@/features/services/utils";
import { formatProfileDate } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale, ServicePricingModel } from "@/types";
import {
  normalizeRequestStatus,
  type RequestActorRole,
} from "@/types/request-status";
import type { ServiceRequest } from "@/types/service-request";
import { OrderChatPanel } from "../chat/components/order-chat-panel";
import { DeadlineExtensionPanel } from "../deadlines/components/deadline-extension-panel";
import { StageCountdownBanner } from "../deadlines/components/stage-countdown-banner";
import { RequestDeliveryPanel } from "../delivery/components/request-delivery-panel";
import { RequestDisputeBanner } from "../disputes/components/request-dispute-banner";
import { RequestActions } from "./request-actions";
import { RequestContactSummary } from "./request-contact-summary";
import { RequestLifecycleBanner } from "./request-lifecycle-banner";
import { RequestReviewSection } from "./request-review-section";
import { RequestStatusBadge } from "./request-status-badge";
import { RequestStatusTimeline } from "./request-status-timeline";

export interface RequestDetailsProps {
  request: ServiceRequest;
  role: RequestActorRole;
  locale?: Locale;
}

export function RequestDetails({
  request: initialRequest,
  role,
  locale = "ar",
}: RequestDetailsProps) {
  const tReq = useTranslations("Requests");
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
  const updatedDate = formatProfileDate(request.updated_at, locale);

  const backHref =
    role === "customer" ? "/customer/requests" : "/provider/requests";
  const backLabel =
    role === "customer"
      ? tReq("backToCustomerRequests")
      : tReq("backToProviderRequests");

  const BackIcon = locale === "ar" ? ArrowRight : ArrowLeft;

  const counterpartyName =
    role === "customer"
      ? request.provider?.display_name ?? tReq("providerLabel")
      : request.customer?.full_name ?? tReq("customerLabel");

  const counterpartyAvatar =
    role === "customer"
      ? request.provider?.avatar_url
      : request.customer?.avatar_url;

  return (
    <div className="min-w-0 space-y-4 sm:space-y-6">
      {/* Top Navigation & Header */}
      <div className="space-y-2.5 sm:space-y-3">
        <Link
          href={backHref}
          className="inline-flex min-h-10 sm:min-h-0 items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          <BackIcon className="size-3.5" aria-hidden="true" />
          <span>{backLabel}</span>
        </Link>

        <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4 border-b border-border/80 pb-4 sm:pb-5">
          <div className="min-w-0 flex-1 space-y-1.5">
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
              <span className="font-mono">
                {tReq("requestReference")}: #{request.id.slice(0, 8)}
              </span>
              <span aria-hidden="true">•</span>
              <span className="inline-flex items-center gap-1">
                <Calendar className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{tReq("requestedOn", { date: createdDate })}</span>
              </span>
              {updatedDate && updatedDate !== createdDate && (
                <>
                  <span aria-hidden="true">•</span>
                  <span>{tReq("updatedOn", { date: updatedDate })}</span>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Clear Lifecycle Progress & Role-Specific Next-Step Guidance */}
      <RequestLifecycleBanner
        status={status}
        role={role}
        isAutoCancelled={autoCancellationInfo.isAutoCancelled}
        autoCancellationDays={autoCancellationInfo.days}
      />

      {/* Server-Authoritative Stage Countdown Banner (WP04) */}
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
        />
      </RefreshableSectionBoundary>

      {/* Administrative Assistance / Dispute Hold Banner (WP03) */}
      <RefreshableSectionBoundary
        componentName="RequestDisputeBanner"
        sectionKey="dashboard"
        variant="card"
      >
        <RequestDisputeBanner
          requestId={request.id}
          requestStatus={status}
          initialData={request.disputes_data}
          hasActiveDispute={request.has_active_dispute}
          evidencePreservationHold={request.evidence_preservation_hold}
          locale={locale}
          onDisputesChanged={(nextDisputes) =>
            setRequest((prev) => ({
              ...prev,
              has_active_dispute: nextDisputes.hasActiveDispute,
              evidence_preservation_hold: nextDisputes.evidencePreservationHold,
              active_dispute_id: nextDisputes.activeDisputeId,
              disputes_data: nextDisputes,
            }))
          }
        />
      </RefreshableSectionBoundary>

      {/* Main Layout Grid — Mobile-First: Actions prioritized at top on < lg; classic 2-col on lg+ */}
      <div className="grid gap-4 sm:gap-6 lg:grid-cols-12 items-start">
        {/* Actions + Desktop Sidebar Timeline */}
        <div className="lg:col-span-5 xl:col-span-4 lg:col-start-8 xl:col-start-9 lg:row-start-1 min-w-0 space-y-4 sm:space-y-6">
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
              onStatusUpdated={(updated) => setRequest(updated)}
            />
          </RefreshableSectionBoundary>

          {/* Counterparty-Approved Deadline Extension Panel (WP04) */}
          <RefreshableSectionBoundary
            componentName="DeadlineExtensionPanel"
            sectionKey="dashboard"
            variant="card"
          >
            <DeadlineExtensionPanel
              requestId={request.id}
              snapshot={request.deadline_data}
              actorRole={role}
              actorUserId={
                request.chat_data?.currentUserId ??
                (role === "customer" ? request.customer_id : "")
              }
              hasActiveDispute={Boolean(request.has_active_dispute)}
              locale={locale}
              onSnapshotUpdated={(nextDeadline) =>
                setRequest((prev) => ({
                  ...prev,
                  deadline_data: nextDeadline,
                }))
              }
            />
          </RefreshableSectionBoundary>

          <div className="hidden lg:block">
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
          </div>
        </div>

        {/* Main Details Column */}
        <div className="lg:col-span-7 xl:col-span-8 lg:col-start-1 lg:row-start-1 min-w-0 space-y-4 sm:space-y-6">
          {/* Project Requirements Card */}
          <Card className="border border-border/80 bg-surface shadow-2xs">
            <CardHeader className="px-4 pt-4 pb-2.5 sm:px-6 sm:pt-6 sm:pb-3">
              <div className="flex items-center gap-2 text-primary">
                <FileText className="size-4 shrink-0" aria-hidden="true" />
                <CardTitle className="text-sm font-semibold">
                  {tReq("requirementsSection")}
                </CardTitle>
              </div>
            </CardHeader>
            <CardContent className="px-4 pb-4 sm:px-6 sm:pb-6 space-y-3.5 sm:space-y-4">
              <div className="rounded-lg border border-border/60 bg-background/60 p-3.5 sm:p-4 text-sm leading-relaxed text-foreground whitespace-pre-line break-words">
                {request.description}
              </div>

              <Separator />

              {/* Delivery Mode & Location */}
              <div className="grid gap-3.5 sm:gap-4 sm:grid-cols-2 text-xs">
                <div className="min-w-0 space-y-1">
                  <span className="text-muted-foreground block font-medium">
                    {tReq("summaryDelivery")}
                  </span>
                  <div className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                    <Globe className="size-3.5 text-primary shrink-0" aria-hidden="true" />
                    <span className="break-words">{deliveryLabel}</span>
                  </div>
                </div>

                <div className="min-w-0 space-y-1">
                  <span className="text-muted-foreground block font-medium">
                    {tReq("summaryLocation")}
                  </span>
                  <div className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                    <MapPin className="size-3.5 text-primary shrink-0" aria-hidden="true" />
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

          {/* Service Info & Counterparty Grid */}
          <div className="grid gap-4 sm:gap-6 sm:grid-cols-2">
            {/* Selected Service Card */}
            <Card className="min-w-0 border border-border/80 bg-surface shadow-2xs">
              <CardHeader className="px-4 pt-4 pb-2 sm:px-6 sm:pt-6">
                <div className="flex items-center gap-2 text-primary">
                  <Briefcase className="size-4 shrink-0" aria-hidden="true" />
                  <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {tReq("serviceInfoSection")}
                  </CardTitle>
                </div>
              </CardHeader>
              <CardContent className="px-4 pb-4 sm:px-6 sm:pb-6 space-y-3">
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
                  <div className="pt-1">
                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      className="w-full min-h-11 sm:min-h-9 gap-1.5 text-xs"
                    >
                      <Link href={`${ROUTES.services}/${request.service.slug}`}>
                        <span>{tReq("viewServicePage")}</span>
                        <ExternalLink className="size-3.5" aria-hidden="true" />
                      </Link>
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Counterparty Identity & Safe Contact Summary */}
            <RequestContactSummary
              request={request}
              role={role}
              serviceTitle={serviceTitle}
              locale={locale}
            />
          </div>

          {/* Private Ephemeral Real-Time Order Chat (WP-02) */}
          <RefreshableSectionBoundary
            componentName="OrderChatPanel"
            sectionKey="dashboard"
            variant="card"
          >
            <OrderChatPanel
              requestId={request.id}
              requestStatus={status}
              role={role}
              serviceTitle={serviceTitle}
              counterpartyName={counterpartyName}
              counterpartyAvatar={counterpartyAvatar}
              initialData={request.chat_data}
              hasActiveDispute={Boolean(request.has_active_dispute)}
              evidencePreservationHold={Boolean(
                request.evidence_preservation_hold,
              )}
              locale={locale}
              onOrderClosed={(nextStatus) => {
                if (nextStatus) {
                  setRequest((prev) => ({ ...prev, status: nextStatus }));
                }
              }}
            />
          </RefreshableSectionBoundary>

          {/* AI Provider Customer Reply Assistant (provider-only, grounded in real service data) */}
          {role === "provider" && (
            <RefreshableSectionBoundary
              componentName="CustomerReplyAssistant"
              sectionKey="dashboard"
              variant="card"
            >
              <CustomerReplyAssistant
                locale={locale}
                requestId={request.id}
                serviceId={request.service_id}
                initialCustomerMessage={request.description}
              />
            </RefreshableSectionBoundary>
          )}

          {/* Work Delivery, Revision & Customer Receipt Confirmation (WP-01) */}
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
              initialData={request.deliveries_data}
              paymentGate={livePaymentGate}
              hasActiveDispute={Boolean(request.has_active_dispute)}
              evidencePreservationHold={Boolean(
                request.evidence_preservation_hold,
              )}
              onStatusChanged={(nextStatus) =>
                setRequest((prev) => ({ ...prev, status: nextStatus }))
              }
              onDisputeOpened={(nextDisputes) =>
                setRequest((prev) => ({
                  ...prev,
                  has_active_dispute: nextDisputes.hasActiveDispute,
                  evidence_preservation_hold:
                    nextDisputes.evidencePreservationHold,
                  active_dispute_id: nextDisputes.activeDisputeId,
                  disputes_data: nextDisputes,
                }))
              }
            />
          </RefreshableSectionBoundary>

          {/* Local Bank & Remittance Payment Coordination & Receipt Verification (T-050 + WP-01) */}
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
              onPaymentStatusChange={(nextStatus) =>
                setLivePaymentStatus(nextStatus)
              }
              onCoordinationDataChange={(
                nextData: RequestPaymentCoordinationData,
              ) => {
                setLivePaymentStatus(nextData.overallPaymentStatus);
                setLivePaymentGate(nextData.paymentGate);
              }}
            />
          </RefreshableSectionBoundary>

          {/* Completed-Service Verified Review Gating (T-051) */}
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
        </div>

        {/* Mobile Status Timeline (positioned cleanly after payment & details on < lg) */}
        <div className="lg:hidden min-w-0">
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
        </div>
      </div>
    </div>
  );
}
