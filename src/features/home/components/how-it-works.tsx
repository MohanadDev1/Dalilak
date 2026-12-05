import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileSearch,
  Search,
  Send,
} from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import {
  HexIconBadge,
  HexNumberStamp,
  HexSectionDivider,
  HoneycombAccentPattern,
} from "@/components/shared/geometric/hex-surface";
import { Heading, Text } from "@/components/ui/typography";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

import { HomeWorkflowStory } from "./home-scroll-choreography";

export interface HowItWorksProps {
  locale: Locale;
  /** When rendered as the opening section of the simplified homepage. */
  isPrimarySection?: boolean;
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
    icon: ClipboardCheck,
  },
] as const;

/**
 * Miniature connected-hexagon emblem for the section eyebrow label.
 */
function JourneyBadgeMark() {
  return (
    <svg
      viewBox="0 0 24 20"
      fill="none"
      aria-hidden="true"
      className="h-3.5 w-4 shrink-0 text-brand"
    >
      <polygon
        points="8,2 14,5.5 14,12.5 8,16 2,12.5 2,5.5"
        fill="currentColor"
        fillOpacity="0.16"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <polygon
        points="17.5,6.5 22,9.2 22,14.8 17.5,17.5 13,14.8 13,9.2"
        stroke="currentColor"
        strokeOpacity="0.72"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Subtle corner hexagon motif tucked behind the bottom-end corner of each
 * step panel to reinforce Dalilak's architectural identity without visual noise.
 */
function StepCornerAccent({ mirrored = false }: { mirrored?: boolean }) {
  return (
    <svg
      viewBox="0 0 112 104"
      fill="none"
      aria-hidden="true"
      className={cn(
        "pointer-events-none absolute bottom-0 end-0 h-20 w-22 select-none text-brand opacity-[0.065] transition-opacity duration-200 group-hover/step:opacity-[0.11] dark:text-accent dark:opacity-[0.09] dark:group-hover/step:opacity-[0.15]",
        mirrored && "lg:end-auto lg:start-0 lg:-scale-x-100",
      )}
    >
      <polygon
        points="78,24 108,42 108,76 78,94 48,76 48,42"
        fill="currentColor"
        fillOpacity="0.28"
        stroke="currentColor"
        strokeWidth="1.2"
      />
      <polygon
        points="40,56 64,70 64,98 40,112 16,98 16,70"
        stroke="currentColor"
        strokeOpacity="0.7"
        strokeWidth="1.1"
      />
    </svg>
  );
}

/**
 * Desktop horizontal pathway bridge spanning the exact 80px horizontal channel
 * between Steps 01 -> 02 and Steps 03 -> 04. Automatically mirrors in RTL.
 */
function DesktopHorizontalConnector() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute -end-20 top-1/2 z-0 hidden h-8 w-20 -translate-y-1/2 items-center justify-center lg:flex"
    >
      {/* Layered soft track + crisp dashed Petrol pathway */}
      <span className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 bg-gradient-to-r from-brand/15 via-brand/22 to-brand/15 dark:from-accent/18 dark:via-accent/26 dark:to-accent/18" />
      <span className="absolute inset-x-1 top-1/2 -translate-y-1/2 border-t-[1.5px] border-dashed border-brand/55 dark:border-accent/65" />

      {/* Crisp hexagonal directional node centered dead-middle in the 80px channel */}
      <span className="relative z-10 inline-flex size-7 items-center justify-center">
        <svg
          viewBox="0 0 100 108"
          fill="none"
          className="absolute inset-0 size-full fill-card stroke-brand/55 dark:fill-surface dark:stroke-accent/65"
        >
          <polygon
            points="50,4 94,28 94,80 50,104 6,80 6,28"
            strokeWidth="1.6"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <ChevronRight className="relative z-10 size-3.5 text-brand-text rtl:rotate-180" />
      </span>
    </div>
  );
}

/**
 * Desktop graceful S-curve pathway connecting Step 02 (Row 1 end) to
 * Step 03 (Row 2 start) across the exact 64px vertical inter-row channel.
 *
 * Geometry:
 * - Parent grid uses `lg:grid-cols-2 lg:auto-rows-fr lg:gap-x-20 lg:gap-y-16`.
 * - Each column center sits at `calc(25% - 20px)` from its respective outer edge.
 * - Because both rows have equal height (`auto-rows-fr`), `top-1/2 -translate-y-1/2 h-16`
 *   aligns dead-flush with Step 02's bottom edge and Step 03's top edge at every width.
 */
function DesktopRowTransitionConnector() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-[calc(25%-20px)] top-1/2 z-0 hidden h-16 -translate-y-1/2 lg:block"
    >
      {/* Non-scaling S-curve SVG (flips cleanly in RTL via rtl:-scale-x-100) */}
      <svg
        viewBox="0 0 1000 64"
        preserveAspectRatio="none"
        fill="none"
        className="size-full overflow-visible rtl:-scale-x-100"
      >
        <path
          d="M 1000 0 C 1000 25, 974 32, 926 32 L 74 32 C 26 32, 0 39, 0 64"
          className="stroke-brand/16 dark:stroke-accent/20"
          strokeWidth="4"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
        <path
          d="M 1000 0 C 1000 25, 974 32, 926 32 L 74 32 C 26 32, 0 39, 0 64"
          className="stroke-brand/55 dark:stroke-accent/65"
          strokeWidth="1.6"
          strokeDasharray="6 6"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      {/* Exit anchor dot neatly below Step 02 */}
      <span className="absolute end-0 top-0.5 size-2.5 translate-x-1/2 rounded-full border-[1.5px] border-brand/60 bg-card shadow-2xs rtl:-translate-x-1/2 dark:border-accent/70 dark:bg-surface" />

      {/* Central hexagonal waypoint indicating transition flow from 02 -> 03 */}
      <span className="absolute left-1/2 top-1/2 inline-flex size-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center">
        <svg
          viewBox="0 0 100 108"
          fill="none"
          className="absolute inset-0 size-full fill-card stroke-brand/55 dark:fill-surface dark:stroke-accent/65"
        >
          <polygon
            points="50,4 94,28 94,80 50,104 6,80 6,28"
            strokeWidth="1.6"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <ChevronLeft className="relative z-10 size-3.5 text-brand-text rtl:rotate-180" />
      </span>

      {/* Downward entry indicator right above Step 03 */}
      <span className="absolute bottom-0.5 start-0 inline-flex size-5 -translate-x-1/2 items-center justify-center rounded-full border border-brand/45 bg-card text-brand-text shadow-2xs rtl:translate-x-1/2 dark:border-accent/55 dark:bg-surface">
        <ChevronDown className="size-3" />
      </span>
    </div>
  );
}

/**
 * Premium 4-step connected visual journey explaining how Dalilak works:
 * - Desktop (`lg+`): Architectural 2x2 connected pathway (01 -> 02 -> 03 -> 04)
 *   with asymmetric layered geometric containers, horizontal bridges, and a
 *   graceful S-curve inter-row connector (RTL-first & naturally mirrored in LTR).
 * - Mobile & Tablet (`< lg`): Dedicated single-column vertical connected timeline
 *   with inline-start hexagonal step badges linked by a continuous dashed Petrol
 *   rail so every step stays spacious, scannable, and free of narrow-column squishing.
 */
export async function HowItWorks({
  locale,
  isPrimarySection = false,
}: HowItWorksProps) {
  const tHome = await getTranslations({ locale, namespace: "Home" });
  const isRtl = locale === "ar";

  return (
    <HomeWorkflowStory
      id="how-it-works"
      data-home-chapter="workflow"
      isRtl={isRtl}
      aria-labelledby="home-how-it-works-heading"
      className={cn(
        "scroll-mt-24 bg-surface/52",
        isPrimarySection
          ? "border-b border-border/75 pt-9 pb-12 sm:pt-14 sm:pb-16 lg:pt-16 lg:pb-20"
          : "border-y border-border/75 py-11 sm:py-16 lg:py-20",
      )}
    >
      {/* Signature geometric top chapter divider (omitted when opening the page under floating header) */}
      {!isPrimarySection && (
        <div className="absolute inset-x-0 top-0">
          <HexSectionDivider />
        </div>
      )}

      {/* Subtle atmospheric radial depth behind the journey canvas */}
      <div
        aria-hidden="true"
        data-gsap-parallax=""
        className="pointer-events-none absolute inset-y-0 start-1/2 w-[580px] -translate-x-1/2 rounded-full opacity-50 rtl:translate-x-1/2 dark:opacity-70"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 68% 58% at 50% 50%, color-mix(in srgb, var(--scene-accent-light) 16%, transparent) 0%, color-mix(in srgb, var(--scene-ambient-light) 14%, transparent) 48%, transparent 76%)",
        }}
      />

      {/* Restrained static honeycomb accent tucked away at the upper outer corner on desktop */}
      <HoneycombAccentPattern
        variant="corner"
        className="absolute end-0 top-4 hidden h-44 w-52 opacity-35 rtl:-scale-x-100 lg:block dark:opacity-25"
      />

      <Container className="relative z-10 space-y-8 sm:space-y-11 lg:space-y-12">
        {/* Refined section header */}
        <div
          data-gsap-header=""
          className="motion-reduce-visible mx-auto max-w-2xl space-y-2.5 text-center sm:space-y-3"
        >
          <div className="inline-flex items-center gap-2 rounded-full border border-brand/25 bg-brand-subtle/85 px-3.5 py-1 text-[11px] font-semibold text-brand-text shadow-2xs sm:text-xs dark:border-accent/25 dark:bg-brand-subtle/60">
            <JourneyBadgeMark />
            <span>{tHome("howItWorks.badge")}</span>
          </div>

          <Heading
            id="home-how-it-works-heading"
            variant="section"
            as={isPrimarySection ? "h1" : "h2"}
            className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl lg:text-[2.15rem]"
          >
            {tHome("howItWorks.title")}
          </Heading>

          <Text
            variant="muted"
            className="mx-auto max-w-xl text-xs leading-relaxed sm:text-base"
          >
            {tHome("howItWorks.subtitle")}
          </Text>
        </div>

        {/* Single-DOM Semantic 4-Step Connected Journey (Mobile Timeline + Desktop 2x2 Pathway) */}
        <div className="relative mx-auto max-w-xl lg:max-w-5xl">
          {/* Desktop 02 -> 03 S-Curve Pathway sitting seamlessly in the inter-row channel */}
          <DesktopRowTransitionConnector />

          <ol className="relative grid grid-cols-1 gap-4 sm:gap-5 lg:auto-rows-fr lg:grid-cols-2 lg:gap-x-20 lg:gap-y-16">
            {FLOW_STEPS.map((step, index) => {
              const Icon = step.icon;
              const isSecondColumnDesktop = index === 1 || index === 3;
              const isRowStartDesktop = index === 0 || index === 2;
              const isLastStep = index === FLOW_STEPS.length - 1;

              // Asymmetric sculptural silhouette: pairs harmonically across the 2x2 desktop layout
              const panelRadiusClass = isSecondColumnDesktop
                ? "rounded-ss-[24px] rounded-ee-[24px] rounded-se-xl rounded-es-xl lg:rounded-se-[30px] lg:rounded-es-[30px] lg:rounded-ss-xl lg:rounded-ee-xl"
                : "rounded-ss-[24px] rounded-ee-[24px] rounded-se-xl rounded-es-xl lg:rounded-ss-[30px] lg:rounded-ee-[30px] lg:rounded-se-xl lg:rounded-es-xl";

              return (
                <li
                  key={step.key}
                  data-gsap-step=""
                  data-workflow-step={step.number}
                  className="motion-reduce-visible relative z-10 flex min-w-0 items-stretch gap-3 sm:gap-4 lg:block"
                >
                  {/* Desktop horizontal bridge (01 -> 02 and 03 -> 04) */}
                  {isRowStartDesktop && <DesktopHorizontalConnector />}

                  {/* Mobile & Tablet (< lg): Vertical connected timeline rail on inline-start */}
                  <div
                    aria-hidden="true"
                    className="relative flex w-9 shrink-0 flex-col items-center pt-3.5 sm:w-10 sm:pt-4 lg:hidden"
                  >
                    <div className="relative flex items-center justify-center">
                      <HexNumberStamp
                        value={step.number}
                        size="md"
                        className="relative z-10 shadow-2xs"
                      />
                      {/* Micro-connector linking the timeline node to the step panel */}
                      <span className="pointer-events-none absolute -end-3 top-1/2 w-3 -translate-y-1/2 border-t border-dashed border-brand/40 sm:-end-4 sm:w-4 dark:border-accent/50" />
                    </div>

                    {/* Continuous dashed Petrol pathway rail connecting 01 -> 02 -> 03 -> 04 */}
                    {!isLastStep && (
                      <div className="relative -mb-[30px] flex w-4 flex-1 flex-col items-center sm:-mb-9">
                        <span className="h-full border-s-[1.5px] border-dashed border-brand/45 dark:border-accent/55" />
                        <span className="absolute top-1/2 inline-flex size-4 -translate-y-1/2 items-center justify-center rounded-full border border-brand/35 bg-surface text-brand-text dark:border-accent/45 dark:bg-card">
                          <ChevronDown className="size-2.5" />
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Sculpted Asymmetric Layered Step Panel */}
                  <article className="group/step relative flex min-w-0 flex-1 flex-col lg:h-full">
                    {/* Offset layered geometric backplate for subtle architectural depth */}
                    <div
                      aria-hidden="true"
                      className={cn(
                        "pointer-events-none absolute inset-0 -z-10 translate-x-[4px] translate-y-[4px] border border-brand/16 bg-brand/[0.05] transition-transform duration-200 rtl:-translate-x-[4px] lg:group-hover/step:translate-x-[6px] lg:group-hover/step:translate-y-[6px] lg:rtl:group-hover/step:-translate-x-[6px] motion-reduce:transform-none dark:border-accent/18 dark:bg-brand/[0.11]",
                        panelRadiusClass,
                      )}
                    />

                    {/* Elevated foreground geometric surface */}
                    <div
                      className={cn(
                        "relative flex h-full flex-col overflow-hidden border border-border/85 bg-card/98 p-4 shadow-[var(--shadow-sm)] transition-all duration-200 sm:p-5 lg:p-6 lg:group-hover/step:-translate-y-1 lg:group-hover/step:border-brand/45 lg:group-hover/step:shadow-[var(--shadow-md)] motion-reduce:transform-none dark:border-border/80 dark:bg-card/94 dark:lg:group-hover/step:border-accent/50",
                        panelRadiusClass,
                      )}
                    >
                      {/* Delicate top architectural highlight edge */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-brand/45 to-transparent opacity-70 transition-opacity duration-200 group-hover/step:opacity-100 dark:via-accent/50"
                      />

                      {/* Subtle partial hexagon watermark in the outer corner */}
                      <StepCornerAccent mirrored={isSecondColumnDesktop} />

                      {/* Unified single-DOM header & title: inline on mobile, layered 2-row on desktop */}
                      <div className="relative z-10 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-2 lg:grid-cols-[auto_1fr_auto] lg:gap-x-3.5 lg:gap-y-4">
                        <HexIconBadge
                          size="sm"
                          variant={isLastStep ? "elevated" : "subtle"}
                          layered
                          className="transition-transform duration-200 group-hover/step:-translate-y-0.5 lg:size-12 motion-reduce:transform-none"
                        >
                          <Icon className="size-4 lg:size-5" aria-hidden="true" />
                        </HexIconBadge>

                        <span
                          aria-hidden="true"
                          className="hidden h-px border-t border-dashed border-brand/25 transition-colors duration-200 group-hover/step:border-brand/45 lg:block dark:border-accent/25 dark:group-hover/step:border-accent/50"
                        />

                        <HexNumberStamp
                          value={step.number}
                          size="md"
                          className="hidden transition-transform duration-200 group-hover/step:scale-105 lg:inline-flex motion-reduce:transform-none"
                        />

                        <Heading
                          variant="subsection"
                          as="h3"
                          className="min-w-0 text-[15px] font-bold leading-snug text-foreground sm:text-base lg:col-span-3 lg:text-lg"
                        >
                          {tHome(`howItWorks.steps.${step.key}.title`)}
                        </Heading>
                      </div>

                      {/* Clean readable copy area */}
                      <Text
                        variant="muted"
                        className="relative z-10 mt-2 text-xs leading-relaxed sm:text-sm lg:mt-2.5"
                      >
                        {tHome(`howItWorks.steps.${step.key}.description`)}
                      </Text>
                    </div>
                  </article>
                </li>
              );
            })}
          </ol>
        </div>
      </Container>
    </HomeWorkflowStory>
  );
}
