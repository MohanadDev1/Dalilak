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
import { FloatingAiChatbotLauncher } from "@/features/ai/customer/components/floating-ai-chatbot-launcher";
import { getAuthenticatedAccountContext } from "@/features/authentication/queries";
import { getFavoriteProviderIds } from "@/features/favorites/queries";
import { getHomeLandingDataAction } from "@/features/home/actions/home-actions";
import { CallToAction } from "@/features/home/components/call-to-action";
import { CategorySection } from "@/features/home/components/category-section";
import { FeaturedProviders } from "@/features/home/components/featured-providers";
import { FloatingShowcaseCarousel } from "@/features/home/components/floating-showcase-carousel";
import { HeroSection } from "@/features/home/components/hero-section";
import { HomeFaqSection } from "@/features/home/components/home-faq-section";
import { HomepageScrollExperience } from "@/features/home/components/homepage-scroll-experience";
import { HowItWorks } from "@/features/home/components/how-it-works";
import { ProviderBenefitsSection } from "@/features/home/components/provider-benefits";
import { WhyDalilakSection } from "@/features/home/components/why-dalilak";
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

async function HomeDynamicSections({ locale }: { locale: Locale }) {
  const landingData = await getHomeLandingDataAction();
  const favoriteContext = await getFavoriteProviderIds(
    landingData.featuredProviders.map((provider) => provider.id),
  );

  return (
    <>
      <RefreshableSectionBoundary
        componentName="FloatingShowcaseCarousel"
        sectionKey="homeShowcase"
        className="mx-4"
      >
        <FloatingShowcaseCarousel
          items={landingData.showcaseItems}
          locale={locale}
        />
      </RefreshableSectionBoundary>

      <RefreshableSectionBoundary
        componentName="CategorySection"
        sectionKey="homeCategories"
        className="mx-4"
      >
        <CategorySection
          categories={landingData.categories}
          locale={locale}
        />
      </RefreshableSectionBoundary>

      <RefreshableSectionBoundary
        componentName="FeaturedProviders"
        sectionKey="homeProviders"
        className="mx-4"
      >
        <FeaturedProviders
          providers={landingData.featuredProviders}
          favoriteContext={favoriteContext}
          locale={locale}
        />
      </RefreshableSectionBoundary>
    </>
  );
}

function HomeDynamicSectionsFallback() {
  return (
    <div className="relative z-20 -mt-14 pb-10 sm:-mt-20 sm:pb-14 lg:-mt-24 lg:pb-16">
      <Container>
        <div className="mx-auto flex min-h-[436px] items-center justify-center sm:min-h-[460px] lg:min-h-[472px]">
          <Skeleton className="h-[416px] w-full max-w-[400px] rounded-[22px] sm:h-[436px]" />
        </div>
      </Container>
    </div>
  );
}

/**
 * Main Public Landing Page (`/[locale]`).
 * Introduces the Dalilak marketplace, integrates live search, showcases active
 * database categories and real published providers, and explains the request workflow.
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
  const hasProviderProfile = Boolean(authContext?.hasProviderProfile);
  const isProviderPublished = Boolean(providerProfile?.isPublished);
  const homeClientNamespaces = isAuthenticated
    ? ["Ai", "Search", "Home", "Authentication", "Notifications"]
    : ["Ai", "Search", "Home"];

  // Start authenticated notifications fetch without awaiting so homepage streaming
  // stays non-blocking; `NotificationBellSlot` awaits it inside `<Suspense>` while
  // public `HomeDynamicSections` remains purely cached via `unstable_cache`.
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
              <HeroSection
                locale={resolvedLocale}
                isAuthenticated={isAuthenticated}
                hasProviderProfile={hasProviderProfile}
                isProviderPublished={isProviderPublished}
              />

              <RefreshableSectionBoundary
                componentName="HomeDynamicSections"
                sectionKey="homeDynamic"
                className="mx-4"
              >
                <React.Suspense fallback={<HomeDynamicSectionsFallback />}>
                  <HomeDynamicSections locale={resolvedLocale} />
                </React.Suspense>
              </RefreshableSectionBoundary>

              <RefreshableSectionBoundary
                componentName="HowItWorks"
                sectionKey="homeHowItWorks"
                className="mx-4"
              >
                <HowItWorks locale={resolvedLocale} />
              </RefreshableSectionBoundary>

              <WhyDalilakSection locale={resolvedLocale} />

              <ProviderBenefitsSection
                locale={resolvedLocale}
                isAuthenticated={isAuthenticated}
                hasProviderProfile={hasProviderProfile}
                isProviderPublished={isProviderPublished}
              />

              <HomeFaqSection locale={resolvedLocale} />

              <CallToAction
                locale={resolvedLocale}
                isAuthenticated={isAuthenticated}
                hasProviderProfile={hasProviderProfile}
                isProviderPublished={isProviderPublished}
              />
            </HomepageScrollExperience>
          </PublicLayout>
          <FloatingAiChatbotLauncher
            locale={resolvedLocale}
            accountScope={user?.id ?? null}
          />
        </SmoothScrollProvider>
      </PlatformOperationsGuard>
    </ScopedIntlProvider>
  );
}
