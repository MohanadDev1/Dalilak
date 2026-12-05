import {
  ClipboardCheck,
  MessageSquareLock,
  ReceiptText,
  ShieldCheck,
} from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { HexIconBadge } from "@/components/shared/geometric/hex-surface";
import { Badge } from "@/components/ui/badge";
import { Heading, Text } from "@/components/ui/typography";
import type { Locale } from "@/types";

export interface WhyDalilakSectionProps {
  locale: Locale;
}

/**
 * Complementary Homepage Section: "Why Choose Dalilak?"
 * Highlights truthful, verifiable platform capabilities without invented
 * statistics, testimonials, or execution guarantees.
 */
export async function WhyDalilakSection({ locale }: WhyDalilakSectionProps) {
  const tHome = await getTranslations({ locale, namespace: "Home" });

  const pillars = [
    {
      id: "verified-readiness",
      icon: ShieldCheck,
      title: tHome("whyDalilak.items.verified.title"),
      description: tHome("whyDalilak.items.verified.description"),
    },
    {
      id: "structured-stages",
      icon: ClipboardCheck,
      title: tHome("whyDalilak.items.stages.title"),
      description: tHome("whyDalilak.items.stages.description"),
    },
    {
      id: "local-transfers",
      icon: ReceiptText,
      title: tHome("whyDalilak.items.payments.title"),
      description: tHome("whyDalilak.items.payments.description"),
    },
    {
      id: "order-chat-disputes",
      icon: MessageSquareLock,
      title: tHome("whyDalilak.items.protection.title"),
      description: tHome("whyDalilak.items.protection.description"),
    },
  ] as const;

  return (
    <section
      id="why-dalilak"
      data-home-chapter="why-dalilak"
      aria-labelledby="why-dalilak-heading"
      className="relative border-t border-border/60 py-10 sm:py-14 lg:py-16"
    >
      <Container className="space-y-7 sm:space-y-9">
        <div className="mx-auto max-w-2xl space-y-2.5 text-center">
          <Badge
            variant="brand"
            className="border border-brand/25 bg-brand-subtle text-brand-text"
          >
            {tHome("whyDalilak.badge")}
          </Badge>
          <Heading
            id="why-dalilak-heading"
            variant="section"
            as="h2"
            className="text-balance text-xl font-bold text-foreground sm:text-2xl lg:text-3xl"
          >
            {tHome("whyDalilak.title")}
          </Heading>
          <Text className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {tHome("whyDalilak.subtitle")}
          </Text>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {pillars.map((pillar) => {
            const Icon = pillar.icon;
            return (
              <article
                key={pillar.id}
                className="flex flex-col gap-3 rounded-2xl border border-border/80 bg-card/85 p-5 shadow-2xs transition-colors hover:border-brand/35"
              >
                <HexIconBadge size="md" variant="subtle">
                  <Icon className="size-4 text-brand-text" aria-hidden="true" />
                </HexIconBadge>
                <h3 className="text-sm font-bold leading-snug text-foreground sm:text-base">
                  {pillar.title}
                </h3>
                <p className="text-xs leading-relaxed text-muted-foreground sm:text-[13px]">
                  {pillar.description}
                </p>
              </article>
            );
          })}
        </div>
      </Container>
    </section>
  );
}
