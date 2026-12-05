import {
  ArrowRight,
  BadgeCheck,
  FolderKanban,
  Layers,
  Store,
  UserPlus,
} from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { HexIconBadge } from "@/components/shared/geometric/hex-surface";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/typography";
import { resolveProviderEnrollmentTarget } from "@/lib/constants/provider-cta";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";

export interface ProviderBenefitsSectionProps {
  locale: Locale;
  isAuthenticated: boolean;
  hasProviderProfile: boolean;
  isProviderPublished?: boolean;
}

/**
 * Complementary Homepage Section: "Benefits for Service Providers"
 * Presents factual provider workspace capabilities with a unified,
 * account-aware enrollment CTA.
 */
export async function ProviderBenefitsSection({
  locale,
  isAuthenticated,
  hasProviderProfile,
  isProviderPublished = false,
}: ProviderBenefitsSectionProps) {
  const tHome = await getTranslations({ locale, namespace: "Home" });

  const providerCta = resolveProviderEnrollmentTarget({
    isAuthenticated,
    hasProviderProfile,
    isProviderPublished,
  });

  const providerCtaLabel =
    providerCta.variant === "manage_workspace"
      ? tHome("providerBenefits.ctaManage")
      : providerCta.variant === "continue_setup"
        ? tHome("providerBenefits.ctaContinue")
        : tHome("providerBenefits.ctaJoin");

  const benefits = [
    {
      id: "public-storefront",
      icon: Store,
      title: tHome("providerBenefits.items.storefront.title"),
      description: tHome("providerBenefits.items.storefront.description"),
    },
    {
      id: "order-workflow",
      icon: FolderKanban,
      title: tHome("providerBenefits.items.orders.title"),
      description: tHome("providerBenefits.items.orders.description"),
    },
    {
      id: "unified-account",
      icon: Layers,
      title: tHome("providerBenefits.items.account.title"),
      description: tHome("providerBenefits.items.account.description"),
    },
    {
      id: "verification-trust",
      icon: BadgeCheck,
      title: tHome("providerBenefits.items.verification.title"),
      description: tHome("providerBenefits.items.verification.description"),
    },
  ] as const;

  return (
    <section
      id="for-providers"
      data-home-chapter="provider-benefits"
      aria-labelledby="provider-benefits-heading"
      className="relative border-t border-border/60 bg-surface/45 py-10 sm:py-14 lg:py-16"
    >
      <Container className="space-y-7 sm:space-y-9">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl space-y-2.5">
            <Badge
              variant="brand"
              className="border border-brand/25 bg-brand-subtle text-brand-text"
            >
              {tHome("providerBenefits.badge")}
            </Badge>
            <Heading
              id="provider-benefits-heading"
              variant="section"
              as="h2"
              className="text-balance text-xl font-bold text-foreground sm:text-2xl lg:text-3xl"
            >
              {tHome("providerBenefits.title")}
            </Heading>
            <Text className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
              {tHome("providerBenefits.subtitle")}
            </Text>
          </div>

          <div className="shrink-0">
            <Button
              asChild
              size="default"
              variant="brand"
              className="gap-2 px-5"
            >
              <Link href={providerCta.href}>
                <UserPlus className="size-4 shrink-0" aria-hidden="true" />
                <span>{providerCtaLabel}</span>
                <ArrowRight
                  className="size-4 shrink-0 rtl:rotate-180"
                  aria-hidden="true"
                />
              </Link>
            </Button>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {benefits.map((benefit) => {
            const Icon = benefit.icon;
            return (
              <article
                key={benefit.id}
                className="flex flex-col gap-3 rounded-2xl border border-border/80 bg-card/90 p-5 shadow-2xs transition-colors hover:border-brand/35"
              >
                <HexIconBadge size="md" variant="subtle">
                  <Icon className="size-4 text-brand-text" aria-hidden="true" />
                </HexIconBadge>
                <h3 className="text-sm font-bold leading-snug text-foreground sm:text-base">
                  {benefit.title}
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground sm:text-[13px]">
                  {benefit.description}
                </p>
              </article>
            );
          })}
        </div>
      </Container>
    </section>
  );
}
