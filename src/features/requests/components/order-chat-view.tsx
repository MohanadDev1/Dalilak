"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  LifeBuoy,
  Sparkles,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Heading } from "@/components/ui/typography";
import { CustomerReplyAssistant } from "@/features/ai/provider/components/customer-reply-assistant";
import { Link } from "@/lib/i18n/navigation";
import type { LaravelReverbPublicConfig } from "@/lib/env";
import type { Locale } from "@/types";
import {
  normalizeRequestStatus,
  type RequestActorRole,
} from "@/types/request-status";
import type { ServiceRequest } from "@/types/service-request";
import { OrderChatPanel } from "../chat/components/order-chat-panel";
import { isOrderChatOpenStatus } from "../chat/schemas";
import { RequestStatusBadge } from "./request-status-badge";

export interface OrderChatViewProps {
  request: ServiceRequest;
  role: RequestActorRole;
  locale?: Locale;
  reverbConfig?: LaravelReverbPublicConfig | null;
}

const DISPUTE_ELIGIBLE_STATUSES = new Set([
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
  "completed",
  "cancelled",
]);

export function OrderChatView({
  request: initialRequest,
  role,
  locale = "ar",
  reverbConfig = null,
}: OrderChatViewProps) {
  const tReq = useTranslations("Requests");
  const [request, setRequest] = React.useState<ServiceRequest>(initialRequest);
  const [showReplyAssistant, setShowReplyAssistant] = React.useState(false);

  React.useEffect(() => {
    setRequest(initialRequest);
  }, [initialRequest]);

  const status = normalizeRequestStatus(request.status);
  const orderHref =
    role === "customer"
      ? `/customer/requests/${request.id}`
      : `/provider/requests/${request.id}`;
  const disputesHref = `${orderHref}/disputes`;
  const BackIcon = locale === "ar" ? ArrowRight : ArrowLeft;

  const serviceTitle = request.service
    ? locale === "ar"
      ? request.service.title_ar
      : request.service.title_en || request.service.title_ar
    : tReq("serviceInfoSection");

  const counterpartyName =
    role === "customer"
      ? (request.provider?.display_name ?? tReq("providerLabel"))
      : (request.customer?.full_name ?? tReq("customerLabel"));

  const counterpartyAvatar =
    role === "customer"
      ? request.provider?.avatar_url
      : request.customer?.avatar_url;

  const isChatOpen = isOrderChatOpenStatus(status);
  const canAccessDisputes =
    DISPUTE_ELIGIBLE_STATUSES.has(status) ||
    Boolean(request.has_active_dispute) ||
    Boolean(request.evidence_preservation_hold) ||
    (request.disputes_data?.disputes.length ?? 0) > 0;

  return (
    <div className="min-w-0 space-y-3">
      {/* Compact Dedicated Conversation Header (Single Status Badge) */}
      <div
        data-dedicated-chat-header="true"
        className="flex flex-wrap items-center justify-between gap-2.5 border-b border-border/80 pb-3"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <Link
            href={orderHref}
            className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-border/75 bg-card px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors shrink-0"
          >
            <BackIcon className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{tReq("steps.backToOrderDetails")}</span>
          </Link>

          <Heading
            variant="page"
            as="h1"
            className="min-w-0 truncate text-sm sm:text-lg font-bold tracking-tight"
          >
            {serviceTitle}
          </Heading>
          <RequestStatusBadge status={status} role={role} />
          {request.has_active_dispute && (
            <Badge variant="destructive" className="text-[11px]">
              {tReq("dispute.statusBadgeOpen")}
            </Badge>
          )}
          <span className="font-mono text-xs text-muted-foreground">
            #{request.id.slice(0, 8)}
          </span>
        </div>

        {canAccessDisputes && (
          <Button
            asChild
            variant={request.has_active_dispute ? "destructive" : "outline"}
            size="sm"
            className="h-8 gap-1.5 text-xs shrink-0"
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
      </div>

      {/* Dedicated Ephemeral Real-Time Order Chat */}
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
          evidencePreservationHold={Boolean(request.evidence_preservation_hold)}
          standalone
          locale={locale}
          reverbConfig={reverbConfig}
          onOrderClosed={(nextStatus) => {
            if (nextStatus) {
              setRequest((prev) => ({ ...prev, status: nextStatus }));
            }
          }}
        />
      </RefreshableSectionBoundary>

      {/* Collapsible Provider AI Reply Assistant (kept accessible in chat context without clutter) */}
      {role === "provider" && isChatOpen && (
        <div className="space-y-2.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowReplyAssistant((prev) => !prev)}
            className="min-h-10 gap-2 text-xs"
          >
            <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
            <span>{tReq("steps.toggleReplyAssistant")}</span>
            {showReplyAssistant ? (
              <ChevronUp className="size-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="size-3.5" aria-hidden="true" />
            )}
          </Button>

          {showReplyAssistant && (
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
        </div>
      )}
    </div>
  );
}
