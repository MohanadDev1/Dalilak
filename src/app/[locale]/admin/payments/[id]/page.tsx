import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AlertCircle, ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { getAdminPaymentReceiptDetailAction } from "@/features/admin/payments/actions/payment-admin-actions";
import { AdminPaymentReceiptDetailView } from "@/features/admin/payments/components/admin-payment-receipt-detail";
import {
  ADMIN_PAYMENTS_ERROR_CODES,
  adminPaymentReceiptUuidSchema,
} from "@/features/admin/payments/lib/payment-admin-schemas";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminPaymentDetailPageProps {
  params: Promise<{ locale: string; id: string }>;
}

export async function generateMetadata({
  params,
}: AdminPaymentDetailPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminPayments",
  });

  return {
    title: t("detail.title"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminPaymentDetailPage({
  params,
}: AdminPaymentDetailPageProps) {
  const { locale, id } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(
    resolvedLocale,
    `/admin/payments/${id}`,
  );
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminPayments",
  });

  const canReadPayments = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.PAYMENTS_READ,
  );
  if (!canReadPayments) {
    return (
      <Alert variant="destructive">
        <ShieldAlert className="size-4" aria-hidden="true" />
        <AlertTitle>{t("feedback.forbiddenTitle")}</AlertTitle>
        <AlertDescription>{t("feedback.forbidden")}</AlertDescription>
      </Alert>
    );
  }

  if (!adminPaymentReceiptUuidSchema.safeParse(id).success) {
    notFound();
  }

  const detailRes = await getAdminPaymentReceiptDetailAction(
    id,
    resolvedLocale,
  );

  if (!detailRes.success) {
    if (detailRes.error.code === ADMIN_PAYMENTS_ERROR_CODES.NOT_FOUND) {
      notFound();
    }
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" aria-hidden="true" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{detailRes.error.message}</AlertDescription>
      </Alert>
    );
  }

  return (
    <AdminPaymentReceiptDetailView
      detail={detailRes.data}
      locale={resolvedLocale}
      showBackLink
    />
  );
}
