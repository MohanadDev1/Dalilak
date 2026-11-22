"use client";

import * as React from "react";
import {
  ArrowRight,
  Briefcase,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FolderKanban,
  MapPin,
  Pause,
  Play,
  Sparkles,
  Star,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";

import { Container } from "@/components/layout/container";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
  Button,
  Heading,
  Text,
} from "@/components/ui";
import type { HomeShowcaseCardItem } from "@/features/home/actions/home-actions";
import { formatServicePrice } from "@/features/services/utils";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { MOTION_EASING } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

export interface FloatingShowcaseCarouselProps {
  items: readonly HomeShowcaseCardItem[];
  locale: Locale;
}

const AUTO_ADVANCE_MS = 5200;
const SWIPE_THRESHOLD_PX = 42;

function getSignedCircularOffset(
  index: number,
  activeIndex: number,
  total: number,
): number {
  let diff = index - activeIndex;
  if (diff > total / 2) diff -= total;
  if (diff < -total / 2) diff += total;
  return diff;
}

/**
 * Floating Overlapping Service, Provider & Portfolio Showcase Carousel.
 *
 * Visual & Motion Architecture:
 * - Positioned directly beneath the centered Hero composition with controlled
 *   negative vertical overlap, then settled smoothly into normal page flow via
 *   GSAP ScrollTrigger on `[data-gsap-floating-deck]` (outer wrapper).
 * - Inner card elevation, horizontal stage choreography, and hover polish are
 *   owned strictly by Motion for React (zero GSAP/Motion contention).
 * - Consumes 100% genuine Supabase services, published specialists, and real
 *   portfolio items (renders fewer cards if limited data exists; returns null
 *   if no real records exist).
 * - Pauses automatically on hover, keyboard focus, touch interaction, tab hidden,
 *   manual toggle, or `prefers-reduced-motion: reduce`.
 */
export function FloatingShowcaseCarousel({
  items,
  locale,
}: FloatingShowcaseCarouselProps) {
  const tShowcase = useTranslations("Home.showcase");
  const prefersReducedMotion = Boolean(useReducedMotion());
  const isRtl = locale === "ar";
  const total = items.length;

  const [activeIndex, setActiveIndex] = React.useState(0);
  const [isHovered, setIsHovered] = React.useState(false);
  const [isFocused, setIsFocused] = React.useState(false);
  const [isManuallyPaused, setIsManuallyPaused] = React.useState(false);
  const [isTabVisible, setIsTabVisible] = React.useState(true);

  const touchStartRef = React.useRef<{ x: number; y: number } | null>(null);

  const goNext = React.useCallback(() => {
    if (total <= 1) return;
    setActiveIndex((prev) => (prev + 1) % total);
  }, [total]);

  const goPrev = React.useCallback(() => {
    if (total <= 1) return;
    setActiveIndex((prev) => (prev - 1 + total) % total);
  }, [total]);

  React.useEffect(() => {
    if (typeof document === "undefined") return;
    const syncVisibility = () => {
      setIsTabVisible(document.visibilityState === "visible");
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, []);

  const isAutoplayActive =
    total > 1 &&
    !prefersReducedMotion &&
    !isHovered &&
    !isFocused &&
    !isManuallyPaused &&
    isTabVisible;

  React.useEffect(() => {
    if (!isAutoplayActive) return;
    const timer = window.setInterval(goNext, AUTO_ADVANCE_MS);
    return () => window.clearInterval(timer);
  }, [isAutoplayActive, goNext]);

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>) => {
      if (total <= 1) return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        if (isRtl) goPrev();
        else goNext();
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (isRtl) goNext();
        else goPrev();
      }
    },
    [goNext, goPrev, isRtl, total],
  );

  const handleTouchStart = React.useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      const touch = event.touches[0];
      if (!touch) return;
      touchStartRef.current = { x: touch.clientX, y: touch.clientY };
    },
    [],
  );

  const handleTouchEnd = React.useCallback(
    (event: React.TouchEvent<HTMLDivElement>) => {
      const start = touchStartRef.current;
      const touch = event.changedTouches[0];
      touchStartRef.current = null;
      if (!start || !touch || total <= 1) return;

      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) < Math.abs(dy)) {
        return;
      }

      if (dx < 0) {
        if (isRtl) goPrev();
        else goNext();
      } else {
        if (isRtl) goNext();
        else goPrev();
      }
    },
    [goNext, goPrev, isRtl, total],
  );

  if (total === 0) {
    return null;
  }

  // Clamp active index safely if dataset length changes
  const safeActiveIndex = activeIndex % total;

  // Build visible slots (up to 3 overlapping cards on desktop: left, center active, right)
  const visibleEntries = items
    .map((item, idx) => ({
      item,
      idx,
      offset: getSignedCircularOffset(idx, safeActiveIndex, total),
    }))
    .filter((entry) => {
      if (total === 1) return entry.offset === 0;
      if (total === 2) return entry.offset === 0 || entry.offset === 1;
      return Math.abs(entry.offset) <= 1;
    })
    .sort((a, b) => Math.abs(b.offset) - Math.abs(a.offset));

  return (
    <div
      data-floating-showcase-section="true"
      className="relative z-20 -mt-14 overflow-x-clip pb-10 sm:-mt-20 sm:pb-14 lg:-mt-24 lg:pb-16"
    >
      <Container>
        {/* Outer GSAP ScrollTrigger target (GSAP settles overlap into page layout; zero Motion props on this node) */}
        <div
          data-gsap-floating-deck=""
          className="relative"
        >
          <div
            role="region"
            aria-roledescription="carousel"
            aria-label={tShowcase("regionLabel")}
            tabIndex={0}
            onKeyDown={handleKeyDown}
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
            onFocusCapture={() => setIsFocused(true)}
            onBlurCapture={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setIsFocused(false);
              }
            }}
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
            className="relative rounded-3xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
          >
            {/* Atmospheric glass halo cradling the overlapping showcase deck */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 -top-8 bottom-6 rounded-full opacity-50 blur-3xl dark:opacity-65"
              style={{
                backgroundImage:
                  "radial-gradient(ellipse 68% 54% at 50% 40%, color-mix(in srgb, var(--scene-accent-light) 22%, transparent), transparent 72%)",
              }}
            />

            {/* Overlapping Perspective Card Deck */}
            <div className="relative mx-auto flex min-h-[436px] items-center justify-center sm:min-h-[460px] lg:min-h-[472px]">
              {visibleEntries.map(({ item, idx, offset }) => {
                const isActive = offset === 0;
                const visualSign = isRtl ? -offset : offset;

                // Overlapping horizontal framing: active card commands center; side cards tuck softly beneath
                const translateXPercent =
                  offset === 0
                    ? 0
                    : total === 2
                      ? visualSign * 56
                      : visualSign * 80;
                const scale = isActive ? 1 : 0.91;
                const translateY = isActive ? 0 : 18;
                const opacity = isActive ? 1 : 0.84;

                return (
                  <motion.div
                    key={`${item.kind}-${item.id}`}
                    animate={{
                      x: `${translateXPercent}%`,
                      y: translateY,
                      scale,
                      opacity,
                    }}
                    transition={
                      prefersReducedMotion
                        ? { duration: 0.01 }
                        : { duration: 0.56, ease: MOTION_EASING.cinematic }
                    }
                    whileHover={
                      !prefersReducedMotion && isActive
                        ? { y: -4 }
                        : !prefersReducedMotion
                          ? { opacity: 0.96, scale: 0.935 }
                          : undefined
                    }
                    onClick={!isActive ? () => setActiveIndex(idx) : undefined}
                    data-showcase-card="true"
                    data-active={isActive ? "true" : "false"}
                    className={cn(
                      "absolute w-full max-w-[340px] sm:max-w-[400px] lg:max-w-[430px]",
                      isActive ? "z-30" : "z-10 hidden cursor-pointer md:block",
                    )}
                  >
                    <ShowcaseCardSurface
                      item={item}
                      locale={locale}
                      isActive={isActive}
                      tShowcase={tShowcase}
                    />
                  </motion.div>
                );
              })}
            </div>

            {/* Sleek Glass Carousel Navigation Controls (RTL/LTR aware, keyboard & touch accessible) */}
            {total > 1 ? (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3 sm:mt-7">
                <div className="inline-flex items-center gap-2 rounded-full border border-border/80 bg-card/82 px-2.5 py-1.5 shadow-md backdrop-blur-xl dark:border-border/70 dark:bg-card/72">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={goPrev}
                    aria-label={tShowcase("previousSlide")}
                    className="size-8 rounded-full"
                  >
                    {isRtl ? (
                      <ChevronRight className="size-4" aria-hidden="true" />
                    ) : (
                      <ChevronLeft className="size-4" aria-hidden="true" />
                    )}
                  </Button>

                  <div
                    role="tablist"
                    aria-label={tShowcase("regionLabel")}
                    className="flex items-center gap-1.5 px-1"
                  >
                    {items.map((item, idx) => {
                      const selected = idx === safeActiveIndex;
                      return (
                        <button
                          key={`dot-${item.kind}-${item.id}`}
                          type="button"
                          role="tab"
                          aria-selected={selected}
                          aria-label={tShowcase("goToSlide", { index: idx + 1 })}
                          onClick={() => setActiveIndex(idx)}
                          className={cn(
                            "h-2 rounded-full transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                            selected
                              ? "w-7 bg-brand shadow-[var(--glow-turquoise-sm)]"
                              : "w-2 bg-border hover:bg-brand/55",
                          )}
                        />
                      );
                    })}
                  </div>

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={goNext}
                    aria-label={tShowcase("nextSlide")}
                    className="size-8 rounded-full"
                  >
                    {isRtl ? (
                      <ChevronLeft className="size-4" aria-hidden="true" />
                    ) : (
                      <ChevronRight className="size-4" aria-hidden="true" />
                    )}
                  </Button>

                  <span
                    aria-hidden="true"
                    className="mx-0.5 h-4 w-px bg-border/80"
                  />

                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setIsManuallyPaused((p) => !p)}
                    aria-label={
                      isManuallyPaused
                        ? tShowcase("resumeAutoplay")
                        : tShowcase("pauseAutoplay")
                    }
                    aria-pressed={isManuallyPaused}
                    className="size-8 rounded-full text-muted-foreground hover:text-foreground"
                  >
                    {isManuallyPaused ? (
                      <Play className="size-3.5" aria-hidden="true" />
                    ) : (
                      <Pause className="size-3.5" aria-hidden="true" />
                    )}
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      </Container>
    </div>
  );
}

interface ShowcaseCoverImageProps {
  src: string | null;
  alt: string;
  fallbackIcon: "service" | "portfolio";
}

function ShowcaseCoverImage({
  src,
  alt,
  fallbackIcon,
}: ShowcaseCoverImageProps) {
  const [hasError, setHasError] = React.useState(false);

  React.useEffect(() => {
    setHasError(false);
  }, [src]);

  if (!src || hasError) {
    return (
      <div className="relative flex h-full w-full items-center justify-center overflow-hidden bg-emerald-surface-gradient">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-70"
          style={{
            backgroundImage:
              "radial-gradient(ellipse 72% 85% at 75% 25%, color-mix(in srgb, var(--scene-accent-light) 28%, transparent), transparent 70%)",
          }}
        />
        <div className="relative flex size-14 items-center justify-center rounded-2xl border border-brand/25 bg-card/75 shadow-sm backdrop-blur-md">
          {fallbackIcon === "portfolio" ? (
            <FolderKanban className="size-6 text-brand" aria-hidden="true" />
          ) : (
            <Briefcase className="size-6 text-brand" aria-hidden="true" />
          )}
        </div>
      </div>
    );
  }

  return (
    /* eslint-disable-next-line @next/next/no-img-element */
    <img
      src={src}
      alt={alt}
      loading="eager"
      decoding="async"
      onError={() => setHasError(true)}
      className="h-full w-full object-cover transition-transform duration-500 motion-reduce:transition-none group-hover:scale-[1.04]"
    />
  );
}

interface ShowcaseCardSurfaceProps {
  item: HomeShowcaseCardItem;
  locale: Locale;
  isActive: boolean;
  tShowcase: ReturnType<typeof useTranslations<"Home.showcase">>;
}

function ShowcaseCardSurface({
  item,
  locale,
  isActive,
  tShowcase,
}: ShowcaseCardSurfaceProps) {
  const cardShellClass = cn(
    "group relative flex h-[416px] sm:h-[436px] flex-col overflow-hidden rounded-[22px] border backdrop-blur-xl transition-[border-color,box-shadow] duration-200",
    isActive
      ? "border-brand/45 bg-card/94 shadow-2xl ring-1 ring-inset ring-brand/18 dark:border-brand/50 dark:bg-card/86"
      : "border-border/80 bg-card/86 shadow-lg dark:border-border/70 dark:bg-card/74",
  );

  if (item.kind === "service") {
    const title =
      locale === "ar" ? item.titleAr : item.titleEn || item.titleAr;
    const description =
      locale === "ar"
        ? item.descriptionAr
        : item.descriptionEn || item.descriptionAr;
    const categoryName =
      locale === "ar"
        ? item.categoryNameAr || item.categoryNameEn
        : item.categoryNameEn || item.categoryNameAr;
    const formattedPrice = formatServicePrice(
      item.priceAmount,
      item.currencyCode,
      item.pricingUnit,
      locale,
      item.pricingModel,
    );

    return (
      <article className={cardShellClass}>
        {/* Top luminous hairline */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-brand/60 to-transparent"
        />

        {/* Cover Media */}
        <div className="relative h-40 w-full shrink-0 overflow-hidden border-b border-border/70 bg-emerald-surface-gradient sm:h-44">
          <ShowcaseCoverImage
            src={item.coverImageUrl}
            alt={title}
            fallbackIcon="service"
          />

          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-background/75 via-transparent to-transparent"
          />

          <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
            <Badge
              variant="secondary"
              className="border border-border/70 bg-card/88 text-[11px] font-semibold text-foreground shadow-xs backdrop-blur-md"
            >
              <Briefcase className="size-3 text-brand" aria-hidden="true" />
              <span>{categoryName ?? tShowcase("serviceTag")}</span>
            </Badge>

            {item.providerRating !== null && item.providerReviewCount > 0 ? (
              <Badge
                variant="secondary"
                className="font-numeric border border-brand/25 bg-card/90 text-[11px] font-semibold text-foreground shadow-xs backdrop-blur-md"
              >
                <Star
                  className="size-3 fill-brand text-brand"
                  aria-hidden="true"
                />
                <span>{item.providerRating.toFixed(1)}</span>
              </Badge>
            ) : null}
          </div>
        </div>

        {/* Body */}
        <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
          <div className="space-y-2">
            <Heading
              variant="subsection"
              as="h3"
              className="line-clamp-2 text-base font-bold leading-snug text-foreground"
            >
              {title}
            </Heading>
            <Text
              variant="muted"
              className="line-clamp-2 text-xs leading-relaxed sm:text-sm"
            >
              {description}
            </Text>
          </div>

          <div className="space-y-3 pt-3">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <div className="flex min-w-0 items-center gap-2">
                <Avatar size="sm" className="size-7 ring-1 ring-border">
                  {item.providerAvatarUrl ? (
                    <AvatarImage
                      src={item.providerAvatarUrl}
                      alt={item.providerDisplayName}
                    />
                  ) : null}
                  <AvatarFallback className="text-[10px] font-semibold">
                    {getProfileInitials(item.providerDisplayName)}
                  </AvatarFallback>
                </Avatar>
                <span className="truncate font-medium text-foreground">
                  {item.providerDisplayName}
                </span>
                {item.providerIsVerified ? (
                  <CheckCircle2
                    className="size-3.5 shrink-0 text-brand"
                    aria-label={tShowcase("verifiedBadge")}
                  />
                ) : null}
              </div>

              {item.city ? (
                <span className="inline-flex shrink-0 items-center gap-1">
                  <MapPin className="size-3 text-brand" aria-hidden="true" />
                  <span>{item.city}</span>
                </span>
              ) : null}
            </div>

            <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-3">
              <span className="font-numeric text-sm font-bold text-brand-text">
                {formattedPrice}
              </span>

              <Button asChild size="sm" variant="brand" className="h-8 gap-1.5 px-3 text-xs">
                <Link
                  href={`${ROUTES.services}/${item.id}`}
                  tabIndex={isActive ? 0 : -1}
                >
                  <span>{tShowcase("viewService")}</span>
                  <ArrowRight
                    className="size-3.5 rtl:rotate-180"
                    aria-hidden="true"
                  />
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </article>
    );
  }

  if (item.kind === "portfolio") {
    const categoryName =
      locale === "ar"
        ? item.categoryNameAr || item.categoryNameEn
        : item.categoryNameEn || item.categoryNameAr;

    return (
      <article className={cardShellClass}>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-brand/60 to-transparent"
        />

        <div className="relative h-44 w-full shrink-0 overflow-hidden border-b border-border/70 bg-emerald-surface-gradient sm:h-48">
          <ShowcaseCoverImage
            src={item.imageUrl}
            alt={item.title}
            fallbackIcon="portfolio"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-gradient-to-t from-background/75 via-transparent to-transparent"
          />
          <div className="absolute inset-x-3 top-3 flex items-center justify-between gap-2">
            <Badge
              variant="secondary"
              className="border border-border/70 bg-card/88 text-[11px] font-semibold text-foreground shadow-xs backdrop-blur-md"
            >
              <FolderKanban className="size-3 text-brand" aria-hidden="true" />
              <span>{tShowcase("portfolioTag")}</span>
            </Badge>
            {categoryName ? (
              <Badge
                variant="outline"
                className="border-border/70 bg-card/85 text-[11px] text-foreground backdrop-blur-md"
              >
                {categoryName}
              </Badge>
            ) : null}
          </div>
        </div>

        <div className="flex flex-1 flex-col justify-between p-4 sm:p-5">
          <div className="space-y-2">
            <Heading
              variant="subsection"
              as="h3"
              className="line-clamp-2 text-base font-bold leading-snug text-foreground"
            >
              {item.title}
            </Heading>
            {item.description ? (
              <Text
                variant="muted"
                className="line-clamp-2 text-xs leading-relaxed sm:text-sm"
              >
                {item.description}
              </Text>
            ) : null}
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border/70 pt-3">
            <div className="flex min-w-0 items-center gap-2">
              <Avatar size="sm" className="size-7 ring-1 ring-border">
                {item.providerAvatarUrl ? (
                  <AvatarImage
                    src={item.providerAvatarUrl}
                    alt={item.providerDisplayName}
                  />
                ) : null}
                <AvatarFallback className="text-[10px] font-semibold">
                  {getProfileInitials(item.providerDisplayName)}
                </AvatarFallback>
              </Avatar>
              <span className="truncate text-xs font-semibold text-foreground">
                {item.providerDisplayName}
              </span>
              {item.providerIsVerified ? (
                <CheckCircle2
                  className="size-3.5 shrink-0 text-brand"
                  aria-label={tShowcase("verifiedBadge")}
                />
              ) : null}
            </div>

            <Button asChild size="sm" variant="outline" className="h-8 gap-1.5 px-3 text-xs">
              <Link
                href={`${ROUTES.providers}/${item.providerSlug}`}
                tabIndex={isActive ? 0 : -1}
              >
                <span>{tShowcase("viewWork")}</span>
                <ArrowRight
                  className="size-3.5 rtl:rotate-180"
                  aria-hidden="true"
                />
              </Link>
            </Button>
          </div>
        </div>
      </article>
    );
  }

  // Provider showcase card
  const headline =
    locale === "ar"
      ? item.headlineAr || item.headlineEn
      : item.headlineEn || item.headlineAr;
  const categoryName =
    locale === "ar"
      ? item.categoryNameAr || item.categoryNameEn
      : item.categoryNameEn || item.categoryNameAr;
  const locationText = [item.city, item.area].filter(Boolean).join(" — ");

  return (
    <article className={cardShellClass}>
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 z-10 h-px bg-gradient-to-r from-transparent via-brand/60 to-transparent"
      />

      {/* Architectural Petrol Surface Banner */}
      <div className="relative h-24 w-full shrink-0 overflow-hidden border-b border-border/70 bg-emerald-surface-gradient">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            backgroundImage:
              "radial-gradient(ellipse 75% 95% at 85% 20%, color-mix(in srgb, var(--scene-accent-light) 26%, transparent), transparent 68%)",
          }}
        />
        <div className="relative z-10 flex items-center justify-between px-4 pt-3.5">
          <Badge
            variant="secondary"
            className="border border-brand/25 bg-card/85 text-[11px] font-semibold text-brand-text backdrop-blur-md"
          >
            <Sparkles className="size-3 text-brand" aria-hidden="true" />
            <span>{categoryName ?? tShowcase("providerTag")}</span>
          </Badge>

          {item.isAvailable ? (
            <Badge
              variant="brand"
              className="text-[11px] font-medium"
            >
              {tShowcase("availableBadge")}
            </Badge>
          ) : null}
        </div>
      </div>

      {/* Content */}
      <div className="relative flex flex-1 flex-col justify-between p-4 pt-0 sm:p-5 sm:pt-0">
        <div className="space-y-3">
          <div className="-mt-8 flex items-end justify-between gap-3">
            <Avatar
              size="lg"
              className="size-16 border-2 border-card bg-surface shadow-md ring-2 ring-brand/25"
            >
              {item.avatarUrl ? (
                <AvatarImage src={item.avatarUrl} alt={item.displayName} />
              ) : null}
              <AvatarFallback className="text-base font-bold">
                {getProfileInitials(item.displayName)}
              </AvatarFallback>
            </Avatar>

            {item.rating !== null && item.reviewCount > 0 ? (
              <div className="inline-flex items-center gap-1 rounded-full border border-brand/25 bg-brand-subtle/80 px-2.5 py-1 text-xs font-semibold text-brand-text font-numeric">
                <Star className="size-3.5 fill-brand text-brand" aria-hidden="true" />
                <span>{item.rating.toFixed(1)}</span>
                <span className="text-muted-foreground">
                  ({item.reviewCount})
                </span>
              </div>
            ) : null}
          </div>

          <div className="space-y-1">
            <div className="flex items-center gap-1.5">
              <Heading
                variant="subsection"
                as="h3"
                className="truncate text-base font-bold text-foreground"
              >
                {item.displayName}
              </Heading>
              {item.isVerified ? (
                <Badge variant="success" className="gap-1 px-1.5 py-0 text-[10px]">
                  <CheckCircle2 className="size-3" aria-hidden="true" />
                  <span>{tShowcase("verifiedBadge")}</span>
                </Badge>
              ) : null}
            </div>

            {headline ? (
              <Text
                variant="muted"
                className="line-clamp-2 text-xs leading-relaxed sm:text-sm"
              >
                {headline}
              </Text>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            {locationText ? (
              <span className="inline-flex items-center gap-1">
                <MapPin className="size-3.5 text-brand" aria-hidden="true" />
                <span>{locationText}</span>
              </span>
            ) : null}
            {item.yearsOfExperience > 0 ? (
              <span className="inline-flex items-center gap-1 font-numeric">
                <Briefcase className="size-3.5 text-brand" aria-hidden="true" />
                <span>
                  {tShowcase("yearsExp", { years: item.yearsOfExperience })}
                </span>
              </span>
            ) : null}
          </div>

          {item.skills.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {item.skills.map((skill) => (
                <span
                  key={skill}
                  className="rounded-md border border-border/80 bg-surface/85 px-2 py-0.5 text-[11px] text-foreground/90"
                >
                  {skill}
                </span>
              ))}
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-end border-t border-border/70 pt-3">
          <Button asChild size="sm" variant="brand" className="h-8 gap-1.5 px-3.5 text-xs">
            <Link
              href={`${ROUTES.providers}/${item.slug}`}
              tabIndex={isActive ? 0 : -1}
            >
              <span>{tShowcase("viewProfile")}</span>
              <ArrowRight
                className="size-3.5 rtl:rotate-180"
                aria-hidden="true"
              />
            </Link>
          </Button>
        </div>
      </div>
    </article>
  );
}
