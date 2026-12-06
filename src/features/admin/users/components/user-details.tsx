"use client";

import * as React from "react";
import {
  ArrowLeft,
  Award,
  Ban,
  Briefcase,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  Crown,
  ExternalLink,
  EyeOff,
  FileText,
  FolderKanban,
  Globe,
  History,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Phone,
  Settings2,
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
  AdminUserAuditLogsMeta,
  AdminUserQualificationBrief,
  AdminUserRecentRequestItem,
  AdminUserRecentReviewItem,
  Locale,
  PlatformRole,
  ProviderVerificationStatus,
  QualificationVerificationStatus,
  UpdateUserStatusResult,
} from "@/types";
import { loadMoreUserAuditLogsAction } from "../actions/user-management-actions";
import { ADMIN_USER_AUDIT_PAGE_SIZE } from "../lib/admin-user-mappers";
import { UserStatusControl } from "./user-status-control";

export interface UserDetailsProps {
  initialDetail: AdminManagedUserDetail;
  currentAdminId: string;
  canManageUsers?: boolean;
  canManageAdminAccounts?: boolean;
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
  status: ProviderVerificationStatus | QualificationVerificationStatus,
): "success" | "warning" | "destructive" | "outline" {
  if (status === "verified") return "success";
  if (status === "pending") return "warning";
  if (status === "rejected") return "destructive";
  return "outline";
}

const KNOWN_REQUEST_STATUSES = new Set([
  "pending",
  "accepted",
  "in_progress",
  "delivered",
  "revision_requested",
  "completed",
  "rejected",
  "cancelled",
]);

function getRequestStatusBadgeVariant(
  status: string,
): "success" | "warning" | "destructive" | "info" | "secondary" {
  if (status === "completed") return "success";
  if (status === "pending") return "warning";
  if (status === "cancelled" || status === "rejected" || status === "expired") {
    return "destructive";
  }
  if (
    status === "accepted" ||
    status === "in_progress" ||
    status === "delivered"
  ) {
    return "info";
  }
  if (status === "revision_requested") return "warning";
  return "secondary";
}

export function UserDetails({
  initialDetail,
  currentAdminId,
  canManageUsers = true,
  canManageAdminAccounts = false,
  locale = "ar",
}: UserDetailsProps) {
  const t = useTranslations("AdminUsers");
  const tRequests = useTranslations("AdminRequests");

  const getRequestStatusLabel = (status: string): string => {
    if (KNOWN_REQUEST_STATUSES.has(status)) {
      return tRequests(
        `statuses.${status as "pending" | "accepted" | "in_progress" | "delivered" | "revision_requested" | "completed" | "rejected" | "cancelled"}`,
      );
    }
    return status.replace(/_/g, " ");
  };
  const [detail, setDetail] =
    React.useState<AdminManagedUserDetail>(initialDetail);
  const [isLoadingMoreAudit, setIsLoadingMoreAudit] = React.useState(false);
  const [auditLoadError, setAuditLoadError] = React.useState<string | null>(
    null,
  );

  React.useEffect(() => {
    setDetail(initialDetail);
    setAuditLoadError(null);
  }, [initialDetail]);

  const handleStatusChanged = (result: UpdateUserStatusResult) => {
    setDetail((prev) => {
      const nextLogs = result.auditLog
        ? [result.auditLog, ...prev.auditLogs]
        : prev.auditLogs;
      const nextMeta: AdminUserAuditLogsMeta | undefined = prev.auditLogsMeta
        ? {
            ...prev.auditLogsMeta,
            totalCount:
              prev.auditLogsMeta.totalCount + (result.auditLog ? 1 : 0),
          }
        : undefined;
      return {
        ...prev,
        accountStatus: result.accountStatus,
        isActive: result.isActive,
        suspendedAt: result.suspendedAt,
        suspensionReason: result.suspensionReason,
        auditLogs: nextLogs,
        auditLogsMeta: nextMeta,
      };
    });
  };

  const handleLoadMoreAuditLogs = async () => {
    if (isLoadingMoreAudit) return;
    setIsLoadingMoreAudit(true);
    setAuditLoadError(null);

    try {
      const result = await loadMoreUserAuditLogsAction(
        detail.id,
        detail.auditLogs.length,
        ADMIN_USER_AUDIT_PAGE_SIZE,
        locale,
      );

      if (!result.success) {
        setAuditLoadError(result.error.message);
        return;
      }

      setDetail((prev) => {
        const existingIds = new Set(prev.auditLogs.map((entry) => entry.id));
        const appended = result.data.items.filter(
          (entry) => !existingIds.has(entry.id),
        );
        const mergedLogs = [...prev.auditLogs, ...appended];
        const totalCount = Math.max(
          result.data.meta.totalCount,
          mergedLogs.length,
        );
        return {
          ...prev,
          auditLogs: mergedLogs,
          auditLogsMeta: {
            totalCount,
            limit: result.data.meta.limit,
            offset: result.data.meta.offset,
            hasMore: mergedLogs.length < totalCount,
          },
        };
      });
    } catch {
      setAuditLoadError(t("feedback.loadError"));
    } finally {
      setIsLoadingMoreAudit(false);
    }
  };

  const provider = detail.providerProfile;
  const qualifications: AdminUserQualificationBrief[] =
    detail.providerQualifications ?? [];
  const recentRequests: AdminUserRecentRequestItem[] =
    detail.recentRequests ?? [];
  const recentReviews: AdminUserRecentReviewItem[] = detail.recentReviews ?? [];

  const adminAssignment = detail.adminAssignment;
  const resolvedAdminRoleKey =
    adminAssignment &&
    (adminAssignment.role === "super_admin" ||
      adminAssignment.role === "admin" ||
      adminAssignment.role === "support_admin")
      ? adminAssignment.role
      : "admin";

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

      {/* Read-Only Permission Notice */}
      {!canManageUsers && (
        <Alert className="border-border bg-muted/50">
          <Lock className="size-4 text-muted-foreground" aria-hidden="true" />
          <AlertTitle className="text-sm font-semibold">
            {t("readOnly.title")}
          </AlertTitle>
          <AlertDescription className="text-xs leading-relaxed">
            {t("readOnly.description")}
          </AlertDescription>
        </Alert>
      )}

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

                  {adminAssignment && (
                    <Badge
                      variant="outline"
                      className="border-primary/35 bg-primary/10 text-[11px] text-primary"
                    >
                      {adminAssignment.isSuperAdmin ? (
                        <Crown className="size-3" />
                      ) : (
                        <ShieldCheck className="size-3" />
                      )}
                      <span>
                        {adminAssignment.isLegacyProfileAdmin
                          ? t("details.legacyAdminBadge")
                          : t(`adminRoles.${resolvedAdminRoleKey}`)}
                      </span>
                    </Badge>
                  )}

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

            {canManageUsers &&
              (detail.role !== "admin" || canManageAdminAccounts) && (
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
              )}
          </div>
        </CardContent>
      </Card>

      {/* Administrative Role & Permissions Card (shown when user has an admin assignment) */}
      {adminAssignment && (
        <Card className="border border-primary/30 bg-emerald-card-gradient shadow-xs">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Crown className="size-4 text-primary" />
                <CardTitle className="text-base">
                  {t("details.adminRoleCard.title")}
                </CardTitle>
              </div>
              {canManageAdminAccounts && (
                <Button asChild variant="outline" size="sm" className="h-8 gap-1.5 text-xs">
                  <Link href={`/admin/roles?highlight=${detail.id}`}>
                    <Settings2 className="size-3.5" />
                    <span>{t("details.adminRoleCard.manageRoleButton")}</span>
                  </Link>
                </Button>
              )}
            </div>
            <CardDescription className="text-xs">
              {t("details.adminRoleCard.description")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={adminAssignment.isSuperAdmin ? "brand" : "info"}>
                {adminAssignment.isLegacyProfileAdmin
                  ? t("details.legacyAdminBadge")
                  : t(`adminRoles.${resolvedAdminRoleKey}`)}
              </Badge>
              <Badge variant={adminAssignment.isActive ? "success" : "secondary"}>
                {adminAssignment.isActive
                  ? t("details.adminRoleCard.roleActive")
                  : t("details.adminRoleCard.roleInactive")}
              </Badge>
              {adminAssignment.assignedByName && (
                <span className="text-xs text-muted-foreground">
                  {t("details.adminRoleCard.assignedByLabel")}:{" "}
                  <strong className="font-medium text-foreground">
                    {adminAssignment.assignedByName}
                  </strong>
                </span>
              )}
            </div>

            <div className="space-y-1.5">
              <span className="text-xs text-muted-foreground">
                {t("details.adminRoleCard.permissionsLabel")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {adminAssignment.isSuperAdmin ||
                adminAssignment.role === "super_admin" ? (
                  <Badge variant="brand" className="text-xs">
                    {t("details.adminRoleCard.fullSuperAdminAccess")}
                  </Badge>
                ) : adminAssignment.role === "admin" ? (
                  <Badge variant="info" className="text-xs">
                    {t("details.adminRoleCard.allOperationalAccess")}
                  </Badge>
                ) : adminAssignment.permissions.length > 0 ? (
                  adminAssignment.permissions.map((perm) => (
                    <Badge
                      key={perm}
                      variant="outline"
                      className="font-mono text-[11px]"
                    >
                      {perm}
                    </Badge>
                  ))
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {t("details.adminRoleCard.noPermissions")}
                  </span>
                )}
              </div>
            </div>

            {adminAssignment.notes && (
              <p className="rounded-md border border-border/60 bg-muted/30 px-3 py-2 text-xs text-foreground">
                <span className="text-muted-foreground">
                  {t("details.adminRoleCard.notesLabel")}:{" "}
                </span>
                {adminAssignment.notes}
              </p>
            )}
          </CardContent>
        </Card>
      )}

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

        {/* Provider Profile & Qualifications Card */}
        <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Briefcase className="size-4 text-primary" />
                <CardTitle className="text-base">
                  {t("details.providerProfileTitle")}
                </CardTitle>
              </div>
              {provider && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    asChild
                    variant="default"
                    size="sm"
                    className="h-7 gap-1 text-xs"
                  >
                    <Link href={`/admin/providers/${provider.id}`}>
                      <ShieldCheck className="size-3" />
                      <span>{t("details.reviewProviderVerification")}</span>
                    </Link>
                  </Button>
                  {provider.isPublished && (
                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      className="h-7 gap-1 text-xs"
                    >
                      <Link href={`${ROUTES.providers}/${provider.slug}`}>
                        <span>{t("details.viewPublicProvider")}</span>
                        <ExternalLink className="size-3" />
                      </Link>
                    </Button>
                  )}
                </div>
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

                {/* Real Provider Qualifications List */}
                <Separator />
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-foreground">
                      {t("details.qualificationsListTitle")}
                    </span>
                    <Link
                      href={`/admin/providers/${provider.id}`}
                      className="text-[11px] font-medium text-primary hover:underline"
                    >
                      {t("details.openProviderReviewLink")}
                    </Link>
                  </div>

                  {qualifications.length === 0 ? (
                    <p className="rounded-md border border-dashed border-border/70 bg-muted/20 px-3 py-4 text-center text-xs text-muted-foreground">
                      {t("details.qualificationsEmpty")}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {qualifications.map((qual) => (
                        <div
                          key={qual.id}
                          className="flex items-start justify-between gap-2 rounded-lg border border-border/60 bg-surface/70 p-2.5"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="truncate text-xs font-semibold text-foreground">
                              {qual.title}
                            </p>
                            <p className="truncate text-[11px] text-muted-foreground">
                              {qual.institutionName}
                              {qual.issueYear ? ` · ${qual.issueYear}` : ""}
                            </p>
                            {qual.rejectionReason && (
                              <p className="text-[11px] text-destructive">
                                {qual.rejectionReason}
                              </p>
                            )}
                          </div>
                          <Badge
                            variant={getVerificationBadgeVariant(
                              qual.verificationStatus,
                            )}
                            className="shrink-0 text-[10px]"
                          >
                            {t(`verification.${qual.verificationStatus}`)}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Real Marketplace Activity Summary & Recent Lists */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardHeader>
          <CardTitle className="text-base">
            {t("details.activitySummaryTitle")}
          </CardTitle>
          <CardDescription className="text-xs">
            {t("details.activitySummaryDesc")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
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

          <Separator />

          {/* Real Latest Requests & Reviews Side-by-Side */}
          <div className="grid gap-6 lg:grid-cols-2">
            {/* Latest Service Requests */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <FileText className="size-4 text-primary" />
                  <span>{t("details.recentRequestsTitle")}</span>
                </h3>
                <Link
                  href="/admin/requests"
                  className="text-xs font-medium text-primary hover:underline"
                >
                  {t("details.viewAllRequests")}
                </Link>
              </div>

              {recentRequests.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-7 text-center text-xs text-muted-foreground">
                  {t("details.recentRequestsEmpty")}
                </div>
              ) : (
                <div className="space-y-2">
                  {recentRequests.map((req) => {
                    const title =
                      locale === "ar"
                        ? (req.serviceTitleAr ?? req.serviceTitleEn ?? t("details.untitledService"))
                        : (req.serviceTitleEn ?? req.serviceTitleAr ?? t("details.untitledService"));
                    return (
                      <Link
                        key={req.id}
                        href={`/admin/requests/${req.id}`}
                        className="flex items-start justify-between gap-3 rounded-lg border border-border/60 bg-surface p-3 transition-colors hover:border-primary/40 hover:bg-surface/80"
                      >
                        <div className="min-w-0 space-y-1">
                          <p className="truncate text-xs font-semibold text-foreground">
                            {title}
                          </p>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                            <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                              {req.roleInRequest === "provider"
                                ? t("details.asProvider")
                                : t("details.asCustomer")}
                            </Badge>
                            {req.counterpartName && (
                              <span className="truncate">
                                {req.counterpartName}
                              </span>
                            )}
                            {req.agreedAmount !== null && (
                              <span className="font-numeric font-medium text-foreground">
                                {req.agreedAmount} {req.agreedCurrency ?? "YER"}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 flex-col items-end gap-1">
                          <Badge
                            variant={getRequestStatusBadgeVariant(req.status)}
                            className="text-[10px]"
                          >
                            {getRequestStatusLabel(req.status)}
                          </Badge>
                          <span className="font-numeric text-[10px] text-muted-foreground">
                            {formatDateTime(req.createdAt, locale)}
                          </span>
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Latest Reviews */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                  <Star className="size-4 text-warning" />
                  <span>{t("details.recentReviewsTitle")}</span>
                </h3>
                <Link
                  href="/admin/reviews"
                  className="text-xs font-medium text-primary hover:underline"
                >
                  {t("details.viewAllReviews")}
                </Link>
              </div>

              {recentReviews.length === 0 ? (
                <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-7 text-center text-xs text-muted-foreground">
                  {t("details.recentReviewsEmpty")}
                </div>
              ) : (
                <div className="space-y-2">
                  {recentReviews.map((rev) => (
                    <div
                      key={rev.id}
                      className="space-y-1.5 rounded-lg border border-border/60 bg-surface p-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Badge variant="warning" className="font-numeric gap-0.5 text-[10px]">
                            <Star className="size-2.5 fill-current" />
                            <span>{rev.rating}/5</span>
                          </Badge>
                          <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                            {rev.roleInReview === "recipient"
                              ? t("details.reviewReceived")
                              : t("details.reviewWritten")}
                          </Badge>
                          {!rev.isVisible && (
                            <Badge variant="destructive" className="gap-0.5 px-1.5 py-0 text-[10px]">
                              <EyeOff className="size-2.5" />
                              <span>{t("details.reviewHidden")}</span>
                            </Badge>
                          )}
                        </div>
                        <span className="font-numeric text-[10px] text-muted-foreground">
                          {formatDateTime(rev.createdAt, locale)}
                        </span>
                      </div>

                      {rev.comment && (
                        <p className="line-clamp-2 text-xs text-foreground">
                          {rev.comment}
                        </p>
                      )}

                      {rev.counterpartName && (
                        <p className="text-[11px] text-muted-foreground">
                          {rev.counterpartName}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Traceable Administrative Action History (Bounded + Load More) */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <History className="size-4 text-primary" />
              <CardTitle className="text-base">{t("audit.title")}</CardTitle>
            </div>
            {detail.auditLogsMeta && detail.auditLogsMeta.totalCount > 0 && (
              <Badge variant="outline" className="font-numeric text-[11px]">
                {t("audit.showingCount", {
                  shown: detail.auditLogs.length,
                  total: detail.auditLogsMeta.totalCount,
                })}
              </Badge>
            )}
          </div>
          <CardDescription className="text-xs">
            {t("audit.description")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {detail.auditLogs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-8 text-center text-xs text-muted-foreground">
              {t("audit.empty")}
            </div>
          ) : (
            <>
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

              {auditLoadError && (
                <Alert variant="destructive">
                  <AlertDescription className="text-xs">
                    {auditLoadError}
                  </AlertDescription>
                </Alert>
              )}

              {detail.auditLogsMeta?.hasMore && (
                <div className="flex justify-center pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleLoadMoreAuditLogs}
                    disabled={isLoadingMoreAudit}
                    className="min-h-10 gap-1.5"
                  >
                    {isLoadingMoreAudit ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <ChevronDown className="size-3.5" />
                    )}
                    <span>
                      {isLoadingMoreAudit
                        ? t("audit.loadingMore")
                        : t("audit.loadMoreButton")}
                    </span>
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
