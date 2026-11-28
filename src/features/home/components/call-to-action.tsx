import { ArrowRight, Briefcase, Sparkles, UserPlus } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { Badge, Button, Heading, Text } from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";

import { HomeCtaShowcase } from "./home-scroll-choreography";

export interface CallToActionProps {
  locale: Locale;
  isAuthenticated: boolean;
  hasProviderProfile: boolean;
}

/**
 * Closing Call-to-Action section inviting visitors to discover services
 * or join Dalilak as a professional service provider.
 *
 * Bookends the homepage's dark-emerald & glowing turquoise visual arc with
 * GSAP ScrollTrigger architectural panel reveal and counter-drifting parallax lighting.
 */
export async function CallToAction({
  locale,
  isAuthenticated,
  hasProviderProfile,
}: CallToActionProps) {
  const tHome = await getTranslations({ locale, namespace: "Home" });
  const isRtl = locale === "ar";

  const providerCtaHref = isAuthenticated
    ? ROUTES.provider.root
    : ROUTES.auth.register;

  const providerCtaLabel = hasProviderProfile
    ? tHome("cta.manageProviderCta")
    : isAuthenticated
      ? tHome("cta.becomeProviderCta")
      : tHome("cta.joinPlatformCta");

  return (
    <HomeCtaShowcase
      data-home-chapter="cta"
      isRtl={isRtl}
      aria-labelledby="home-cta-heading"
      className="py-10 sm:py-22 lg:py-24"
    >
      <Container>
        <div
          data-gsap-cta-panel=""
          className="motion-reduce-visible relative overflow-hidden rounded-2xl border border-brand/25 bg-emerald-surface-gradient p-5 text-foreground shadow-xl sm:p-12 lg:p-14"
        >
          {/* Subtle emerald coordinate grid veil echoing the Hero visual identity */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 opacity-[0.045] dark:opacity-[0.075]"
            style={{
              backgroundImage:
                "linear-gradient(to right, var(--scene-accent-light) 1px, transparent 1px), linear-gradient(to bottom, var(--scene-accent-light) 1px, transparent 1px)",
              backgroundSize: "48px 48px",
              maskImage:
                "radial-gradient(ellipse 85% 80% at 50% 50%, black 20%, transparent 85%)",
              WebkitMaskImage:
                "radial-gradient(ellipse 85% 80% at 50% 50%, black 20%, transparent 85%)",
            }}
          />

          {/* Top luminous turquoise hairline accent */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand/55 to-transparent"
          />

          {/* Counter-drifting desktop parallax ambient glows */}
          <div
            aria-hidden="true"
            data-gsap-parallax-a=""
            className="pointer-events-none absolute -end-16 -top-20 h-72 w-72 rounded-full opacity-75 blur-3xl"
            style={{
              backgroundImage:
                "radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--scene-accent-light) 28%, transparent) 0%, transparent 72%)",
            }}
          />
          <div
            aria-hidden="true"
            data-gsap-parallax-b=""
            className="pointer-events-none absolute -bottom-24 -start-16 h-64 w-64 rounded-full opacity-60 blur-3xl"
            style={{
              backgroundImage:
                "radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--scene-ambient-light) 32%, transparent) 0%, transparent 72%)",
            }}
          />

          <div className="relative z-10 flex flex-col gap-8 lg:flex-row lg:items-center lg:justify-between">
            <div
              data-gsap-cta-beat=""
              className="motion-reduce-visible max-w-2xl space-y-3.5"
            >
              <Badge
                variant="brand"
                className="gap-1.5 border border-brand/30 bg-brand-subtle/90 text-xs text-brand-text"
              >
                <Sparkles className="size-3.5 text-brand" aria-hidden="true" />
                <span>{tHome("cta.badge")}</span>
              </Badge>

              <Heading
                id="home-cta-heading"
                variant="page"
                as="h2"
                className="text-balance text-foreground"
              >
                {tHome("cta.title")}
              </Heading>

              <Text className="text-sm leading-relaxed text-muted-foreground sm:text-base">
                {tHome("cta.description")}
              </Text>
            </div>

            <div
              data-gsap-cta-beat=""
              className="motion-reduce-visible flex flex-wrap items-center gap-3 shrink-0"
            >
              <Button
                asChild
                size="lg"
                variant="brand"
                className="gap-2 px-6"
              >
                <Link href={ROUTES.services}>
                  <Briefcase className="size-4 shrink-0" aria-hidden="true" />
                  <span>{tHome("cta.discoverServicesCta")}</span>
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
