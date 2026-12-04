"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Award,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  FolderKanban,
  Globe,
  History,
  Lock,
  Mail,
  MapPin,
  Phone,
  ShieldAlert,
  ShieldCheck,
  Star,
  User as UserIcon,
  X,
  XCircle,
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
import { Link, useRouter } from "@/lib/i18n/navigation";
import type {
  Locale,
  ProviderVerificationStatus,
  QualificationVerificationStatus,
} from "@/types";
import type {
  AdminProviderAuditEntry,
  AdminProviderDetail,
  AdminProviderQualificationDetail,
  AdminProviderReviewDecision,
  AdminQualificationReviewDecision,
} from "../types";
import {
  ProviderPublicationDialog,
  ProviderServiceRestrictionDialog,
  ProviderVerificationDialog,
  QualificationReviewDialog,
} from "./provider-review-dialogs";
import { QualificationDocumentPreviewDialog } from "./qualification-document-preview-dialog";

export interface ProviderDetailViewProps {
  detail: AdminProviderDetail;
  canVerifyProviders: boolean;
  canManageProviders: boolean;
  locale: Locale;
}

function getInitials(name?: string | null): string {
  if (!name || !name.trim()) return "P";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0]?.slice(0, 2).toUpperCase() ?? "P";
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

function getVerificationBadgeVariant(
  status: ProviderVerificationStatus | QualificationVerificationStatus,
): "success" | "warning" | "destructive" | "outline" {
  if (status === "verified") return "success";
  if (status === "pending") return "warning";
  if (status === "rejected") return "destructive";
  return "outline";
}

const KNOWN_AUDIT_ACTIONS = new Set([
  "approve_provider_verification",
  "reject_provider_verification",
  "revoke_provider_verification",
  "approve_qualification",
  "reject_qualification",
  "unpublish_provider_profile",
  "publish_provider_profile",
  "restrict_provider_services",
  "lift_provider_service_restriction",
]);

export function ProviderDetailView({
  detail,
  canVerifyProviders,
  canManageProviders,
  locale,
}: ProviderDetailViewProps) {
  const t = useTranslations("AdminProviders");
  const tProvider = useTranslations("ProviderProfile");
  const router = useRouter();

  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const [providerDialog, setProviderDialog] = React.useState<{
    open: boolean;
    decision: AdminProviderReviewDecision;
  }>({ open: false, decision: "approve" });

  const [publicationDialog, setPublicationDialog] = React.useState<{
    open: boolean;
    targetIsPublished: boolean;
  }>({ open: false, targetIsPublished: false });

  const [restrictionDialogOpen, setRestrictionDialogOpen] =
    React.useState(false);

  const [qualDialog, setQualDialog] = React.useState<{
    open: boolean;
    qualificationId: string | null;
    title: string;
    decision: AdminQualificationReviewDecision;
  }>({ open: false, qualificationId: null, title: "", decision: "approve" });

  const [previewDoc, setPreviewDoc] = React.useState<{
    open: boolean;
    qualificationId: string | null;
    title: string;
  }>({ open: false, qualificationId: null, title: "" });

  const categoryLabel =
    locale === "ar"
      ? (detail.categoryNameAr ?? detail.categoryNameEn)
      : (detail.categoryNameEn ?? detail.categoryNameAr);

  const localizedHeadline =
    locale === "ar"
      ? (detail.headlineAr ?? detail.headlineEn)
      : (detail.headlineEn ?? detail.headlineAr);

  const localizedBio =
    locale === "ar"
      ? (detail.bioAr ?? detail.bioEn)
      : (detail.bioEn ?? detail.bioAr);

  const handleActionCompleted = (message: string) => {
    setFeedback({ type: "success", message });
    router.refresh();
  };

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button asChild variant="ghost" size="sm" className="gap-1.5">
          <Link href="/admin/providers">
            <ArrowLeft className="size-4 rtl:rotate-180" />
            <span>{t("details.backToProviders")}</span>
          </Link>
        </Button>

        <span className="font-mono text-xs text-muted-foreground">
          {t("details.providerIdLabel")}: {detail.id}
        </span>
      </div>

      {/* Read-Only Banner */}
      {!canVerifyProviders && !canManageProviders && (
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

      {/* Action Feedback Banner */}
      {feedback && (
        <Alert
          variant={feedback.type === "error" ? "destructive" : "success"}
          className="flex items-start justify-between gap-3"
        >
          <div className="space-y-0.5">
            <AlertTitle className="text-sm">
              {feedback.type === "error"
                ? t("feedback.errorBannerTitle")
                : t("feedback.successBannerTitle")}
            </AlertTitle>
            <AlertDescription className="text-xs">
              {feedback.message}
            </AlertDescription>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={() => setFeedback(null)}
            className="size-8 shrink-0"
          >
            <X className="size-3.5" />
          </Button>
        </Alert>
      )}

      {/* Provider Overview Header + Action Controls */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardContent className="p-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex items-start gap-4">
              <Avatar className="size-16 border border-border">
                {detail.owner.avatarUrl ? (
                  <AvatarImage
                    src={detail.owner.avatarUrl}
                    alt={detail.displayName}
                  />
                ) : null}
                <AvatarFallback className="bg-primary/10 text-lg font-bold text-primary">
                  {getInitials(detail.displayName)}
                </AvatarFallback>
              </Avatar>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-heading text-xl font-bold text-foreground sm:text-2xl">
                    {detail.displayName}
                  </h2>

                  <Badge
                    variant={getVerificationBadgeVariant(
                      detail.verificationStatus,
                    )}
                  >
                    <ShieldCheck className="size-3" />
                    <span>{t(`verification.${detail.verificationStatus}`)}</span>
                  </Badge>

                  <Badge variant={detail.isPublished ? "info" : "secondary"}>
                    {detail.isPublished ? (
                      <Eye className="size-3" />
                    ) : (
                      <EyeOff className="size-3" />
                    )}
                    <span>
                      {detail.isPublished
                        ? t("publication.published")
                        : t("publication.draft")}
                    </span>
                  </Badge>

                  <Badge variant={detail.isAvailable ? "success" : "outline"}>
                    {detail.isAvailable
                      ? t("availability.available")
                      : t("availability.unavailable")}
                  </Badge>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="font-mono" dir="ltr">
                    /{detail.slug}
                  </span>
                  {detail.owner.email && (
                    <span className="inline-flex items-center gap-1">
                      <Mail className="size-3.5" />
                      <span>{detail.owner.email}</span>
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="size-3.5" />
                    <span>{formatDateTime(detail.createdAt, locale)}</span>
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <Button
                    asChild
                    variant="outline"
                    size="sm"
                    className="h-8 gap-1.5 text-xs"
                  >
                    <Link href={`/admin/users/${detail.owner.id}`}>
                      <UserIcon className="size-3.5" />
                      <span>{t("details.viewUserAccount")}</span>
                    </Link>
                  </Button>

                  {detail.isPublished && (
                    <Button
                      asChild
                      variant="outline"
                      size="sm"
                      className="h-8 gap-1.5 text-xs"
                    >
                      <Link
                        href={`${ROUTES.providers}/${detail.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink className="size-3.5" />
                        <span>{t("details.viewPublicProfile")}</span>
                      </Link>
                    </Button>
                  )}
                </div>
              </div>
            </div>

            {/* Action Buttons */}
            {(canVerifyProviders || canManageProviders) && (
              <div className="flex flex-wrap items-center gap-2">
                {canVerifyProviders &&
                  detail.verificationStatus !== "verified" && (
                    <Button
                      type="button"
                      size="sm"
                      onClick={() =>
                        setProviderDialog({ open: true, decision: "approve" })
                      }
                      className="min-h-10 gap-1.5"
                    >
                      <CheckCircle2 className="size-4" />
                      <span>{t("actions.approveProvider")}</span>
                    </Button>
                  )}

                {canVerifyProviders &&
                  detail.verificationStatus !== "rejected" &&
                  detail.verificationStatus !== "verified" && (
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={() =>
                        setProviderDialog({ open: true, decision: "reject" })
                      }
                      className="min-h-10 gap-1.5"
                    >
                      <XCircle className="size-4" />
                      <span>{t("actions.rejectProvider")}</span>
                    </Button>
                  )}

                {canVerifyProviders &&
                  detail.verificationStatus === "verified" && (
                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      onClick={() =>
                        setProviderDialog({ open: true, decision: "revoke" })
                      }
                      className="min-h-10 gap-1.5"
                    >
                      <ShieldAlert className="size-4" />
                      <span>{t("actions.revokeVerification")}</span>
                    </Button>
                  )}

                {canManageProviders &&
                  (detail.isPublished ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setPublicationDialog({
                          open: true,
                          targetIsPublished: false,
                        })
                      }
                      className="min-h-10 gap-1.5 border-destructive/40 text-destructive hover:bg-destructive-subtle"
                    >
                      <EyeOff className="size-4" />
                      <span>{t("actions.unpublishProfile")}</span>
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        setPublicationDialog({
                          open: true,
                          targetIsPublished: true,
                        })
                      }
                      className="min-h-10 gap-1.5"
                    >
                      <Eye className="size-4" />
                      <span>{t("actions.republishProfile")}</span>
                    </Button>
                  ))}
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Main Details Grid */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Professional Profile Card */}
        <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
          <CardHeader>
            <div className="flex items-center gap-2">
              <Briefcase className="size-4 text-primary" />
              <CardTitle className="text-base">
                {t("details.profileCardTitle")}
              </CardTitle>
            </div>
            <CardDescription className="text-xs">
              {t("details.profileCardDesc")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-0.5">
                <span className="text-xs text-muted-foreground">
                  {t("details.ownerAccountLabel")}
                </span>
                <p className="font-medium text-foreground">
                  {detail.owner.fullName}
                </p>
              </div>

              <div className="space-y-0.5">
                <span className="text-xs text-muted-foreground">
                  {t("details.ownerLocaleLabel")}
                </span>
                <p className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  <Globe className="size-3.5 text-muted-foreground" />
                  <span>
                    {detail.owner.preferredLocale === "en"
                      ? t("details.localeEn")
                      : t("details.localeAr")}
                  </span>
                </p>
              </div>

              <div className="space-y-0.5">
                <span className="text-xs text-muted-foreground">
                  {t("details.categoryLabel")}
                </span>
                <p className="font-medium text-foreground">
                  {categoryLabel ?? t("table.noCategory")}
                </p>
              </div>

              <div className="space-y-0.5">
                <span className="text-xs text-muted-foreground">
                  {t("details.specializationLabel")}
                </span>
                <p className="font-medium text-foreground">
                  {detail.primarySpecialization ?? "—"}
                </p>
              </div>

              <div className="space-y-0.5">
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

              <div className="space-y-0.5">
                <span className="text-xs text-muted-foreground">
                  {t("details.deliveryLabel")}
                </span>
                <p className="font-medium text-foreground">
                  {t(`delivery.${detail.deliveryPreference}`)}
                </p>
              </div>

              <div className="space-y-0.5">
                <span className="text-xs text-muted-foreground">
                  {t("details.experienceLabel")}
                </span>
                <p className="font-medium text-foreground">
                  {t("details.yearsValue", {
                    years: detail.yearsOfExperience,
                  })}
                </p>
              </div>

              {detail.owner.phone && (
                <div className="space-y-0.5">
                  <span className="text-xs text-muted-foreground">
                    {t("details.ownerAccountLabel")}
                  </span>
                  <p
                    className="inline-flex items-center gap-1.5 font-medium text-foreground"
                    dir="ltr"
                  >
                    <Phone className="size-3.5 text-muted-foreground" />
                    <span>{detail.owner.phone}</span>
                  </p>
                </div>
              )}
            </div>

            {localizedHeadline && (
              <div className="space-y-1">
                <span className="text-xs text-muted-foreground">
                  {t("details.headlineLabel")}
                </span>
                <p className="text-xs font-medium text-foreground">
                  {localizedHeadline}
                </p>
              </div>
            )}

            {localizedBio && (
              <div className="space-y-1">
                <span className="text-xs text-muted-foreground">
                  {t("details.bioLabel")}
                </span>
                <p className="text-xs leading-relaxed text-foreground">
                  {localizedBio}
                </p>
              </div>
            )}

            {detail.experienceSummary && (
              <div className="space-y-1">
                <span className="text-xs text-muted-foreground">
                  {t("details.experienceSummaryLabel")}
                </span>
                <p className="text-xs leading-relaxed text-foreground">
                  {detail.experienceSummary}
                </p>
              </div>
            )}

            {detail.skills.length > 0 && (
              <div className="space-y-1.5">
                <span className="text-xs text-muted-foreground">
                  {t("details.skillsLabel")}
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {detail.skills.map((skill) => (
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
                  {detail.counts.servicesCount}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {t("details.countsServices", {
                    published: detail.counts.publishedServicesCount,
                  })}
                </div>
              </div>
              <div className="rounded-lg bg-muted/40 p-2.5">
                <FolderKanban className="mx-auto mb-1 size-4 text-primary" />
                <div className="font-heading text-base font-bold tabular-nums">
                  {detail.counts.portfolioCount}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {t("details.countsPortfolio")}
                </div>
              </div>
              <div className="rounded-lg bg-muted/40 p-2.5">
                <Star className="mx-auto mb-1 size-4 text-primary" />
                <div className="font-heading text-base font-bold tabular-nums">
                  {detail.counts.reviewsCount}
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {t("details.countsReviews")}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Verification Review Metadata Card */}
        <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
          <CardHeader>
            <div className="flex items-center gap-2">
              <ShieldCheck className="size-4 text-primary" />
              <CardTitle className="text-base">
                {t("details.verificationCardTitle")}
              </CardTitle>
            </div>
            <CardDescription className="text-xs">
              {t("details.verificationCardDesc")}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <span className="text-xs text-muted-foreground">
                  {t("details.statusLabel")}
                </span>
                <div>
                  <Badge
                    variant={getVerificationBadgeVariant(
                      detail.verificationStatus,
                    )}
                  >
                    {t(`verification.${detail.verificationStatus}`)}
                  </Badge>
                </div>
              </div>

              <div className="space-y-0.5">
                <span className="text-xs text-muted-foreground">
                  {t("details.reviewerLabel")}
                </span>
                <p className="text-xs font-medium text-foreground">
                  {detail.verifiedByName ?? detail.verifiedByEmail ?? "—"}
                </p>
              </div>

              <div className="space-y-0.5">
                <span className="text-xs text-muted-foreground">
                  {t("details.submittedAtLabel")}
                </span>
                <p className="text-xs font-medium text-foreground tabular-nums">
                  {formatDateTime(detail.createdAt, locale)}
                </p>
              </div>

              <div className="space-y-0.5">
                <span className="text-xs text-muted-foreground">
                  {t("details.updatedAtLabel")}
                </span>
                <p className="text-xs font-medium text-foreground tabular-nums">
                  {formatDateTime(detail.updatedAt, locale)}
                </p>
              </div>

              <div className="space-y-0.5 sm:col-span-2">
                <span className="text-xs text-muted-foreground">
                  {t("details.verifiedAtLabel")}
                </span>
                <p className="text-xs font-medium text-foreground tabular-nums">
                  {formatDateTime(detail.verifiedAt, locale)}
                </p>
              </div>
            </div>

            {detail.rejectionReason && (
              <Alert variant="destructive">
                <AlertTriangle className="size-4" />
                <AlertTitle className="text-xs font-semibold">
                  {t("details.rejectionReasonLabel")}
                </AlertTitle>
                <AlertDescription className="text-xs leading-relaxed">
                  {detail.rejectionReason}
                </AlertDescription>
              </Alert>
            )}

            <div className="space-y-1 rounded-lg border border-border/70 bg-surface/65 p-3">
              <span className="text-xs font-medium text-muted-foreground">
                {t("details.notesLabel")}
              </span>
              <p className="text-xs leading-relaxed text-foreground">
                {detail.verificationNotes ?? t("details.noNotes")}
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* WP02 Centralized Provider Readiness & Service Eligibility Card */}
      {detail.readiness && (
        <Card
          data-admin-provider-readiness="true"
          className="border border-border/90 bg-emerald-card-gradient shadow-xs"
        >
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <ShieldCheck className="size-4 text-primary" />
                <CardTitle className="text-base">
                  {t("readiness.cardTitle")}
                </CardTitle>
                <Badge
                  variant={
                    detail.readiness.canCreateService &&
                    detail.readiness.canPublishService
                      ? "success"
                      : "warning"
                  }
                  className="tabular-nums text-[11px]"
                >
                  {detail.readiness.completionPercentage}%
                </Badge>
              </div>
              <CardDescription className="text-xs">
                {t("readiness.cardDesc")}
              </CardDescription>
            </div>

            {canManageProviders && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setRestrictionDialogOpen(true)}
                className="shrink-0 gap-1.5 text-xs"
              >
                <ShieldAlert className="size-3.5" />
                <span>{t("readiness.manageRestrictionsButton")}</span>
              </Button>
            )}
          </CardHeader>

          <CardContent className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                variant={
                  detail.readiness.canCreateService ? "success" : "destructive"
                }
                className="text-[11px]"
              >
                {detail.readiness.canCreateService
                  ? t("readiness.canCreateBadge")
                  : t("readiness.cannotCreateBadge")}
              </Badge>
              <Badge
                variant={
                  detail.readiness.canPublishService ? "success" : "destructive"
                }
                className="text-[11px]"
              >
                {detail.readiness.canPublishService
                  ? t("readiness.canPublishBadge")
                  : t("readiness.cannotPublishBadge")}
              </Badge>
              <Badge variant="outline" className="text-[11px]">
                {t("readiness.paymentMethodsCountBadge", {
                  count: detail.readiness.activePaymentMethodsCount,
                })}
              </Badge>
              <Badge variant="outline" className="text-[11px]">
                {detail.readiness.terms.isCurrentVersionAccepted
                  ? t("readiness.termsAcceptedBadge", {
                      version: detail.readiness.terms.acceptedVersion ?? "",
                    })
                  : t("readiness.termsPendingBadge")}
              </Badge>
            </div>

            {(detail.readiness.restrictions.serviceCreationRestricted ||
              detail.readiness.restrictions.servicePublicationRestricted) && (
              <Alert variant="destructive">
                <ShieldAlert className="size-4" />
                <AlertTitle className="text-xs font-semibold">
                  {t("readiness.activeRestrictionTitle")}
                </AlertTitle>
                <AlertDescription className="text-xs leading-relaxed">
                  {detail.readiness.restrictions.reason ??
                    t("readiness.activeRestrictionFallback")}
                </AlertDescription>
              </Alert>
            )}

            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {detail.readiness.mandatoryRequirements.map((req) => (
                <div
                  key={req.key}
                  className="flex flex-col justify-between gap-1.5 rounded-lg border border-border/75 bg-surface/65 p-3 text-xs"
                >
                  <span className="font-medium text-foreground">
                    {tProvider(`readiness.requirements.${req.key}`)}
                  </span>
                  <div className="flex items-center justify-between gap-2">
                    <Badge
                      variant={
                        req.status === "completed"
                          ? "success"
                          : req.status === "pending_admin"
                            ? "warning"
                            : req.status === "blocked"
                              ? "destructive"
                              : "outline"
                      }
                      className="text-[10px]"
                    >
                      {tProvider(`readiness.statusBadges.${req.status}`)}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>

            <p className="text-[11px] leading-relaxed text-muted-foreground">
              {t("readiness.noSilentBypassNote")}
            </p>
          </CardContent>
        </Card>
      )}

      {/* Qualifications & Ephemeral Document Previews */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardHeader>
          <div className="flex items-center gap-2">
            <Award className="size-4 text-primary" />
            <CardTitle className="text-base">
              {t("details.qualificationsTitle")} ({detail.qualifications.length})
            </CardTitle>
          </div>
          <CardDescription className="text-xs">
            {t("details.qualificationsDesc")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {detail.qualifications.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-10 text-center text-xs text-muted-foreground">
              {t("details.noQualifications")}
            </div>
          ) : (
            <div className="space-y-3">
              {detail.qualifications.map(
                (qual: AdminProviderQualificationDetail) => (
                  <div
                    key={qual.id}
                    className="flex flex-col gap-3 rounded-xl border border-border/80 bg-surface/70 p-4 lg:flex-row lg:items-start lg:justify-between"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground">
                          {qual.title}
                        </span>
                        <Badge variant="outline" className="text-[11px]">
                          {t(`qualificationTypes.${qual.credentialType}`)}
                        </Badge>
                        <Badge
                          variant={getVerificationBadgeVariant(
                            qual.verificationStatus,
                          )}
                          className="text-[11px]"
                        >
                          {qual.verificationStatus === "verified" ? (
                            <CheckCircle2 className="size-3" />
                          ) : qual.verificationStatus === "rejected" ? (
                            <XCircle className="size-3" />
                          ) : (
                            <Clock className="size-3" />
                          )}
                          <span>
                            {t(`qualificationStatus.${qual.verificationStatus}`)}
                          </span>
                        </Badge>
                      </div>

                      <p className="text-xs text-muted-foreground">
                        {qual.institutionName}
                        {qual.issueYear
                          ? ` · ${t("details.qualificationIssued", { year: qual.issueYear })}`
                          : ""}
                      </p>

                      {(qual.verifiedAt || qual.verifiedByName) && (
                        <p className="text-[11px] text-muted-foreground">
                          {t("details.qualificationVerifiedAt")}:{" "}
                          {formatDateTime(qual.verifiedAt, locale)}
                          {qual.verifiedByName
                            ? ` (${t("details.qualificationReviewer")}: ${qual.verifiedByName})`
                            : ""}
                        </p>
                      )}

                      {qual.rejectionReason && (
                        <p className="rounded-md border border-destructive/30 bg-destructive-subtle/40 px-2.5 py-1.5 text-xs text-destructive-subtle-foreground">
                          <strong>
                            {t("details.qualificationRejectionReason")}:
                          </strong>{" "}
                          {qual.rejectionReason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {qual.hasSupportingDocument ? (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() =>
                            setPreviewDoc({
                              open: true,
                              qualificationId: qual.id,
                              title: qual.title,
                            })
                          }
                          className="min-h-9 gap-1.5 text-xs"
                        >
                          <FileText className="size-3.5" />
                          <span>{t("actions.previewDocument")}</span>
                        </Button>
                      ) : (
                        <Badge variant="secondary" className="text-[11px]">
                          {t("qualificationsQueue.noDocument")}
                        </Badge>
                      )}

                      {canVerifyProviders &&
                        qual.verificationStatus !== "verified" && (
                          <Button
                            type="button"
                            size="sm"
                            onClick={() =>
                              setQualDialog({
                                open: true,
                                qualificationId: qual.id,
                                title: qual.title,
                                decision: "approve",
                              })
                            }
                            className="min-h-9 gap-1 text-xs"
                          >
                            <CheckCircle2 className="size-3.5" />
                            <span>{t("actions.approveQualification")}</span>
                          </Button>
                        )}

                      {canVerifyProviders &&
                        qual.verificationStatus !== "rejected" && (
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            onClick={() =>
                              setQualDialog({
                                open: true,
                                qualificationId: qual.id,
                                title: qual.title,
                                decision: "reject",
                              })
                            }
                            className="min-h-9 gap-1 text-xs"
                          >
                            <XCircle className="size-3.5" />
                            <span>{t("actions.rejectQualification")}</span>
                          </Button>
                        )}
                    </div>
                  </div>
                ),
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Immutable Audit History */}
      <Card className="border border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardHeader>
          <div className="flex items-center gap-2">
            <History className="size-4 text-primary" />
            <CardTitle className="text-base">
              {t("details.auditTitle")}
            </CardTitle>
          </div>
          <CardDescription className="text-xs">
            {t("details.auditDesc")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {detail.auditLogs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/80 bg-muted/20 py-8 text-center text-xs text-muted-foreground">
              {t("details.auditEmpty")}
            </div>
          ) : (
            <div className="space-y-2.5">
              {detail.auditLogs.map((log: AdminProviderAuditEntry) => {
                const actionLabel = KNOWN_AUDIT_ACTIONS.has(log.actionType)
                  ? t(`details.auditActions.${log.actionType}` as never)
                  : log.actionType;
                return (
                  <div
                    key={log.id}
                    className="flex flex-col gap-1.5 rounded-lg border border-border/65 bg-surface p-3.5 sm:flex-row sm:items-start sm:justify-between"
                  >
                    <div className="space-y-1">
                      <Badge variant="outline" className="text-[11px]">
                        {actionLabel}
                      </Badge>
                      <p className="text-xs text-muted-foreground">
                        {t("details.auditActor")}:{" "}
                        <strong className="font-medium text-foreground">
                          {log.adminName ?? log.adminEmail ?? log.adminId}
                        </strong>
                      </p>
                      {log.reason && (
                        <p className="text-xs text-foreground">
                          <span className="text-muted-foreground">
                            {t("details.auditReason")}:{" "}
                          </span>
                          {log.reason}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {formatDateTime(log.createdAt, locale)}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Dialogs */}
      <ProviderVerificationDialog
        open={providerDialog.open}
        onOpenChange={(open) =>
          setProviderDialog((prev) => ({ ...prev, open }))
        }
        providerId={detail.id}
        providerName={detail.displayName}
        decision={providerDialog.decision}
        initialNotes={detail.verificationNotes}
        locale={locale}
        onCompleted={handleActionCompleted}
      />

      <ProviderPublicationDialog
        open={publicationDialog.open}
        onOpenChange={(open) =>
          setPublicationDialog((prev) => ({ ...prev, open }))
        }
        providerId={detail.id}
        providerName={detail.displayName}
        targetIsPublished={publicationDialog.targetIsPublished}
        locale={locale}
        onCompleted={handleActionCompleted}
      />

      {detail.readiness && (
        <ProviderServiceRestrictionDialog
          open={restrictionDialogOpen}
          onOpenChange={setRestrictionDialogOpen}
          providerId={detail.id}
          providerName={detail.displayName}
          initialRestrictCreation={
            detail.readiness.restrictions.serviceCreationRestricted
          }
          initialRestrictPublication={
            detail.readiness.restrictions.servicePublicationRestricted
          }
          locale={locale}
          onCompleted={handleActionCompleted}
        />
      )}

      <QualificationReviewDialog
        open={qualDialog.open}
        onOpenChange={(open) => setQualDialog((prev) => ({ ...prev, open }))}
        qualificationId={qualDialog.qualificationId}
        qualificationTitle={qualDialog.title}
        decision={qualDialog.decision}
        locale={locale}
        onCompleted={handleActionCompleted}
      />

      <QualificationDocumentPreviewDialog
        open={previewDoc.open}
        onOpenChange={(open) => setPreviewDoc((prev) => ({ ...prev, open }))}
        qualificationId={previewDoc.qualificationId}
        qualificationTitle={previewDoc.title}
        locale={locale}
      />
    </div>
  );
}
