import type * as React from "react";
import {
  ArrowRight,
  Briefcase,
  ClipboardCheck,
  MapPin,
  ShieldCheck,
  UserPlus,
} from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { BrandLogo } from "@/components/shared/brand-logo";
import { HexIconBadge } from "@/components/shared/geometric/hex-surface";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/typography";
import { ROUTES } from "@/lib/constants";
import { resolveProviderEnrollmentTarget } from "@/lib/constants/provider-cta";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";

import { HeroVisualBackdrop } from "./hero-visual-backdrop";

export interface HeroSectionProps {
  locale: Locale;
  isAuthenticated: boolean;
  hasProviderProfile: boolean;
  isProviderPublished?: boolean;
}

/**
 * Centered Homepage Hero Section with Dalilak's Geometric Design Language (T-067).
 *
 * - Mobile-first space efficiency: compact vertical rhythm paired with our
 *   reusable `TwoHexShortcuts` primary action cluster (`Discover Services` &
 *   `Offer Services`) and compact horizontal trust strip.
 * - Desktop: crisp editorial actions anchored over the connected honeycomb
 *   architectural backdrop (`HeroVisualBackdrop`) with hexagonal trust markers.
 */
export async function HeroSection({
  locale,
  isAuthenticated,
  hasProviderProfile,
  isProviderPublished = false,
}: HeroSectionProps) {
  const tHome = await getTranslations({ locale, namespace: "Home" });

  const providerCta = resolveProviderEnrollmentTarget({
    isAuthenticated,
    hasProviderProfile,
    isProviderPublished,
  });

  const providerCtaLabel =
    providerCta.variant === "manage_workspace"
      ? tHome("hero.manageProviderCta")
      : providerCta.variant === "continue_setup"
        ? tHome("hero.continueProviderSetupCta")
        : tHome("hero.becomeProviderCta");

  const trustPillars = [
    {
      id: "verified",
      icon: ShieldCheck,
      label: tHome("hero.pillars.verified"),
    },
    {
      id: "delivery",
      icon: MapPin,
      label: tHome("hero.pillars.delivery"),
    },
    {
      id: "tracking",
      icon: ClipboardCheck,
      label: tHome("hero.pillars.tracking"),
    },
  ];

  return (
    <section
      data-home-chapter="hero"
      aria-label={tHome("hero.badge")}
      className="relative overflow-hidden border-b border-border/65 bg-transparent"
    >
      {/* Restrained Petrol Blue atmospheric crown */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 74% 58% at 50% -6%, color-mix(in srgb, var(--scene-accent-light) 20%, transparent), transparent 68%), radial-gradient(ellipse 56% 52% at 50% 48%, color-mix(in srgb, var(--scene-ambient-light) 16%, transparent), transparent 72%)",
        }}
      />

      {/* Subtle static honeycomb background mesh replacing generic rectangular grids */}
      <div
        aria-hidden="true"
        className="dalilak-honeycomb-pattern pointer-events-none absolute inset-0 opacity-[0.06] dark:opacity-[0.095]"
        style={{
          maskImage:
            "radial-gradient(ellipse 80% 72% at 50% 42%, black 18%, transparent 82%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 80% 72% at 50% 42%, black 18%, transparent 82%)",
        }}
      />

      {/* Light Mode readability veil behind centered hero copy */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1] dark:opacity-0"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 48% 40% at 50% 42%, color-mix(in srgb, var(--background) 84%, transparent) 0%, color-mix(in srgb, var(--background) 48%, transparent) 52%, transparent 80%)",
        }}
      />

      {/* Bottom feather blending into the showcase section */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-background/80 via-background/30 to-transparent"
      />

      {/* Connected Honeycomb Architectural Backdrop (pure SSR SVG, zero JS) */}
      <div className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center">
        <HeroVisualBackdrop />
      </div>

      <Container className="relative z-10 pt-8 pb-16 sm:pt-16 sm:pb-28 lg:pt-20 lg:pb-32">
        <div data-gsap-hero-content="" className="mx-auto max-w-4xl">
          <div className="flex flex-col items-center space-y-4 text-center sm:space-y-6">
            {/* Brand Identity Pill */}
            <div className="inline-flex items-center gap-2 rounded-full border border-brand/30 bg-card/90 px-3.5 py-1 text-[11px] font-semibold text-brand-text shadow-2xs sm:px-4 sm:py-1.5 sm:text-xs dark:bg-card/85">
              <BrandLogo variant="mark" size="xs" decorative />
              <span>{tHome("hero.badge")}</span>
            </div>

            {/* Prominent Centered Headline & Supporting Copy */}
            <div className="space-y-2.5 sm:space-y-4">
              <Heading
                variant="display"
                as="h1"
                className="mx-auto max-w-3xl text-balance text-[1.65rem] font-bold leading-[1.3] text-foreground sm:text-5xl sm:leading-[1.22] lg:text-[3.25rem] lg:leading-[1.18]"
              >
                {tHome("hero.title")}
              </Heading>

              <Text
                variant="lead"
                className="mx-auto max-w-2xl text-pretty text-sm leading-relaxed text-muted-foreground sm:text-lg"
              >
                {tHome("hero.subtitle")}
              </Text>
            </div>

            {/* Primary Service Discovery CTA & Secondary Provider CTA */}
            <div className="flex flex-wrap items-center justify-center gap-3 sm:gap-3.5 pt-1">
              <Button
                asChild
                size="lg"
                variant="brand"
                className="gap-2 px-6 sm:px-7"
              >
                <Link href={ROUTES.services}>
                  <Briefcase className="size-4 shrink-0" aria-hidden="true" />
                  <span>{tHome("hero.discoverServicesCta")}</span>
                  <ArrowRight
                    className="size-4 shrink-0 transition-transform duration-150 group-hover/btn:translate-x-1 rtl:rotate-180 rtl:group-hover/btn:-translate-x-1 motion-reduce:transform-none"
                    aria-hidden="true"
                  />
                </Link>
              </Button>

              <Button
                asChild
                size="lg"
                variant="outline"
                className="gap-2 bg-card/85 px-6 sm:px-7"
              >
                <Link href={providerCta.href}>
                  <UserPlus className="size-4 shrink-0" aria-hidden="true" />
                  <span>{providerCtaLabel}</span>
                </Link>
              </Button>
            </div>

            {/* Grounded Platform Trust Pillars with Compact Hexagonal Markers */}
            <div className="w-full pt-1 sm:pt-2">
              <div className="dalilak-no-scrollbar flex items-center justify-start gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:justify-center sm:overflow-visible sm:pb-0 text-[11px] sm:text-xs text-muted-foreground">
                {trustPillars.map((pillar) => {
                  const Icon = pillar.icon;
                  return (
                    <div
                      key={pillar.id}
                      className="inline-flex shrink-0 items-center gap-2 rounded-full border border-border/80 bg-card/90 pe-3 ps-1.5 py-1 text-foreground/90 shadow-2xs dark:bg-card/85"
                    >
                      <HexIconBadge size="xs" variant="subtle">
                        <Icon className="size-3" aria-hidden="true" />
                      </HexIconBadge>
                      <span className="whitespace-nowrap">{pillar.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </Container>
    </section>
  );
}
