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

import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Heading,
  Separator,
} from "@/components/ui";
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
import { RequestActions } from "./request-actions";
import { RequestContactSummary } from "./request-contact-summary";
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

  React.useEffect(() => {
    setRequest(initialRequest);
  }, [initialRequest]);

  const status = normalizeRequestStatus(request.status);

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

  return (
    <div className="space-y-6">
      {/* Top Navigation & Header */}
      <div className="space-y-3">
        <Link
          href={backHref}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors"
        >
          <BackIcon className="size-3.5" />
          <span>{backLabel}</span>
        </Link>

        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border/80 pb-5">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <Heading
                variant="page"
                as="h1"
                className="text-xl sm:text-2xl font-bold tracking-tight"
              >
                {serviceTitle}
              </Heading>
              <RequestStatusBadge status={status} />
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span className="font-mono">
                {tReq("requestReference")}: #{request.id.slice(0, 8)}
              </span>
              <span>•</span>
              <span className="inline-flex items-center gap-1">
                <Calendar className="size-3.5 shrink-0" />
                <span>{tReq("requestedOn", { date: createdDate })}</span>
              </span>
              {updatedDate && updatedDate !== createdDate && (
                <>
                  <span>•</span>
                  <span>{tReq("updatedOn", { date: updatedDate })}</span>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Main Layout Grid */}
      <div className="grid gap-6 lg:grid-cols-12 items-start">
        {/* Left / Main Details Column */}
        <div className="lg:col-span-7 xl:col-span-8 space-y-6">
          {/* Project Requirements Card */}
          <Card className="border border-border/80 bg-surface shadow-2xs">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-2 text-primary">
                <FileText className="size-4 shrink-0" />
                <CardTitle className="text-sm font-semibold">
                  {tReq("requirementsSection")}
                </CardTitle>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-lg border border-border/60 bg-background/60 p-4 text-sm leading-relaxed text-foreground whitespace-pre-line">
                {request.description}
              </div>

              <Separator />

              {/* Delivery Mode & Location */}
              <div className="grid gap-4 sm:grid-cols-2 text-xs">
                <div className="space-y-1">
                  <span className="text-muted-foreground block font-medium">
                    {tReq("summaryDelivery")}
                  </span>
                  <div className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                    <Globe className="size-3.5 text-primary shrink-0" />
                    <span>{deliveryLabel}</span>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-muted-foreground block font-medium">
                    {tReq("summaryLocation")}
                  </span>
                  <div className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                    <MapPin className="size-3.5 text-primary shrink-0" />
                    <span>{request.location || tReq("notSpecified")}</span>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Service Info & Counterparty Grid */}
          <div className="grid gap-6 sm:grid-cols-2">
            {/* Selected Service Card */}
            <Card className="border border-border/80 bg-surface shadow-2xs">
              <CardHeader className="pb-2">
                <div className="flex items-center gap-2 text-primary">
                  <Briefcase className="size-4 shrink-0" />
                  <CardTitle className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {tReq("serviceInfoSection")}
                  </CardTitle>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm font-semibold text-foreground line-clamp-2">
                  {serviceTitle}
                </p>

                {pricing && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">
                      {pricing.modelBadgeLabel}
                    </span>
                    <Badge
                      variant="secondary"
                      className="font-mono font-bold text-xs"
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
                      className="w-full gap-1.5 text-xs"
                    >
                      <Link href={`${ROUTES.services}/${request.service.slug}`}>
                        <span>{tReq("viewServicePage")}</span>
                        <ExternalLink className="size-3.5" />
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
        </div>

        {/* Right / Sidebar Column: Actions + Timeline */}
        <div className="lg:col-span-5 xl:col-span-4 space-y-6">
          <RequestActions
            requestId={request.id}
            currentStatus={status}
            role={role}
            locale={locale}
            onStatusUpdated={(updated) => setRequest(updated)}
          />

          <RequestStatusTimeline
            history={request.status_history}
            currentStatus={status}
            createdAt={request.created_at}
            locale={locale}
          />
        </div>
      </div>
    </div>
  );
}
