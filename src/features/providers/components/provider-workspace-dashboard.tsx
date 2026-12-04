"use client";

import * as React from "react";
import {
  AlertCircle,
  Briefcase,
  Edit3,
  Eye,
  MapPin,
  Rocket,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { FadeIn } from "@/components/shared/motion-primitives";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import { Heading, Text } from "@/components/ui/typography";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import { ProviderIdentityVerificationCard } from "@/features/identity-verification";
import { ProviderPaymentMethodsManager } from "@/features/payments/components/provider-payment-methods-manager";
import type { CityCatalogItem } from "@/features/users/types";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import { toggleProviderStatusAction } from "../actions";
import type { ProviderOnboardingStageId } from "../onboarding";
import type {
  ProviderCategoryOption,
  ProviderWorkspaceViewModel,
} from "../types";
import { ProviderOnboardingJourney } from "./provider-onboarding-journey";
import { ProviderQualificationsManager } from "./provider-qualifications-manager";
import { ProviderReadinessChecklist } from "./provider-readiness-checklist";

export interface ProviderWorkspaceDashboardProps {
  workspace: ProviderWorkspaceViewModel;
  categories: readonly ProviderCategoryOption[];
  categoriesWithSubcategories?: readonly CategoryWithSubcategories[];
  citiesCatalog: readonly CityCatalogItem[];
  locale: Locale;
  initialStage?: ProviderOnboardingStageId;
}

export function ProviderWorkspaceDashboard({
  workspace,
  categories,
  categoriesWithSubcategories,
  citiesCatalog,
  locale,
  initialStage,
}: ProviderWorkspaceDashboardProps) {
  const tProvider = useTranslations("ProviderProfile");
  const tServices = useTranslations("Services");
  const [isAvailable, setIsAvailable] = React.useState(workspace.isAvailable);
  const [isPublished, setIsPublished] = React.useState(workspace.isPublished);
  const [isToggling, setIsToggling] = React.useState(false);
  const [toggleError, setToggleError] = React.useState<string | null>(null);
  // Keep user inside the guided onboarding journey whenever they do not yet
  // have a published provider profile (new activation or saved unpublished draft),
  // or when an explicit onboarding stage was requested, so saving Step 1 or
  // refreshing `/workspace` resumes seamlessly without unmounting the wizard.
  const [stayInOnboardingJourney, setStayInOnboardingJourney] = React.useState(
    !workspace.hasProviderProfile ||
      !workspace.isPublished ||
      Boolean(initialStage),
  );

  React.useEffect(() => {
    setIsAvailable(workspace.isAvailable);
    setIsPublished(workspace.isPublished);
  }, [workspace.isAvailable, workspace.isPublished]);

  const normalizedCategories: readonly CategoryWithSubcategories[] =
    React.useMemo(
      () =>
        categoriesWithSubcategories ??
        categories.map((cat, idx) => ({
          id: cat.id,
          slug: cat.slug,
          nameAr: cat.nameAr,
          nameEn: cat.nameEn,
          descriptionAr: null,
          descriptionEn: null,
          iconName: null,
          sortOrder: idx,
          isActive: true,
          subcategories: [],
        })),
      [categories, categoriesWithSubcategories],
    );

  // Keep the user in the guided interactive Provider Onboarding Journey while
  // onboarding is unpublished (or an explicit stage is targeted) until they
  // explicitly save-and-leave or navigate elsewhere.
  if (stayInOnboardingJourney) {
    return (
      <ProviderOnboardingJourney
        workspace={workspace}
        categories={normalizedCategories}
        citiesCatalog={citiesCatalog}
        locale={locale}
        initialStage={initialStage}
        onLeaveJourney={() => setStayInOnboardingJourney(false)}
      />
    );
  }

  const handleToggle = async (updates: {
    isAvailable?: boolean;
    isPublished?: boolean;
  }) => {
    setToggleError(null);
    setIsToggling(true);
    try {
      const result = await toggleProviderStatusAction(updates, locale);
      if (result.success) {
        setIsAvailable(result.data.isAvailable);
        setIsPublished(result.data.isPublished);
      } else {
        // Revert optimistic UI state if server blocked publication due to missing requirements
        setIsAvailable(workspace.isAvailable);
        setIsPublished(workspace.isPublished);
        setToggleError(result.error.message);
      }
    } finally {
      setIsToggling(false);
    }
  };

  const initials = getProfileInitials(workspace.displayName);
  const headline =
    locale === "ar"
      ? workspace.headlineAr || workspace.headlineEn
      : workspace.headlineEn || workspace.headlineAr;

  const deliveryLabel =
    workspace.deliveryPreference === "in_person"
      ? tProvider("deliveryTypes.in_person")
      : workspace.deliveryPreference === "remote"
        ? tProvider("deliveryTypes.remote")
        : tProvider("deliveryTypes.both");

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <Heading variant="page">{tProvider("workspaceTitle")}</Heading>
          <Text variant="muted">{tProvider("workspaceSubtitle")}</Text>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={ROUTES.provider.services}>
              <Briefcase className="size-4" aria-hidden="true" />
              <span>{tServices("providerServicesTitle")}</span>
            </Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={`${ROUTES.providers}/${workspace.slug}`}>
              <Eye className="size-4" aria-hidden="true" />
              <span>{tProvider("viewPublicProfileButton")}</span>
            </Link>
          </Button>
          <Button asChild size="sm">
            <Link href={ROUTES.provider.profile}>
              <Edit3 className="size-4" aria-hidden="true" />
              <span>{tProvider("editProviderButton")}</span>
            </Link>
          </Button>
        </div>
      </div>

      {/* Resume Guided Onboarding Banner when Draft Profile Is Unpublished */}
      {!isPublished && (
        <FadeIn>
          <Card
            data-resume-onboarding-banner="true"
            className="border-brand/35 bg-emerald-card-gradient shadow-xs"
          >
            <CardContent className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Rocket className="size-4 text-primary" aria-hidden="true" />
                  <span className="text-sm font-semibold text-foreground">
                    {tProvider("onboarding.resumeBannerTitle", {
                      percentage: workspace.onboardingReadiness.percentage,
                    })}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {workspace.onboardingReadiness.isReadyToPublish
                    ? tProvider("onboarding.resumeBannerReadyDesc")
                    : tProvider("onboarding.resumeBannerIncompleteDesc", {
                        completed:
                          workspace.onboardingReadiness.completedRequiredCount,
                        total: workspace.onboardingReadiness.totalRequiredCount,
                      })}
                </p>
              </div>
              <Button asChild size="sm" className="shrink-0 gap-1.5">
                <Link href={ROUTES.provider.profile}>
                  <Rocket className="size-3.5" aria-hidden="true" />
                  <span>{tProvider("onboarding.resumeBannerCta")}</span>
                </Link>
              </Button>
            </CardContent>
          </Card>
        </FadeIn>
      )}

      {toggleError && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription>{toggleError}</AlertDescription>
        </Alert>
      )}

      {/* Centralized Provider Readiness Progress */}
      <FadeIn>
        <ProviderReadinessChecklist
          readiness={workspace.readiness}
          locale={locale}
          variant="dashboard"
          context="workspace"
        />
      </FadeIn>

      {/* Provider Summary & Quick Visibility/Availability Controls */}
      <FadeIn delay={0.05}>
        <div className="grid gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardContent className="p-6">
              <div className="flex flex-col sm:flex-row sm:items-start gap-5">
                <Avatar size="xl" className="size-20 text-xl ring-2 ring-border">
                  {workspace.accountAvatarUrl ? (
                    <AvatarImage
                      src={workspace.accountAvatarUrl}
                      alt={workspace.displayName}
                    />
                  ) : null}
                  <AvatarFallback>{initials}</AvatarFallback>
                </Avatar>

                <div className="flex-1 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <Heading variant="section" as="h2">
                      {workspace.displayName}
                    </Heading>
                    <Badge
                      variant={
                        workspace.verificationStatus === "verified"
                          ? "success"
                          : "secondary"
                      }
                    >
                      {workspace.verificationStatus === "verified"
                        ? tProvider("status.verified")
                        : tProvider("status.unverified")}
                    </Badge>
                    <Badge variant={isPublished ? "default" : "outline"}>
                      {isPublished
                        ? tProvider("status.published")
                        : tProvider("status.draft")}
                    </Badge>
                  </div>

                  {headline && (
                    <Text className="font-medium text-foreground">
                      {headline}
                    </Text>
                  )}

                  <div className="flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
                    {workspace.primarySpecialization && (
                      <span className="inline-flex items-center gap-1.5">
                        <Briefcase className="size-3.5 text-primary" />
                        <span>{workspace.primarySpecialization}</span>
                      </span>
                    )}
                    {(workspace.city || workspace.area) && (
                      <span className="inline-flex items-center gap-1.5">
                        <MapPin className="size-3.5 text-primary" />
                        <span>
                          {[workspace.city, workspace.area]
                            .filter(Boolean)
                            .join(" — ")}
                        </span>
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1.5">
                      <Sparkles className="size-3.5 text-primary" />
                      <span>{deliveryLabel}</span>
                    </span>
                  </div>

                  {workspace.skills.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {workspace.skills.map((skill) => (
                        <Badge key={skill} variant="secondary" className="text-xs">
                          {skill}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">
                {tProvider("form.visibilitySectionTitle")}
              </CardTitle>
              <CardDescription>
                {tProvider("form.visibilitySectionDesc")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-surface/60 p-3">
                <div className="space-y-0.5">
                  <span className="text-xs font-semibold text-foreground block">
                    {tProvider("form.isAvailableLabel")}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {isAvailable
                      ? tProvider("status.available")
                      : tProvider("status.unavailable")}
                  </span>
                </div>
                <Switch
                  aria-label={tProvider("form.isAvailableLabel")}
                  checked={isAvailable}
                  disabled={isToggling}
                  onCheckedChange={(checked) => {
                    setIsAvailable(checked);
                    void handleToggle({ isAvailable: checked });
                  }}
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-md border border-border bg-surface/60 p-3">
                <div className="space-y-0.5">
                  <span className="text-xs font-semibold text-foreground block">
                    {tProvider("form.isPublishedLabel")}
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    {isPublished
                      ? tProvider("status.published")
                      : tProvider("status.draft")}
                  </span>
                </div>
                <Switch
                  aria-label={tProvider("form.isPublishedLabel")}
                  checked={isPublished}
                  disabled={isToggling}
                  onCheckedChange={(checked) => {
                    setIsPublished(checked);
                    void handleToggle({ isPublished: checked });
                  }}
                />
              </div>

              <div className="rounded-md border border-border bg-surface p-3 text-xs text-muted-foreground flex items-start gap-2">
                <ShieldCheck
                  className="size-4 shrink-0 text-primary mt-0.5"
                  aria-hidden="true"
                />
                <span>{tProvider("singleAccountCalloutBody")}</span>
              </div>
            </CardContent>
          </Card>
        </div>
      </FadeIn>

      {/* Provider Identity Verification (Separate from Qualifications) */}
      <FadeIn delay={0.07}>
        <ProviderIdentityVerificationCard
          locale={locale}
          hasProviderProfile={workspace.hasProviderProfile}
        />
      </FadeIn>

      {/* Local Transfer Receiving Methods Manager (T-050) */}
      <FadeIn delay={0.08}>
        <ProviderPaymentMethodsManager
          locale={locale}
          initialMethods={workspace.paymentMethods}
        />
      </FadeIn>

      {/* Qualifications Manager */}
      <FadeIn delay={0.1}>
        <ProviderQualificationsManager
          locale={locale}
          initialQualifications={workspace.qualifications}
        />
      </FadeIn>
    </div>
  );
}
