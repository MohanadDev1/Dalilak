import { ArrowRight, Layers } from "lucide-react";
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
import { CategoryCard } from "@/features/categories/components/category-card";
import { getCategoryBentoLayout } from "@/features/categories/components/category-icon";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

import { HomeSectionStage } from "./home-scroll-choreography";

export interface CategorySectionProps {
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
}

/**
 * Landing page section showcasing active marketplace categories retrieved from
 * the database, linking directly to category detail pages and the full directory.
 *
 * Scroll choreography: GSAP ScrollTrigger (`HomeSectionStage`) owns section
 * reveals, divider trace, and desktop ambient parallax; Motion (`HoverLift`
 * inside `CategoryCard`) owns interactive card hover/press micro-interactions.
 */
export async function CategorySection({
  categories,
  locale,
}: CategorySectionProps) {
  const tHome = await getTranslations({ locale, namespace: "Home" });
  const isRtl = locale === "ar";

  return (
    <HomeSectionStage
      data-home-chapter="categories"
      isRtl={isRtl}
      parallaxDirection="up"
      aria-labelledby="home-categories-heading"
      className="py-10 sm:py-20 lg:py-24"
    >
      {/* Subtle luminous emerald hairline transition from the Hero */}
      <div
        aria-hidden="true"
        data-gsap-divider=""
        className="pointer-events-none absolute inset-x-0 top-0 mx-auto h-px max-w-5xl bg-gradient-to-r from-transparent via-brand/40 to-transparent motion-reduce-visible"
      />

      {/* Restrained ambient emerald depth orb (desktop parallax) */}
      <div
        aria-hidden="true"
        data-gsap-parallax=""
        className="pointer-events-none absolute -top-24 start-[-8%] h-80 w-80 rounded-full opacity-50 blur-3xl dark:opacity-65"
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--scene-ambient-light) 26%, transparent) 0%, color-mix(in srgb, var(--scene-accent-light) 12%, transparent) 45%, transparent 72%)",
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
              <Layers className="size-3 sm:size-3.5 text-brand" aria-hidden="true" />
              <span>{tHome("categories.badge")}</span>
            </Badge>
            <Heading
              id="home-categories-heading"
              variant="section"
              as="h2"
              className="text-xl sm:text-3xl"
            >
              {tHome("categories.title")}
            </Heading>
            <Text variant="muted" className="max-w-2xl text-xs sm:text-sm lg:text-base">
              {tHome("categories.subtitle")}
            </Text>
          </div>

          <Button
            asChild
            variant="outline"
            size="sm"
            className="self-start sm:self-auto h-8 sm:h-9 text-xs sm:text-sm gap-1.5"
          >
            <Link href={ROUTES.categories}>
              <span>{tHome("categories.viewAll")}</span>
              <ArrowRight
                className="size-3.5 transition-transform duration-150 group-hover/btn:translate-x-0.5 rtl:rotate-180 rtl:group-hover/btn:-translate-x-0.5 motion-reduce:transform-none"
                aria-hidden="true"
              />
            </Link>
          </Button>
        </div>

        {categories.length === 0 ? (
          <div data-gsap-card="" className="motion-reduce-visible">
            <Card className="border-dashed bg-surface/40">
              <CardContent className="p-6 sm:p-10 text-center space-y-2">
                <Heading variant="subsection" as="h3" className="text-base">
                  {tHome("categories.emptyTitle")}
                </Heading>
                <Text variant="muted" className="mx-auto max-w-md text-xs sm:text-sm">
                  {tHome("categories.emptyDescription")}
                </Text>
              </CardContent>
            </Card>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 sm:gap-5 lg:grid-cols-12 lg:gap-6">
            {categories.map((category, index) => {
              const layout = getCategoryBentoLayout(index, categories.length);
              return (
                <div
                  key={category.id}
                  data-gsap-card=""
                  className={cn(
                    "motion-reduce-visible h-full",
                    layout.colSpanClass,
                  )}
                >
                  <CategoryCard
                    category={category}
                    locale={locale}
                    variant={layout.variant}
                  />
                </div>
              );
            })}
          </div>
        )}
      </Container>
    </HomeSectionStage>
  );
}
