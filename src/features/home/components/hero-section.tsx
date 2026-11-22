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
 * Premium 3D Homepage Hero Section (T-035 / T-044).
 *
 * Server Component architecture ensures the Arabic/English headline, supporting
 * copy, primary & provider CTAs, and platform trust pillars render immediately
 * in SSR HTML without waiting for WebGL or client JavaScript.
 *
 * Marketplace search lives cleanly in the expanding navbar control (`HeaderSearch`),
 * keeping the hero visual hierarchy calm, focused, and balanced beside the
 * lazy-loaded 3D "Masarak Skill & Pathway Nexus" stage (`HeroVisualStage`).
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
      className="relative overflow-hidden border-b border-border/75 bg-transparent"
    >
      {/* Deep space-emerald atmospheric backdrop (strictly using Masarak theme tokens) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 72% 62% at 50% -8%, color-mix(in srgb, var(--scene-ambient-light) 30%, transparent), transparent 68%), radial-gradient(ellipse 46% 58% at 50% 100%, color-mix(in srgb, var(--scene-bg) 75%, transparent), transparent 75%)",
        }}
      />

      {/* Focused atmospheric turquoise glow positioned toward the 3D visual zone (never distracting behind text) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 end-[-8%] h-[420px] w-[420px] rounded-full opacity-55 blur-3xl dark:opacity-75 lg:h-[540px] lg:w-[540px]"
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--scene-accent-light) 26%, transparent) 0%, color-mix(in srgb, var(--scene-ambient-light) 20%, transparent) 46%, transparent 74%)",
        }}
      />

      {/* Subtle emerald architectural coordinate veil for spatial depth */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.045] dark:opacity-[0.07]"
        style={{
          backgroundImage:
            "linear-gradient(to right, var(--scene-accent-light) 1px, transparent 1px), linear-gradient(to bottom, var(--scene-accent-light) 1px, transparent 1px)",
          backgroundSize: "56px 56px",
          maskImage:
            "radial-gradient(ellipse 80% 70% at 50% 40%, black 25%, transparent 82%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 80% 70% at 50% 40%, black 25%, transparent 82%)",
        }}
      />

      {/* Soft bottom feather blending seamlessly into the next homepage section */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-background/45 to-transparent"
      />

      <Container className="relative z-10 py-14 sm:py-20 lg:py-24 xl:py-28">
        <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-12 xl:gap-14">
          {/* Content & Actions Column — renders immediately in SSR HTML with calm high-contrast readability */}
          <FadeIn
            direction="up"
            distance={10}
            className="flex flex-col items-center space-y-7 text-center lg:col-span-7 lg:items-start lg:text-start"
          >
            {/* Brand Identity Pill */}
            <div className="inline-flex items-center gap-2 rounded-full border border-brand/30 bg-brand-subtle/85 px-3.5 py-1.5 text-xs font-semibold text-brand-text backdrop-blur-xs">
              <span
                aria-hidden="true"
                className="size-2 shrink-0 rounded-full bg-brand shadow-[var(--glow-turquoise-sm)]"
              />
              <span>{tHome("hero.badge")}</span>
            </div>

            {/* Strong Headline & Concise Supporting Sentence */}
            <div className="space-y-4">
              <Heading
                variant="display"
                as="h1"
                className="max-w-2xl text-balance text-3xl font-bold leading-[1.3] text-foreground sm:text-4xl lg:text-[2.75rem] lg:leading-[1.24] xl:text-[3.15rem]"
              >
                {tHome("hero.title")}
              </Heading>

              <Text
                variant="lead"
                className="mx-auto max-w-xl text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg lg:mx-0"
              >
                {tHome("hero.subtitle")}
              </Text>
            </div>

            {/* Primary Service Discovery CTA & Secondary Provider CTA */}
            <div className="flex flex-wrap items-center justify-center gap-3.5 pt-1 lg:justify-start">
              <Button
                asChild
                size="lg"
                variant="brand"
                className="gap-2 px-6"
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
                className="gap-2 px-6"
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
            <div className="w-full max-w-xl border-t border-border/65 pt-6">
              <div className="flex flex-wrap items-center justify-center gap-2.5 text-xs text-muted-foreground lg:justify-start">
                {trustPillars.map((pillar) => {
                  const Icon = pillar.icon;
                  return (
                    <div
                      key={pillar.id}
                      className="inline-flex items-center gap-2 rounded-xl border border-border/75 bg-card/60 px-3 py-2 text-foreground/90 shadow-2xs backdrop-blur-xs"
                    >
                      <Icon
                        className="size-4 shrink-0 text-brand"
                        aria-hidden="true"
                      />
                      <span>{pillar.label}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </FadeIn>

          {/* Dedicated 3D Visual Stage — isolated from text, lazy-loaded client-side */}
          <div className="relative flex items-center justify-center lg:col-span-5">
            <HeroVisualStage isRtl={isRtl} />
          </div>
        </div>
      </Container>
    </section>
  );
}
