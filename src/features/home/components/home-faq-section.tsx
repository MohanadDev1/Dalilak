import { ArrowRight, HelpCircle } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { FaqAccordion } from "@/components/shared/faq-accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/typography";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";

export interface HomeFaqSectionProps {
  locale: Locale;
}

/**
 * Complementary Homepage Section: Frequently Asked Questions
 * Answers core visitor, customer, and provider questions with a direct link
 * to the full `/faq` page.
 */
export async function HomeFaqSection({ locale }: HomeFaqSectionProps) {
  const tHome = await getTranslations({ locale, namespace: "Home" });

  const items = [
    {
      id: "home-faq-1",
      question: tHome("faq.items.q1"),
      answer: tHome("faq.items.a1"),
    },
    {
      id: "home-faq-2",
      question: tHome("faq.items.q2"),
      answer: tHome("faq.items.a2"),
    },
    {
      id: "home-faq-3",
      question: tHome("faq.items.q3"),
      answer: tHome("faq.items.a3"),
    },
    {
      id: "home-faq-4",
      question: tHome("faq.items.q4"),
      answer: tHome("faq.items.a4"),
    },
    {
      id: "home-faq-5",
      question: tHome("faq.items.q5"),
      answer: tHome("faq.items.a5"),
    },
    {
      id: "home-faq-6",
      question: tHome("faq.items.q6"),
      answer: tHome("faq.items.a6"),
    },
  ] as const;

  return (
    <section
      id="faq"
      data-home-chapter="faq"
      aria-labelledby="home-faq-heading"
      className="relative border-t border-border/60 py-10 sm:py-14 lg:py-16"
    >
      <Container className="max-w-4xl space-y-6 sm:space-y-8">
        <div className="mx-auto max-w-2xl space-y-2.5 text-center">
          <Badge
            variant="brand"
            className="gap-1.5 border border-brand/25 bg-brand-subtle text-brand-text"
          >
            <HelpCircle className="size-3" aria-hidden="true" />
            <span>{tHome("faq.badge")}</span>
          </Badge>
          <Heading
            id="home-faq-heading"
            variant="section"
            as="h2"
            className="text-balance text-xl font-bold text-foreground sm:text-2xl lg:text-3xl"
          >
            {tHome("faq.title")}
          </Heading>
          <Text className="text-xs leading-relaxed text-muted-foreground sm:text-sm">
            {tHome("faq.subtitle")}
          </Text>
        </div>

        <FaqAccordion items={items} defaultOpenId={items[0].id} />

        <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
          <Button asChild variant="outline" size="default" className="gap-2">
            <Link href={ROUTES.faq}>
              <span>{tHome("faq.viewAllCta")}</span>
              <ArrowRight
                className="size-4 shrink-0 rtl:rotate-180"
                aria-hidden="true"
              />
            </Link>
          </Button>
          <Button asChild variant="ghost" size="default">
            <Link href={ROUTES.contact}>{tHome("faq.contactCta")}</Link>
          </Button>
        </div>
      </Container>
    </section>
  );
}
