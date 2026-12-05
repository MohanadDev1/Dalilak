import type { Metadata } from "next";
import { AlertCircle } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { requireAuthenticatedUser } from "@/features/authentication/queries";
import { getMyTrustCenterAction } from "@/features/trust/actions";
import { UserTrustCenter } from "@/features/trust/components/user-trust-center";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface TrustCenterPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: TrustCenterPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "TrustCenter",
  });
  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function CustomerTrustCenterPage({
  params,
}: TrustCenterPageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";
  setRequestLocale(resolvedLocale);

  await requireAuthenticatedUser(resolvedLocale, "/customer/trust-center");
  const res = await getMyTrustCenterAction(resolvedLocale);

  if (!res.success) {
    return (
      <Container as="div" className="py-6 sm:py-10">
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription className="text-xs">
            {res.error.message}
          </AlertDescription>
        </Alert>
      </Container>
    );
  }

  return (
    <Container as="div" className="py-6 sm:py-10">
      <UserTrustCenter initialData={res.data} locale={resolvedLocale} />
    </Container>
  );
}
