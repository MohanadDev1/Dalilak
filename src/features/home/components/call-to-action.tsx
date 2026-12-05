import { ArrowRight, Briefcase, Sparkles, UserPlus } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { HoneycombAccentPattern } from "@/components/shared/geometric/hex-surface";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/typography";
import { ROUTES } from "@/lib/constants";
import { resolveProviderEnrollmentTarget } from "@/lib/constants/provider-cta";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";

import { HomeCtaShowcase } from "./home-scroll-choreography";

export interface CallToActionProps {
  locale: Locale;
  isAuthenticated: boolean;
  hasProviderProfile: boolean;
  isProviderPublished?: boolean;
}

/**
 * Compact closing Call-to-Action panel inviting visitors to discover services
 * or join Dalilak as a service provider, accented softly with Dalilak's
 * restrained honeycomb identity.
 */
export async function CallToAction({
  locale,
  isAuthenticated,
  hasProviderProfile,
  isProviderPublished = false,
}: CallToActionProps) {
  const tHome = await getTranslations({ locale, namespace: "Home" });
  const isRtl = locale === "ar";

  const providerCta = resolveProviderEnrollmentTarget({
    isAuthenticated,
    hasProviderProfile,
    isProviderPublished,
  });

  const providerCtaHref = providerCta.href;

  const providerCtaLabel =
    providerCta.variant === "manage_workspace"
      ? tHome("cta.manageProviderCta")
      : providerCta.variant === "continue_setup"
        ? tHome("cta.continueProviderSetupCta")
        : providerCta.variant === "activate_profile"
          ? tHome("cta.becomeProviderCta")
          : tHome("cta.joinPlatformCta");

  return (
    <HomeCtaShowcase
      data-home-chapter="cta"
      isRtl={isRtl}
      aria-labelledby="home-cta-heading"
      className="py-6 sm:py-10 lg:py-12"
    >
      <Container>
        <div
          data-gsap-cta-panel=""
          className="motion-reduce-visible relative mx-auto max-w-5xl overflow-hidden rounded-2xl border border-brand/25 bg-emerald-surface-gradient px-5 py-6 text-foreground shadow-md sm:px-8 sm:py-7 lg:px-10 lg:py-8"
        >
          {/* Subtle static honeycomb background accent */}
          <div
            aria-hidden="true"
            className="dalilak-honeycomb-pattern pointer-events-none absolute inset-0 opacity-[0.055] dark:opacity-[0.09]"
            style={{
              maskImage:
                "radial-gradient(ellipse 85% 80% at 50% 50%, black 20%, transparent 85%)",
              WebkitMaskImage:
                "radial-gradient(ellipse 85% 80% at 50% 50%, black 20%, transparent 85%)",
            }}
          />

          {/* Top Petrol hairline accent */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand/50 to-transparent"
          />

          {/* Compact corner honeycomb accent */}
          <HoneycombAccentPattern
            variant="corner"
            className="pointer-events-none absolute -top-4 end-0 hidden w-36 opacity-50 sm:block rtl:-scale-x-100"
          />

          <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between lg:gap-8">
            <div
              data-gsap-cta-beat=""
              className="motion-reduce-visible max-w-xl space-y-2"
            >
              <Badge
                variant="brand"
                className="gap-1.5 border border-brand/25 bg-brand-subtle/90 text-[11px] text-brand-text"
              >
                <Sparkles className="size-3 text-brand" aria-hidden="true" />
                <span>{tHome("cta.badge")}</span>
              </Badge>

              <Heading
                id="home-cta-heading"
                variant="section"
                as="h2"
                className="text-balance text-lg sm:text-xl lg:text-2xl text-foreground"
              >
                {tHome("cta.title")}
              </Heading>

              <Text className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
                {tHome("cta.description")}
              </Text>
            </div>

            <div
              data-gsap-cta-beat=""
              className="motion-reduce-visible flex flex-wrap items-center gap-2.5 shrink-0"
            >
              <Button
                asChild
                size="default"
                variant="brand"
                className="h-10 gap-2 px-5 text-sm"
              >
                <Link href={ROUTES.services}>
                  <Briefcase className="size-4 shrink-0" aria-hidden="true" />
                  <span>{tHome("cta.discoverServicesCta")}</span>
                  <ArrowRight
                    className="size-4 shrink-0 transition-transform duration-150 group-hover/btn:translate-x-0.5 rtl:rotate-180 rtl:group-hover/btn:-translate-x-0.5 motion-reduce:transform-none"
                    aria-hidden="true"
                  />
                </Link>
              </Button>

              <Button
                asChild
                size="default"
                variant="outline"
                className="h-10 gap-2 bg-card/85 px-5 text-sm"
              >
                <Link href={providerCtaHref}>
                  <UserPlus className="size-4 shrink-0" aria-hidden="true" />
                  <span>{providerCtaLabel}</span>
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </Container>
    </HomeCtaShowcase>
  );
}
