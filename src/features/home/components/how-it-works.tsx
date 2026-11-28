import {
  CheckCircle2,
  Compass,
  FileSearch,
  Search,
  Send,
} from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { HoverLift } from "@/components/shared/motion-primitives";
import {
  Badge,
  Card,
  CardContent,
  Heading,
  Text,
} from "@/components/ui";
import type { Locale } from "@/types";

import { HomeWorkflowStory } from "./home-scroll-choreography";

export interface HowItWorksProps {
  locale: Locale;
}

const FLOW_STEPS = [
  {
    number: "01",
    key: "discover",
    icon: Search,
  },
  {
    number: "02",
    key: "review",
    icon: FileSearch,
  },
  {
    number: "03",
    key: "submit",
    icon: Send,
  },
  {
    number: "04",
    key: "follow",
    icon: CheckCircle2,
  },
] as const;

/**
 * Explains the 4-step Dalilak marketplace workflow from discovery
 * through request submission and real-time status tracking.
 *
 * Scroll choreography:
 * - GSAP ScrollTrigger (`HomeWorkflowStory`) drives the RTL/LTR scrubbed
 *   emerald pathway beam (`01 -> 02 -> 03 -> 04`), sequential step reveals,
 *   and ambient background light sweep without locking scroll.
 * - Motion (`HoverLift`) handles tactile hover/press on inner step cards.
 */
export async function HowItWorks({ locale }: HowItWorksProps) {
  const tHome = await getTranslations({ locale, namespace: "Home" });
  const isRtl = locale === "ar";

  return (
    <HomeWorkflowStory
      id="how-it-works"
      data-home-chapter="workflow"
      isRtl={isRtl}
      aria-labelledby="home-how-it-works-heading"
      className="scroll-mt-24 border-y border-border/75 bg-surface/48 py-10 sm:py-22 lg:py-24"
    >
      {/* Subtle atmospheric emerald sweep across the workflow canvas */}
      <div
        aria-hidden="true"
        data-gsap-parallax=""
        className="pointer-events-none absolute inset-y-0 start-1/2 w-[560px] -translate-x-1/2 rounded-full opacity-55 blur-3xl rtl:translate-x-1/2 dark:opacity-75"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 65% 55% at 50% 50%, color-mix(in srgb, var(--scene-accent-light) 18%, transparent) 0%, color-mix(in srgb, var(--scene-ambient-light) 16%, transparent) 46%, transparent 76%)",
        }}
      />

      <Container className="relative z-10 space-y-7 sm:space-y-12">
        <div
          data-gsap-header=""
          className="motion-reduce-visible mx-auto max-w-2xl space-y-2 sm:space-y-3 text-center"
        >
          <Badge
            variant="accent"
            className="gap-1.5 border border-brand/25 bg-brand-subtle/80 text-[11px] sm:text-xs text-brand-text"
          >
            <Compass className="size-3 sm:size-3.5 text-brand" aria-hidden="true" />
            <span>{tHome("howItWorks.badge")}</span>
          </Badge>
          <Heading
            id="home-how-it-works-heading"
            variant="section"
            as="h2"
            className="text-xl sm:text-3xl"
          >
            {tHome("howItWorks.title")}
          </Heading>
          <Text variant="muted" className="text-xs sm:text-base">
            {tHome("howItWorks.subtitle")}
          </Text>
        </div>

        {/* 4-Step Narrative Pathway with Desktop Scroll-Scrubbed RTL/LTR Rail */}
        <div className="relative">
          {/* Desktop horizontal progression track aligning behind step icons */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-[12%] top-[46px] hidden h-0.5 overflow-hidden rounded-full bg-border/80 lg:block"
          >
            <div
              data-gsap-progress-line=""
              className="h-full w-full rounded-full bg-gradient-to-r from-primary via-brand to-brand-text shadow-[var(--glow-turquoise-sm)] rtl:bg-gradient-to-l"
            />
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:gap-5 lg:grid-cols-4">
            {FLOW_STEPS.map((step) => {
              const Icon = step.icon;
              return (
                <div
                  key={step.key}
                  data-gsap-step=""
                  className="motion-reduce-visible relative h-full min-w-0"
                >
                  <HoverLift className="h-full">
                    <Card className="group relative h-full overflow-hidden border-border/90 bg-card/90 backdrop-blur-xs transition-colors hover:border-brand/45">
                      {/* Subtle top emerald highlight edge on hover */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand/40 to-transparent opacity-60 transition-opacity group-hover:opacity-100"
                      />

                      <CardContent className="flex h-full flex-col gap-3 sm:gap-5 p-3.5 sm:p-6">
                        <div className="flex items-center justify-between gap-2 sm:gap-3">
                          <div className="relative z-10 flex size-9 sm:size-12 items-center justify-center rounded-xl bg-brand-subtle text-brand ring-1 ring-brand/25 shadow-2xs transition-shadow group-hover:shadow-[var(--glow-turquoise-sm)]">
                            <Icon className="size-4 sm:size-5" aria-hidden="true" />
                          </div>
                          <span
                            dir="ltr"
                            className="font-numeric inline-flex items-center justify-center rounded-lg border border-brand/25 bg-surface/90 px-2 sm:px-2.5 py-0.5 sm:py-1 text-[10px] sm:text-xs font-semibold text-brand-text"
                          >
                            {step.number}
                          </span>
                        </div>

                        <div className="space-y-1 sm:space-y-2">
                          <Heading
                            variant="subsection"
                            as="h3"
                            className="text-[13px] sm:text-base font-semibold leading-snug text-foreground"
                          >
                            {tHome(`howItWorks.steps.${step.key}.title`)}
                          </Heading>
                          <Text
                            variant="muted"
                            className="text-[11px] sm:text-sm leading-relaxed"
                          >
                            {tHome(`howItWorks.steps.${step.key}.description`)}
                          </Text>
                        </div>
                      </CardContent>
                    </Card>
                  </HoverLift>
                </div>
              );
            })}
          </div>
        </div>
      </Container>
    </HomeWorkflowStory>
  );
}
