"use client";

import * as React from "react";
import {
  ArrowLeft,
  Award,
  Ban,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  FolderKanban,
  Globe,
  History,
  Lock,
  Mail,
  MapPin,
  Phone,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Star,
  User as UserIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type {
  AdminAuditLogEntry,
  AdminManagedUserDetail,
  Locale,
  PlatformRole,
  ProviderVerificationStatus,
  UpdateUserStatusResult,
} from "@/types";
import { UserStatusControl } from "./user-status-control";

export interface UserDetailsProps {
  initialDetail: AdminManagedUserDetail;
  currentAdminId: string;
  locale?: Locale;
}

function getInitials(name?: string | null): string {
  if (!name || !name.trim()) return "U";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) {
    return parts[0]?.slice(0, 2).toUpperCase() ?? "U";
  }
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

function formatDateTime(
  value: string | null | undefined,
  locale: Locale,
): string {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function getRoleBadgeVariant(
  role: PlatformRole,
): "brand" | "info" | "secondary" {
  if (role === "admin") return "brand";
  if (role === "moderator") return "info";
  return "secondary";
}

function getVerificationBadgeVariant(
  status: ProviderVerificationStatus,
): "success" | "warning" | "destructive" | "outline" {
  if (status === "verified") return "success";
  if (status === "pending") return "warning";
  if (status === "rejected") return "destructive";
  return "outline";
}

export function UserDetails({
  initialDetail,
  currentAdminId,
  locale = "ar",
}: UserDetailsProps) {
  const t = useTranslations("AdminUsers");
  const [detail, setDetail] =
    React.useState<AdminManagedUserDetail>(initialDetail);

  React.useEffect(() => {
    setDetail(initialDetail);
  }, [initialDetail]);

  const handleStatusChanged = (result: UpdateUserStatusResult) => {
    setDetail((prev) => ({
      ...prev,
      accountStatus: result.accountStatus,
      isActive: result.isActive,
      suspendedAt: result.suspendedAt,
      suspensionReason: result.suspensionReason,
      auditLogs: result.auditLog
        ? [result.auditLog, ...prev.auditLogs]
        : prev.auditLogs,
    }));
  };

  const provider = detail.providerProfile;

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb / Back Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href="/admin/users">
            <ArrowLeft className="size-4 rtl:rotate-180" />
            <span>{t("details.backToUsers")}</span>
          </Link>
        </Button>

        <span className="font-mono text-xs text-muted-foreground">
          {t("details.userIdLabel")}: {detail.id}
        </span>
      </div>

      {/* Active Suspension Alert */}
      {detail.accountStatus === "suspended" && (
        <Alert variant="destructive">
          <ShieldAlert className="size-4" />
          <AlertTitle>{t("details.suspendedBannerTitle")}</AlertTitle>
          <AlertDescription className="space-y-1 text-xs">
            <p>{t("details.suspendedBannerDesc")}</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 pt-1 font-medium">
              {detail.suspendedAt && (
                <span>
                  {t("details.suspendedAtLabel")}:{" "}
                  {formatDateTime(detail.suspendedAt, locale)}
                </span>
              )}
              {detail.suspendedByName && (
                <span>
                  {t("details.suspendedByLabel")}: {detail.suspendedByName}
                </span>
              )}
              {detail.suspensionReason && (
                <span>
                  {t("details.suspensionReasonLabel")}:{" "}
                  {detail.suspensionReason}
                </span>
              )}
            </div>
          </AlertDescription>
        </Alert>
      )}

      {/* User Overview Header Card */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardContent className="p-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-4">
              <Avatar className="size-16 border border-border">
                {detail.avatarUrl ? (
                  <AvatarImage src={detail.avatarUrl} alt={detail.fullName} />
                ) : null}
                <AvatarFallback className="bg-primary/10 text-lg font-bold text-primary">
                  {getInitials(detail.fullName)}
                </AvatarFallback>
              </Avatar>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-heading text-xl font-bold text-foreground sm:text-2xl">
                    {detail.fullName}
                  </h2>

                  <Badge variant={getRoleBadgeVariant(detail.role)}>
                    {detail.role === "admin" && <Shield className="size-3" />}
                    <span>{t(`roles.${detail.role}`)}</span>
                  </Badge>

                  {detail.accountStatus === "active" ? (
                    <Badge variant="success">
                      <CheckCircle2 className="size-3" />
                      <span>{t("status.active")}</span>
                    </Badge>
                  ) : (
                    <Badge variant="destructive">
                      <Ban className="size-3" />
                      <span>{t("status.suspended")}</span>
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Mail className="size-3.5" />
                    <span>
                      {detail.email ??
                        detail.contactEmail ??
                        t("table.noEmail")}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="size-3.5" />
                    <span>
                      {t("details.joinedLabel")}:{" "}
                      {formatDateTime(detail.createdAt, locale)}
                    </span>
                  </span>
                  {detail.lastSignInAt && (
                    <span className="inline-flex items-center gap-1.5">
                      <Clock className="size-3.5" />
                      <span>
                        {t("details.lastSignInLabel")}:{" "}
                        {formatDateTime(detail.lastSignInAt, locale)}
                      </span>
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <UserStatusControl
                targetUserId={detail.id}
                targetUserName={detail.fullName}
                currentStatus={detail.accountStatus}
                currentAdminId={currentAdminId}
                locale={locale}
                onStatusChanged={handleStatusChanged}
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Main Details Grid */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Personal Profile Card */}
        <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
          <CardHeader>
            <div className="flex items-center gap-2">
              <UserIcon className="size-4 text-primary" />
              <CardTitle className="text-base">
                {t("details.personalProfileTitle")}
              </CardTitle>
            </div>
            <CardDescription className="text-xs">
              {t("details.personalProfileDesc")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <span className="text-xs text-muted-foreground">
                  {t("details.authEmailLabel")}
                </span>
                <p className="font-medium text-foreground">
                  {detail.email ?? t("table.noEmail")}
                </p>
                {detail.email && (
                  <Badge
                    variant={detail.emailConfirmedAt ? "success" : "warning"}
                    className="text-[10px]"
                  >
                    {detail.emailConfirmedAt
                      ? t("details.emailVerified")
                      : t("details.emailUnverified")}
                  </Badge>
                )}
              </div>

              <div className="space-y-1">
                <span className="text-xs text-muted-foreground">
                  {t("details.contactEmailLabel")}
                </span>
                <p className="font-medium text-foreground">
                  {detail.contactEmail ?? "—"}
                </p>
              </div>

              <div className="space-y-1">
                <span className="text-xs text-muted-foreground">
                  {t("details.phoneLabel")}
                </span>
                <p className="inline-flex items-center gap-1.5 font-medium text-foreground" dir="ltr">
                  <Phone className="size-3.5 text-muted-foreground" />
                  <span>{detail.phone ?? "—"}</span>
                </p>
              </div>

              <div className="space-y-1">
                <span className="text-xs text-muted-foreground">
                  {t("details.locationLabel")}
                </span>
                <p className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <MapPin className="size-3.5 text-muted-foreground" />
                  <span>
                    {[detail.city, detail.area].filter(Boolean).join(" — ") ||
                      "—"}
                  </span>
                </p>
              </div>

              <div className="space-y-1">
                <span className="text-xs text-muted-foreground">
                  {t("details.preferredLocaleLabel")}
                </span>
                <p className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <Globe className="size-3.5 text-muted-foreground" />
                  <span>
                    {detail.preferredLocale === "ar"
                      ? t("details.localeAr")
                      : t("details.localeEn")}
                  </span>
                </p>
              </div>

              <div className="space-y-1">
                <span className="text-xs text-muted-foreground">
                  {t("details.updatedAtLabel")}
                </span>
                <p className="text-xs font-medium text-foreground">
                  {formatDateTime(detail.updatedAt, locale)}
                </p>
              </div>
            </div>

            {detail.bio && (
              <>
                <Separator />
                <div className="space-y-1">
                  <span className="text-xs text-muted-foreground">
                    {t("details.bioLabel")}
                  </span>
                  <p className="text-xs leading-relaxed text-foreground">
                    {detail.bio}
                  </p>
                </div>
              </>
            )}

            <Separator />

            {/* Explicit Security Policy Notice */}
            <div className="flex items-start gap-2.5 rounded-lg border border-border/60 bg-muted/30 p-3 text-xs text-muted-foreground">
              <Lock className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>{t("details.credentialsSecurityNotice")}</span>
            </div>
          </CardContent>
        </Card>

        {/* Provider Profile Card */}
        <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Briefcase className="size-4 text-primary" />
                <CardTitle className="text-base">
                  {t("details.providerProfileTitle")}
                </CardTitle>
              </div>
              {provider && provider.isPublished && (
                <Button asChild variant="outline" size="sm" className="h-7 gap-1 text-xs">
                  <Link href={`${ROUTES.providers}/${provider.slug}`}>
                    <span>{t("details.viewPublicProvider")}</span>
                    <ExternalLink className="size-3" />
                  </Link>
                </Button>
              )}
            </div>
            <CardDescription className="text-xs">
              {t("details.providerProfileDesc")}
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4 text-sm">
            {!provider ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-border/80 bg-muted/20 py-10 text-center">
                <Briefcase className="mb-2 size-7 text-muted-foreground/60" />
                <p className="text-sm font-medium text-foreground">
                  {t("details.noProviderTitle")}
                </p>
                <p className="mt-1 max-w-xs text-xs text-muted-foreground">
                  {t("details.noProviderDesc")}
                </p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-base font-bold text-foreground">
                    {provider.displayName}
                  </span>
                  <Badge
                    variant={getVerificationBadgeVariant(
                      provider.verificationStatus,
                    )}
                  >
                    <ShieldCheck className="size-3" />
                    <span>
                      {t(`verification.${provider.verificationStatus}`)}
                    </span>
                  </Badge>
                  <Badge
                    variant={provider.isPublished ? "info" : "secondary"}
                  >
                    {provider.isPublished
                      ? t("details.providerPublished")
                      : t("details.providerDraft")}
                  </Badge>
                  <Badge
                    variant={provider.isAvailable ? "success" : "outline"}
                  >
                    {provider.isAvailable
                      ? t("details.providerAvailable")
                      : t("details.providerUnavailable")}
                  </Badge>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <span className="text-xs text-muted-foreground">
                      {t("details.providerSlugLabel")}
                    </span>
                    <p className="font-mono text-xs text-foreground" dir="ltr">
                      /{provider.slug}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs text-muted-foreground">
                      {t("details.specializationLabel")}
                    </span>
                    <p className="text-xs font-medium text-foreground">
                      {provider.primarySpecialization ?? "—"}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs text-muted-foreground">
                      {t("details.experienceLabel")}
                    </span>
                    <p className="text-xs font-medium text-foreground">
                      {t("details.yearsValue", {
                        years: provider.yearsOfExperience,
                      })}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <span className="text-xs text-muted-foreground">
                      {t("details.deliveryPreferenceLabel")}
                    </span>
                    <p className="text-xs font-medium text-foreground">
                      {t(`delivery.${provider.deliveryPreference}`)}
                    </p>
                  </div>
                </div>

                {(provider.headlineAr || provider.headlineEn) && (
                  <div className="space-y-1">
                    <span className="text-xs text-muted-foreground">
                      {t("details.headlineLabel")}
                    </span>
                    <p className="text-xs font-medium text-foreground">
                      {locale === "ar"
                        ? (provider.headlineAr ?? provider.headlineEn)
                        : (provider.headlineEn ?? provider.headlineAr)}
                    </p>
                  </div>
                )}

                {provider.skills.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-xs text-muted-foreground">
                      {t("details.skillsLabel")}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {provider.skills.map((skill) => (
                        <Badge
                          key={skill}
                          variant="secondary"
                          className="text-[11px] font-normal"
                        >
                          {skill}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                <Separator />

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg bg-muted/40 p-2.5">
                    <Briefcase className="mx-auto mb-1 size-4 text-primary" />
                    <div className="font-heading text-base font-bold tabular-nums">
                      {provider.servicesCount}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {t("details.servicesCountLabel")}
                    </div>
                  </div>
                  <div className="rounded-lg bg-muted/40 p-2.5">
                    <FolderKanban className="mx-auto mb-1 size-4 text-primary" />
                    <div className="font-heading text-base font-bold tabular-nums">
                      {provider.portfolioCount}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {t("details.portfolioCountLabel")}
                    </div>
                  </div>
                  <div className="rounded-lg bg-muted/40 p-2.5">
                    <Award className="mx-auto mb-1 size-4 text-primary" />
                    <div className="font-heading text-base font-bold tabular-nums">
                      {provider.qualificationsCount}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {t("details.qualificationsCountLabel")}
                    </div>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Real Marketplace Activity Summary */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardHeader>
          <CardTitle className="text-base">
            {t("details.activitySummaryTitle")}
          </CardTitle>
          <CardDescription className="text-xs">
            {t("details.activitySummaryDesc")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="flex items-center gap-3 rounded-lg border border-border/50 p-3">
              <div className="flex size-9 items-center justify-center rounded-lg bg-info-subtle text-info-subtle-foreground">
                <FileText className="size-4" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">
                  {t("details.requestsSubmitted")}
                </p>
                <p className="font-heading text-lg font-bold tabular-nums">
                  {detail.activitySummary.requestsAsCustomerCount}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-lg border border-border/50 p-3">
              <div className="flex size-9 items-center justify-center rounded-lg bg-warning-subtle text-warning-subtle-foreground">
                <Star className="size-4" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">
                  {t("details.reviewsWritten")}
                </p>
                <p className="font-heading text-lg font-bold tabular-nums">
                  {detail.activitySummary.reviewsWrittenCount}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-lg border border-border/50 p-3">
              <div className="flex size-9 items-center justify-center rounded-lg bg-accent-subtle text-accent-subtle-foreground">
                <Briefcase className="size-4" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">
                  {t("details.servicesCreated")}
                </p>
                <p className="font-heading text-lg font-bold tabular-nums">
                  {detail.activitySummary.servicesCount}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 rounded-lg border border-border/50 p-3">
              <div className="flex size-9 items-center justify-center rounded-lg bg-success-subtle text-success-subtle-foreground">
                <FileText className="size-4" />
              </div>
              <div>
                <p className="text-xs text-muted-foreground">
                  {t("details.requestsReceived")}
                </p>
                <p className="font-heading text-lg font-bold tabular-nums">
                  {detail.activitySummary.requestsAsProviderCount}
                </p>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Traceable Administrative Action History */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardHeader>
          <div className="flex items-center gap-2">
            <History className="size-4 text-primary" />
            <CardTitle className="text-base">
              {t("audit.title")}
            </CardTitle>
          </div>
          <CardDescription className="text-xs">
            {t("audit.description")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {detail.auditLogs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-8 text-center text-xs text-muted-foreground">
              {t("audit.empty")}
            </div>
          ) : (
            <div className="space-y-3">
              {detail.auditLogs.map((log: AdminAuditLogEntry) => {
                const isSuspension = log.actionType === "suspend_user";
                return (
                  <div
                    key={log.id}
                    className="flex flex-col gap-2 rounded-lg border border-border/60 bg-surface p-3.5 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant={isSuspension ? "destructive" : "success"}
                        >
                          {isSuspension ? (
                            <Ban className="size-3" />
                          ) : (
                            <CheckCircle2 className="size-3" />
                          )}
                          <span>{t(`audit.actions.${log.actionType}`)}</span>
                        </Badge>
                        {log.previousStatus && (
                          <span className="text-xs text-muted-foreground">
                            {t(`status.${log.previousStatus}`)} →{" "}
                            {t(`status.${log.newStatus}`)}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                        <span>
                          {t("audit.adminActorLabel")}:{" "}
                          <strong className="font-medium text-foreground">
                            {log.adminName ?? log.adminEmail ?? log.adminId}
                          </strong>{" "}
                          <span className="font-mono text-[11px]">
                            ({log.adminId.slice(0, 8)}…)
                          </span>
                        </span>
                        <span>
                          {t("audit.targetUserLabel")}:{" "}
                          <span className="font-mono text-[11px]">
                            {log.targetUserId.slice(0, 8)}…
                          </span>
                        </span>
                      </div>

                      {log.reason && (
                        <p className="text-xs text-foreground">
                          <span className="text-muted-foreground">
                            {t("audit.reasonLabel")}:{" "}
                          </span>
                          {log.reason}
                        </p>
                      )}
                    </div>

                    <div className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {formatDateTime(log.createdAt, locale)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
