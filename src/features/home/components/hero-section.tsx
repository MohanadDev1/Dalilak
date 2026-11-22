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
import { FadeIn } from "@/components/shared/motion-primitives";
import { Button, Heading, Text } from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";

import { HeroVisualStage } from "./hero-visual-stage";

export interface HeroSectionProps {
  locale: Locale;
  isAuthenticated: boolean;
  hasProviderProfile: boolean;
}

/**
 * Centered Cinematic Homepage Hero Section.
 *
 * Architectural Composition:
 * - Large centered hero typography, actions, and trust pillars float cleanly
 *   over the persistent full-viewport animated 3D Masarak Connection Constellation
 *   without obscuring text readability.
 * - Leaves a deliberate lower stage bay so `<FloatingShowcaseCarousel>` enters
 *   partially integrated with the hero composition, then settles smoothly into
 *   normal layout on scroll via GSAP ScrollTrigger (`[data-gsap-hero-content]`).
 * - Renders headline, supporting copy, and primary CTAs immediately in SSR HTML.
 */
export async function HeroSection({
  locale,
  hasProviderProfile,
}: HeroSectionProps) {
  const tHome = await getTranslations({ locale, namespace: "Home" });
  const isRtl = locale === "ar";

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
      {/* Centered atmospheric Petrol Blue & Silver aura behind the 3D Nexus */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 74% 58% at 50% -6%, color-mix(in srgb, var(--scene-accent-light) 22%, transparent), transparent 68%), radial-gradient(ellipse 56% 52% at 50% 48%, color-mix(in srgb, var(--scene-ambient-light) 20%, transparent), transparent 72%)",
        }}
      />

      {/* Focused atmospheric crown glow centering the 3D visual composition */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 start-1/2 h-[440px] w-[440px] -translate-x-1/2 -translate-y-1/2 rounded-full opacity-55 blur-3xl rtl:translate-x-1/2 dark:opacity-75 lg:h-[620px] lg:w-[620px]"
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--scene-accent-light) 24%, transparent) 0%, color-mix(in srgb, var(--scene-ambient-light) 18%, transparent) 46%, transparent 74%)",
        }}
      />

      {/* Subtle architectural coordinate veil for spatial depth */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.04] dark:opacity-[0.065]"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--scene-accent-light) 1px, transparent 1px), linear-gradient(to bottom, var(--scene-accent-light) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
          maskImage:
            "radial-gradient(ellipse 78% 72% at 50% 42%, black 22%, transparent 82%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 78% 72% at 50% 42%, black 22%, transparent 82%)",
        }}
      />

      {/* Soft Light Mode readability veil behind centered hero copy while keeping outer 3D orbits luminous */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[1] dark:opacity-0"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 46% 38% at 50% 42%, color-mix(in srgb, var(--background) 84%, transparent) 0%, color-mix(in srgb, var(--background) 48%, transparent) 52%, transparent 80%)",
        }}
      />

      {/* Soft bottom feather blending cleanly behind the overlapping floating cards */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-32 bg-gradient-to-t from-background/80 via-background/30 to-transparent"
      />

      {/* Centered 3D Visual Stage backdrop (renders static fallback only when WebGL is loading/unavailable) */}
      <div className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center">
        <HeroVisualStage isRtl={isRtl} />
      </div>

      <Container className="relative z-10 pt-14 pb-24 sm:pt-20 sm:pb-32 lg:pt-24 lg:pb-36">
        {/* Outer GSAP scroll target: gently drifts & softens as the user scrolls past the Hero */}
        <div
          data-gsap-hero-content=""
          className="mx-auto max-w-4xl"
        >
          <FadeIn
            direction="up"
            distance={10}
            className="flex flex-col items-center space-y-6 text-center sm:space-y-7"
          >
            {/* Brand Identity Glass Pill */}
            <div className="inline-flex items-center gap-2 rounded-full border border-brand/30 bg-card/75 px-4 py-1.5 text-xs font-semibold text-brand-text shadow-sm backdrop-blur-md dark:bg-card/65">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-brand shadow-[var(--glow-turquoise-sm)]"
              />
              <span>{tHome("hero.badge")}</span>
            </div>

            {/* Prominent Centered Headline & Supporting Copy */}
            <div className="space-y-4">
              <Heading
                variant="display"
                as="h1"
                className="mx-auto max-w-3xl text-balance text-3xl font-bold leading-[1.28] text-foreground sm:text-5xl sm:leading-[1.22] lg:text-[3.35rem] lg:leading-[1.18]"
              >
                {tHome("hero.title")}
              </Heading>

              <Text
                variant="lead"
                className="mx-auto max-w-2xl text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg"
              >
                {tHome("hero.subtitle")}
              </Text>
            </div>

            {/* Primary Service Discovery CTA & Secondary Provider CTA */}
            <div className="flex flex-wrap items-center justify-center gap-3.5 pt-1">
              <Button
                asChild
                size="lg"
                variant="brand"
                className="gap-2 px-7"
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
                className="gap-2 bg-card/70 px-7 backdrop-blur-md"
              >
                <Link href={ROUTES.provider.root}>
                  <UserPlus className="size-4 shrink-0" aria-hidden="true" />
                  <span>
                    {hasProviderProfile
                      ? tHome("hero.manageProviderCta")
                      : tHome("hero.becomeProviderCta")}
                  </span>
                </Link>
              </Button>
            </div>

            {/* Grounded Platform Trust Pillars */}
            <div className="pt-2">
              <div className="flex flex-wrap items-center justify-center gap-2.5 text-xs text-muted-foreground">
                {trustPillars.map((pillar) => {
                  const Icon = pillar.icon;
                  return (
                    <div
                      key={pillar.id}
                      className="inline-flex items-center gap-2 rounded-full border border-border/80 bg-card/72 px-3.5 py-1.5 text-foreground/90 shadow-2xs backdrop-blur-md dark:bg-card/60"
                    >
                      <Icon
                        className="size-3.5 shrink-0 text-brand"
                        aria-hidden="true"
                      />
                      <span>{pillar.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </FadeIn>
        </div>
      </Container>
    </section>
  );
}
