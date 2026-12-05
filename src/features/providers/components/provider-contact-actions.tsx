"use client";

import * as React from "react";
import { useTranslations } from "next-intl";
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  Mail,
  MessageCircle,
  Phone,
  Send,
  ShieldCheck,
} from "lucide-react";

import type {
  ProviderContactIdentity,
  ResolvedProviderContactInfo,
} from "@/types";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  getContactInitials,
  resolveProviderPublicContact,
} from "@/features/providers/lib/contact-visibility";
import { RequestServiceButton } from "@/features/services/components/request-service-button";

export interface ContactChannelButtonsProps {
  recipientName: string;
  contactInfo: ResolvedProviderContactInfo;
  isOwner?: boolean;
  protectedNotice?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Shared accessible presentation for validated public Phone, WhatsApp, and Email links.
 * Strictly renders only channels verified by `resolveProviderPublicContact`.
 */
export function ContactChannelButtons({
  recipientName,
  contactInfo,
  isOwner = false,
  protectedNotice,
  compact = false,
  className,
}: ContactChannelButtonsProps) {
  const tContact = useTranslations("ContactActions");
  const buttonSize = compact ? "sm" : "default";

  if (!contactInfo.hasAnyPublicContact) {
    if (isOwner && contactInfo.hasHiddenPrivateContact) {
      return (
        <div
          className={cn(
            "rounded-lg border border-border bg-surface p-3 text-xs text-muted-foreground space-y-2",
            className,
          )}
        >
          <div className="flex items-start gap-2">
            <Lock
              className="size-4 text-primary shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <p className="leading-relaxed">
              {tContact("ownerHiddenPrivacyNotice")}
            </p>
          </div>
          <Button asChild variant="outline" size="sm" className="w-full">
            <Link href={ROUTES.profile.edit}>
              {tContact("managePrivacySettings")}
            </Link>
          </Button>
        </div>
      );
    }

    if (contactInfo.hasInvalidPublicPhone || contactInfo.hasInvalidPublicEmail) {
      return (
        <div
          className={cn(
            "rounded-lg border border-warning/30 bg-warning-subtle/40 p-3 flex items-start gap-2 text-xs text-warning-subtle-foreground",
            className,
          )}
        >
          <AlertTriangle
            className="size-4 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <p className="leading-relaxed">
            {tContact("contactDetailsUnavailable")}
          </p>
        </div>
      );
    }

    return (
      <div
        className={cn(
          "rounded-lg border border-border bg-surface p-3 flex items-start gap-2 text-xs text-muted-foreground",
          className,
        )}
      >
        <Lock
          className="size-4 text-primary shrink-0 mt-0.5"
          aria-hidden="true"
        />
        <p className="leading-relaxed">
          {protectedNotice ?? tContact("privacyProtectedNotice")}
        </p>
      </div>
    );
  }

  return (
    <div className={cn("space-y-2", className)}>
      {contactInfo.phone && (
        <Button
          asChild
          variant="outline"
          size={buttonSize}
          className="w-full justify-start gap-2.5 h-auto py-2 px-3"
        >
          <a
            href={contactInfo.phone.telHref}
            aria-label={tContact("callAction", { name: recipientName })}
          >
            <Phone
              className="size-4 text-primary shrink-0"
              aria-hidden="true"
            />
            <span className="flex flex-col items-start min-w-0 text-start">
              <span className="text-[11px] font-medium text-muted-foreground">
                {tContact("callLabel")}
              </span>
              <span
                dir="ltr"
                className="font-mono text-xs font-semibold text-foreground truncate"
              >
                {contactInfo.phone.displayValue}
              </span>
            </span>
          </a>
        </Button>
      )}

      {contactInfo.whatsapp && (
        <Button
          asChild
          variant="outline"
          size={buttonSize}
          className="w-full justify-start gap-2.5 h-auto py-2 px-3 border-success/30 hover:bg-success-subtle/30"
        >
          <a
            href={contactInfo.whatsapp.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${tContact("whatsappAction")} - ${recipientName}`}
          >
            <MessageCircle
              className="size-4 text-success shrink-0"
              aria-hidden="true"
            />
            <span className="flex flex-col items-start min-w-0 text-start">
              <span className="text-xs font-semibold text-foreground">
                {tContact("whatsappAction")}
              </span>
              <span className="text-[11px] text-muted-foreground truncate">
                {tContact("whatsappSubtext", { name: recipientName })}
              </span>
            </span>
          </a>
        </Button>
      )}

      {contactInfo.email && (
        <Button
          asChild
          variant="outline"
          size={buttonSize}
          className="w-full justify-start gap-2.5 h-auto py-2 px-3"
        >
          <a
            href={contactInfo.email.mailtoHref}
            aria-label={`${tContact("emailAction")} - ${recipientName}`}
          >
            <Mail className="size-4 text-primary shrink-0" aria-hidden="true" />
            <span className="flex flex-col items-start min-w-0 text-start">
              <span className="text-[11px] font-medium text-muted-foreground">
                {tContact("emailAction")}
              </span>
              <span
                dir="ltr"
                className="text-xs font-medium text-foreground truncate max-w-full"
              >
                {contactInfo.email.email}
              </span>
            </span>
          </a>
        </Button>
      )}

      {contactInfo.hasInvalidPublicPhone && (
        <p className="text-[11px] text-muted-foreground leading-relaxed px-0.5">
          {tContact("invalidPhoneOmitted")}
        </p>
      )}
    </div>
  );
}

export interface ProviderContactActionsProps {
  provider: ProviderContactIdentity;
  phone?: string | null;
  contactEmail?: string | null;
  isPhoneVisible?: boolean | null;
  isEmailVisible?: boolean | null;
  isOwner?: boolean;
  hasPublishedServices?: boolean;
  requestServiceHref?: string;
  primaryServiceId?: string | null;
  primaryServiceSlug?: string | null;
  providerUserId?: string | null;
  className?: string;
}

/**
 * Contact & service-request panel for a provider's public profile.
 * Clearly identifies the provider, handles primary service request initiation,
 * and surfaces validated public contact channels without exposing private data.
 */
export function ProviderContactActions({
  provider,
  phone,
  contactEmail,
  isPhoneVisible,
  isEmailVisible,
  isOwner = false,
  hasPublishedServices = true,
  requestServiceHref = "#services",
  primaryServiceId,
  primaryServiceSlug,
  providerUserId,
  className,
}: ProviderContactActionsProps) {
  const tContact = useTranslations("ContactActions");
  const isAvailable = provider.isAvailable !== false;

  const contactInfo = React.useMemo(
    () =>
      resolveProviderPublicContact({
        phone,
        contactEmail,
        isPhoneVisible,
        isEmailVisible,
        whatsappPrefillText: tContact("whatsappProviderPrefill", {
          providerName: provider.displayName,
        }),
        emailSubject: tContact("emailProviderSubject", {
          providerName: provider.displayName,
        }),
      }),
    [
      phone,
      contactEmail,
      isPhoneVisible,
      isEmailVisible,
      provider.displayName,
      tContact,
    ],
  );

  return (
    <Card
      className={cn(
        "relative overflow-hidden border-brand/35 bg-emerald-card-gradient shadow-md",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand/70 to-transparent"
      />
      <CardHeader className="pb-3 space-y-2">
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="text-base">{tContact("title")}</CardTitle>
          <Badge
            variant={isAvailable ? "success" : "warning"}
            className="shrink-0 text-[11px]"
          >
            {isAvailable
              ? tContact("availableStatus")
              : tContact("unavailableStatus")}
          </Badge>
        </div>
        <CardDescription className="text-xs leading-relaxed">
          {tContact("requestHint")}
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4 text-xs">
        {/* Clear Provider Identity Confirmation */}
        <div className="flex items-center gap-3 rounded-lg border border-border/80 bg-surface/70 p-2.5">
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
            <p className="text-[11px] text-muted-foreground">
              {tContact("contactingProviderLabel")}
            </p>
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-sm font-semibold text-foreground truncate">
                {provider.displayName}
              </span>
              {provider.isVerified && (
                <ShieldCheck
                  className="size-3.5 text-primary shrink-0"
                  aria-label={tContact("verifiedBadge")}
                />
              )}
            </div>
            {(provider.headline || provider.city) && (
              <p className="text-[11px] text-muted-foreground truncate">
                {provider.headline || provider.city}
              </p>
            )}
          </div>
        </div>

        {/* Primary Service Request Action */}
        {isOwner ? (
          <Alert variant="info" className="py-2.5">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            <AlertDescription className="text-xs leading-relaxed">
              {tContact("ownerProfileHint")}
            </AlertDescription>
          </Alert>
        ) : !isAvailable ? (
          <Alert variant="warning" className="py-2.5">
            <AlertDescription className="text-xs leading-relaxed">
              {tContact("unavailableNotice")}
            </AlertDescription>
          </Alert>
        ) : !hasPublishedServices ? (
          <Alert variant="info" className="py-2.5">
            <AlertDescription className="text-xs leading-relaxed">
              {tContact("noPublishedServicesNotice")}
            </AlertDescription>
          </Alert>
        ) : primaryServiceId ? (
          <RequestServiceButton
            serviceId={primaryServiceId}
            serviceSlug={primaryServiceSlug ?? undefined}
            providerUserId={providerUserId ?? undefined}
            isOwner={isOwner}
            size="default"
            className="w-full"
          >
            {tContact("chooseServiceCta")}
          </RequestServiceButton>
        ) : (
          <Button asChild size="default" sheen className="w-full gap-2">
            <a href={requestServiceHref}>
              <Send
                className="size-4 transition-transform duration-150 group-hover/btn:translate-x-0.5 rtl:rotate-180 rtl:group-hover/btn:-translate-x-0.5 motion-reduce:transform-none"
                aria-hidden="true"
              />
              <span>{tContact("chooseServiceCta")}</span>
            </a>
          </Button>
        )}

        {/* Public Direct Contact Options (Strictly Privacy-Gated) */}
        <div className="space-y-2 pt-3 border-t border-border/60">
          <span className="font-semibold text-foreground block">
            {tContact("directContactTitle")}
          </span>
          <ContactChannelButtons
            recipientName={provider.displayName}
            contactInfo={contactInfo}
            isOwner={isOwner}
          />
        </div>
      </CardContent>
    </Card>
  );
}
