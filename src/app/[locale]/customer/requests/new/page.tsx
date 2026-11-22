import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Wrench,
} from "lucide-react";

import { Container } from "@/components/layout/container";
import {
  Button,
  Card,
  CardContent,
  Heading,
  Text,
} from "@/components/ui";
import { requireAuthenticatedUser } from "@/features/authentication";
import { getServiceRequestInitData } from "@/features/requests/actions/request-actions";
import { RequestForm } from "@/features/requests/components/request-form";
import { RequestSummary } from "@/features/requests/components/request-summary";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";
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
      <Container as="main" className="py-12">
        <Card className="mx-auto max-w-lg text-center p-8 border-border/80">
          <CardContent className="space-y-4 p-0">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Briefcase className="size-7" />
            </div>
            <Heading variant="subsection" as="h1" className="text-xl font-bold">
              {tReq("pageTitle")}
            </Heading>
            <Text variant="muted" className="text-sm">
              {tServ("publicEmptyDesc")}
            </Text>
            <div className="pt-2">
              <Button asChild className="gap-2">
                <Link href={ROUTES.services}>
                  <span>{tReq("browseMoreServices")}</span>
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
      <Container as="main" className="py-12">
        <Card className="mx-auto max-w-lg text-center p-8 border-border/80">
          <CardContent className="space-y-4 p-0">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <Briefcase className="size-7" />
            </div>
            <Heading variant="subsection" as="h1" className="text-xl font-bold">
              {tReq("feedback.serviceUnavailableError")}
            </Heading>
            <Text variant="muted" className="text-sm">
              {tReq("feedback.genericError")}
            </Text>
            <div className="pt-2">
              <Button asChild variant="outline" className="gap-2">
                <Link href={ROUTES.services}>
                  <BackIcon className="size-4" />
                  <span>{tReq("browseMoreServices")}</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </Container>
    );
  }

  const { service, provider, customerProfile } = initData;

  // Pre-fill location from customer profile if available
  const defaultLocation = [customerProfile?.city, customerProfile?.area]
    .filter(Boolean)
    .join(" — ");

  const serviceTitle =
    resolvedLocale === "ar"
      ? service.title_ar
      : service.title_en || service.title_ar;

  const supportedDelivery =
    (service.delivery_type as ServiceRequestDeliveryType) || "in_person";

  return (
    <div className="min-h-screen bg-background pb-12">
      {/* Top Breadcrumb Navigation */}
      <div className="border-b border-border/60 bg-surface/40">
        <Container className="flex h-12 items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-2 text-muted-foreground truncate">
            <Link
              href={ROUTES.services}
              className="flex items-center gap-1.5 hover:text-foreground transition-colors shrink-0"
            >
              <Wrench className="size-3.5" />
              <span>{tServ("title")}</span>
            </Link>
            <span>/</span>
            <Link
              href={`${ROUTES.services}/${service.slug}`}
              className="hover:text-foreground transition-colors truncate max-w-xs"
            >
              {serviceTitle}
            </Link>
            <span>/</span>
            <span className="font-medium text-foreground shrink-0">
              {tReq("pageTitle")}
            </span>
          </div>

          <Button
            asChild
            variant="ghost"
            size="sm"
            className="h-8 gap-1.5 text-xs text-muted-foreground hover:text-foreground shrink-0"
          >
            <Link href={`${ROUTES.services}/${service.slug}`}>
              <BackIcon className="size-3.5" />
              <span>{tReq("backToService")}</span>
            </Link>
          </Button>
        </Container>
      </div>

      {/* Main Form Content */}
      <Container as="main" className="py-8">
        <div className="mb-6 space-y-1">
          <Heading
            variant="section"
            as="h1"
            className="text-2xl font-bold tracking-tight text-foreground"
          >
            {tReq("pageTitle")}
          </Heading>
          <Text variant="muted" className="text-sm text-muted-foreground">
            {tReq("pageSubtitle")}
          </Text>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left/Main Column: Form */}
          <div className="lg:col-span-7">
            <RequestForm
              serviceId={service.id}
              providerId={provider.id}
              supportedDeliveryType={supportedDelivery}
              defaultLocation={defaultLocation}
              locale={resolvedLocale}
            />
          </div>

          {/* Right Column: Service & Provider Summary */}
          <div className="lg:col-span-5 lg:sticky lg:top-20">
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
