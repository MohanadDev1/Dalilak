import type { Metadata } from "next";
import { AlertCircle, ShieldAlert } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  ADMIN_PERMISSIONS,
  hasAdminPermission,
  requireAdminUser,
} from "@/features/admin/lib/admin-permissions";
import { listAdminServicesAction } from "@/features/admin/services/actions/service-admin-actions";
import { AdminServicesManager } from "@/features/admin/services/components/admin-services-manager";
import type {
  AdminServicePricingFilter,
  AdminServiceStatusFilter,
} from "@/features/admin/services/types";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminServicesPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{
    q?: string;
    status?: string;
    categoryId?: string;
    subcategoryId?: string;
    pricingModel?: string;
    city?: string;
    providerId?: string;
    page?: string;
  }>;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function normalizeUuid(raw?: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  return UUID_REGEX.test(trimmed) ? trimmed : "";
}

function normalizeStatusFilter(raw?: string): AdminServiceStatusFilter {
  if (raw === "published" || raw === "draft" || raw === "inactive") {
    return raw;
  }
  return "all";
}

function normalizePricingFilter(raw?: string): AdminServicePricingFilter {
  if (
    raw === "fixed" ||
    raw === "starting_at" ||
    raw === "hourly" ||
    raw === "custom_quote"
  ) {
    return raw;
  }
  return "all";
}

function normalizePage(raw?: string): number {
  const num = Number(raw);
  return Number.isInteger(num) && num >= 1 && num <= 1000 ? num : 1;
}

export async function generateMetadata({
  params,
}: Omit<AdminServicesPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminServices",
  });

  return {
    title: t("pageTitle"),
    description: t("pageSubtitle"),
  };
}

export default async function AdminServicesPage({
  params,
  searchParams,
}: AdminServicesPageProps) {
  const [{ locale }, sp] = await Promise.all([params, searchParams]);
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : "ar";
  setRequestLocale(resolvedLocale);

  const admin = await requireAdminUser(resolvedLocale, "/admin/services");
  const t = await getTranslations({
    locale: resolvedLocale,
    namespace: "AdminServices",
  });

  const canReadServices = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.SERVICES_READ,
  );
  if (!canReadServices) {
    return (
      <Alert variant="destructive">
        <ShieldAlert className="size-4" aria-hidden="true" />
        <AlertTitle>{t("feedback.forbiddenTitle")}</AlertTitle>
        <AlertDescription>{t("feedback.forbidden")}</AlertDescription>
      </Alert>
    );
  }

  const search = typeof sp.q === "string" ? sp.q.trim().slice(0, 120) : "";
  const status = normalizeStatusFilter(sp.status);
  const categoryId = normalizeUuid(sp.categoryId);
  const subcategoryId = normalizeUuid(sp.subcategoryId);
  const pricingModel = normalizePricingFilter(sp.pricingModel);
  const city = typeof sp.city === "string" ? sp.city.trim().slice(0, 80) : "";
  const providerId = normalizeUuid(sp.providerId);
  const page = normalizePage(sp.page);

  const listResult = await listAdminServicesAction(
    {
      search: search || undefined,
      status,
      categoryId: categoryId || undefined,
      subcategoryId: subcategoryId || undefined,
      pricingModel,
      city: city || undefined,
      providerId: providerId || undefined,
      page,
    },
    resolvedLocale,
  );

  if (!listResult.success) {
    return (
      <Alert variant="destructive">
        <AlertCircle className="size-4" aria-hidden="true" />
        <AlertTitle>{t("feedback.loadErrorTitle")}</AlertTitle>
        <AlertDescription>{listResult.error.message}</AlertDescription>
      </Alert>
    );
  }

  const canManageServices = hasAdminPermission(
    admin,
    ADMIN_PERMISSIONS.SERVICES_MANAGE,
  );

  return (
    <AdminServicesManager
      data={listResult.data}
      canManageServices={canManageServices}
      initialSearch={search}
      initialStatus={status}
      initialCategoryId={categoryId}
      initialSubcategoryId={subcategoryId}
      initialPricingModel={pricingModel}
      initialCity={city}
      initialProviderId={providerId}
      locale={resolvedLocale}
    />
  );
}
