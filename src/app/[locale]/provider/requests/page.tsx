import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Briefcase, UserCheck } from "lucide-react";

import { Container } from "@/components/layout/container";
import {
  Button,
  Card,
  CardContent,
  Heading,
  Text,
} from "@/components/ui";
import { requireAuthenticatedUser } from "@/features/authentication";
import { getProviderRequests } from "@/features/requests/actions/request-actions";
import { RequestList } from "@/features/requests/components/request-list";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface ProviderRequestsPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: ProviderRequestsPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "Requests",
  });

  return {
    title: t("providerListTitle"),
    description: t("providerListSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}/provider/requests`,
      languages: {
        ar: "/ar/provider/requests",
        en: "/en/provider/requests",
      },
    },
  };
}

/**
 * Provider Incoming Service Requests Page (`/[locale]/provider/requests`).
 * Displays all service requests assigned to the authenticated provider's profile.
 */
export default async function ProviderRequestsPage({
  params,
}: ProviderRequestsPageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  await requireAuthenticatedUser(resolvedLocale, "/provider/requests");

  const [tReq, providerData] = await Promise.all([
    getTranslations({ locale: resolvedLocale, namespace: "Requests" }),
    getProviderRequests(),
  ]);

  if (!providerData.hasProviderProfile) {
    return (
      <Container as="main" className="py-12">
        <Card className="mx-auto max-w-lg border border-border/80 bg-surface p-8 text-center">
          <CardContent className="space-y-4 pt-2">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-primary/10 text-primary">
              <UserCheck className="size-7" />
            </div>
            <Heading variant="section" as="h1" className="text-lg font-bold">
              {tReq("providerProfileRequiredTitle")}
            </Heading>
            <Text variant="muted" className="text-xs leading-relaxed">
              {tReq("providerProfileRequiredDesc")}
            </Text>
            <div className="pt-2">
              <Button asChild size="sm" className="gap-2">
                <Link href={ROUTES.provider.profile}>
                  <Briefcase className="size-4" />
                  <span>{tReq("setupProviderProfile")}</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </Container>
    );
  }

  return (
    <Container as="main" className="py-10 space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border/80 pb-5">
        <div className="space-y-1">
          <Heading variant="page" as="h1" className="text-2xl font-bold">
            {tReq("providerListTitle")}
          </Heading>
          <Text variant="muted" className="text-sm">
            {tReq("providerListSubtitle")}
          </Text>
        </div>
      </div>

      <RequestList
        requests={providerData.requests}
        role="provider"
        locale={resolvedLocale}
      />
    </Container>
  );
}
