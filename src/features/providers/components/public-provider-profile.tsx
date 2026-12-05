"use client";

import * as React from "react";
import Image from "next/image";
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Briefcase,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  EyeOff,
  FolderKanban,
  GraduationCap,
  Layers,
  MapPin,
  Share2,
  ShieldCheck,
  Sparkles,
  Star,
  Tag,
  Wrench,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";

import { CardHoverSurface } from "@/components/shared/card-hover-surface";
import { RefreshableSectionBoundary } from "@/components/shared/component-error-boundary";
import {
  FadeIn,
  StateTransition,
} from "@/components/shared/motion-primitives";
import { shouldBypassImageOptimization } from "@/lib/utils/image";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Heading, Text } from "@/components/ui/typography";
import { ProviderFavoriteButton } from "@/features/favorites/components/provider-favorite-button";
import { SafetyReportDialog } from "@/features/safety-reports/components/safety-report-dialog";
import type { FavoriteBatchContext } from "@/features/favorites/types";
import { formatServicePrice } from "@/features/services/utils";
import { formatProfileDate, getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { MOTION_TRANSITION, REDUCED_MOTION_TRANSITION } from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { PublicProviderProfileViewModel } from "../types";
import { ProviderContactActions } from "./provider-contact-actions";
import {
  ProviderPortfolioGallery,
  type NormalizedGalleryPortfolioItem,
} from "./provider-portfolio-gallery";

export interface PublicProviderProfileProps {
  profile: PublicProviderProfileViewModel;
  favoriteContext?: FavoriteBatchContext;
  locale: Locale;
}

type ProfileSectionTab =
  | "all"
  | "services"
  | "portfolio"
  | "credentials"
  | "reviews";

const LONG_BIO_THRESHOLD = 420;

export function PublicProviderProfile({
  profile,
  favoriteContext,
  locale,
}: PublicProviderProfileProps) {
  const tProvider = useTranslations("ProviderProfile");
  const tUser = useTranslations("UserProfile");
  const prefersReducedMotion = Boolean(useReducedMotion());

  const [copied, setCopied] = React.useState(false);
  const [activeTab, setActiveTab] = React.useState<ProfileSectionTab>("all");
  const [isBioExpanded, setIsBioExpanded] = React.useState(false);

  const handleShare = React.useCallback(async () => {
    if (typeof window !== "undefined" && navigator?.clipboard) {
      try {
        await navigator.clipboard.writeText(window.location.href);
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
      } catch {
        // Fallback gracefully if clipboard access denied
      }
    }
  }, []);

  const handleJumpToServices = React.useCallback(() => {
    if (activeTab !== "all" && activeTab !== "services") {
      setActiveTab("services");
    }
    if (typeof window !== "undefined") {
      window.requestAnimationFrame(() => {
        document
          .getElementById("services")
          ?.scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth" });
      });
    }
  }, [activeTab, prefersReducedMotion]);

  const initials = getProfileInitials(profile.displayName);

  const headline =
    locale === "ar"
      ? profile.headlineAr || profile.headlineEn
      : profile.headlineEn || profile.headlineAr;

  const biography =
    locale === "ar"
      ? profile.bioAr || profile.bioEn
      : profile.bioEn || profile.bioAr;

  const isLongBio = Boolean(biography && biography.length > LONG_BIO_THRESHOLD);

  const categoryName = profile.primaryCategory
    ? locale === "ar"
      ? profile.primaryCategory.nameAr
      : profile.primaryCategory.nameEn
    : null;

  const deliveryLabel =
    profile.deliveryPreference === "in_person"
      ? tProvider("deliveryTypes.in_person")
      : profile.deliveryPreference === "remote"
        ? tProvider("deliveryTypes.remote")
        : tProvider("deliveryTypes.both");

  const deliveryDesc =
    profile.deliveryPreference === "in_person"
      ? tProvider("deliveryTypes.in_personDesc")
      : profile.deliveryPreference === "remote"
        ? tProvider("deliveryTypes.remoteDesc")
        : tProvider("deliveryTypes.bothDesc");

  const locationDisplay = [profile.city, profile.area]
    .filter(Boolean)
    .join(" — ");

  const joinedDate = formatProfileDate(profile.createdAt, locale);

  const portfolioItems = React.useMemo(
    () => profile.portfolioItems ?? [],
    [profile.portfolioItems],
  );
  const reviews = profile.reviews ?? [];

  const galleryItems = React.useMemo<NormalizedGalleryPortfolioItem[]>(
    () =>
      portfolioItems.map((item) => ({
        id: item.id,
        title:
          locale === "ar" ? item.titleAr : item.titleEn || item.titleAr,
        description:
          (locale === "ar"
            ? item.descriptionAr
            : item.descriptionEn || item.descriptionAr) || null,
        imageUrl: item.coverImageUrl || null,
        completedAt: item.completedAt ?? null,
        projectUrl: item.projectUrl ?? null,
      })),
    [portfolioItems, locale],
  );

  const tabs: ReadonlyArray<{
    id: ProfileSectionTab;
    label: string;
  }> = [
    { id: "all", label: tProvider("publicProfile.tabOverview") },
    {
      id: "services",
      label: tProvider("publicProfile.servicesCount", {
        count: profile.services.length,
      }),
    },
    {
      id: "portfolio",
      label: tProvider("publicProfile.portfolioCount", {
        count: portfolioItems.length,
      }),
    },
    {
      id: "credentials",
      label: tProvider("publicProfile.tabCredentials", {
        count: profile.qualifications.length,
      }),
    },
    {
      id: "reviews",
      label: tProvider("publicProfile.reviewsCount", {
        count: reviews.length,
      }),
    },
  ];

  const showAbout = activeTab === "all";
  const showServices = activeTab === "all" || activeTab === "services";
  const showPortfolio = activeTab === "all" || activeTab === "portfolio";
  const showCredentials = activeTab === "all" || activeTab === "credentials";
  const showReviews = activeTab === "all" || activeTab === "reviews";

  return (
    <div className="space-y-8">
      {/* Top Navigation & Quick Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <Button asChild variant="ghost" size="sm">
          <Link href={ROUTES.providers}>
            <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
            <span>{tProvider("publicProfile.backToDirectory")}</span>
          </Link>
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          {categoryName && profile.primaryCategory && (
            <Button
              asChild
              variant="outline"
              size="sm"
              className="gap-1.5 border-border/90 bg-card/75 hover:border-brand/45 hover:bg-surface/80"
            >
              <Link href={`${ROUTES.categories}/${profile.primaryCategory.slug}`}>
                <Tag className="size-3.5 text-brand" aria-hidden="true" />
                <span>{categoryName}</span>
              </Link>
            </Button>
          )}

          {profile.isPublished && !profile.isOwnerPreview && (
            <ProviderFavoriteButton
              providerId={profile.id}
              providerName={profile.displayName}
              initialIsFavorited={Boolean(
                favoriteContext?.favoriteIds.includes(profile.id),
              )}
              isAuthenticated={Boolean(favoriteContext?.isAuthenticated)}
              currentUserId={favoriteContext?.currentUserId ?? null}
              isOwnProfile={
                profile.isOwnerPreview ||
                (Boolean(favoriteContext?.ownProviderId) &&
                  favoriteContext?.ownProviderId === profile.id)
              }
              locale={locale}
              variant="button"
            />
          )}

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleShare}
            className="gap-1.5 border-border/90 bg-card/75 hover:border-brand/45 hover:bg-surface/80"
          >
            {copied ? (
              <Check className="size-3.5 text-brand" aria-hidden="true" />
            ) : (
              <Share2 className="size-3.5" aria-hidden="true" />
            )}
            <span>
              {copied
                ? tProvider("publicProfile.linkCopied")
                : tProvider("publicProfile.shareProfile")}
            </span>
          </Button>

          {profile.isPublished && !profile.isOwnerPreview && (
            <SafetyReportDialog
              targetType="provider_profile"
              targetId={profile.id}
              locale={locale}
            />
          )}

          {profile.isOwnerPreview && (
            <Button asChild size="sm" variant="brand">
              <Link href={ROUTES.provider.profile}>
                {tProvider("publicProfile.editProfile")}
              </Link>
            </Button>
          )}
        </div>
      </div>

      {/* Private Owner Draft Preview Notice */}
      {profile.isOwnerPreview && (
        <FadeIn>
          <Alert variant="warning">
            <EyeOff className="size-4" aria-hidden="true" />
            <AlertTitle>
              {tProvider("status.draftPreviewBannerTitle")}
            </AlertTitle>
            <AlertDescription className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-1">
              <span>{tProvider("status.draftPreviewBannerDesc")}</span>
              <Button asChild size="sm" variant="outline">
                <Link href={ROUTES.provider.root}>
                  {tProvider("backToWorkspaceButton")}
                </Link>
              </Button>
            </AlertDescription>
          </Alert>
        </FadeIn>
      )}

      {/* Elevated Emerald Hero Profile Header Card */}
      <FadeIn>
        <Card className="relative overflow-hidden border-border/90 bg-emerald-card-gradient shadow-md">
          {/* Layered Deep Emerald Cover Presentation */}
          <div className="relative h-32 sm:h-40 w-full overflow-hidden border-b border-border/75 bg-emerald-surface-gradient">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage:
                  "radial-gradient(ellipse 62% 85% at 85% 20%, color-mix(in srgb, var(--scene-accent-light) 26%, transparent), transparent 68%), radial-gradient(ellipse 55% 75% at 18% 90%, color-mix(in srgb, var(--scene-ambient-light) 26%, transparent), transparent 72%)",
              }}
            />
            {/* Subtle emerald architectural grid veil */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 opacity-[0.06] dark:opacity-[0.09]"
              style={{
                backgroundImage:
                  "linear-gradient(to right, var(--scene-accent-light) 1px, transparent 1px), linear-gradient(to bottom, var(--scene-accent-light) 1px, transparent 1px)",
                backgroundSize: "44px 44px",
              }}
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-brand/50 to-transparent"
            />
          </div>

          <CardContent className="relative z-10 p-6 sm:p-8 -mt-14 sm:-mt-16 space-y-6">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="flex flex-col sm:flex-row sm:items-end gap-5">
                <Avatar
                  size="xl"
                  className="size-24 sm:size-28 text-2xl font-bold ring-4 ring-card bg-surface shadow-lg shrink-0"
                >
                  {profile.avatarUrl ? (
                    <AvatarImage
                      src={profile.avatarUrl}
                      alt={profile.displayName}
                    />
                  ) : null}
                  <AvatarFallback className="text-2xl font-bold">
                    {initials}
                  </AvatarFallback>
                </Avatar>

                <div className="space-y-2.5 pt-2 sm:pt-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Heading
                      variant="page"
                      as="h1"
                      className="text-2xl sm:text-3xl font-bold text-foreground"
                    >
                      {profile.displayName}
                    </Heading>
                    <Badge
                      variant={
                        profile.verificationStatus === "verified"
                          ? "success"
                          : "secondary"
                      }
                    >
                      {profile.verificationStatus === "verified" ? (
                        <CheckCircle2
                          className="size-3.5 me-1"
                          aria-hidden="true"
                        />
                      ) : null}
                      {profile.verificationStatus === "verified"
                        ? tProvider("status.verified")
                        : tProvider("status.unverified")}
                    </Badge>
                    <Badge
                      variant={profile.isAvailable ? "brand" : "outline"}
                    >
                      {profile.isAvailable
                        ? tProvider("status.available")
                        : tProvider("status.unavailable")}
                    </Badge>
                    {profile.rating !== null && profile.rating !== undefined && (
                      <Badge
                        variant="secondary"
                        className="gap-1 border border-brand/25 bg-brand-subtle/80 text-brand-text font-semibold"
                      >
                        <Star
                          className="size-3 fill-brand text-brand"
                          aria-hidden="true"
                        />
                        <span className="font-numeric">{profile.rating}</span>
                        {Boolean(profile.reviewCount) && (
                          <span className="text-muted-foreground font-normal font-numeric">
                            ({profile.reviewCount})
                          </span>
                        )}
                      </Badge>
                    )}
                  </div>

                  {headline && (
                    <Text className="text-base font-medium text-foreground/95 max-w-3xl leading-relaxed">
                      {headline}
                    </Text>
                  )}

                  <div className="flex flex-wrap items-center gap-3 pt-0.5">
                    {categoryName && (
                      <Badge
                        variant="outline"
                        className="border-brand/30 bg-brand-subtle/50 font-medium text-brand-text"
                      >
                        {categoryName}
                      </Badge>
                    )}
                    {profile.primarySpecialization && (
                      <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                        <Briefcase
                          className="size-4 text-brand shrink-0"
                          aria-hidden="true"
                        />
                        <span>{profile.primarySpecialization}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* Header Primary Request Action Button (reflects ownership, availability & published services) */}
              <div className="flex items-center gap-3 shrink-0">
                {profile.isOwner || profile.isOwnerPreview ? (
                  <Button asChild size="lg" variant="outline">
                    <Link href={ROUTES.provider.services}>
                      {tProvider("publicProfile.manageServicesAction")}
                    </Link>
                  </Button>
                ) : !profile.isAvailable ? (
                  <Button
                    type="button"
                    size="lg"
                    variant="outline"
                    disabled
                    className="opacity-70"
                  >
                    {tProvider("status.unavailable")}
                  </Button>
                ) : profile.services.length === 0 ? (
                  <Button
                    type="button"
                    size="lg"
                    variant="outline"
                    disabled
                    className="opacity-75"
                  >
                    {tProvider("publicProfile.emptyServicesTitle")}
                  </Button>
                ) : profile.services.length === 1 && profile.services[0] ? (
                  <Button
                    asChild
                    size="lg"
                    variant="brand"
                    className="shadow-[var(--glow-turquoise-md)]"
                  >
                    <Link
                      href={`/customer/requests/new?serviceId=${encodeURIComponent(profile.services[0].id)}`}
                    >
                      {tProvider("publicProfile.requestServiceAction")}
                    </Link>
                  </Button>
                ) : (
                  <Button
                    asChild
                    size="lg"
                    variant="brand"
                    className="shadow-[var(--glow-turquoise-md)]"
                    onClick={handleJumpToServices}
                  >
                    <a href="#services">
                      {tProvider("publicProfile.requestServiceAction")}
                    </a>
                  </Button>
                )}
              </div>
            </div>

            <Separator />

            {/* Metadata Highlights Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 text-sm">
              <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-surface/55 p-3.5">
                <MapPin
                  className="size-4 text-brand shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-0.5 min-w-0">
                  <span className="text-xs text-muted-foreground block">
                    {tProvider("publicProfile.locationLabel")}
                  </span>
                  <span className="font-medium text-foreground block truncate">
                    {locationDisplay || tUser("notProvided")}
                  </span>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-surface/55 p-3.5">
                <Sparkles
                  className="size-4 text-brand shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-0.5 min-w-0">
                  <span className="text-xs text-muted-foreground block">
                    {tProvider("publicProfile.deliveryModeLabel")}
                  </span>
                  <span className="font-medium text-foreground block">
                    {deliveryLabel}
                  </span>
                  <span className="text-[11px] text-muted-foreground block leading-relaxed">
                    {deliveryDesc}
                  </span>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-surface/55 p-3.5">
                <Award
                  className="size-4 text-brand shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-0.5 min-w-0">
                  <span className="text-xs text-muted-foreground block">
                    {tProvider("publicProfile.experienceLabel")}
                  </span>
                  <span className="font-medium text-foreground font-numeric block">
                    {tProvider("form.yearsOfExperienceUnit", {
                      years: profile.yearsOfExperience,
                    })}
                  </span>
                </div>
              </div>

              <div className="flex items-start gap-3 rounded-xl border border-border/80 bg-surface/55 p-3.5">
                <Calendar
                  className="size-4 text-brand shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="space-y-0.5 min-w-0">
                  <span className="text-xs text-muted-foreground block">
                    {tProvider("publicProfile.memberSinceLabel")}
                  </span>
                  <span className="font-medium text-foreground block">
                    {joinedDate}
                  </span>
                </div>
              </div>
            </div>

            {/* Separate Public Trust Dimensions (WP06 — never merged into a single misleading score) */}
            <div
              className="rounded-xl border border-border/80 bg-surface/40 p-4 space-y-3"
              data-public-trust-dimensions="true"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-foreground">
                  {tProvider("trustMetrics.sectionTitle")}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {profile.trustMetrics?.calculationPeriod &&
                  profile.trustMetrics.calculationPeriod !== "all_time"
                    ? tProvider("trustMetrics.periodRolling", {
                        period: profile.trustMetrics.calculationPeriod,
                      })
                    : tProvider("trustMetrics.periodAllTime")}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-3 text-xs">
                <div className="rounded-lg border border-border/70 bg-background/70 p-3 space-y-1">
                  <span className="text-[11px] text-muted-foreground block">
                    {tProvider("trustMetrics.identityDimensionLabel")}
                  </span>
                  <span className="font-semibold text-foreground block">
                    {profile.trustMetrics?.identityVerificationStatus === "approved"
                      ? tProvider("status.verified")
                      : tProvider("status.unverified")}
                  </span>
                  <p className="text-[10px] leading-relaxed text-muted-foreground">
                    {profile.verificationStatus === "verified"
                      ? tProvider("publicProfile.verifiedProviderDesc")
                      : tProvider("publicProfile.unverifiedProviderDesc")}
                  </p>
                  <p className="text-[10px] leading-relaxed text-muted-foreground">
                    {tProvider("trustMetrics.identityNonGuaranteeNote")}
                  </p>
                </div>

                <div className="rounded-lg border border-border/70 bg-background/70 p-3 space-y-1">
                  <span className="text-[11px] text-muted-foreground block">
                    {tProvider("trustMetrics.successRateLabel")}
                  </span>
                  {profile.trustMetrics?.hasSufficientSample &&
                  profile.trustMetrics.successRatePercent !== null ? (
                    <>
                      <span className="text-base font-bold text-success-subtle-foreground font-numeric block">
                        {profile.trustMetrics.successRatePercent}%
                      </span>
                      <p className="text-[10px] text-muted-foreground font-numeric">
                        {tProvider("trustMetrics.basedOnFinalized", {
                          count: profile.trustMetrics.eligibleFinalizedCount,
                        })}
                      </p>
                    </>
                  ) : (
                    <span className="font-medium text-muted-foreground block leading-relaxed">
                      {tProvider("trustMetrics.insufficientSample")}
                    </span>
                  )}
                </div>

                <div className="rounded-lg border border-border/70 bg-background/70 p-3 space-y-1">
                  <span className="text-[11px] text-muted-foreground block">
                    {tProvider("trustMetrics.completedCountLabel")}
                  </span>
                  <span className="text-base font-bold text-foreground font-numeric block">
                    {profile.trustMetrics?.successfulCount ?? 0}
                  </span>
                  <p className="text-[10px] text-muted-foreground">
                    {profile.rating !== null && profile.reviewCount > 0
                      ? tProvider("trustMetrics.ratingSummary", {
                          rating: profile.rating.toFixed(1),
                          reviews: profile.reviewCount,
                        })
                      : tProvider("directory.noReviewsYet")}
                  </p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </FadeIn>

      {/* Main Content Grid */}
      <div className="grid gap-8 lg:grid-cols-3 items-start">
        {/* Primary Sections Column */}
        <div className="lg:col-span-2 space-y-6 min-w-0">
          {/* Interactive Section Filter Bar (Defaults to Overview so all content is immediately visible) */}
          <div
            role="tablist"
            aria-label={tProvider("publicProfile.tabsLabel")}
            className="flex flex-wrap items-center gap-1.5 rounded-xl border border-border/85 bg-surface/65 p-1.5 backdrop-blur-xs"
          >
            {tabs.map((tab) => {
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    "relative rounded-lg px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isSelected
                      ? "text-brand-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {isSelected ? (
                    <motion.span
                      layoutId="provider-profile-active-tab"
                      transition={
                        prefersReducedMotion
                          ? REDUCED_MOTION_TRANSITION
                          : MOTION_TRANSITION.fast
                      }
                      className="absolute inset-0 rounded-lg bg-brand shadow-[var(--glow-turquoise-sm)]"
                      aria-hidden="true"
                    />
                  ) : null}
                  <span className="relative z-10">{tab.label}</span>
                </button>
              );
            })}
          </div>

          <StateTransition stateKey={`profile-tab:${activeTab}`} className="space-y-6">
            {/* 1. Biography (with Motion expandable toggle only for long biographies) */}
            {showAbout && (
              <Card className="border-border/90 bg-emerald-card-gradient shadow-xs">
                <CardHeader>
                  <CardTitle className="text-lg">
                    {tProvider("publicProfile.aboutSectionTitle")}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-3">
                  {biography ? (
                    <>
                      <Text
                        className={cn(
                          "whitespace-pre-line leading-relaxed text-foreground/95 text-sm sm:text-base",
                          isLongBio && !isBioExpanded && "line-clamp-5",
                        )}
                      >
                        {biography}
                      </Text>
                      {isLongBio && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setIsBioExpanded((prev) => !prev)}
                          aria-expanded={isBioExpanded}
                          className="gap-1.5 px-2.5 text-xs text-brand-text hover:bg-brand-subtle hover:text-brand-text"
                        >
                          <span>
                            {isBioExpanded
                              ? tProvider("publicProfile.showLess")
                              : tProvider("publicProfile.readMore")}
                          </span>
                          <ChevronDown
                            className={cn(
                              "size-3.5 transition-transform duration-200",
                              isBioExpanded && "rotate-180",
                            )}
                            aria-hidden="true"
                          />
                        </Button>
                      )}
                    </>
                  ) : (
                    <Text variant="muted" className="italic">
                      {tProvider("publicProfile.emptyBio")}
                    </Text>
                  )}
                </CardContent>
              </Card>
            )}

            {/* 2. Published Services Section */}
            {showServices && (
              <Card
                id="services"
                className="scroll-mt-24 border-border/90 bg-emerald-card-gradient shadow-xs"
              >
                <CardHeader className="flex flex-row items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Layers className="size-5 text-brand" aria-hidden="true" />
                    <CardTitle className="text-lg">
                      {tProvider("publicProfile.servicesSectionTitle")}
                    </CardTitle>
                  </div>
                  {profile.services.length > 0 && (
                    <Badge
                      variant="secondary"
                      className="font-numeric border border-brand/20 bg-brand-subtle/75 text-brand-text"
                    >
                      {profile.services.length}
                    </Badge>
                  )}
                </CardHeader>
                <CardContent>
                  {profile.services.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border bg-surface/35 p-8 text-center space-y-2">
                      <Heading variant="subsection" as="h3" className="text-base">
                        {tProvider("publicProfile.emptyServicesTitle")}
                      </Heading>
                      <Text variant="muted" className="text-sm max-w-md mx-auto">
                        {tProvider("publicProfile.emptyServicesDesc")}
                      </Text>
                    </div>
                  ) : (
                    <div className="grid gap-4 sm:grid-cols-2">
                      {profile.services.map((service) => {
                        const serviceTitle =
                          locale === "ar"
                            ? service.titleAr
                            : service.titleEn || service.titleAr;
                        const serviceDesc =
                          locale === "ar"
                            ? service.descriptionAr
                            : service.descriptionEn || service.descriptionAr;

                        const formattedPrice = formatServicePrice(
                          service.priceAmount,
                          service.currencyCode,
                          service.pricingUnit ?? null,
                          locale,
                          service.pricingModel,
                        );

                        return (
                          <CardHoverSurface
                            key={service.id}
                            className="h-full"
                          >
                            <Card className="h-full flex flex-col justify-between overflow-hidden border-border/90 bg-surface/45 transition-[border-color,box-shadow] duration-200 group-hover/card:border-brand/45 group-hover/card:shadow-md">
                              {service.coverImageUrl ? (
                                <Link
                                  href={`${ROUTES.services}/${service.id}`}
                                  className="block relative aspect-[16/9] w-full overflow-hidden bg-surface border-b border-border/70"
                                >
                                  <Image
                                    src={service.coverImageUrl}
                                    alt={serviceTitle}
                                    fill
                                    sizes="(max-width: 640px) 100vw, 50vw"
                                    unoptimized={shouldBypassImageOptimization(
                                      service.coverImageUrl,
                                    )}
                                    className="object-cover transition-transform duration-300 motion-reduce:transition-none group-hover/card:scale-[1.03]"
                                  />
                                </Link>
                              ) : null}

                              <CardContent className="p-4 sm:p-5 space-y-3 flex-1 flex flex-col justify-between">
                                <div className="space-y-1.5">
                                  <div className="flex items-start justify-between gap-2">
                                    <Link
                                      href={`${ROUTES.services}/${service.id}`}
                                      className="font-semibold text-sm sm:text-base text-foreground hover:text-brand-text transition-colors line-clamp-2"
                                    >
                                      {serviceTitle}
                                    </Link>
                                    <Badge
                                      variant="outline"
                                      className="border-brand/25 bg-brand-subtle/50 text-[11px] text-brand-text shrink-0"
                                    >
                                      {tProvider(
                                        `deliveryTypes.${service.deliveryMode === "onsite" ? "in_person" : service.deliveryMode === "remote" ? "remote" : "both"}`,
                                      )}
                                    </Badge>
                                  </div>
                                  <Text
                                    variant="muted"
                                    className="text-xs leading-relaxed line-clamp-2"
                                  >
                                    {serviceDesc}
                                  </Text>
                                </div>

                                <div className="pt-3 flex items-center justify-between gap-2 border-t border-border/70">
                                  <div className="font-numeric text-sm font-bold text-brand-text">
                                    {formattedPrice}
                                  </div>

                                  <Button
                                    asChild
                                    size="sm"
                                    variant={
                                      profile.isAvailable && !profile.isOwner && !profile.isOwnerPreview
                                        ? "brand"
                                        : "outline"
                                    }
                                    className="h-9 gap-1.5"
                                  >
                                    <Link href={`${ROUTES.services}/${service.id}`}>
                                      <span>
                                        {profile.isAvailable && !profile.isOwner && !profile.isOwnerPreview
                                          ? tProvider("publicProfile.requestThisService")
                                          : tProvider("publicProfile.viewServiceDetails")}
                                      </span>
                                      <ArrowRight
                                        className="size-3.5 rtl:rotate-180"
                                        aria-hidden="true"
                                      />
                                    </Link>
                                  </Button>
                                </div>
                              </CardContent>
                            </Card>
                          </CardHoverSurface>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}

            {/* 3. Portfolio Items Gallery Section */}
            {showPortfolio && (
              <Card className="border-border/90 bg-emerald-card-gradient shadow-xs">
                <CardHeader className="flex flex-row items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <FolderKanban
                      className="size-5 text-brand"
                      aria-hidden="true"
                    />
                    <CardTitle className="text-lg">
                      {tProvider("publicProfile.portfolioSectionTitle")}
                    </CardTitle>
                  </div>
                  {portfolioItems.length > 0 && (
                    <Badge
                      variant="secondary"
                      className="font-numeric border border-brand/20 bg-brand-subtle/75 text-brand-text"
                    >
                      {portfolioItems.length}
                    </Badge>
                  )}
                </CardHeader>
                <CardContent>
                  {galleryItems.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border bg-surface/35 p-8 text-center space-y-2">
                      <Heading variant="subsection" as="h3" className="text-base">
                        {tProvider("publicProfile.emptyPortfolioTitle")}
                      </Heading>
                      <Text variant="muted" className="text-sm max-w-md mx-auto">
                        {tProvider("publicProfile.emptyPortfolioDesc")}
                      </Text>
                    </div>
                  ) : (
                    <RefreshableSectionBoundary
                      componentName="ProviderPortfolioGallery"
                      sectionKey="portfolio"
                      variant="card"
                    >
                      <ProviderPortfolioGallery
                        items={galleryItems}
                        locale={locale}
                        columns={2}
                      />
                    </RefreshableSectionBoundary>
                  )}
                </CardContent>
              </Card>
            )}

            {/* 4 & 5. Professional Experience & Qualifications */}
            {showCredentials && (
              <>
                <Card className="border-border/90 bg-emerald-card-gradient shadow-xs">
                  <CardHeader className="flex flex-row items-center justify-between gap-3">
                    <CardTitle className="text-lg">
                      {tProvider("publicProfile.experienceSectionTitle")}
                    </CardTitle>
                    <Badge
                      variant="secondary"
                      className="font-numeric border border-brand/20 bg-brand-subtle/75 text-brand-text"
                    >
                      {tProvider("form.yearsOfExperienceUnit", {
                        years: profile.yearsOfExperience,
                      })}
                    </Badge>
                  </CardHeader>
                  <CardContent>
                    {profile.experienceSummary ? (
                      <Text className="whitespace-pre-line leading-relaxed text-foreground/95 text-sm sm:text-base">
                        {profile.experienceSummary}
                      </Text>
                    ) : (
                      <Text variant="muted" className="italic">
                        {tProvider("publicProfile.emptyExperience")}
                      </Text>
                    )}
                  </CardContent>
                </Card>

                <Card className="border-border/90 bg-emerald-card-gradient shadow-xs">
                  <CardHeader className="flex flex-row items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      <GraduationCap
                        className="size-5 text-brand"
                        aria-hidden="true"
                      />
                      <CardTitle className="text-lg">
                        {tProvider("publicProfile.qualificationsSectionTitle")}
                      </CardTitle>
                    </div>
                    {profile.qualifications.length > 0 && (
                      <Badge
                        variant="secondary"
                        className="font-numeric border border-brand/20 bg-brand-subtle/75 text-brand-text"
                      >
                        {profile.qualifications.length}
                      </Badge>
                    )}
                  </CardHeader>
                  <CardContent>
                    {profile.qualifications.length === 0 ? (
                      <div className="rounded-xl border border-dashed border-border bg-surface/35 p-6 text-center">
                        <Text variant="muted" className="text-sm">
                          {tProvider("publicProfile.emptyQualifications")}
                        </Text>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {profile.qualifications.map((item) => (
                          <div
                            key={item.id}
                            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-border/80 bg-surface/50 p-4"
                          >
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-sm text-foreground">
                                  {item.title}
                                </span>
                                <Badge variant="secondary" className="text-xs">
                                  {tProvider(
                                    `qualifications.type_${item.credentialType}`,
                                  )}
                                </Badge>
                              </div>
                              <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-2">
                                <span>{item.institutionName}</span>
                                {item.issueYear ? (
                                  <span className="font-numeric">
                                    {" "}
                                    · {item.issueYear}
                                  </span>
                                ) : null}
                                {item.hasSupportingDocument && (
                                  <span className="inline-flex items-center gap-1 text-brand-text">
                                    <ShieldCheck
                                      className="size-3.5 text-brand"
                                      aria-hidden="true"
                                    />
                                    <span>
                                      {tProvider(
                                        "publicProfile.documentOnRecord",
                                      )}
                                    </span>
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              {item.verificationStatus === "verified" ? (
                                <Badge variant="success" className="gap-1">
                                  <CheckCircle2
                                    className="size-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>{tProvider("status.verified")}</span>
                                </Badge>
                              ) : (
                                <Badge variant="outline" className="gap-1">
                                  <Clock className="size-3.5" aria-hidden="true" />
                                  <span>{tProvider("status.pending")}</span>
                                </Badge>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </>
            )}

            {/* 6. Real Customer Reviews */}
            {showReviews && (
              <Card className="border-border/90 bg-emerald-card-gradient shadow-xs">
                <CardHeader className="flex flex-row items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Star className="size-5 fill-brand text-brand" aria-hidden="true" />
                    <CardTitle className="text-lg">
                      {tProvider("publicProfile.reviewsSectionTitle")}
                    </CardTitle>
                  </div>
                  {reviews.length > 0 && (
                    <Badge
                      variant="secondary"
                      className="font-numeric border border-brand/20 bg-brand-subtle/75 text-brand-text"
                    >
                      {reviews.length}
                    </Badge>
                  )}
                </CardHeader>
                <CardContent>
                  {reviews.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-border bg-surface/35 p-8 text-center space-y-2">
                      <Heading variant="subsection" as="h3" className="text-base">
                        {tProvider("publicProfile.emptyReviewsTitle")}
                      </Heading>
                      <Text variant="muted" className="text-sm max-w-md mx-auto">
                        {tProvider("publicProfile.emptyReviewsDesc")}
                      </Text>
                    </div>
                  ) : (
                    <div className="space-y-4">
                      {reviews.map((rev) => {
                        const reviewerDisplayName =
                          rev.reviewerName ||
                          tProvider("publicProfile.verifiedClientBadge");

                        return (
                          <div
                            key={rev.id}
                            className="rounded-xl border border-border/80 bg-surface/50 p-4 sm:p-5 space-y-3"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-center gap-3">
                                <Avatar size="sm" className="ring-1 ring-border">
                                  {rev.reviewerAvatarUrl && (
                                    <AvatarImage
                                      src={rev.reviewerAvatarUrl}
                                      alt={reviewerDisplayName}
                                    />
                                  )}
                                  <AvatarFallback className="text-xs font-semibold">
                                    {getProfileInitials(reviewerDisplayName)}
                                  </AvatarFallback>
                                </Avatar>
                                <div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-semibold text-sm text-foreground">
                                      {reviewerDisplayName}
                                    </span>
                                    <Badge
                                      variant="outline"
                                      className="border-brand/25 text-[10px] py-0 text-brand-text"
                                    >
                                      {tProvider(
                                        "publicProfile.verifiedClientBadge",
                                      )}
                                    </Badge>
                                  </div>
                                  <span className="text-xs text-muted-foreground block">
                                    {formatProfileDate(rev.createdAt, locale)}
                                  </span>
                                </div>
                              </div>

                              <div className="flex items-center gap-1 text-brand shrink-0">
                                {Array.from({ length: 5 }).map((_, idx) => (
                                  <Star
                                    key={idx}
                                    className={`size-3.5 ${
                                      idx < rev.rating
                                        ? "fill-brand text-brand"
                                        : "text-muted-foreground/30"
                                    }`}
                                    aria-hidden="true"
                                  />
                                ))}
                              </div>
                            </div>

                            <Text className="text-sm text-foreground/95 leading-relaxed">
                              {rev.comment}
                            </Text>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
          </StateTransition>
        </div>

        {/* Sticky Secondary Sidebar Column */}
        <FadeIn delay={0.08} className="space-y-6 lg:sticky lg:top-24">
          {/* Service Request & Validated Public Contact Card (privacy-gated) */}
          <ProviderContactActions
            provider={{
              id: profile.id,
              slug: profile.slug,
              displayName: profile.displayName,
              avatarUrl: profile.avatarUrl,
              headline,
              city: profile.city,
              isVerified: profile.verificationStatus === "verified",
              isAvailable: profile.isAvailable,
            }}
            phone={profile.contactPhone}
            contactEmail={profile.contactEmail}
            isPhoneVisible={profile.isPhoneVisible}
            isEmailVisible={profile.isEmailVisible}
            isOwner={Boolean(profile.isOwner || profile.isOwnerPreview)}
            hasPublishedServices={profile.services.length > 0}
            providerUserId={profile.userId}
            primaryServiceId={
              profile.services.length === 1
                ? (profile.services[0]?.id ?? null)
                : null
            }
            primaryServiceSlug={
              profile.services.length === 1
                ? (profile.services[0]?.slug ?? null)
                : null
            }
            requestServiceHref="#services"
          />

          {/* Skills & Competencies Card */}
          <Card className="border-border/90 bg-emerald-card-gradient shadow-xs">
            <CardHeader>
              <div className="flex items-center gap-2">
                <Wrench className="size-4 text-brand" aria-hidden="true" />
                <CardTitle className="text-base">
                  {tProvider("publicProfile.skillsSectionTitle")}
                </CardTitle>
              </div>
            </CardHeader>
            <CardContent>
              {profile.skills.length === 0 ? (
                <Text variant="muted" className="text-xs italic">
                  {tProvider("publicProfile.emptySkills")}
                </Text>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {profile.skills.map((skill) => (
                    <Badge
                      key={skill}
                      variant="secondary"
                      className="border border-border/60 bg-surface/85 text-foreground/95 font-normal"
                    >
                      {skill}
                    </Badge>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </FadeIn>
      </div>
    </div>
  );
}
