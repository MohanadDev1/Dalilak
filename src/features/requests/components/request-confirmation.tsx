"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  MapPin,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Badge,
  Button,
  Card,
  CardContent,
  Heading,
  Text,
} from "@/components/ui";
import { formatProfileDate } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { ServiceRequest } from "@/types/service-request";

export interface RequestConfirmationProps {
  request: ServiceRequest;
  locale?: Locale;
}

export function RequestConfirmation({
  request,
  locale = "ar",
}: RequestConfirmationProps) {
  const tReq = useTranslations("Requests");

  const serviceTitle =
    request.service
      ? locale === "ar"
        ? request.service.title_ar
        : request.service.title_en || request.service.title_ar
      : "";

  const providerName = request.provider?.display_name ?? "";
  const formattedDate = formatProfileDate(request.created_at, locale);

  const deliveryTypeLabel =
    request.delivery_type === "in_person"
      ? tReq("deliveryInPerson")
      : request.delivery_type === "remote"
        ? tReq("deliveryRemote")
        : tReq("deliveryBoth");

  const BackIcon = locale === "ar" ? ArrowRight : ArrowLeft;

  return (
    <Card className="border border-border/80 bg-surface shadow-xs max-w-2xl mx-auto">
      <CardContent className="p-8 text-center space-y-6">
        {/* Success Icon */}
        <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-success-subtle text-success-subtle-foreground">
          <CheckCircle2 className="size-9 stroke-[2.2]" aria-hidden="true" />
        </div>

        {/* Heading */}
        <div className="space-y-2">
          <Heading variant="section" as="h1" className="text-2xl font-bold tracking-tight text-foreground">
            {tReq("confirmationTitle")}
          </Heading>
          <Text variant="muted" className="text-sm max-w-lg mx-auto leading-relaxed">
            {tReq("confirmationSubtitle", { provider: providerName })}
          </Text>
        </div>

        {/* Request Summary Box */}
        <div className="rounded-xl border border-border/80 bg-surface/50 p-5 text-start space-y-4">
          <div className="flex items-center justify-between border-b border-border/60 pb-3">
            <div>
              <span className="text-xs font-semibold uppercase tracking-wider text-muted-foreground block">
                {tReq("summaryCardTitle")}
              </span>
              {formattedDate && (
                <span className="text-[11px] text-muted-foreground block mt-0.5">
                  {formattedDate}
                </span>
              )}
            </div>
            <Badge variant="outline" className="gap-1.5 text-xs border-warning/40 text-warning-subtle-foreground bg-warning-subtle">
              <Clock className="size-3" />
              <span>{tReq("statusPending")}</span>
            </Badge>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 text-xs">
            <div>
              <span className="text-muted-foreground block mb-0.5">
                {tReq("reviewServiceTitle")}
              </span>
              <span className="font-semibold text-foreground text-sm block">
                {serviceTitle}
              </span>
              <span className="text-muted-foreground block mt-0.5">
                {providerName}
              </span>
            </div>

            <div>
              <span className="text-muted-foreground block mb-0.5">
                {tReq("summaryDelivery")}
              </span>
              <span className="font-medium text-foreground block">
                {deliveryTypeLabel}
              </span>

              {request.location && (
                <div className="flex items-center gap-1.5 text-muted-foreground mt-2">
                  <MapPin className="size-3 text-muted-foreground/70 shrink-0" />
                  <span className="truncate">{request.location}</span>
                </div>
              )}
            </div>
          </div>

          {request.description && (
            <div className="pt-2 border-t border-border/60">
              <span className="text-muted-foreground block mb-1 text-[11px]">
                {tReq("descriptionLabel")}
              </span>
              <p className="text-xs leading-relaxed text-foreground whitespace-pre-line line-clamp-3">
                {request.description}
              </p>
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
          {request.service?.slug && (
            <Button asChild variant="outline" className="w-full sm:w-auto gap-2">
              <Link href={`${ROUTES.services}/${request.service.slug}`}>
                <BackIcon className="size-4" />
                <span>{tReq("backToService")}</span>
              </Link>
            </Button>
          )}

          <Button asChild className="w-full sm:w-auto gap-2 shadow-xs">
            <Link href={ROUTES.customer.root}>
              <span>{tReq("viewAccountRequests")}</span>
            </Link>
          </Button>

          <Button asChild variant="ghost" className="w-full sm:w-auto">
            <Link href={ROUTES.services}>
              <span>{tReq("browseMoreServices")}</span>
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
