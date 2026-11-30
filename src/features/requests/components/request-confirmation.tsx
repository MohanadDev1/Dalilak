"use client";

import * as React from "react";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  FileText,
  Globe,
  ListChecks,
  MapPin,
  ShieldCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { formatProfileDate } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { ServiceRequest } from "@/types/service-request";
import { RequestStatusBadge } from "./request-status-badge";

export interface RequestConfirmationProps {
  request: ServiceRequest;
  locale?: Locale;
}

export function RequestConfirmation({
  request,
  locale = "ar",
}: RequestConfirmationProps) {
  const tReq = useTranslations("Requests");

  const serviceTitle = request.service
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
  const ForwardIcon = locale === "ar" ? ArrowLeft : ArrowRight;

  const requestDetailsHref = `${ROUTES.customer.requests}/${request.id}`;

  const journeySteps = [
    tReq("journey.stepDetails"),
    tReq("journey.stepReview"),
    tReq("journey.stepSubmitted"),
  ];

  const whatHappensNext = [
    {
      icon: ClipboardCheck,
      title: tReq("journey.nextStep1Title"),
      desc: tReq("journey.nextStep1Desc"),
    },
    {
      icon: Bell,
      title: tReq("journey.nextStep2Title"),
      desc: tReq("journey.nextStep2Desc"),
    },
    {
      icon: ShieldCheck,
      title: tReq("journey.nextStep3Title"),
      desc: tReq("journey.nextStep3Desc"),
    },
  ];

  return (
    <div data-request-confirmation="true" className="space-y-5">
      {/* Completed 3-Step Journey Progress Bar */}
      <nav
        aria-label={tReq("journey.stepperAriaLabel")}
        className="rounded-xl border border-success/35 bg-success-subtle/30 px-4 py-3"
      >
        <ol className="grid grid-cols-3 gap-2">
          {journeySteps.map((label) => (
            <li
              key={label}
              className="flex items-center justify-center gap-1.5 text-xs font-semibold text-success-subtle-foreground"
            >
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-success text-success-foreground">
                <Check className="size-3" aria-hidden="true" />
              </span>
              <span className="truncate">{label}</span>
            </li>
          ))}
        </ol>
      </nav>

      <Card className="border border-border/85 bg-surface shadow-xs overflow-hidden">
        <div
          aria-hidden="true"
          className="h-1 w-full bg-gradient-to-r from-success/80 via-brand to-success/80"
        />
        <CardContent className="p-4 sm:p-8 space-y-5 sm:space-y-6">
          {/* Success Hero */}
          <div className="text-center space-y-3">
            <div className="mx-auto flex size-15 items-center justify-center rounded-full bg-success-subtle text-success-subtle-foreground ring-4 ring-success/15">
              <CheckCircle2 className="size-8 stroke-[2.2]" aria-hidden="true" />
            </div>

            <div className="space-y-1.5">
              <Heading
                variant="section"
                as="h2"
                className="text-xl sm:text-2xl font-bold tracking-tight text-foreground"
              >
                {tReq("confirmationTitle")}
              </Heading>
              <Text
                variant="muted"
                className="text-sm max-w-lg mx-auto leading-relaxed"
              >
                {tReq("confirmationSubtitle", { provider: providerName })}
              </Text>
            </div>
          </div>

          {/* Request Summary Box with Real Status & Reference */}
          <div className="rounded-xl border border-border/80 bg-card/80 p-4 sm:p-5 text-start space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
              <div className="space-y-0.5">
                <span className="text-xs font-semibold text-foreground block">
                  {tReq("summaryCardTitle")}
                </span>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                  <span className="font-mono font-semibold text-foreground/80">
                    {tReq("journey.requestNumberLabel")}: #{request.id.slice(0, 8)}
                  </span>
                  {formattedDate && (
                    <>
                      <span>•</span>
                      <span>{formattedDate}</span>
                    </>
                  )}
                </div>
              </div>

              <RequestStatusBadge status={request.status} />
            </div>

            <div className="grid gap-3.5 sm:grid-cols-2 text-xs">
              <div className="space-y-0.5">
                <span className="text-muted-foreground block">
                  {tReq("journey.reviewServiceLabel")}
                </span>
                <span className="font-semibold text-foreground text-sm block">
                  {serviceTitle}
                </span>
                {providerName && (
                  <span className="text-muted-foreground block">
                    {tReq("journey.reviewProviderLabel")}: {providerName}
                  </span>
                )}
              </div>

              <div className="space-y-1.5">
                <div>
                  <span className="text-muted-foreground block">
                    {tReq("summaryDelivery")}
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground mt-0.5">
                    <Globe className="size-3.5 text-primary shrink-0" aria-hidden="true" />
                    <span>{deliveryTypeLabel}</span>
                  </span>
                </div>

                {request.location && (
                  <div className="flex items-center gap-1.5 text-muted-foreground">
                    <MapPin className="size-3.5 text-primary/70 shrink-0" aria-hidden="true" />
                    <span className="truncate">{request.location}</span>
                  </div>
                )}
              </div>
            </div>

            {request.description && (
              <div className="pt-3 border-t border-border/60 space-y-1">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                  <FileText className="size-3" aria-hidden="true" />
                  <span>{tReq("descriptionLabel")}</span>
                </span>
                <p className="text-xs leading-relaxed text-foreground whitespace-pre-line break-words line-clamp-3">
                  {request.description}
                </p>
              </div>
            )}
          </div>

          {/* What Happens Next Roadmap (Honest, Zero False Promises) */}
          <div className="rounded-xl border border-brand/25 bg-brand-subtle/30 p-4 sm:p-5 text-start space-y-3.5">
            <h3 className="text-xs font-bold text-foreground">
              {tReq("journey.whatHappensNextTitle")}
            </h3>
            <ol className="space-y-3">
              {whatHappensNext.map((item, idx) => {
                const Icon = item.icon;
                return (
                  <li key={item.title} className="flex items-start gap-3">
                    <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border border-brand/30 bg-card text-brand-text text-[11px] font-bold">
                      <Icon className="size-3.5" aria-hidden="true" />
                    </span>
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-xs font-semibold text-foreground">
                        {idx + 1}. {item.title}
                      </p>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        {item.desc}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>

          {/* Primary & Secondary Action Routes */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
            <Button
              asChild
              size="lg"
              className="w-full sm:w-auto min-h-11 gap-2 shadow-xs"
              data-confirmation-view-details="true"
            >
              <Link href={requestDetailsHref}>
                <Eye className="size-4" aria-hidden="true" />
                <span>{tReq("journey.viewRequestDetails")}</span>
                <ForwardIcon className="size-4" aria-hidden="true" />
              </Link>
            </Button>

            <Button
              asChild
              variant="outline"
              size="lg"
              className="w-full sm:w-auto min-h-11 gap-2"
            >
              <Link href={ROUTES.customer.requests}>
                <ListChecks className="size-4" aria-hidden="true" />
                <span>{tReq("journey.allMyRequests")}</span>
              </Link>
            </Button>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-4 pt-1 border-t border-border/60 text-xs">
            {request.service?.slug && (
              <Link
                href={`${ROUTES.services}/${request.service.slug}`}
                className="inline-flex min-h-10 sm:min-h-0 items-center gap-1.5 font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                <BackIcon className="size-3.5" aria-hidden="true" />
                <span>{tReq("backToService")}</span>
              </Link>
            )}
            <Link
              href={ROUTES.services}
              className="inline-flex min-h-10 sm:min-h-0 items-center font-medium text-primary hover:underline transition-colors"
            >
              {tReq("browseMoreServices")}
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
