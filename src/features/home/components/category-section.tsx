import { ArrowRight, Layers } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import {
  HexIconBadge,
  HexSectionDivider,
} from "@/components/shared/geometric/hex-surface";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { HoneycombCategoryGrid } from "@/features/categories/components/honeycomb-category-grid";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";

import { HomeSectionStage } from "./home-scroll-choreography";

export interface CategorySectionProps {
  categories: readonly CategoryWithSubcategories[];
  locale: Locale;
}

/**
 * Landing page category navigation redesigned around Dalilak's signature
 * responsive Honeycomb Category Group (T-067).
 *
 * Replaces 5 tall stacked full-width rectangular cards on mobile (~1,150px)
 * with a compact interlocking `[2, 1, 2]` honeycomb (~410px) and a symmetrical
 * `[3, 2]` architectural honeycomb on tablet/desktop — strictly using real
 * database categories.
 */
export async function CategorySection({
  categories,
  locale,
}: CategorySectionProps) {
  const [tHome, tCat] = await Promise.all([
    getTranslations({ locale, namespace: "Home" }),
    getTranslations({ locale, namespace: "Categories" }),
  ]);
  const isRtl = locale === "ar";

  return (
    <HomeSectionStage
      data-home-chapter="categories"
      isRtl={isRtl}
      parallaxDirection="up"
      aria-labelledby="home-categories-heading"
      className="py-8 sm:py-16 lg:py-20"
    >
      {/* Signature 3-Hex Architectural Section Divider */}
      <div className="absolute inset-x-0 top-0">
        <HexSectionDivider />
      </div>

      {/* Subtle static honeycomb mesh behind the category honeycomb */}
      <div
        aria-hidden="true"
        className="dalilak-honeycomb-pattern pointer-events-none absolute inset-0 opacity-[0.04] dark:opacity-[0.07]"
        style={{
          maskImage:
            "radial-gradient(ellipse 68% 64% at 50% 56%, black 20%, transparent 80%)",
          WebkitMaskImage:
            "radial-gradient(ellipse 68% 64% at 50% 56%, black 20%, transparent 80%)",
        }}
      />

      <Container className="relative z-10 space-y-6 sm:space-y-9">
        <div
          data-gsap-header=""
          className="motion-reduce-visible flex flex-col gap-3 sm:gap-4 sm:flex-row sm:items-end sm:justify-between"
        >
          <div className="space-y-1.5 sm:space-y-2">
            <Badge
              variant="secondary"
              className="gap-1.5 border border-brand/20 bg-brand-subtle/75 text-[11px] sm:text-xs text-brand-text"
            >
              <Layers
                className="size-3 sm:size-3.5 text-brand"
                aria-hidden="true"
              />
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
            <Text
              variant="muted"
              className="max-w-2xl text-xs sm:text-sm lg:text-base"
            >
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
              <CardContent className="p-6 sm:p-10 text-center space-y-2.5 flex flex-col items-center">
                <HexIconBadge size="lg" variant="subtle">
                  <Layers className="size-5" aria-hidden="true" />
                </HexIconBadge>
                <Heading variant="subsection" as="h3" className="text-base">
                  {tHome("categories.emptyTitle")}
                </Heading>
                <Text
                  variant="muted"
                  className="mx-auto max-w-md text-xs sm:text-sm"
                >
                  {tHome("categories.emptyDescription")}
                </Text>
              </CardContent>
            </Card>
          </div>
        ) : (
          <div data-gsap-card="" className="motion-reduce-visible py-1 sm:py-2">
            <HoneycombCategoryGrid
              categories={categories}
              locale={locale}
              formatSubcategoryCount={(count) =>
                tCat("subcategoriesCount", { count })
              }
              emptySubcategoriesLabel={tCat("noSubcategoriesBadge")}
            />
          </div>
        )}
      </Container>
    </HomeSectionStage>
  );
}
