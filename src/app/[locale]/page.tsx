import * as React from "react";
import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { PublicLayout } from "@/components/layouts/public-layout";
import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import { PlatformOperationsGuard } from "@/features/admin/settings/components/platform-operations-guard";
import { ScopedIntlProvider } from "@/components/shared/scoped-intl-provider";
import { SmoothScrollProvider } from "@/components/shared/smooth-scroll-provider";
import { Skeleton } from "@/components/ui/skeleton";
import { FloatingAiChatbotWidget } from "@/features/ai/customer/components/floating-ai-chatbot-widget";
import { getAuthenticatedAccountContext } from "@/features/authentication/queries";
import { getHomeLandingDataAction } from "@/features/home/actions/home-actions";
import { FloatingShowcaseCarousel } from "@/features/home/components/floating-showcase-carousel";
import { HomepageScrollExperience } from "@/features/home/components/homepage-scroll-experience";
import { HowItWorks } from "@/features/home/components/how-it-works";
import { getUserNotificationsAction } from "@/features/notifications/actions/notification-actions";
import { NotificationBellSlot } from "@/features/notifications/components/notification-bell-slot";
import { isValidLocale, routing } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface HomePageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: HomePageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);

  const tHome = await getTranslations({
    locale: resolvedLocale,
    namespace: "Home",
  });

  return {
    title: tHome("metadata.title"),
    description: tHome("metadata.description"),
    alternates: {
      canonical: `/${resolvedLocale}`,
      languages: {
        ar: "/ar",
        en: "/en",
      },
    },
  };
}

async function HomeShowcaseSection({ locale }: { locale: Locale }) {
  const landingData = await getHomeLandingDataAction();

  return (
    <RefreshableSectionBoundary
      componentName="FloatingShowcaseCarousel"
      sectionKey="homeShowcase"
      className="mx-4"
    >
      <FloatingShowcaseCarousel
        items={landingData.showcaseItems}
        locale={locale}
        standalone
      />
    </RefreshableSectionBoundary>
  );
}

function HomeShowcaseFallback() {
  return (
    <section className="relative z-20 py-12 sm:py-16 lg:py-20">
      <Container>
        <div className="mx-auto flex min-h-[436px] items-center justify-center sm:min-h-[460px] lg:min-h-[472px]">
          <Skeleton className="h-[416px] w-full max-w-[400px] rounded-[22px] sm:h-[436px]" />
        </div>
      </Container>
    </section>
  );
}

/**
 * Simplified Main Public Landing Page (`/[locale]`).
 * Retains only the core platform workflow (`HowItWorks`) and the existing
 * animated services showcase (`FloatingShowcaseCarousel`), while preserving
 * navigation, search entry, footer, AI assistant access, and SEO metadata.
 */
export default async function HomePage({ params }: HomePageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale)
    ? (locale as Locale)
    : (routing.defaultLocale as Locale);
  setRequestLocale(resolvedLocale);

  const rawAuthContext = await getAuthenticatedAccountContext();
  const authContext = rawAuthContext?.isAccountActive ? rawAuthContext : null;

  const user = authContext
    ? {
        id: authContext.userId,
        email: authContext.email,
        fullName: authContext.profile?.full_name,
        avatarUrl: authContext.profile?.avatar_url,
        role: authContext.effectiveRole,
        isAdmin: authContext.isAdmin,
      }
    : null;

  const providerProfile = authContext?.providerProfile
    ? {
        id: authContext.providerProfile.id,
        slug: authContext.providerProfile.slug,
        displayName: authContext.providerProfile.display_name,
        isPublished: authContext.providerProfile.is_published,
        isAvailable: authContext.providerProfile.is_available,
      }
    : null;

  const isAuthenticated = Boolean(authContext);
  const homeClientNamespaces = isAuthenticated
    ? ["Ai", "Search", "Home", "Authentication", "Notifications"]
    : ["Ai", "Search", "Home"];

  // Start authenticated notifications fetch without awaiting so homepage streaming
  // stays non-blocking; `NotificationBellSlot` awaits it inside `<Suspense>` while
  // public `HomeShowcaseSection` remains purely cached via `unstable_cache`.
  const initialNotificationsPromise = user
    ? getUserNotificationsAction(15, resolvedLocale)
        .then((res) => (res.success ? res.data : null))
        .catch(() => null)
    : undefined;

  return (
    <ScopedIntlProvider
      locale={resolvedLocale}
      namespaces={homeClientNamespaces}
    >
      <PlatformOperationsGuard
        locale={resolvedLocale}
        isActiveAdmin={Boolean(user?.isAdmin)}
        pathnameWithoutLocale="/"
      >
        <SmoothScrollProvider>
          <PublicLayout
            user={user}
            providerProfile={providerProfile}
            notificationsSlot={
              user ? (
                <NotificationBellSlot
                  locale={resolvedLocale}
                  initialSummaryPromise={initialNotificationsPromise}
                />
              ) : undefined
            }
            locale={resolvedLocale}
          >
            <HomepageScrollExperience isRtl={resolvedLocale === "ar"}>
              <RefreshableSectionBoundary
                componentName="HowItWorks"
                sectionKey="homeHowItWorks"
                className="mx-4"
              >
                <HowItWorks locale={resolvedLocale} isPrimarySection />
              </RefreshableSectionBoundary>

              <RefreshableSectionBoundary
                componentName="HomeShowcaseSection"
                sectionKey="homeDynamic"
                className="mx-4"
              >
                <React.Suspense fallback={<HomeShowcaseFallback />}>
                  <HomeShowcaseSection locale={resolvedLocale} />
                </React.Suspense>
              </RefreshableSectionBoundary>
            </HomepageScrollExperience>
          </PublicLayout>
          <FloatingAiChatbotWidget locale={resolvedLocale} />
        </SmoothScrollProvider>
      </PlatformOperationsGuard>
    </ScopedIntlProvider>
  );
}
