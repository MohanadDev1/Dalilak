import {
  Calendar,
  Edit3,
  Globe,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Phone,
  ShieldAlert,
  ShieldCheck,
  User,
} from "lucide-react";
import { useTranslations } from "next-intl";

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
import { Separator } from "@/components/ui/separator";
import { Heading, Text } from "@/components/ui/typography";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import type { PersonalProfileViewModel } from "../types";
import { formatProfileDate, getProfileInitials } from "../utils";
import { ProfileCompletionCard } from "./profile-completion-card";

export interface ProfileViewProps {
  profile: PersonalProfileViewModel;
  locale: Locale;
}

export function ProfileView({ profile, locale }: ProfileViewProps) {
  const tProfile = useTranslations("UserProfile");
  const tCommon = useTranslations("Common");

  const initials = getProfileInitials(profile.fullName);
  const formattedCreatedAt = formatProfileDate(profile.createdAt, locale);
  const formattedUpdatedAt = formatProfileDate(profile.updatedAt, locale);

  const roleLabel =
    profile.role === "admin"
      ? tProfile("roleBadgeAdmin")
      : profile.role === "moderator"
        ? tProfile("roleBadgeModerator")
        : tProfile("roleBadgeUser");

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <Heading variant="page">{tProfile("pageTitle")}</Heading>
          <Text variant="muted">{tProfile("pageSubtitle")}</Text>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={ROUTES.customer.root}>
              {tProfile("accountOverviewLink")}
            </Link>
          </Button>
          <Button asChild size="sm">
            <Link href={ROUTES.profile.edit}>
              <Edit3 className="size-4" aria-hidden="true" />
              <span>{tProfile("editProfileButton")}</span>
            </Link>
          </Button>
        </div>
      </div>

      {/* 1. Profile Completion Status */}
      <ProfileCompletionCard completion={profile.completion} />

      {/* 2. Personal Hero Summary Card */}
      <Card>
        <CardContent className="p-6">
          <div className="flex flex-col md:flex-row md:items-start gap-6">
            <Avatar size="xl" className="size-24 text-2xl ring-2 ring-border">
              {profile.avatarUrl ? (
                <AvatarImage src={profile.avatarUrl} alt={profile.fullName} />
              ) : null}
              <AvatarFallback>{initials}</AvatarFallback>
            </Avatar>

            <div className="flex-1 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <Heading variant="section" as="h2">
                      {profile.fullName}
                    </Heading>
                    <Badge variant="outline">{roleLabel}</Badge>
                  </div>

                  {(profile.city || profile.area) && (
                    <div className="flex items-center gap-1.5 text-sm text-muted-foreground">
                      <MapPin
                        className="size-4 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <span>
                        {[profile.city, profile.area]
                          .filter(Boolean)
                          .join(" — ")}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="rounded-md border border-border bg-surface/60 p-4">
                <div className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-foreground">
                  <User className="size-3.5 text-primary" aria-hidden="true" />
                  <span>{tProfile("sections.bioLabel")}</span>
                </div>
                {profile.bio ? (
                  <Text className="text-sm leading-relaxed whitespace-pre-line">
                    {profile.bio}
                  </Text>
                ) : (
                  <Text variant="muted" className="text-sm italic">
                    {tProfile("notProvided")}
                  </Text>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-muted-foreground pt-1">
                <div className="flex items-center gap-1.5">
                  <Calendar className="size-3.5" aria-hidden="true" />
                  <span>{tProfile("memberSinceLabel")}:</span>
                  <span className="font-medium text-foreground">
                    {formattedCreatedAt}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <Globe className="size-3.5" aria-hidden="true" />
                  <span>{tProfile("preferredLanguageLabel")}:</span>
                  <span className="font-medium text-foreground">
                    {profile.preferredLocale === "ar"
                      ? tCommon("locale.ar")
                      : tCommon("locale.en")}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  <span>{tProfile("lastUpdatedLabel")}:</span>
                  <span className="font-medium text-foreground">
                    {formattedUpdatedAt}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 3. Geographic & Contact Privacy Grid */}
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                <MapPin className="size-5" aria-hidden="true" />
              </div>
              <div>
                <CardTitle>{tProfile("sections.locationTitle")}</CardTitle>
                <CardDescription>
                  {tProfile("sections.locationDesc")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex items-center justify-between border-b border-border pb-3">
              <span className="text-muted-foreground">
                {tProfile("sections.cityLabel")}
              </span>
              <span className="font-medium text-foreground">
                {profile.city || tProfile("notProvided")}
              </span>
            </div>

            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">
                {tProfile("sections.areaLabel")}
              </span>
              <span className="font-medium text-foreground">
                {profile.area || tProfile("notProvided")}
              </span>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                <Lock className="size-5" aria-hidden="true" />
              </div>
              <div>
                <CardTitle>
                  {tProfile("sections.contactPrivacyTitle")}
                </CardTitle>
                <CardDescription>
                  {tProfile("sections.contactPrivacyDesc")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Mail className="size-3.5" aria-hidden="true" />
                  <span>{tProfile("sections.authEmailLabel")}</span>
                </span>
                <span className="font-mono text-xs text-foreground" dir="ltr">
                  {profile.authEmail}
                </span>
              </div>
            </div>

            <Separator />

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Mail className="size-3.5" aria-hidden="true" />
                  <span>{tProfile("sections.contactEmailLabel")}</span>
                </span>
                <span className="font-mono text-xs text-foreground" dir="ltr">
                  {profile.contactEmail || tProfile("notProvided")}
                </span>
              </div>
              <div className="flex justify-end">
                <Badge
                  variant={profile.isEmailVisible ? "default" : "secondary"}
                  className="text-[11px]"
                >
                  {profile.isEmailVisible
                    ? tProfile("sections.privacyVisibleToProviders")
                    : tProfile("sections.privacyPrivateOnly")}
                </Badge>
              </div>
            </div>

            <Separator />

            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-muted-foreground">
                  <Phone className="size-3.5" aria-hidden="true" />
                  <span>{tProfile("sections.phoneLabel")}</span>
                </span>
                <span className="font-mono text-xs text-foreground" dir="ltr">
                  {profile.phone || tProfile("notProvided")}
                </span>
              </div>
              <div className="flex justify-end">
                <Badge
                  variant={profile.isPhoneVisible ? "default" : "secondary"}
                  className="text-[11px]"
                >
                  {profile.isPhoneVisible
                    ? tProfile("sections.privacyVisibleToProviders")
                    : tProfile("sections.privacyPrivateOnly")}
                </Badge>
              </div>
            </div>

            <div className="rounded-md border border-border bg-surface p-3 text-xs text-muted-foreground flex items-start gap-2">
              <ShieldCheck
                className="size-4 shrink-0 text-primary mt-0.5"
                aria-hidden="true"
              />
              <span>{tProfile("sections.publicSafetyNotice")}</span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 4. Security & Trust Center Quick Access */}
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                <KeyRound className="size-5" aria-hidden="true" />
              </div>
              <div>
                <CardTitle>{tProfile("sections.securityTitle")}</CardTitle>
                <CardDescription>
                  {tProfile("sections.securitySummaryDesc")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" size="sm">
              <Link href={`${ROUTES.profile.edit}#security`}>
                {tProfile("sections.changePasswordLink")}
              </Link>
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                <ShieldAlert className="size-5" aria-hidden="true" />
              </div>
              <div>
                <CardTitle>{tProfile("sections.trustCenterTitle")}</CardTitle>
                <CardDescription>
                  {tProfile("sections.trustCenterDesc")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" size="sm">
              <Link href={ROUTES.customer.trustCenter}>
                {tProfile("sections.openTrustCenterCta")}
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
