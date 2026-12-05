"use client";

import * as React from "react";
import Image from "next/image";
import {
  AlertCircle,
  ArrowLeft,
  Briefcase,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Edit3,
  Expand,
  EyeOff,
  Globe,
  Layers,
  MapPin,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useTranslations } from "next-intl";

import { ComponentErrorBoundary } from "@/components/shared/component-error-boundary";
import type { MediaLightboxItem } from "@/components/shared/media-lightbox";

const LazyMediaLightbox = dynamic(
  () =>
    import("@/components/shared/media-lightbox").then(
      (mod) => mod.MediaLightbox,
    ),
  { ssr: false },
);
import { shouldBypassImageOptimization } from "@/lib/utils/image";
import {
  FadeIn,
  StaggerContainer,
  StaggerItem,
} from "@/components/shared/motion-primitives";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { SafetyReportDialog } from "@/features/safety-reports/components/safety-report-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Heading, Text } from "@/components/ui/typography";
import { CategoryIcon } from "@/features/categories/components/category-icon";
import { formatProfileDate, getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { PublicServiceDetailViewModel } from "../types";
import {
  getServicePricingPresentation,
  resolveLocalizedServiceText,
} from "../utils";
import { RequestServiceButton } from "./request-service-button";
import { ServiceCard } from "./service-card";
import { ServiceContactActions } from "./service-contact-actions";

export interface PublicServiceDetailProps {
  detail: PublicServiceDetailViewModel;
  locale: Locale;
}

/**
 * Public Service Detail Page component (`/[locale]/services/[id]`, upgraded in T-039).
 * Renders full service details, unmodified cover image with full-view lightbox,
 * pricing structure, delivery mode, geographic scope, provider summary with real
 * ratings (never fabricated), related published services, and prominent request actions.
 */
export function PublicServiceDetail({
  detail,
  locale,
}: PublicServiceDetailProps) {
  const tServices = useTranslations("Services");
  const tProvider = useTranslations("ProviderProfile");
  const tReq = useTranslations("Requests");
  const isRtl = locale === "ar";

  const [lightboxIndex, setLightboxIndex] = React.useState<number | null>(null);

  const {
    service,
    isOwner = false,
    isOwnerPreview,
    relatedServices,
    providerRating,
    providerReviewCount,
    contactPhone,
    contactEmail,
    isPhoneVisible = false,
    isEmailVisible = false,
  } = detail;

  const { title, description } = resolveLocalizedServiceText(service, locale);

  const categoryName = service.category
    ? locale === "ar"
      ? service.category.nameAr
      : service.category.nameEn
    : null;

  const subcategoryName = service.subcategory
    ? locale === "ar"
      ? service.subcategory.nameAr
      : service.subcategory.nameEn
    : null;

  const deliveryLabel =
    service.deliveryType === "in_person"
      ? tServices("deliveryTypes.in_person")
      : service.deliveryType === "remote"
        ? tServices("deliveryTypes.remote")
        : tServices("deliveryTypes.both");

  const deliveryDesc =
    service.deliveryType === "in_person"
      ? tServices("deliveryTypes.in_personDesc")
      : service.deliveryType === "remote"
        ? tServices("deliveryTypes.remoteDesc")
        : tServices("deliveryTypes.bothDesc");

  const locationDisplay =
    [service.city, service.area].filter(Boolean).join(" — ") ||
    (service.deliveryType === "remote"
      ? tServices("details.remoteAnywhere")
      : "");

  const pricing = getServicePricingPresentation(service, locale);

  const createdDate = formatProfileDate(service.createdAt, locale);
  const updatedDate = formatProfileDate(service.updatedAt, locale);
  const providerInitials = getProfileInitials(service.provider.displayName);
  const providerHeadline =
    locale === "ar"
      ? service.provider.headlineAr || service.provider.headlineEn
      : service.provider.headlineEn || service.provider.headlineAr;

  const hasRealRating =
    providerRating !== null &&
    providerReviewCount !== undefined &&
    providerReviewCount > 0;

  const isProviderAvailable = service.provider.isAvailable;
  const isEligibleForStickyRequest =
    !isOwner && !isOwnerPreview && isProviderAvailable;

  const coverLightboxItems = React.useMemo<MediaLightboxItem[]>(
    () =>
      service.coverImageUrl
        ? [
            {
              id: service.id,
              imageUrl: service.coverImageUrl,
              title,
              metaLabel: categoryName ?? undefined,
            },
          ]
        : [],
    [service.coverImageUrl, service.id, title, categoryName],
  );

  return (
    <div
      className={cn(
        "space-y-10",
        isEligibleForStickyRequest && "pb-24 lg:pb-0",
      )}
    >
      {/* Breadcrumb Navigation & Back Link */}
      <nav
        aria-label="Breadcrumb"
        className="flex flex-wrap items-center justify-between gap-3 text-xs text-muted-foreground"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <Link
            href={ROUTES.home}
            className="hover:text-brand-text transition-colors"
          >
            {tServices("details.breadcrumbsHome")}
          </Link>
          <ChevronRight
            className="size-3 rtl:rotate-180 text-muted-foreground/60"
            aria-hidden="true"
          />
          <Link
            href={ROUTES.services}
            className="hover:text-brand-text transition-colors"
          >
            {tServices("details.breadcrumbsServices")}
          </Link>
          {service.category && (
            <>
              <ChevronRight
                className="size-3 rtl:rotate-180 text-muted-foreground/60"
                aria-hidden="true"
              />
              <Link
                href={`${ROUTES.categories}/${service.category.slug}`}
                className="hover:text-brand-text transition-colors"
              >
                {categoryName}
              </Link>
            </>
          )}
          <ChevronRight
            className="size-3 rtl:rotate-180 text-muted-foreground/60"
            aria-hidden="true"
          />
          <span className="font-medium text-foreground truncate max-w-[220px] sm:max-w-[340px]">
            {title}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {!isOwnerPreview && (
            <SafetyReportDialog
              targetType="service"
              targetId={service.id}
              locale={locale}
            />
          )}
          <Button asChild variant="ghost" size="sm">
            <Link href={ROUTES.services} className="gap-1.5">
              <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
              <span>{tServices("backToServices")}</span>
            </Link>
          </Button>
        </div>
      </nav>

      {/* Private Owner Preview Banner */}
      {isOwnerPreview && (
        <FadeIn>
          <Alert variant="warning">
            <EyeOff className="size-4" aria-hidden="true" />
            <AlertTitle className="font-semibold">
              {tServices("status.ownerPreviewBannerTitle", {
                status: tServices(`status.${service.status}`),
              })}
            </AlertTitle>
            <AlertDescription className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1 text-xs sm:text-sm">
              <span>{tServices("status.ownerPreviewBannerDesc")}</span>
              <Button
                asChild
                size="sm"
                variant="outline"
                className="shrink-0 bg-background"
              >
                <Link href={`${ROUTES.provider.services}/${service.id}/edit`}>
                  <Edit3 className="size-3.5 me-1.5" aria-hidden="true" />
                  <span>{tServices("actions.edit")}</span>
                </Link>
              </Button>
            </AlertDescription>
          </Alert>
        </FadeIn>
      )}

      {/* Unavailable Specialist Warning Banner */}
      {!isProviderAvailable && (
        <FadeIn>
          <Alert variant="warning">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertTitle>
              {tServices("details.providerUnavailableWarning")}
            </AlertTitle>
            <AlertDescription className="text-xs sm:text-sm">
              {tProvider("publicProfile.unavailableWarning")}
            </AlertDescription>
          </Alert>
        </FadeIn>
      )}

      {/* Main 2-Column Content Layout */}
      <div className="grid gap-8 lg:grid-cols-3 items-start">
        {/* Primary Service Details Column (2 Cols) */}
        <FadeIn className="lg:col-span-2 space-y-6 min-w-0">
          <Card className="overflow-hidden border-border/90 bg-emerald-card-gradient shadow-md">
            {/* Unmodified Uploaded Cover Image (with Lightbox) or Refined Emerald Header */}
            {service.coverImageUrl ? (
              <div className="group relative aspect-[16/9] w-full overflow-hidden bg-surface border-b border-border/75">
                <button
                  type="button"
                  onClick={() => setLightboxIndex(0)}
                  aria-label={tProvider("publicProfile.openImagePreview")}
                  className="relative block h-full w-full cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <Image
                    src={service.coverImageUrl}
                    alt={title}
                    fill
                    priority
                    sizes="(max-width: 1024px) 100vw, 66vw"
                    unoptimized={shouldBypassImageOptimization(
                      service.coverImageUrl,
                    )}
                    className="object-cover transition-transform duration-300 motion-reduce:transition-none group-hover:scale-[1.02]"
                  />
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute end-3.5 bottom-3.5 inline-flex size-9 items-center justify-center rounded-xl border border-border/75 bg-card/90 text-foreground shadow-sm transition-[border-color,background-color,color] duration-200 group-hover:border-brand/50 group-hover:bg-brand group-hover:text-brand-foreground"
                  >
                    <Expand className="size-4" />
                  </span>
                </button>
              </div>
            ) : (
              <div className="relative h-36 sm:h-44 w-full overflow-hidden bg-emerald-surface-gradient border-b border-border/75 flex items-center px-6 sm:px-8">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0"
                  style={{
                    backgroundImage:
                      "radial-gradient(ellipse 60% 80% at 85% 30%, color-mix(in srgb, var(--scene-accent-light) 24%, transparent), transparent 68%)",
                  }}
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 opacity-[0.06] dark:opacity-[0.09]"
                  style={{
                    backgroundImage:
                      "linear-gradient(to right, var(--scene-accent-light) 1px, transparent 1px), linear-gradient(to bottom, var(--scene-accent-light) 1px, transparent 1px)",
                    backgroundSize: "44px 44px",
                  }}
                />
                <div className="relative z-10 flex size-16 items-center justify-center rounded-2xl bg-card/95 text-brand shadow-md ring-1 ring-brand/30">
                  <CategoryIcon
                    iconName={service.category?.iconName}
                    className="size-8"
                  />
                </div>
              </div>
            )}

            <CardContent className="p-6 sm:p-8 space-y-6">
              {/* Category & Subcategory Tags + Title */}
              <div className="space-y-3.5">
                <div className="flex flex-wrap items-center gap-2">
                  {categoryName && service.category && (
                    <Badge
                      variant="secondary"
                      className="gap-1.5 border border-brand/25 bg-brand-subtle/80 text-brand-text"
                    >
                      <CategoryIcon
                        iconName={service.category.iconName}
                        className="size-3.5 text-brand"
                      />
                      <span>{categoryName}</span>
                    </Badge>
                  )}
                  {subcategoryName && (
                    <Badge
                      variant="outline"
                      className="gap-1 border-border/80 bg-surface/65 text-foreground/90"
                    >
                      <Tag
                        className="size-3 text-brand"
                        aria-hidden="true"
                      />
                      <span>{subcategoryName}</span>
                    </Badge>
                  )}
                  {isOwnerPreview && (
                    <Badge
                      variant="outline"
                      className="border-warning/40 text-warning-subtle-foreground"
                    >
                      {tServices("details.ownerServiceBadge")}
                    </Badge>
                  )}
                </div>

                {/* Main Service Title */}
                <Heading
                  variant="page"
                  as="h1"
                  className="text-2xl sm:text-3xl font-bold leading-snug text-foreground"
                >
                  {title}
                </Heading>

                {/* Key Decision Summary Strip: Delivery Mode, Location & Pricing Model */}
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge
                    variant="outline"
                    className="gap-1.5 border-brand/30 bg-brand-subtle/50 text-brand-text font-medium"
                  >
                    <Sparkles className="size-3 shrink-0" aria-hidden="true" />
                    <span>{deliveryLabel}</span>
                  </Badge>
                  {locationDisplay && (
                    <Badge
                      variant="outline"
                      className="gap-1.5 border-border/80 bg-surface/65 text-foreground/90 font-normal"
                    >
                      {service.deliveryType === "remote" ? (
                        <Globe className="size-3 text-brand shrink-0" aria-hidden="true" />
                      ) : (
                        <MapPin className="size-3 text-brand shrink-0" aria-hidden="true" />
                      )}
                      <span>{locationDisplay}</span>
                    </Badge>
                  )}
                  <Badge
                    variant="outline"
                    className="gap-1 border-border/80 bg-surface/65 text-foreground/90 font-normal"
                  >
                    <Tag className="size-3 text-brand shrink-0" aria-hidden="true" />
                    <span>{pricing.modelBadgeLabel}</span>
                  </Badge>
                </div>

                {/* Mobile Direct Price & Request Bar (eliminates redundant jump-and-tap) */}
                <div className="space-y-2.5 rounded-xl border border-brand/25 bg-surface/65 p-3.5 lg:hidden">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[11px] text-muted-foreground block">
                        {pricing.modelBadgeLabel}
                      </span>
                      <span className="font-numeric text-lg font-bold text-brand-text block">
                        {pricing.displayPrice}
                      </span>
                    </div>
                    {isOwner || isOwnerPreview ? (
                      <Button asChild size="sm" variant="outline" className="shrink-0 gap-1.5">
                        <Link href={`${ROUTES.provider.services}/${service.id}/edit`}>
                          <Edit3 className="size-3.5" aria-hidden="true" />
                          <span>{tServices("details.editServiceAction")}</span>
                        </Link>
                      </Button>
                    ) : isProviderAvailable ? (
                      <Button
                        asChild
                        size="sm"
                        variant="brand"
                        className="shrink-0 min-h-9 shadow-[var(--glow-turquoise-sm)]"
                      >
                        <Link
                          href={`/customer/requests/new?serviceId=${encodeURIComponent(service.id)}`}
                        >
                          {tReq("requestServiceAction")}
                        </Link>
                      </Button>
                    ) : (
                      <Badge variant="outline" className="shrink-0 text-xs">
                        {tProvider("status.unavailable")}
                      </Badge>
                    )}
                  </div>
                  {!isOwner && !isOwnerPreview && isProviderAvailable && (
                    <p className="text-[11px] text-muted-foreground leading-relaxed border-t border-border/60 pt-2">
                      {tReq("journey.mobileQuickRequestHint")}
                    </p>
                  )}
                </div>
              </div>

              <Separator />

              {/* Service Full Description */}
              <div className="space-y-3">
                <Heading
                  variant="section"
                  as="h2"
                  className="text-lg font-semibold"
                >
                  {tServices("details.aboutServiceTitle")}
                </Heading>
                <Text className="whitespace-pre-line leading-relaxed text-foreground/95 text-sm sm:text-base">
                  {description}
                </Text>
              </div>

              <Separator />

              {/* Specifications & Delivery Breakdown */}
              <div className="space-y-4">
                <Heading
                  variant="section"
                  as="h2"
                  className="text-base font-semibold"
                >
                  {tServices("details.serviceSpecsTitle")}
                </Heading>

                <div className="grid gap-3.5 sm:grid-cols-2">
                  {/* Delivery Mode Specification */}
                  <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-surface/55 p-4">
                    <Sparkles
                      className="size-4 text-brand shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5">
                      <span className="text-xs text-muted-foreground block">
                        {tServices("details.deliveryLabel")}
                      </span>
                      <span className="font-semibold text-sm text-foreground block">
                        {deliveryLabel}
                      </span>
                      <span className="text-xs text-muted-foreground block leading-relaxed">
                        {deliveryDesc}
                      </span>
                    </div>
                  </div>

                  {/* Location Specification */}
                  <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-surface/55 p-4">
                    {service.deliveryType === "remote" ? (
                      <Globe
                        className="size-4 text-brand shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : (
                      <MapPin
                        className="size-4 text-brand shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}
                    <div className="space-y-0.5">
                      <span className="text-xs text-muted-foreground block">
                        {tServices("details.locationLabel")}
                      </span>
                      <span className="font-semibold text-sm text-foreground block">
                        {locationDisplay}
                      </span>
                      {service.deliveryType === "both" && (
                        <span className="text-xs text-muted-foreground block leading-relaxed">
                          {tServices("deliveryTypes.bothDesc")}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Pricing Model Specification */}
                  <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-surface/55 p-4">
                    <Tag
                      className="size-4 text-brand shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5">
                      <span className="text-xs text-muted-foreground block">
                        {tServices("details.pricingModelLabel")}
                      </span>
                      <span className="font-semibold text-sm text-foreground block">
                        {pricing.modelBadgeLabel}
                      </span>
                      <span className="text-xs text-muted-foreground block leading-relaxed">
                        {pricing.isCustomQuote
                          ? tServices("details.pricingCustomQuoteDesc")
                          : pricing.isStartingAt
                            ? tServices("details.pricingStartingAtDesc")
                            : tServices("details.transparentPricingNotice")}
                      </span>
                    </div>
                  </div>

                  {/* Timeline / Metadata Specification */}
                  <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-surface/55 p-4">
                    <Calendar
                      className="size-4 text-brand shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5 text-xs">
                      <span className="text-muted-foreground block">
                        {tServices("details.createdAtLabel")}
                      </span>
                      <span className="font-medium text-foreground block">
                        {createdDate}
                      </span>
                      <span className="text-muted-foreground block pt-1">
                        {tServices("details.updatedAtLabel")}: {updatedDate}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </FadeIn>

        {/* Sticky Prominent Request & Provider Sidebar Column (1 Col) */}
        <FadeIn delay={0.06} className="space-y-6 lg:sticky lg:top-24">
          {/* Pricing & Request Action Card */}
          <Card
            id="service-request-panel"
            className="relative overflow-hidden scroll-mt-24 border-brand/35 bg-emerald-card-gradient shadow-md"
          >
            {/* Top turquoise rim highlight emphasizing the primary request card */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand/70 to-transparent"
            />
            <CardHeader className="pb-3">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-base">
                  {tServices("details.priceLabel")}
                </CardTitle>
                <Badge
                  variant="outline"
                  className="border-brand/30 bg-brand-subtle/60 text-brand-text text-xs"
                >
                  {pricing.modelBadgeLabel}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="rounded-xl border border-brand/25 bg-brand-subtle/60 p-4">
                <span className="text-xs text-muted-foreground block">
                  {tServices("details.pricingModelLabel")}
                </span>
                <span className="font-numeric text-2xl sm:text-3xl font-bold text-brand-text block pt-1">
                  {pricing.displayPrice}
                </span>
                {pricing.unitSuffix && !pricing.isCustomQuote && (
                  <span className="text-xs text-muted-foreground block pt-0.5">
                    {pricing.unitSuffix.replace(/^\s*\/\s*/, "")}
                  </span>
                )}
              </div>

              {/* Service Request & Validated Public Contact Actions */}
              <ServiceContactActions
                serviceId={service.id}
                serviceSlug={service.slug}
                serviceTitle={title}
                provider={{
                  id: service.provider.id,
                  slug: service.provider.slug,
                  displayName: service.provider.displayName,
                  avatarUrl: service.provider.avatarUrl,
                  headline:
                    locale === "ar"
                      ? service.provider.headlineAr || service.provider.headlineEn
                      : service.provider.headlineEn || service.provider.headlineAr,
                  city: service.provider.city,
                  isVerified: service.provider.isVerified,
                  isAvailable: service.provider.isAvailable,
                }}
                providerUserId={service.provider.userId}
                phone={contactPhone}
                contactEmail={contactEmail}
                isPhoneVisible={isPhoneVisible}
                isEmailVisible={isEmailVisible}
                isOwner={isOwner}
                isOwnerPreview={isOwnerPreview}
                isProviderAvailable={isProviderAvailable}
                hideProviderSummaryBanner
              />
            </CardContent>
          </Card>

          {/* Provider Summary Card */}
          <Card className="border-border/90 bg-emerald-card-gradient shadow-xs">
            <CardHeader className="pb-3">
              <CardTitle className="text-base">
                {tServices("details.providerCardTitle")}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-start gap-3.5">
                <Avatar size="lg" className="ring-2 ring-brand/25 shrink-0">
                  {service.provider.avatarUrl ? (
                    <AvatarImage
                      src={service.provider.avatarUrl}
                      alt={service.provider.displayName}
                    />
                  ) : null}
                  <AvatarFallback className="font-semibold">
                    {providerInitials}
                  </AvatarFallback>
                </Avatar>

                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Link
                      href={`${ROUTES.providers}/${service.provider.slug}`}
                      className="font-semibold text-sm text-foreground hover:text-brand-text transition-colors"
                    >
                      {service.provider.displayName}
                    </Link>
                    {service.provider.isVerified && (
                      <Badge variant="success" className="text-[11px]">
                        <CheckCircle2
                          className="size-3 me-1"
                          aria-hidden="true"
                        />
                        {tProvider("status.verified")}
                      </Badge>
                    )}
                  </div>
                  {service.provider.primarySpecialization && (
                    <Text variant="muted" className="text-xs">
                      {service.provider.primarySpecialization}
                    </Text>
                  )}
                </div>
              </div>

              {providerHeadline && (
                <Text className="text-xs text-muted-foreground leading-relaxed">
                  {providerHeadline}
                </Text>
              )}

              {/* Provider Attributes: Experience & Availability */}
              <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1 font-numeric">
                  <Briefcase
                    className="size-3.5 text-brand"
                    aria-hidden="true"
                  />
                  <span>
                    {tProvider("form.yearsOfExperienceUnit", {
                      years: service.provider.yearsOfExperience,
                    })}
                  </span>
                </span>
                <Badge
                  variant={service.provider.isAvailable ? "brand" : "outline"}
                  className="text-[11px]"
                >
                  {service.provider.isAvailable
                    ? tProvider("status.available")
                    : tProvider("status.unavailable")}
                </Badge>
              </div>

              {/* Real Provider Rating & Reviews (Only When Real Data Exists) */}
              <div className="pt-2.5 border-t border-border/70">
                {hasRealRating ? (
                  <div className="flex items-center gap-2">
                    <div className="flex items-center gap-1 text-brand">
                      <Star
                        className="size-4 fill-brand text-brand"
                        aria-hidden="true"
                      />
                      <span className="font-bold text-sm text-foreground font-numeric">
                        {providerRating}
                      </span>
                    </div>
                    <span className="text-xs text-muted-foreground">
                      {tServices("details.verifiedReviewsCount", {
                        count: providerReviewCount,
                      })}
                    </span>
                  </div>
                ) : (
                  <Text variant="muted" className="text-xs">
                    {tServices("details.noRatingsYet")}
                  </Text>
                )}
              </div>

              {/* Link to Provider's Public Profile */}
              <Button
                asChild
                variant="outline"
                size="sm"
                className="w-full border-border/90 hover:border-brand/45 hover:bg-brand-subtle hover:text-brand-text"
              >
                <Link href={`${ROUTES.providers}/${service.provider.slug}`}>
                  {tServices("details.viewProviderProfile")}
                </Link>
              </Button>
            </CardContent>
          </Card>

          {/* Trust & Guarantee Card */}
          <Card className="bg-surface/55 border-border/80 text-xs shadow-xs">
            <CardHeader className="pb-2">
              <div className="flex items-center gap-2 text-foreground font-semibold">
                <ShieldCheck className="size-4 text-brand" aria-hidden="true" />
                <span>{tServices("details.trustGuaranteeTitle")}</span>
              </div>
            </CardHeader>
            <CardContent className="space-y-2 text-muted-foreground leading-relaxed">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="size-3.5 text-brand shrink-0 mt-0.5" />
                <span>{tServices("details.trustGuaranteePoint1")}</span>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="size-3.5 text-brand shrink-0 mt-0.5" />
                <span>{tServices("details.trustGuaranteePoint2")}</span>
              </div>
              <div className="flex items-start gap-2">
                <CheckCircle2 className="size-3.5 text-brand shrink-0 mt-0.5" />
                <span>{tServices("details.trustGuaranteePoint3")}</span>
              </div>
            </CardContent>
          </Card>
        </FadeIn>
      </div>

      {/* Related Published Services Section (ONLY When Real Data Exists) */}
      {relatedServices && relatedServices.length > 0 && (
        <FadeIn
          delay={0.08}
          className="space-y-6 pt-8 border-t border-border/75"
        >
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Layers className="size-5 text-brand" aria-hidden="true" />
              <Heading variant="section" as="h2" className="text-xl font-bold">
                {tServices("details.relatedServicesTitle")}
              </Heading>
            </div>
            <Text variant="muted" className="text-xs sm:text-sm">
              {tServices("details.relatedServicesDesc")}
            </Text>
          </div>

          <StaggerContainer
            staggerChildren={0.03}
            delayChildren={0.01}
            className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3"
          >
            {relatedServices.map((related) => (
              <StaggerItem key={related.id} className="min-w-0">
                <ServiceCard service={related} locale={locale} />
              </StaggerItem>
            ))}
          </StaggerContainer>
        </FadeIn>
      )}

      {/* Mobile Sticky Bottom Request Action Bar (Eligible Visitors Only; Reserves Inline-End Space for Floating AI Launcher) */}
      {isEligibleForStickyRequest && (
        <div
          data-mobile-sticky-request-bar="true"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-border/90 bg-card/95 backdrop-blur-md shadow-[0_-8px_24px_-12px_rgba(0,0,0,0.2)] lg:hidden"
        >
          <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-2.5 pe-20">
            <div className="min-w-0">
              <span className="block truncate text-[11px] text-muted-foreground">
                {deliveryLabel}
              </span>
              <span className="block truncate font-numeric text-base font-bold text-brand-text">
                {pricing.displayPrice}
              </span>
            </div>

            <RequestServiceButton
              serviceId={service.id}
              serviceSlug={service.slug}
              providerUserId={service.provider.userId}
              isOwner={isOwner}
              size="sm"
              className="shrink-0 min-h-10 px-4 shadow-[var(--glow-turquoise-sm)]"
            >
              {tReq("requestServiceAction")}
            </RequestServiceButton>
          </div>
        </div>
      )}

      {/* Full-Resolution Uploaded Cover Image Lightbox (dynamically loaded on click) */}
      {coverLightboxItems.length > 0 && lightboxIndex !== null ? (
        <ComponentErrorBoundary
          componentName="ServiceMediaLightbox"
          variant="card"
          onRetry={() => setLightboxIndex(null)}
        >
          <LazyMediaLightbox
            items={coverLightboxItems}
            activeIndex={lightboxIndex}
            onActiveIndexChange={setLightboxIndex}
            isRtl={isRtl}
            labels={{
              close: tProvider("publicProfile.closePreview"),
              previous: tProvider("publicProfile.previousImage"),
              next: tProvider("publicProfile.nextImage"),
            }}
          />
        </ComponentErrorBoundary>
      ) : null}
    </div>
  );
}
