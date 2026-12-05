"use client";

import * as React from "react";
import {
  Briefcase,
  ExternalLink,
  Pencil,
  Plus,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { StateTransition } from "@/components/shared/motion-primitives";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Heading, Text } from "@/components/ui/typography";
import { getServicePricingPresentation } from "@/features/services/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale, ServicePricingModel } from "@/types";
import type { ProviderServiceSummary } from "../lib/dashboard-data";

export interface ServiceOverviewProps {
  services: ProviderServiceSummary[];
  publishedCount: number;
  totalCount: number;
  locale?: Locale;
  isLoading?: boolean;
}

export function ServiceOverview({
  services,
  publishedCount,
  totalCount,
  locale = "ar",
  isLoading = false,
}: ServiceOverviewProps) {
  const tDash = useTranslations("ProviderDashboard");
  const contentStateKey = isLoading
    ? "loading"
    : services.length === 0
      ? "empty"
      : "list";

  return (
    <Card className="min-w-0 border border-border/90 bg-emerald-card-gradient shadow-xs">
      <CardHeader className="flex flex-col gap-3 border-b border-border/75 p-4 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-4 sm:p-6 sm:pb-4">
        <div className="min-w-0 space-y-0.5">
          <CardTitle className="text-base font-semibold text-foreground">
            {tDash("serviceOverview.title")}
          </CardTitle>
          <Text variant="muted" className="font-numeric text-xs">
            {tDash("serviceOverview.subtitle", {
              published: publishedCount,
              total: totalCount,
            })}
          </Text>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            asChild
            variant="outline"
            size="sm"
            className="border-border/90 text-xs hover:border-brand/35"
          >
            <Link href={ROUTES.provider.services}>
              {tDash("serviceOverview.manageServices")}
            </Link>
          </Button>
          <Button asChild size="sm" className="gap-1.5 text-xs">
            <Link href={ROUTES.provider.serviceNew}>
              <Plus className="size-3.5" />
              <span>{tDash("serviceOverview.addService")}</span>
            </Link>
          </Button>
        </div>
      </CardHeader>

      <CardContent className="p-0">
        <StateTransition stateKey={contentStateKey}>
          {isLoading ? (
            <div className="divide-y divide-border/60 p-5" aria-busy="true">
              {[1, 2].map((idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between gap-4 py-3.5 first:pt-0 last:pb-0"
                >
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-44 rounded-md" />
                    <Skeleton className="h-3 w-28 rounded-md" />
                  </div>
                  <Skeleton className="h-7 w-16 rounded-md" />
                </div>
              ))}
            </div>
          ) : services.length === 0 ? (
            <div className="space-y-4 p-10 text-center">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full border border-brand/25 bg-brand-subtle text-brand-text">
                <Briefcase className="size-6" aria-hidden="true" />
              </div>
              <div className="mx-auto max-w-md space-y-1">
                <Heading
                  variant="subsection"
                  as="h3"
                  className="text-sm font-semibold text-foreground"
                >
                  {tDash("serviceOverview.emptyTitle")}
                </Heading>
                <Text variant="muted" className="text-xs leading-relaxed">
                  {tDash("serviceOverview.emptyDescription")}
                </Text>
              </div>
              <div className="pt-1">
                <Button asChild size="sm" className="gap-1.5">
                  <Link href={ROUTES.provider.serviceNew}>
                    <Plus className="size-4" />
                    <span>{tDash("serviceOverview.addService")}</span>
                  </Link>
                </Button>
              </div>
            </div>
          ) : (
            <div className="divide-y divide-border/65">
              {services.map((service) => {
                const title =
                  locale === "ar"
                    ? service.title_ar
                    : service.title_en || service.title_ar;

                const pricing = getServicePricingPresentation(
                  {
                    pricingModel: service.pricing_model as ServicePricingModel,
                    priceAmount: service.price_amount,
                    currencyCode: service.currency_code,
                    pricingUnit: service.pricing_unit,
                  },
                  locale,
                );

                return (
                  <div
                    key={service.id}
                    className="flex min-w-0 flex-col justify-between gap-3 p-4 transition-colors duration-150 hover:bg-surface/60 sm:flex-row sm:items-center sm:gap-4 sm:p-5"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-start gap-2 sm:items-center">
                        <span className="min-w-0 max-w-full break-words line-clamp-2 text-sm font-semibold leading-snug text-foreground sm:truncate sm:line-clamp-none">
                          {title}
                        </span>

                        <Badge
                          variant="outline"
                          className={cn(
                            "shrink-0 px-2 py-0.5 text-[11px]",
                            service.is_active
                              ? "border-success/40 bg-success-subtle text-success-subtle-foreground"
                              : "border-border bg-muted text-muted-foreground",
                          )}
                        >
                          {service.is_active
                            ? tDash("serviceOverview.statusActive")
                            : tDash("serviceOverview.statusInactive")}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{pricing.modelBadgeLabel}</span>
                        <span aria-hidden="true">•</span>
                        <span className="font-numeric font-semibold text-foreground">
                          {pricing.displayPrice}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap shrink-0 items-center justify-end gap-2">
                      <Button
                        asChild
                        variant="ghost"
                        size="sm"
                        className="gap-1.5 text-xs hover:text-brand-text"
                      >
                        <Link href={`${ROUTES.services}/${service.slug}`}>
                          <span>{tDash("serviceOverview.viewService")}</span>
                          <ExternalLink className="size-3.5" />
                        </Link>
                      </Button>

                      <Button
                        asChild
                        variant="outline"
                        size="sm"
                        className="gap-1.5 border-border/90 text-xs hover:border-brand/35"
                      >
                        <Link
                          href={`${ROUTES.provider.services}/${service.id}/edit`}
                        >
                          <Pencil className="size-3.5" />
                          <span>{tDash("serviceOverview.editService")}</span>
                        </Link>
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </StateTransition>
      </CardContent>
    </Card>
  );
}
