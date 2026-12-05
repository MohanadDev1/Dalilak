import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  ClipboardCheck,
  Edit3,
  UserCheck,
  Wrench,
} from "lucide-react";

import { Container } from "@/components/layout/container";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { requireAuthenticatedUser } from "@/features/authentication/queries";
import { getServiceRequestInitData } from "@/features/requests/queries";
import { RequestForm } from "@/features/requests/components/request-form";
import { RequestSummary } from "@/features/requests/components/request-summary";
import { getServicePricingPresentation } from "@/features/services/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale, ServicePricingModel } from "@/types";
import type { ServiceRequestDeliveryType } from "@/types/service-request";

interface CustomerNewRequestPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ serviceId?: string; providerId?: string }>;
}

export async function generateMetadata({
  params,
}: CustomerNewRequestPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "Requests",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}/customer/requests/new`,
      languages: {
        ar: "/ar/customer/requests/new",
        en: "/en/customer/requests/new",
      },
    },
  };
}

/**
 * Service Request Creation Page (`/[locale]/customer/requests/new`).
 * Allows authenticated customers to configure and submit a service request.
 */
export default async function CustomerNewRequestPage({
  params,
  searchParams,
}: CustomerNewRequestPageProps) {
  const { locale } = await params;
  const { serviceId } = await searchParams;

  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  const redirectPath = serviceId
    ? `/customer/requests/new?serviceId=${encodeURIComponent(serviceId)}`
    : "/customer/requests/new";

  const authContext = await requireAuthenticatedUser(
    resolvedLocale,
    redirectPath,
  );

  const [tReq, tServ] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "Requests" }),
    getTranslations({ locale: resolvedLocale, namespace: "Services" }),
  ]);

  const BackIcon = resolvedLocale === "ar" ? ArrowRight : ArrowLeft;

  // Case 1: No serviceId provided
  if (!serviceId) {
    return (
      <Container as="div" className="py-8 sm:py-12">
        <Card className="mx-auto max-w-lg text-center p-5 sm:p-8 border-border/80 bg-surface">
          <CardContent className="space-y-4 p-0">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-brand-subtle text-brand-text ring-1 ring-brand/20">
              <Briefcase className="size-7" aria-hidden="true" />
            </div>
            <Heading variant="subsection" as="h1" className="text-lg sm:text-xl font-bold">
              {tReq("missingServiceTitle")}
            </Heading>
            <Text variant="muted" className="text-sm leading-relaxed">
              {tReq("missingServiceDesc")}
            </Text>
            <div className="pt-2">
              <Button asChild size="lg" className="w-full sm:w-auto min-h-11 gap-2">
                <Link href={ROUTES.services}>
                  <span>{tReq("exploreServicesCta")}</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </Container>
    );
  }

  // Case 2: Fetch service and provider data
  const initData = await getServiceRequestInitData(
    serviceId,
    authContext.userId,
  );

  if (!initData) {
    return (
      <Container as="div" className="py-8 sm:py-12">
        <Card className="mx-auto max-w-lg text-center p-5 sm:p-8 border-border/80 bg-surface">
          <CardContent className="space-y-4 p-0">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <Briefcase className="size-7" aria-hidden="true" />
            </div>
            <Heading variant="subsection" as="h1" className="text-lg sm:text-xl font-bold">
              {tReq("feedback.serviceUnavailableError")}
            </Heading>
            <Text variant="muted" className="text-sm leading-relaxed">
              {tReq("missingServiceDesc")}
            </Text>
            <div className="pt-2">
              <Button
                asChild
                variant="outline"
                size="lg"
                className="w-full sm:w-auto min-h-11 gap-2"
              >
                <Link href={ROUTES.services}>
                  <BackIcon className="size-4" aria-hidden="true" />
                  <span>{tReq("exploreServicesCta")}</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </Container>
    );
  }

  const { service, provider, customerProfile, existingActiveRequest } = initData;

  const serviceTitle =
    resolvedLocale === "ar"
      ? service.title_ar
      : service.title_en || service.title_ar;

  const ForwardIcon = resolvedLocale === "ar" ? ArrowLeft : ArrowRight;

  // Case 3: Prevent providers from wasting time filling a request on their own service
  if (provider.user_id === authContext.userId) {
    return (
      <Container as="div" className="py-12">
        <Card className="mx-auto max-w-lg text-center p-6 sm:p-8 border-border/80">
          <CardContent className="space-y-4 p-0">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-warning-subtle text-warning-subtle-foreground">
              <UserCheck className="size-7" aria-hidden="true" />
            </div>
            <Heading variant="subsection" as="h1" className="text-xl font-bold">
              {tReq("journey.selfRequestPageTitle")}
            </Heading>
            <Text variant="muted" className="text-sm leading-relaxed">
              {tReq("journey.selfRequestPageDesc")}
            </Text>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
              <Button asChild className="w-full sm:w-auto min-h-11 gap-2">
                <Link href={`${ROUTES.provider.services}/${service.id}/edit`}>
                  <Edit3 className="size-4" aria-hidden="true" />
                  <span>{tReq("journey.editOwnServiceButton")}</span>
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                className="w-full sm:w-auto min-h-11 gap-2"
              >
                <Link href={`${ROUTES.services}/${service.slug}`}>
                  <BackIcon className="size-4" aria-hidden="true" />
                  <span>{tReq("backToService")}</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </Container>
    );
  }

  // Case 4: Prevent duplicate active request for the same service & provider
  if (existingActiveRequest) {
    return (
      <Container as="div" className="py-12">
        <Card
          data-duplicate-active-request-card="true"
          className="mx-auto max-w-lg text-center p-6 sm:p-8 border-border/80 bg-surface"
        >
          <CardContent className="space-y-4 p-0">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-warning-subtle text-warning-subtle-foreground">
              <ClipboardCheck className="size-7" aria-hidden="true" />
            </div>
            <Heading variant="subsection" as="h1" className="text-xl font-bold">
              {tReq("duplicateActive.pageTitle")}
            </Heading>
            <Text variant="muted" className="text-sm leading-relaxed">
              {tReq("feedback.activeRequestExistsError")}
            </Text>
            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
              <Button asChild className="w-full sm:w-auto min-h-11 gap-2">
                <Link href={`/customer/requests/${existingActiveRequest.id}`}>
                  <span>{tReq("duplicateActive.viewActiveRequestButton")}</span>
                  <ForwardIcon className="size-4" aria-hidden="true" />
                </Link>
              </Button>
              <Button
                asChild
                variant="outline"
                className="w-full sm:w-auto min-h-11 gap-2"
              >
                <Link href={`${ROUTES.services}/${service.slug}`}>
                  <BackIcon className="size-4" aria-hidden="true" />
                  <span>{tReq("backToService")}</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </Container>
    );
  }

  const supportedDelivery =
    (service.delivery_type as ServiceRequestDeliveryType) || "in_person";

  // Pre-fill location from customer profile ONLY for on-site / hybrid services
  const defaultLocation =
    supportedDelivery === "remote"
      ? ""
      : [customerProfile?.city, customerProfile?.area]
          .filter(Boolean)
          .join(" — ");

  const pricing = getServicePricingPresentation(
    {
      pricingModel: service.pricing_model as ServicePricingModel,
      priceAmount: service.price_amount,
      currencyCode: service.currency_code,
      pricingUnit: service.pricing_unit,
    },
    resolvedLocale,
  );

  return (
    <div className="min-h-screen bg-background pb-12">
      {/* Top Breadcrumb Navigation */}
      <div className="border-b border-border/60 bg-surface/40">
        <Container className="flex min-h-12 items-center justify-between gap-2 sm:gap-4 py-1 text-xs">
          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2 text-muted-foreground">
            <Link
              href={ROUTES.services}
              className="flex items-center gap-1.5 hover:text-foreground transition-colors shrink-0"
            >
              <Wrench className="size-3.5" aria-hidden="true" />
              <span>{tServ("title")}</span>
            </Link>
            <span aria-hidden="true">/</span>
            <Link
              href={`${ROUTES.services}/${service.slug}`}
              className="hover:text-foreground transition-colors truncate max-w-[120px] sm:max-w-xs"
            >
              {serviceTitle}
            </Link>
            <span aria-hidden="true" className="hidden sm:inline">/</span>
            <span className="hidden sm:inline font-medium text-foreground shrink-0">
              {tReq("pageTitle")}
            </span>
          </div>

          <Button
            asChild
            variant="ghost"
            size="sm"
            className="min-h-10 sm:min-h-8 gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground shrink-0"
          >
            <Link href={`${ROUTES.services}/${service.slug}`}>
              <BackIcon className="size-3.5" aria-hidden="true" />
              <span>{tReq("backToService")}</span>
            </Link>
          </Button>
        </Container>
      </div>

      {/* Main Form Content */}
      <Container as="div" className="py-4 sm:py-8">
        <div className="mb-4 sm:mb-6 space-y-1">
          <Heading
            variant="section"
            as="h1"
            className="text-lg sm:text-2xl font-bold tracking-tight text-foreground"
          >
            {tReq("pageTitle")}
          </Heading>
          <Text variant="muted" className="text-xs sm:text-sm text-muted-foreground">
            {tReq("pageSubtitle")}
          </Text>
        </div>

        {/* Mobile Compact Selected-Service Summary (visible immediately above form on < lg) */}
        <div className="mb-4 lg:hidden">
          <RequestSummary
            service={service}
            provider={provider}
            locale={resolvedLocale}
            compact
          />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
          {/* Left/Main Column: Guided Request Journey */}
          <div className="lg:col-span-7">
            <RequestForm
              serviceId={service.id}
              providerId={provider.id}
              supportedDeliveryType={supportedDelivery}
              defaultLocation={defaultLocation}
              serviceSummary={{
                title: serviceTitle,
                providerName: provider.display_name,
                pricingDisplay: pricing.displayPrice,
                pricingModelLabel: pricing.modelBadgeLabel,
              }}
              locale={resolvedLocale}
            />
          </div>

          {/* Right Column: Sticky Service & Provider Summary on Desktop */}
          <div className="hidden lg:block lg:col-span-5 lg:sticky lg:top-20">
            <RequestSummary
              service={service}
              provider={provider}
              locale={resolvedLocale}
            />
          </div>
        </div>
      </Container>
    </div>
  );
}
