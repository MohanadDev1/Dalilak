"use client";

import * as React from "react";
import {
  Briefcase,
  Edit3,
  Eye,
  MapPin,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { FadeIn } from "@/components/shared/motion-primitives";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Heading,
  Switch,
  Text,
} from "@/components/ui";
import type { CityCatalogItem } from "@/features/users/types";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import { toggleProviderStatusAction } from "../actions";
import type {
  ProviderCategoryOption,
  ProviderWorkspaceViewModel,
} from "../types";
import { ProviderCompletionCard } from "./provider-completion-card";
import { ProviderProfileForm } from "./provider-profile-form";
import { ProviderQualificationsManager } from "./provider-qualifications-manager";

export interface ProviderWorkspaceDashboardProps {
  workspace: ProviderWorkspaceViewModel;
  categories: readonly ProviderCategoryOption[];
  citiesCatalog: readonly CityCatalogItem[];
  locale: Locale;
}

export function ProviderWorkspaceDashboard({
  workspace,
  categories,
  citiesCatalog,
  locale,
}: ProviderWorkspaceDashboardProps) {
  const tProvider = useTranslations("ProviderProfile");
  const tServices = useTranslations("Services");
  const [isAvailable, setIsAvailable] = React.useState(workspace.isAvailable);
  const [isPublished, setIsPublished] = React.useState(workspace.isPublished);
  const [isToggling, setIsToggling] = React.useState(false);

  // If the authenticated user has not yet activated their provider profile,
  // render the "Become a Service Provider" onboarding form directly.
  if (!workspace.hasProviderProfile) {
    return (
      <ProviderProfileForm
        workspace={workspace}
        categories={categories}
        citiesCatalog={citiesCatalog}
        locale={locale}
      />
    );
  }

  const handleToggle = async (updates: {
    isAvailable?: boolean;
    isPublished?: boolean;
  }) => {
    setIsToggling(true);
    try {
      const result = await toggleProviderStatusAction(updates, locale);
      if (result.success) {
        setIsAvailable(result.data.isAvailable);
        setIsPublished(result.data.isPublished);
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

      {/* Completion Progress */}
      <FadeIn>
        <ProviderCompletionCard completion={workspace.completion} />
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
