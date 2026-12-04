import type { Metadata } from "next";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/typography";
import { getActiveCategoriesWithSubcategories } from "@/features/categories/queries";
import { ProviderReadinessChecklist } from "@/features/providers/components/provider-readiness-checklist";
import { ServiceForm } from "@/features/services/components/service-form";
import { requireProviderServicesWorkspace } from "@/features/services/queries";
import { YEMEN_CITIES_CATALOG } from "@/features/users";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface CreateServicePageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: CreateServicePageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tServices = await getTranslations({
    locale: resolvedLocale,
    namespace: "Services",
  });

  return {
    title: tServices("createServiceTitle"),
    description: tServices("createServiceSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.provider.serviceNew}`,
      languages: {
        ar: `/ar${ROUTES.provider.serviceNew}`,
        en: `/en${ROUTES.provider.serviceNew}`,
      },
    },
  };
}

/**
 * Protected Provider Create Service Page (`/[locale]/provider/services/new`).
 *
 * WP02 Enforcement:
 * Evaluates authoritative server-side readiness via `workspace.readiness`.
 * When `canCreateService === false`, blocks service creation and renders the
 * reusable `ProviderReadinessChecklist` explaining exact missing requirements,
 * pending admin reviews (without misleading fix actions), and next steps.
 */
export default async function CreateServicePage({
  params,
}: CreateServicePageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const [workspace, categories, tServices] = await Promise.all([
    requireProviderServicesWorkspace(resolvedLocale, ROUTES.provider.serviceNew),
    getActiveCategoriesWithSubcategories(),
    getTranslations({ locale: resolvedLocale, namespace: "Services" }),
  ]);

  const BackIcon = resolvedLocale === "ar" ? ArrowRight : ArrowLeft;

  if (!workspace.readiness.canCreateService) {
    return (
      <Container as="div" className="py-10 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <Heading variant="page">{tServices("createServiceTitle")}</Heading>
            <Text variant="muted">{tServices("createServiceSubtitle")}</Text>
          </div>
          <Button asChild variant="outline" size="sm" className="gap-1.5">
            <Link href={ROUTES.provider.services}>
              <BackIcon className="size-4" aria-hidden="true" />
              <span>{tServices("providerServicesTitle")}</span>
            </Link>
          </Button>
        </div>

        <ProviderReadinessChecklist
          readiness={workspace.readiness}
          locale={resolvedLocale}
          variant="blocker"
          context="create_service"
          showOptionalEnhancements={false}
        />
      </Container>
    );
  }

  return (
    <Container as="div" className="py-10">
      <ServiceForm
        mode="create"
        workspace={workspace}
        categories={categories}
        citiesCatalog={YEMEN_CITIES_CATALOG}
        locale={resolvedLocale}
      />
    </Container>
  );
}
