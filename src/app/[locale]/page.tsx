import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { PublicLayout } from "@/components/layouts/public-layout";
import { SmoothScrollProvider } from "@/components/shared/smooth-scroll-provider";
import { getAuthenticatedAccountContext } from "@/features/authentication";
import { getHomeLandingDataAction } from "@/features/home/actions/home-actions";
import { CallToAction } from "@/features/home/components/call-to-action";
import { CategorySection } from "@/features/home/components/category-section";
import { FeaturedProviders } from "@/features/home/components/featured-providers";
import { FloatingShowcaseCarousel } from "@/features/home/components/floating-showcase-carousel";
import { HeroSection } from "@/features/home/components/hero-section";
import { HomepageScrollExperience } from "@/features/home/components/homepage-scroll-experience";
import { HowItWorks } from "@/features/home/components/how-it-works";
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

  const [rawAuthContext, landingData] = await Promise.all([
    getAuthenticatedAccountContext(),
    getHomeLandingDataAction(),
  ]);
  const authContext = rawAuthContext?.isAccountActive ? rawAuthContext : null;

  const user = authContext
    ? {
        id: authContext.userId,
        email: authContext.email,
        fullName: authContext.profile?.full_name,
        avatarUrl: authContext.profile?.avatar_url,
        role: authContext.effectiveRole,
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

  return (
    <SmoothScrollProvider>
      <PublicLayout
        user={user}
        providerProfile={providerProfile}
        locale={resolvedLocale}
      >
        <HomepageScrollExperience isRtl={resolvedLocale === "ar"}>
          <HeroSection
            locale={resolvedLocale}
            isAuthenticated={isAuthenticated}
            hasProviderProfile={hasProviderProfile}
          />

          <FloatingShowcaseCarousel
            items={landingData.showcaseItems}
            locale={resolvedLocale}
          />

          <CategorySection
            categories={landingData.categories}
            locale={resolvedLocale}
          />

          <FeaturedProviders
            providers={landingData.featuredProviders}
            locale={resolvedLocale}
          />

          <HowItWorks locale={resolvedLocale} />

          <CallToAction
            locale={resolvedLocale}
            isAuthenticated={isAuthenticated}
            hasProviderProfile={hasProviderProfile}
          />
        </HomepageScrollExperience>
      </PublicLayout>
    </SmoothScrollProvider>
  );
}
