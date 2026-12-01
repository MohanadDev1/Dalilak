import type { ReactNode } from "react";
import { Megaphone, ShieldCheck, Wrench } from "lucide-react";

import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import { shouldBypassMaintenanceMode } from "../lib/platform-settings-schemas";
import { getPublicOperationsPolicy } from "../lib/public-operations-policy";

export interface PlatformOperationsGuardProps {
  locale: Locale;
  isActiveAdmin: boolean;
  pathnameWithoutLocale: string;
  children: ReactNode;
}

/**
 * Enforces the admin-configured public announcement banner and optional
 * maintenance mode across non-admin layouts.
 *
 * Security & Availability Guarantee:
 * - Active administrators and `/admin/*` / `/login` / `/auth/*` routes ALWAYS
 *   bypass maintenance mode via `shouldBypassMaintenanceMode`.
 */
export async function PlatformOperationsGuard({
  locale,
  isActiveAdmin,
  pathnameWithoutLocale,
  children,
}: PlatformOperationsGuardProps) {
  const policy = await getPublicOperationsPolicy();

  const bypassMaintenance = shouldBypassMaintenanceMode({
    isActiveAdmin,
    pathnameWithoutLocale,
  });

  if (policy.maintenanceMode && !bypassMaintenance) {
    const message =
      locale === "ar"
        ? policy.maintenanceMessageAr.trim() ||
          policy.maintenanceMessageEn.trim() ||
          "نقوم حالياً بأعمال صيانة وتحسينات سريعة للمنصة وسنعود للعمل قريباً."
        : policy.maintenanceMessageEn.trim() ||
          policy.maintenanceMessageAr.trim() ||
          "Dalilak is currently undergoing brief scheduled maintenance and will be back shortly.";

    const title =
      locale === "ar"
        ? "المنصة في وضع الصيانة المؤقتة"
        : "Scheduled Maintenance in Progress";
    const adminSignInLabel =
      locale === "ar" ? "تسجيل دخول الإدارة" : "Administrator Sign In";

    return (
      <main
        className="flex min-h-screen flex-col items-center justify-center bg-background px-4 py-16 text-center"
        data-maintenance-screen="true"
      >
        <div className="w-full max-w-lg space-y-5 rounded-2xl border border-border/80 bg-surface p-8 shadow-sm">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-warning-subtle text-warning-subtle-foreground">
            <Wrench className="size-7" aria-hidden="true" />
          </div>
          <div className="space-y-2">
            <h1 className="font-heading text-2xl font-bold tracking-tight text-foreground">
              {title}
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {message}
            </p>
          </div>
          <div className="pt-2">
            <Link
              href="/login"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
            >
              <ShieldCheck className="size-3.5" aria-hidden="true" />
              <span>{adminSignInLabel}</span>
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const bannerText =
    locale === "ar"
      ? policy.announcementBannerAr.trim() || policy.announcementBannerEn.trim()
      : policy.announcementBannerEn.trim() || policy.announcementBannerAr.trim();

  const showBanner = policy.announcementBannerEnabled && bannerText.length > 0;
  const showAdminMaintenanceNotice = policy.maintenanceMode && isActiveAdmin;

  if (!showBanner && !showAdminMaintenanceNotice) {
    return <>{children}</>;
  }

  return (
    <>
      {showAdminMaintenanceNotice && (
        <div
          role="status"
          className="border-b border-warning/40 bg-warning-subtle px-4 py-2 text-center text-xs font-medium text-warning-subtle-foreground"
          data-admin-maintenance-bypass-bar="true"
        >
          <span className="inline-flex flex-wrap items-center justify-center gap-2">
            <Wrench className="size-3.5 shrink-0" aria-hidden="true" />
            <span>
              {locale === "ar"
                ? "وضع الصيانة مفعّل حالياً للزوار — أنت تتصفح المنصة بصلاحية مشرف نشط."
                : "Maintenance mode is active for public visitors — you are viewing with active admin bypass."}
            </span>
            <Link
              href="/admin/settings"
              className="underline underline-offset-2 font-semibold"
            >
              {locale === "ar" ? "إدارة الإعدادات" : "Manage Settings"}
            </Link>
          </span>
        </div>
      )}
      {showBanner && (
        <div
          role="region"
          aria-label={
            locale === "ar" ? "تنبيه عام من المنصة" : "Platform Announcement"
          }
          className="border-b border-brand/25 bg-primary/10 px-4 py-2 text-center text-xs font-medium text-foreground"
          data-platform-announcement-banner="true"
        >
          <span className="inline-flex items-center justify-center gap-2">
            <Megaphone
              className="size-3.5 shrink-0 text-primary"
              aria-hidden="true"
            />
            <span>{bannerText}</span>
          </span>
        </div>
      )}
      {children}
    </>
  );
}
