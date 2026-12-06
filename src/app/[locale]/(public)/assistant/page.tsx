import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import { ScopedIntlProvider } from "@/components/shared/scoped-intl-provider";
import { CustomerAssistantWorkspace } from "@/features/ai/customer/components/customer-assistant-workspace";
import { listUserCustomerConversations } from "@/features/ai/customer/service";
import { getAuthenticatedAccountContext } from "@/features/authentication/queries";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AiAssistantPageProps {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ q?: string | string[] }>;
}

export async function generateMetadata({
  params,
}: Omit<AiAssistantPageProps, "searchParams">): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);

  const tAi = await getTranslations({
    locale: resolvedLocale,
    namespace: "Ai",
  });

  return {
    title: tAi("customer.pageMetaTitle"),
    description: tAi("customer.subtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.assistant}`,
      languages: {
        ar: `/ar${ROUTES.assistant}`,
        en: `/en${ROUTES.assistant}`,
      },
    },
  };
}

/**
 * Public AI Customer Assistant Discovery Page (`/[locale]/assistant`).
 * Accessible to both guests and authenticated users (saved history enabled for
 * signed-in accounts under strict RLS).
 */
export default async function AiAssistantPage({
  params,
  searchParams,
}: AiAssistantPageProps) {
  const [{ locale }, rawSearchParams] = await Promise.all([
    params,
    searchParams,
  ]);

  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  const rawQ = rawSearchParams.q;
  const initialQuery =
    typeof rawQ === "string"
      ? rawQ.slice(0, 300)
      : Array.isArray(rawQ) && typeof rawQ[0] === "string"
        ? rawQ[0].slice(0, 300)
        : "";

  const authCtx = await getAuthenticatedAccountContext();
  const isActiveUser = Boolean(authCtx?.isAccountActive);
  const savedConversations =
    isActiveUser && authCtx
      ? await listUserCustomerConversations(authCtx.userId)
      : [];

  return (
    <ScopedIntlProvider
      locale={resolvedLocale}
      namespaces={["Ai", "Services", "ProviderProfile", "Categories", "Search"]}
    >
      <Container as="div" className="py-5 sm:py-8 lg:py-10">
        <RefreshableSectionBoundary
          componentName="CustomerAssistantWorkspace"
          sectionKey="searchResults"
        >
          <CustomerAssistantWorkspace
            locale={resolvedLocale}
            initialQuery={initialQuery}
            isAuthenticated={isActiveUser}
            accountScope={isActiveUser && authCtx ? authCtx.userId : null}
            initialConversations={savedConversations}
          />
        </RefreshableSectionBoundary>
      </Container>
    </ScopedIntlProvider>
  );
}
