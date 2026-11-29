"use client";

import * as React from "react";
import { Briefcase, MapPin, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Heading, Text } from "@/components/ui/typography";
import { getServicePricingPresentation } from "@/features/services/utils";
import { getProfileInitials } from "@/features/users/utils";
import type { Locale, ServicePricingModel } from "@/types";

export interface RequestSummaryProps {
  service: {
    id: string;
    title_ar: string;
    title_en: string | null;
    pricing_model: string;
    price_amount: number | null;
    currency_code: string;
    pricing_unit: string | null;
    cover_image_url?: string | null;
    city?: string | null;
    area?: string | null;
    delivery_type?: string | null;
  };
  provider: {
    id: string;
    display_name: string;
    headline_ar?: string | null;
    headline_en?: string | null;
    avatar_url?: string | null;
  };
  locale?: Locale;
}

export function RequestSummary({
  service,
  provider,
  locale = "ar",
}: RequestSummaryProps) {
  const tReq = useTranslations("Requests");

  const title =
    locale === "ar"
      ? service.title_ar
      : service.title_en || service.title_ar;

  const headline =
    locale === "ar"
      ? provider.headline_ar || provider.headline_en
      : provider.headline_en || provider.headline_ar;

  const pricing = getServicePricingPresentation(
    {
      pricingModel: service.pricing_model as ServicePricingModel,
      priceAmount: service.price_amount,
      currencyCode: service.currency_code,
      pricingUnit: service.pricing_unit,
    },
    locale,
  );

  const locationText = [service.city, service.area].filter(Boolean).join(" — ");

  return (
    <Card className="border border-border/80 bg-surface/50 shadow-2xs">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2 text-primary">
          <Briefcase className="size-4" />
          <CardTitle className="text-sm font-semibold uppercase tracking-wider text-muted-foreground">
            {tReq("reviewServiceTitle")}
          </CardTitle>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Service Title & Pricing */}
        <div>
          <Heading
            variant="subsection"
            as="h2"
            className="text-base font-semibold text-foreground line-clamp-2"
          >
            {title}
          </Heading>
          <div className="mt-2 flex items-center justify-between">
            <span className="text-xs text-muted-foreground">
              {pricing.modelBadgeLabel}
            </span>
            <Badge variant="default" className="text-xs font-mono font-bold">
              {pricing.displayPrice}
            </Badge>
          </div>
        </div>

        <Separator />

        {/* Provider Profile Summary */}
        <div className="flex items-center gap-3">
          <Avatar size="md">
            {provider.avatar_url && (
              <AvatarImage
                src={provider.avatar_url}
                alt={provider.display_name}
              />
            )}
            <AvatarFallback className="bg-primary/10 text-primary font-semibold text-sm">
              {getProfileInitials(provider.display_name)}
            </AvatarFallback>
          </Avatar>

          <div className="space-y-0.5 min-w-0 flex-1">
            <span className="font-semibold text-sm text-foreground block truncate">
              {provider.display_name}
            </span>
            {headline && (
              <Text variant="muted" className="text-xs truncate">
                {headline}
              </Text>
            )}
          </div>
        </div>

        {/* Location if applicable */}
        {locationText && (
          <div className="flex items-center gap-2 text-xs text-muted-foreground pt-1">
            <MapPin className="size-3.5 text-muted-foreground/70 shrink-0" />
            <span className="truncate">{locationText}</span>
          </div>
        )}

        <Separator />

        {/* Free submission guarantee notice */}
        <div className="rounded-lg bg-success-subtle border border-success/40 p-3 text-xs text-success-subtle-foreground space-y-1">
          <div className="flex items-center gap-1.5 font-medium">
            <ShieldCheck className="size-4 text-success-subtle-foreground shrink-0" />
            <span>{tReq("noPaymentNotice")}</span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
