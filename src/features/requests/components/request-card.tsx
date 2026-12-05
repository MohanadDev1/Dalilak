import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Globe,
  MapPin,
  MessageSquare,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Heading, Text } from "@/components/ui/typography";
import { PaymentStatusBadge } from "@/features/payments/components/payment-status-badge";
import { getServicePricingPresentation } from "@/features/services/utils";
import { formatProfileDate, getProfileInitials } from "@/features/users/utils";
import { Link } from "@/lib/i18n/navigation";
import type { Locale, ServicePricingModel } from "@/types";
import type { RequestActorRole } from "@/types/request-status";
import type { ServiceRequest } from "@/types/service-request";
import { isOrderChatOpenStatus } from "../chat/schemas";
import { RequestStatusBadge } from "./request-status-badge";

export interface RequestCardProps {
  request: ServiceRequest;
  role: RequestActorRole;
  locale?: Locale;
}

export function RequestCard({
  request,
  role,
  locale = "ar",
}: RequestCardProps) {
  const tReq = useTranslations("Requests");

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

  const counterpartyName =
    role === "customer"
      ? request.provider?.display_name ?? tReq("providerLabel")
      : request.customer?.full_name ?? tReq("customerLabel");

  const counterpartyAvatar =
    role === "customer"
      ? request.provider?.avatar_url
      : request.customer?.avatar_url;

  const counterpartySubtext =
    role === "customer"
      ? locale === "ar"
        ? request.provider?.headline_ar || request.provider?.headline_en
        : request.provider?.headline_en || request.provider?.headline_ar
      : [request.customer?.city, request.customer?.area]
          .filter(Boolean)
          .join(" — ");

  const deliveryLabel =
    request.delivery_type === "in_person"
      ? tReq("deliveryInPerson")
      : request.delivery_type === "remote"
        ? tReq("deliveryRemote")
        : tReq("deliveryBoth");

  const formattedDate = formatProfileDate(request.created_at, locale);
  const detailsHref =
    role === "customer"
      ? `/customer/requests/${request.id}`
      : `/provider/requests/${request.id}`;

  const ForwardIcon = locale === "ar" ? ArrowLeft : ArrowRight;
  const isChatOpen = isOrderChatOpenStatus(request.status);
  const unreadChatCount = isChatOpen ? Math.max(0, request.unread_chat_count ?? 0) : 0;

  const contextualCue = (() => {
    if (role === "provider" && request.status === "pending") {
      return tReq("journey.cardCueProviderPending");
    }
    if (role === "provider" && request.status === "revision_requested") {
      return tReq("journey.cardCueProviderRevision");
    }
    if (role === "customer" && request.status === "accepted") {
      return tReq("journey.cardCueCustomerAccepted");
    }
    if (role === "customer" && request.status === "delivered") {
      return tReq("journey.cardCueCustomerDelivered");
    }
    if (role === "customer" && request.status === "completed") {
      return tReq("journey.cardCueCustomerCompleted");
    }
    return null;
  })();

  return (
    <Card className="min-w-0 border border-border/80 bg-surface transition-colors hover:border-primary/30 shadow-2xs">
      <CardContent className="p-4 sm:p-5 space-y-3.5 sm:space-y-4">
        {/* Top Row: Service Title + Status Badge */}
        <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:gap-3">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-start gap-2 sm:items-center">
              <Heading
                variant="subsection"
                as="h3"
                className="min-w-0 max-w-full break-words line-clamp-2 text-sm sm:text-base font-semibold leading-snug text-foreground sm:line-clamp-none"
              >
                {serviceTitle}
              </Heading>
              {pricing && (
                <Badge
                  variant="secondary"
                  className="max-w-full shrink-0 truncate text-[11px] font-mono font-semibold"
                >
                  {pricing.displayPrice}
                </Badge>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
              <span className="inline-flex items-center gap-1 whitespace-nowrap">
                <Calendar className="size-3.5 shrink-0 text-muted-foreground/70" />
                <span>{tReq("requestedOn", { date: formattedDate })}</span>
              </span>
              <span aria-hidden="true">•</span>
              <span className="font-mono text-[11px] whitespace-nowrap">
                #{request.id.slice(0, 8)}
              </span>
            </div>
          </div>

          <div className="flex max-w-full flex-wrap items-center gap-1.5">
            <RequestStatusBadge status={request.status} role={role} />
            {request.has_active_dispute && (
              <Badge variant="destructive" className="text-[11px]">
                {tReq("dispute.statusBadgeOpen")}
              </Badge>
            )}
            {(request.status === "accepted" ||
              request.status === "in_progress" ||
              request.status === "delivered" ||
              request.status === "revision_requested" ||
              request.status === "completed") &&
              request.payment_status && (
                <PaymentStatusBadge status={request.payment_status} />
              )}
          </div>
        </div>

        {/* Description Snippet */}
        <Text
          variant="muted"
          className="break-words text-xs leading-relaxed line-clamp-2 whitespace-pre-line"
        >
          {request.description}
        </Text>

        {/* Delivery & Location Chips */}
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-muted/50 px-2.5 py-1">
            <Globe className="size-3.5 text-primary/80 shrink-0" aria-hidden="true" />
            <span>{deliveryLabel}</span>
          </span>

          {request.location && (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-md bg-muted/50 px-2.5 py-1">
              <MapPin className="size-3.5 text-primary/80 shrink-0" aria-hidden="true" />
              <span className="truncate max-w-[180px] sm:max-w-[220px]">{request.location}</span>
            </span>
          )}

          {contextualCue && (
            <span className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-primary/25 bg-primary/[0.06] px-2.5 py-1 font-medium text-primary break-words">
              <span>{contextualCue}</span>
            </span>
          )}
        </div>

        <Separator />

        {/* Footer: Counterparty + View Details Link */}
        <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <Avatar size="sm" className="shrink-0">
              {counterpartyAvatar && (
                <AvatarImage src={counterpartyAvatar} alt={counterpartyName} />
              )}
              <AvatarFallback className="bg-primary/10 text-primary text-xs font-semibold">
                {getProfileInitials(counterpartyName)}
              </AvatarFallback>
            </Avatar>

            <div className="min-w-0 flex-1">
              <span className="text-[11px] text-muted-foreground block">
                {role === "customer"
                  ? tReq("providerLabel")
                  : tReq("customerLabel")}
              </span>
              <span className="text-xs font-semibold text-foreground block truncate">
                {counterpartyName}
              </span>
              {counterpartySubtext && (
                <span className="text-[11px] text-muted-foreground block truncate">
                  {counterpartySubtext}
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {isChatOpen && (
              <Button
                asChild
                variant={unreadChatCount > 0 ? "default" : "ghost"}
                size="sm"
                className="min-h-9 gap-1.5"
              >
                <Link href={`${detailsHref}#order-chat-panel`}>
                  <MessageSquare className="size-3.5" aria-hidden="true" />
                  <span>{tReq("chat.cardButton")}</span>
                  {unreadChatCount > 0 && (
                    <Badge
                      variant="secondary"
                      className="h-5 px-1.5 text-[10px] font-bold"
                    >
                      {unreadChatCount}
                    </Badge>
                  )}
                </Link>
              </Button>
            )}

            <Button asChild variant="outline" size="sm" className="min-h-9 gap-1.5">
              <Link href={detailsHref}>
                <span>{tReq("viewDetails")}</span>
                <ForwardIcon className="size-3.5" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
