"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  MessageSquare,
  Scale,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading } from "@/components/ui/typography";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import {
  normalizeRequestStatus,
  type RequestActorRole,
} from "@/types/request-status";
import type { ServiceRequest } from "@/types/service-request";
import { countUnreadMessages, isOrderChatOpenStatus } from "../chat/schemas";
import { RequestDisputeBanner } from "../disputes/components/request-dispute-banner";
import { RequestStatusBadge } from "./request-status-badge";

export interface OrderDisputesViewProps {
  request: ServiceRequest;
  role: RequestActorRole;
  locale?: Locale;
}

const DISPUTE_ELIGIBLE_STATUSES = new Set([
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
  "completed",
  "cancelled",
]);

export function OrderDisputesView({
  request: initialRequest,
  role,
  locale = "ar",
}: OrderDisputesViewProps) {
  const tReq = useTranslations("Requests");
  const [request, setRequest] = React.useState<ServiceRequest>(initialRequest);

  React.useEffect(() => {
    setRequest(initialRequest);
  }, [initialRequest]);

  const status = normalizeRequestStatus(request.status);
  const orderHref =
    role === "customer"
      ? `/customer/requests/${request.id}`
      : `/provider/requests/${request.id}`;
  const chatHref = `${orderHref}/chat`;
  const BackIcon = locale === "ar" ? ArrowRight : ArrowLeft;

  const serviceTitle = request.service
    ? locale === "ar"
      ? request.service.title_ar
      : request.service.title_en || request.service.title_ar
    : tReq("serviceInfoSection");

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

  const hasDisputeContent =
    DISPUTE_ELIGIBLE_STATUSES.has(status) ||
    Boolean(request.has_active_dispute) ||
    Boolean(request.evidence_preservation_hold) ||
    (request.disputes_data?.disputes.length ?? 0) > 0;

  return (
    <div className="min-w-0 space-y-4">
      {/* Compact Dedicated Disputes Header */}
      <div className="space-y-2.5 border-b border-border/80 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link
            href={orderHref}
            className="inline-flex min-h-10 sm:min-h-0 items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
          >
            <BackIcon className="size-3.5 shrink-0" aria-hidden="true" />
            <span>{tReq("steps.backToOrderDetails")}</span>
          </Link>

          <Button
            asChild
            variant={unreadChatCount > 0 ? "default" : "outline"}
            size="sm"
            className="h-8 gap-1.5 text-xs"
          >
            <Link href={chatHref}>
              <MessageSquare className="size-3.5 shrink-0" aria-hidden="true" />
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
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Scale className="size-5 shrink-0 text-primary" aria-hidden="true" />
          <Heading
            variant="page"
            as="h1"
            className="text-base sm:text-xl font-bold tracking-tight break-words"
          >
            {tReq("steps.disputesPageTitle")}
          </Heading>
          <RequestStatusBadge status={status} role={role} />
          {request.has_active_dispute && (
            <Badge variant="destructive" className="text-[11px]">
              {tReq("dispute.statusBadgeOpen")}
            </Badge>
          )}
        </div>

        <p className="text-xs text-muted-foreground truncate">
          {serviceTitle} • <span className="font-mono">#{request.id.slice(0, 8)}</span>
        </p>
      </div>

      {/* Reused Dispute & Evidence Workspace */}
      {hasDisputeContent ? (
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
            standalone
            locale={locale}
            onDisputesChanged={(nextDisputes) =>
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
      ) : (
        <Card className="border border-border/80 bg-surface shadow-2xs">
          <CardContent className="p-5 space-y-3 text-xs leading-relaxed text-muted-foreground">
            <p className="font-semibold text-foreground">
              {tReq("steps.disputesNotYetEligibleTitle")}
            </p>
            <p>{tReq("steps.disputesNotYetEligibleDesc")}</p>
            <div>
              <Button asChild variant="outline" size="sm" className="gap-1.5 text-xs">
                <Link href={orderHref}>
                  <BackIcon className="size-3.5" aria-hidden="true" />
                  <span>{tReq("steps.backToOrderDetails")}</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
