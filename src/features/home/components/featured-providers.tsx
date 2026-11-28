import { ArrowRight, Briefcase, ShieldCheck, UserPlus, Users } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import {
  Badge,
  Button,
  Card,
  CardContent,
  Heading,
  Text,
} from "@/components/ui";
import { ProviderCard } from "@/features/providers/components/provider-card";
import type { PublicProviderProfileViewModel } from "@/features/providers/types";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";

import { HomeSectionStage } from "./home-scroll-choreography";

export interface FeaturedProvidersProps {
  providers: readonly PublicProviderProfileViewModel[];
  locale: Locale;
}

/**
 * Landing page section highlighting genuine published service providers.
 * Renders an honest empty state when no published providers exist yet,
 * strictly avoiding placeholder or fabricated provider profiles.
 *
 * Scroll choreography: GSAP ScrollTrigger (`HomeSectionStage`) owns section
 * reveals, surface lighting parallax, and staggered card entrances; Motion
 * (`HoverLift` inside `ProviderCard`) owns card hover/press transitions.
 */
export async function FeaturedProviders({
  providers,
  locale,
}: FeaturedProvidersProps) {
  const tHome = await getTranslations({ locale, namespace: "Home" });
  const isRtl = locale === "ar";

  return (
    <HomeSectionStage
      data-home-chapter="providers"
      isRtl={isRtl}
      parallaxDirection="down"
      aria-labelledby="home-providers-heading"
      className="border-t border-border/65 bg-gradient-to-b from-surface/30 via-background/72 to-surface/22 py-10 sm:py-20 lg:py-24"
    >
      {/* Subtle luminous emerald hairline transition */}
      <div
        aria-hidden="true"
        data-gsap-divider=""
        className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-px max-w-5xl bg-gradient-to-r from-transparent via-brand/35 to-transparent motion-reduce-visible"
      />

      {/* Ambient emerald-turquoise spotlight gliding along the opposite edge */}
      <div
        aria-hidden="true"
        data-gsap-parallax=""
        className="pointer-events-none absolute top-1/4 end-[-8%] h-96 w-96 rounded-full opacity-45 blur-3xl dark:opacity-65"
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--scene-accent-light) 22%, transparent) 0%, color-mix(in srgb, var(--scene-ambient-light) 16%, transparent) 48%, transparent 74%)",
        }}
      />

      <Container className="relative z-10 space-y-6 sm:space-y-9">
        <div
          data-gsap-header=""
          className="motion-reduce-visible flex flex-col gap-3 sm:gap-4 sm:flex-row sm:items-end sm:justify-between"
        >
          <div className="space-y-1.5 sm:space-y-2.5">
            <Badge
              variant="secondary"
              className="gap-1.5 border border-brand/20 bg-brand-subtle/75 text-[11px] sm:text-xs text-brand-text"
            >
              <ShieldCheck className="size-3 sm:size-3.5 text-brand" aria-hidden="true" />
              <span>{tHome("providers.badge")}</span>
            </Badge>
            <Heading
              id="home-providers-heading"
              variant="section"
              as="h2"
              className="text-xl sm:text-3xl"
            >
              {tHome("providers.title")}
            </Heading>
            <Text variant="muted" className="max-w-2xl text-xs sm:text-sm lg:text-base">
              {tHome("providers.subtitle")}
            </Text>
          </div>

          <Button
            asChild
            variant="outline"
            size="sm"
            className="self-start sm:self-auto h-8 sm:h-9 text-xs sm:text-sm gap-1.5"
          >
            <Link href={ROUTES.providers}>
              <span>{tHome("providers.viewAll")}</span>
              <ArrowRight
                className="size-3.5 transition-transform duration-150 group-hover/btn:translate-x-0.5 rtl:rotate-180 rtl:group-hover/btn:-translate-x-0.5 motion-reduce:transform-none"
                aria-hidden="true"
              />
            </Link>
          </Button>
        </div>

        {providers.length === 0 ? (
          <div data-gsap-card="" className="motion-reduce-visible">
            <Card className="border-dashed bg-card/65 backdrop-blur-xs">
              <CardContent className="flex flex-col items-center justify-center p-6 sm:p-10 text-center space-y-3 sm:space-y-4">
                <div className="flex size-10 sm:size-12 items-center justify-center rounded-full bg-brand-subtle text-brand ring-1 ring-brand/25">
                  <Users className="size-5 sm:size-6" aria-hidden="true" />
                </div>
                <div className="space-y-1 sm:space-y-1.5">
                  <Heading variant="subsection" as="h3" className="text-sm sm:text-base">
                    {tHome("providers.emptyTitle")}
                  </Heading>
                  <Text variant="muted" className="mx-auto max-w-md text-xs sm:text-sm">
                    {tHome("providers.emptyDescription")}
                  </Text>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5 sm:gap-3 pt-1">
                  <Button asChild size="sm" variant="brand" className="h-9 text-xs sm:text-sm gap-1.5">
                    <Link href={ROUTES.provider.root}>
                      <UserPlus className="size-3.5 sm:size-4" aria-hidden="true" />
                      <span>{tHome("providers.becomeProviderCta")}</span>
                    </Link>
                  </Button>
                  <Button asChild size="sm" variant="outline" className="h-9 text-xs sm:text-sm gap-1.5">
                    <Link href={ROUTES.services}>
                      <Briefcase className="size-3.5 sm:size-4" aria-hidden="true" />
                      <span>{tHome("providers.browseServicesCta")}</span>
                    </Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        ) : (
          <div className="grid gap-3.5 sm:gap-5 lg:gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {providers.map((provider) => (
              <div
                key={provider.id}
                data-gsap-card=""
                className="motion-reduce-visible h-full"
              >
                <ProviderCard provider={provider} locale={locale} />
              </div>
            ))}
          </div>
        )}
      </Container>
    </HomeSectionStage>
  );
}
