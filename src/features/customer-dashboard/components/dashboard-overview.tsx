"use client";

import * as React from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  CheckCircle2,
  MapPin,
  RefreshCw,
  UserCheck,
  UserPen,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { getProfileInitials } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import {
  MOTION_DURATION,
  MOTION_EASING,
  REDUCED_MOTION_TRANSITION,
} from "@/lib/motion";
import { cn } from "@/lib/utils";
import type {
  CustomerProfileSummary,
  ProfileCompletionFieldKey,
  ProfileCompletionSummary,
} from "../lib/dashboard-data";

export interface DashboardOverviewProps {
  profile: CustomerProfileSummary;
  profileCompletion: ProfileCompletionSummary;
  isRefreshing?: boolean;
  onRefresh?: () => void;
}

export function DashboardOverview({
  profile,
  profileCompletion,
  isRefreshing = false,
  onRefresh,
}: DashboardOverviewProps) {
  const tDash = useTranslations("CustomerDashboard");
  const prefersReducedMotion = Boolean(useReducedMotion());

  const displayName =
    profile.full_name?.trim() || tDash("welcomeFallbackName");

  const locationText = [profile.city, profile.area]
    .filter(Boolean)
    .join(" — ");

  const fieldLabelMap: Record<ProfileCompletionFieldKey, string> = {
    full_name: tDash("fieldFullName"),
    phone: tDash("fieldPhone"),
    city: tDash("fieldCity"),
    area: tDash("fieldArea"),
    bio: tDash("fieldBio"),
    avatar_url: tDash("fieldAvatar"),
  };

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Welcome & Profile Identity Card */}
      <Card className="relative min-w-0 overflow-hidden border border-border/90 bg-emerald-card-gradient shadow-xs lg:col-span-7">
        <div
          aria-hidden="true"
          className="h-0.5 w-full bg-gradient-to-r from-transparent via-info/55 to-transparent"
        />
        <CardContent className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center sm:gap-5 sm:p-6">
          <div className="flex min-w-0 flex-1 items-start gap-3.5 sm:items-center sm:gap-4">
            <Avatar size="lg" className="shrink-0 ring-2 ring-info/25">
              {profile.avatar_url && (
                <AvatarImage src={profile.avatar_url} alt={displayName} />
              )}
              <AvatarFallback className="bg-info-subtle text-base font-bold text-info-subtle-foreground">
                {getProfileInitials(displayName)}
              </AvatarFallback>
            </Avatar>

            <div className="min-w-0 flex-1 space-y-1.5">
              <Heading
                variant="page"
                as="h1"
                className="break-words text-lg font-bold tracking-tight text-foreground sm:truncate sm:text-2xl"
              >
                {tDash("welcomeTitle", { name: displayName })}
              </Heading>

              <Text variant="muted" className="text-xs leading-relaxed sm:text-sm">
                {tDash("welcomeSubtitle")}
              </Text>

              {locationText && (
                <div className="inline-flex items-center gap-1.5 pt-0.5 text-xs text-muted-foreground">
                  <MapPin className="size-3.5 shrink-0 text-brand-text" />
                  <span>{locationText}</span>
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 flex-wrap items-stretch gap-2 sm:flex-col sm:items-end">
            <Button
              asChild
              variant="outline"
              size="sm"
              className="gap-1.5 border-border/90 hover:border-brand/35"
            >
              <Link href={ROUTES.customer.profileEdit}>
                <UserPen className="size-3.5" />
                <span>{tDash("editProfileButton")}</span>
              </Link>
            </Button>

            {onRefresh && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isRefreshing}
                onClick={onRefresh}
                className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
              >
                <RefreshCw
                  className={cn("size-3.5", isRefreshing && "animate-spin")}
                />
                <span>
                  {isRefreshing
                    ? tDash("refreshing")
                    : tDash("refreshDashboard")}
                </span>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Profile Completion Status Card */}
      <Card className="min-w-0 border border-border/90 bg-emerald-card-gradient shadow-xs lg:col-span-5">
        <CardContent className="space-y-4 p-4 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2 text-brand-text">
              <UserCheck className="size-4 shrink-0" />
              <span className="text-sm font-semibold text-foreground">
                {tDash("profileCompletionTitle")}
              </span>
            </div>

            <Badge
              variant="outline"
              className={cn(
                "font-numeric text-xs font-semibold",
                profileCompletion.isComplete
                  ? "border-success/40 bg-success-subtle text-success-subtle-foreground"
                  : "border-brand/35 bg-brand-subtle text-brand-text",
              )}
            >
              {profileCompletion.isComplete ? (
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="size-3" />
                  <span>{tDash("profileCompleteBadge")}</span>
                </span>
              ) : (
                tDash("profileIncompleteBadge", {
                  percentage: profileCompletion.percentage,
                })
              )}
            </Badge>
          </div>

          {/* Progress Bar */}
          <div className="space-y-1.5">
            <div
              role="progressbar"
              aria-valuenow={profileCompletion.percentage}
              aria-valuemin={0}
              aria-valuemax={100}
              className="h-2 w-full overflow-hidden rounded-full bg-surface-subtle/90 ring-1 ring-inset ring-border/70"
            >
              <motion.div
                initial={false}
                animate={{ width: `${profileCompletion.percentage}%` }}
                transition={
                  prefersReducedMotion
                    ? REDUCED_MOTION_TRANSITION
                    : {
                        duration: MOTION_DURATION.normal,
                        ease: MOTION_EASING.standard,
                      }
                }
                className={cn(
                  "h-full rounded-full",
                  profileCompletion.isComplete
                    ? "bg-success"
                    : "bg-brand",
                )}
              />
            </div>

            <p className="font-numeric text-[11px] text-muted-foreground">
              {tDash("profileFieldsProgress", {
                completed: profileCompletion.completedCount,
                total: profileCompletion.totalCount,
              })}
            </p>
          </div>

          {!profileCompletion.isComplete ? (
            <div className="space-y-2 pt-1">
              <span className="block text-[11px] font-medium text-muted-foreground">
                {tDash("missingFieldsLabel")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {profileCompletion.missingFields.map((fieldKey) => (
                  <Link
                    key={fieldKey}
                    href={ROUTES.customer.profileEdit}
                    className="inline-flex items-center rounded-md border border-border/80 bg-surface/75 px-2 py-0.5 text-[11px] text-muted-foreground transition-colors duration-150 hover:border-brand/35 hover:bg-brand-subtle/50 hover:text-foreground"
                  >
                    + {fieldLabelMap[fieldKey]}
                  </Link>
                ))}
              </div>
            </div>
          ) : (
            <Text variant="muted" className="text-xs leading-relaxed">
              {tDash("profileCompletionDesc")}
            </Text>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
