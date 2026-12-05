"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import { Clock, Edit3, ShieldCheck } from "lucide-react";

import type { ProviderContactIdentity } from "@/types";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/typography";
import {
  getContactInitials,
  resolveProviderPublicContact,
} from "@/features/providers/lib/contact-visibility";
import { ContactChannelButtons } from "@/features/providers/components/provider-contact-actions";
import { RequestServiceButton } from "@/features/services/components/request-service-button";

export interface ServiceContactActionsProps {
  serviceId: string;
  serviceSlug?: string;
  serviceTitle: string;
  provider: ProviderContactIdentity;
  providerUserId?: string | null;
  phone?: string | null;
  contactEmail?: string | null;
  isPhoneVisible?: boolean | null;
  isEmailVisible?: boolean | null;
  isOwner?: boolean;
  isOwnerPreview?: boolean;
  isProviderAvailable?: boolean;
  /** Hides the mini provider identity strip when a full Provider Summary Card is rendered directly below. */
  hideProviderSummaryBanner?: boolean;
  className?: string;
}

/**
 * Service-level communication & request initiation actions.
 * Pairs the primary service request flow with validated public provider
 * phone, WhatsApp, and email links while keeping private details hidden.
 */
export function ServiceContactActions({
  serviceId,
  serviceSlug,
  serviceTitle,
  provider,
  providerUserId,
  phone,
  contactEmail,
  isPhoneVisible,
  isEmailVisible,
  isOwner = false,
  isOwnerPreview = false,
  isProviderAvailable = true,
  hideProviderSummaryBanner = false,
  className,
}: ServiceContactActionsProps) {
  const tContact = useTranslations("ContactActions");
  const tServices = useTranslations("Services");
  const tReq = useTranslations("Requests");

  const contactInfo = React.useMemo(
    () =>
      resolveProviderPublicContact({
        phone,
        contactEmail,
        isPhoneVisible,
        isEmailVisible,
        whatsappPrefillText: tContact("whatsappServicePrefill", {
          providerName: provider.displayName,
          serviceTitle,
        }),
        emailSubject: tContact("emailServiceSubject", {
          serviceTitle,
        }),
      }),
    [
      phone,
      contactEmail,
      isPhoneVisible,
      isEmailVisible,
      provider.displayName,
      serviceTitle,
      tContact,
    ],
  );

  return (
    <div className={cn("space-y-4", className)}>
      {/* Primary Service Request Action */}
      {isOwner || isOwnerPreview ? (
        <div className="space-y-2">
          <Button asChild className="w-full" size="lg">
            <Link href={`${ROUTES.provider.services}/${serviceId}/edit`}>
              <Edit3 className="size-4 me-2" aria-hidden="true" />
              <span>{tServices("details.editServiceAction")}</span>
            </Link>
          </Button>
          <Text variant="muted" className="text-xs text-center">
            {tServices("details.ownerServiceNotice")}
          </Text>
        </div>
      ) : !isProviderAvailable ? (
        <div className="space-y-2">
          <Button disabled className="w-full opacity-60" size="lg">
            <Clock className="size-4 me-2" aria-hidden="true" />
            <span>{tServices("details.providerUnavailableBtn")}</span>
          </Button>
          <Text
            variant="muted"
            className="text-xs text-center text-warning-subtle-foreground"
          >
            {tServices("details.providerUnavailableWarning")}
          </Text>
        </div>
      ) : (
        <div className="space-y-2">
          <RequestServiceButton
            serviceId={serviceId}
            serviceSlug={serviceSlug}
            providerUserId={providerUserId ?? undefined}
            isOwner={isOwner}
            size="lg"
            className="w-full shadow-xs"
          >
            {tContact("requestServiceCta")}
          </RequestServiceButton>
          <p className="text-[11px] text-muted-foreground text-center leading-relaxed">
            {tReq("journey.mobileQuickRequestHint")}
          </p>
        </div>
      )}

      {/* Clear Provider + Service Context & Validated Public Contact Options */}
      <div className="space-y-3 pt-3 border-t border-border/70">
        {!hideProviderSummaryBanner && (
          <div className="flex items-center gap-2.5 rounded-lg bg-surface/80 border border-border/70 p-2.5">
            <Avatar size="sm">
              {provider.avatarUrl && (
                <AvatarImage
                  src={provider.avatarUrl}
                  alt={provider.displayName}
                />
              )}
              <AvatarFallback>
                {getContactInitials(provider.displayName)}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1 min-w-0">
                {provider.slug ? (
                  <Link
                    href={`${ROUTES.providers}/${provider.slug}`}
                    className="text-xs font-semibold text-foreground hover:text-primary transition-colors truncate"
                  >
                    {provider.displayName}
                  </Link>
                ) : (
                  <span className="text-xs font-semibold text-foreground truncate">
                    {provider.displayName}
                  </span>
                )}
                {provider.isVerified && (
                  <ShieldCheck
                    className="size-3.5 text-primary shrink-0"
                    aria-label={tContact("verifiedBadge")}
                  />
                )}
              </div>
              <p className="text-[11px] text-muted-foreground line-clamp-1">
                {tContact("contactingForService", {
                  providerName: provider.displayName,
                  serviceTitle,
                })}
              </p>
            </div>
          </div>
        )}

        <div className="space-y-2">
          <span className="text-xs font-semibold text-foreground block">
            {tContact("directContactTitle")}
          </span>
          <ContactChannelButtons
            recipientName={provider.displayName}
            contactInfo={contactInfo}
            isOwner={isOwner}
            compact
          />
        </div>
      </div>
    </div>
  );
}
