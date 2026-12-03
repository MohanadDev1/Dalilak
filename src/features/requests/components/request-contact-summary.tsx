"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { ExternalLink, Lock, MapPin, Star, User } from "lucide-react";

import type { ServiceRequest } from "@/types/service-request";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  getContactInitials,
  resolveProviderPublicContact,
} from "@/features/providers/lib/contact-visibility";
import { ContactChannelButtons } from "@/features/providers/components/provider-contact-actions";

export interface RequestContactSummaryProps {
  request: ServiceRequest;
  role: "customer" | "provider";
  serviceTitle: string;
  locale: string;
  className?: string;
}

const ACTIVE_COORDINATION_STATUSES = new Set([
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
  "completed",
]);

/**
 * Displays safe counterparty identity and privacy-checked communication actions
 * on a Service Request detail page for both customer and provider roles.
 */
export function RequestContactSummary({
  request,
  role,
  serviceTitle,
  locale,
  className,
}: RequestContactSummaryProps) {
  const tContact = useTranslations("ContactActions");
  const tReq = useTranslations("Requests");

  const shortRef = request.id.slice(0, 8);
  const counterpartyName =
    role === "customer"
      ? (request.provider?.display_name ?? tReq("providerLabel"))
      : (request.customer?.full_name ?? tReq("customerLabel"));

  const canShareCustomerContact = ACTIVE_COORDINATION_STATUSES.has(
    request.status,
  );
  const isTerminalClosed =
    request.status === "rejected" || request.status === "cancelled";

  const contactInfo = React.useMemo(() => {
    const whatsappPrefillText = tContact("whatsappRequestPrefill", {
      name: counterpartyName,
      requestRef: shortRef,
      serviceTitle,
    });
    const emailSubject = tContact("emailRequestSubject", {
      requestRef: shortRef,
      serviceTitle,
    });

    if (role === "customer") {
      return resolveProviderPublicContact({
        phone: request.provider?.phone ?? null,
        contactEmail: request.provider?.contact_email ?? null,
        isPhoneVisible: request.provider?.is_phone_visible === true,
        isEmailVisible: request.provider?.is_email_visible === true,
        whatsappPrefillText,
        emailSubject,
      });
    }

    if (!canShareCustomerContact) {
      return resolveProviderPublicContact({
        phone: null,
        contactEmail: null,
        isPhoneVisible: false,
        isEmailVisible: false,
      });
    }

    return resolveProviderPublicContact({
      phone: request.customer?.phone ?? null,
      contactEmail: request.customer?.contact_email ?? null,
      isPhoneVisible: request.customer?.is_phone_visible === true,
      isEmailVisible: request.customer?.is_email_visible === true,
      whatsappPrefillText,
      emailSubject,
    });
  }, [
    role,
    request.provider,
    request.customer,
    canShareCustomerContact,
    counterpartyName,
    shortRef,
    serviceTitle,
    tContact,
  ]);

  const providerHeadline =
    locale === "ar"
      ? request.provider?.headline_ar || request.provider?.headline_en
      : request.provider?.headline_en || request.provider?.headline_ar;

  const customerLocation = [request.customer?.city, request.customer?.area]
    .filter(Boolean)
    .join(" - ");

  return (
    <Card className={cn("border border-border/80 bg-surface shadow-2xs", className)}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base font-bold">
          <User className="size-4 text-primary" aria-hidden="true" />
          <span>
            {role === "customer"
              ? tContact("providerCardTitle")
              : tContact("customerCardTitle")}
          </span>
        </CardTitle>
      </CardHeader>

      <CardContent className="space-y-3.5">
        {role === "customer" ? (
          <>
            <div className="flex items-center gap-3">
              <Avatar size="md">
                {request.provider?.avatar_url && (
                  <AvatarImage
                    src={request.provider.avatar_url}
                    alt={counterpartyName}
                  />
                )}
                <AvatarFallback>
                  {getContactInitials(counterpartyName)}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-foreground truncate">
                  {counterpartyName}
                </p>
                {providerHeadline && (
                  <p className="text-xs text-muted-foreground line-clamp-1">
                    {providerHeadline}
                  </p>
                )}
                {request.provider &&
                  (request.provider.review_count ?? 0) > 0 &&
                  request.provider.rating != null && (
                  <div className="flex items-center gap-1 mt-1 text-xs text-muted-foreground">
                    <Star
                      className="size-3.5 fill-accent text-accent"
                      aria-hidden="true"
                    />
                    <span className="font-semibold text-foreground tabular-nums">
                      {request.provider.rating.toFixed(1)}
                    </span>
                    <span className="tabular-nums">
                      ({request.provider.review_count})
                    </span>
                  </div>
                )}
              </div>
            </div>

            {request.provider?.slug && (
              <Button
                asChild
                variant="outline"
                size="sm"
                className="w-full gap-1.5 text-xs"
              >
                <Link href={`${ROUTES.providers}/${request.provider.slug}`}>
                  <span>{tContact("viewProviderProfile")}</span>
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                </Link>
              </Button>
            )}

            <div className="space-y-2 pt-2.5 border-t border-border/60">
              <span className="text-xs font-semibold text-foreground block">
                {tContact("directContactTitle")}
              </span>
              <ContactChannelButtons
                recipientName={counterpartyName}
                contactInfo={contactInfo}
                protectedNotice={tContact("requestProviderProtected")}
                compact
              />
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <Avatar size="md">
                {request.customer?.avatar_url && (
                  <AvatarImage
                    src={request.customer.avatar_url}
                    alt={counterpartyName}
                  />
                )}
                <AvatarFallback>
                  {getContactInitials(counterpartyName)}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-foreground truncate">
                  {counterpartyName}
                </p>
                {customerLocation && (
                  <p className="flex items-center gap-1 text-xs text-muted-foreground mt-0.5">
                    <MapPin
                      className="size-3 text-primary shrink-0"
                      aria-hidden="true"
                    />
                    <span className="truncate">{customerLocation}</span>
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-2 pt-2.5 border-t border-border/60">
              <span className="text-xs font-semibold text-foreground block">
                {tContact("directContactTitle")}
              </span>

              {isTerminalClosed ? (
                <div className="rounded-lg border border-border bg-card p-3 flex items-start gap-2 text-xs text-muted-foreground">
                  <Lock
                    className="size-4 text-muted-foreground shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <p className="leading-relaxed">
                    {tContact("requestTerminalNoContact")}
                  </p>
                </div>
              ) : !canShareCustomerContact ? (
                <div className="rounded-lg border border-border bg-card p-3 flex items-start gap-2 text-xs text-muted-foreground">
                  <Lock
                    className="size-4 text-primary shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <p className="leading-relaxed">
                    {tContact("requestPendingContactLocked")}
                  </p>
                </div>
              ) : (
                <ContactChannelButtons
                  recipientName={counterpartyName}
                  contactInfo={contactInfo}
                  protectedNotice={tContact("requestCustomerProtected")}
                  compact
                />
              )}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
