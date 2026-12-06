import type { ReactNode } from "react";
import { setRequestLocale } from "next-intl/server";

import { CustomerLayout as CustomerLayoutShell } from "@/components/layouts/customer-layout";
import { PlatformOperationsGuard } from "@/features/admin/settings/components/platform-operations-guard";
import { ScopedIntlProvider } from "@/components/shared/scoped-intl-provider";
import { FloatingAiChatbotLauncher } from "@/features/ai/customer/components/floating-ai-chatbot-launcher";
import { requireAuthenticatedUser } from "@/features/authentication/queries";
import { NotificationBellSlot } from "@/features/notifications/components/notification-bell-slot";
import { CUSTOMER_ROUTE_NAMESPACES } from "@/lib/i18n/messages";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface CustomerRouteLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

/**
 * Customer Area Layout (`src/app/[locale]/customer/layout.tsx`).
 * Applies the consistent CustomerLayout shell with sidebar and header
 * to `/customer/dashboard`, `/customer/requests`, and related routes.
 */
export default async function CustomerRouteLayout({
  children,
  params,
}: CustomerRouteLayoutProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  const authContext = await requireAuthenticatedUser(
    resolvedLocale,
    "/customer/dashboard",
  );

  const user = {
    id: authContext.userId,
    email: authContext.email,
    fullName: authContext.profile?.full_name,
    avatarUrl: authContext.profile?.avatar_url,
    role: authContext.effectiveRole,
    isAdmin: authContext.isAdmin,
  };

  const providerProfile = authContext.providerProfile
    ? {
        id: authContext.providerProfile.id,
        slug: authContext.providerProfile.slug,
        displayName: authContext.providerProfile.display_name,
        isPublished: authContext.providerProfile.is_published,
        isAvailable: authContext.providerProfile.is_available,
      }
    : null;

  return (
    <ScopedIntlProvider
      locale={resolvedLocale}
      namespaces={CUSTOMER_ROUTE_NAMESPACES}
    >
      <PlatformOperationsGuard
        locale={resolvedLocale}
        isActiveAdmin={Boolean(user.isAdmin)}
        pathnameWithoutLocale="/customer/dashboard"
      >
        <CustomerLayoutShell
          user={user}
          providerProfile={providerProfile}
          notificationsSlot={<NotificationBellSlot locale={resolvedLocale} />}
          locale={resolvedLocale}
        >
          {children}
        </CustomerLayoutShell>
        <FloatingAiChatbotLauncher
          locale={resolvedLocale}
          accountScope={user.id}
        />
      </PlatformOperationsGuard>
    </ScopedIntlProvider>
  );
}
