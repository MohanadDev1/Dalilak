"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileCheck2,
  Info,
  Loader2,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { ROUTES } from "@/lib/constants";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import { acceptProviderTermsAction } from "../actions";
import type {
  ProviderOptionalEnhancementKey,
  ProviderReadinessDetailCode,
  ProviderReadinessRequirement,
  ProviderReadinessRequirementKey,
  ProviderReadinessResult,
} from "../readiness";

export interface ProviderReadinessChecklistProps {
  readiness: ProviderReadinessResult;
  locale: Locale;
  variant?: "blocker" | "dashboard" | "compact";
  context?: "create_service" | "publish_service" | "workspace" | "dashboard";
  showOptionalEnhancements?: boolean;
  allowInlineTermsAccept?: boolean;
  onReadinessUpdated?: (next: ProviderReadinessResult) => void;
  className?: string;
}

const REQUIREMENT_TITLE_KEYS: Record<
  ProviderReadinessRequirementKey,
  | "readiness.requirements.active_account"
  | "readiness.requirements.personal_info"
  | "readiness.requirements.professional_info"
  | "readiness.requirements.specialization_category"
  | "readiness.requirements.identity_verification"
  | "readiness.requirements.provider_terms"
  | "readiness.requirements.payment_method"
  | "readiness.requirements.no_active_restriction"
> = {
  active_account: "readiness.requirements.active_account",
  personal_info: "readiness.requirements.personal_info",
  professional_info: "readiness.requirements.professional_info",
  specialization_category: "readiness.requirements.specialization_category",
  identity_verification: "readiness.requirements.identity_verification",
  provider_terms: "readiness.requirements.provider_terms",
  payment_method: "readiness.requirements.payment_method",
  no_active_restriction: "readiness.requirements.no_active_restriction",
};

const DETAIL_MESSAGE_KEYS: Record<
  ProviderReadinessDetailCode,
  | "readiness.details.account_active"
  | "readiness.details.account_suspended"
  | "readiness.details.personal_info_complete"
  | "readiness.details.personal_info_incomplete"
  | "readiness.details.professional_info_complete"
  | "readiness.details.professional_info_incomplete"
  | "readiness.details.provider_profile_missing"
  | "readiness.details.specialization_category_complete"
  | "readiness.details.specialization_category_incomplete"
  | "readiness.details.category_inactive"
  | "readiness.details.identity_approved"
  | "readiness.details.identity_pending_review"
  | "readiness.details.identity_not_submitted"
  | "readiness.details.identity_resubmission_required"
  | "readiness.details.identity_rejected"
  | "readiness.details.terms_accepted"
  | "readiness.details.terms_not_accepted"
  | "readiness.details.terms_version_outdated"
  | "readiness.details.payment_method_active"
  | "readiness.details.payment_method_optional"
  | "readiness.details.payment_method_required"
  | "readiness.details.no_active_restriction"
  | "readiness.details.service_creation_restricted"
  | "readiness.details.service_publication_restricted"
  | "readiness.details.service_creation_and_publication_restricted"
> = {
  account_active: "readiness.details.account_active",
  account_suspended: "readiness.details.account_suspended",
  personal_info_complete: "readiness.details.personal_info_complete",
  personal_info_incomplete: "readiness.details.personal_info_incomplete",
  professional_info_complete: "readiness.details.professional_info_complete",
  professional_info_incomplete: "readiness.details.professional_info_incomplete",
  provider_profile_missing: "readiness.details.provider_profile_missing",
  specialization_category_complete:
    "readiness.details.specialization_category_complete",
  specialization_category_incomplete:
    "readiness.details.specialization_category_incomplete",
  category_inactive: "readiness.details.category_inactive",
  identity_approved: "readiness.details.identity_approved",
  identity_pending_review: "readiness.details.identity_pending_review",
  identity_not_submitted: "readiness.details.identity_not_submitted",
  identity_resubmission_required:
    "readiness.details.identity_resubmission_required",
  identity_rejected: "readiness.details.identity_rejected",
  terms_accepted: "readiness.details.terms_accepted",
  terms_not_accepted: "readiness.details.terms_not_accepted",
  terms_version_outdated: "readiness.details.terms_version_outdated",
  payment_method_active: "readiness.details.payment_method_active",
  payment_method_optional: "readiness.details.payment_method_optional",
  payment_method_required: "readiness.details.payment_method_required",
  no_active_restriction: "readiness.details.no_active_restriction",
  service_creation_restricted: "readiness.details.service_creation_restricted",
  service_publication_restricted:
    "readiness.details.service_publication_restricted",
  service_creation_and_publication_restricted:
    "readiness.details.service_creation_and_publication_restricted",
};

const OPTIONAL_TITLE_KEYS: Record<
  ProviderOptionalEnhancementKey,
  | "readiness.optional.qualifications"
  | "readiness.optional.portfolio"
  | "readiness.optional.experience"
> = {
  qualifications: "readiness.optional.qualifications",
  portfolio: "readiness.optional.portfolio",
  experience: "readiness.optional.experience",
};

/**
 * Reusable, accessible Provider Readiness Checklist integrated with Dalilak's
 * design system. Consumes strictly the centralized `ProviderReadinessResult`:
 *
 * - Clearly separates completed, missing actionable, pending admin review,
 *   and blocked requirements.
 * - NEVER renders a misleading "fix" action for requirements awaiting admin
 *   review (`status === "pending_admin"`) or administrative restrictions.
 * - Supports inline Provider Terms acceptance (server-recorded via RPC).
 * - Supports RTL/LTR, dark/light themes, mobile-first layouts, and full i18n.
 */
export function ProviderReadinessChecklist({
  readiness: initialReadiness,
  locale,
  variant = "dashboard",
  context = "dashboard",
  showOptionalEnhancements = variant === "dashboard",
  allowInlineTermsAccept = true,
  onReadinessUpdated,
  className,
}: ProviderReadinessChecklistProps) {
  const t = useTranslations("ProviderProfile");
  const router = useRouter();
  const isRtl = locale === "ar";
  const ActionArrow = isRtl ? ArrowLeft : ArrowRight;

  const [readiness, setReadiness] =
    React.useState<ProviderReadinessResult>(initialReadiness);
  const [termsChecked, setTermsChecked] = React.useState(false);
  const [isAcceptingTerms, setIsAcceptingTerms] = React.useState(false);
  const [termsFeedback, setTermsFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  React.useEffect(() => {
    setReadiness(initialReadiness);
  }, [initialReadiness]);

  const handleAcceptTerms = async () => {
    if (isAcceptingTerms || !termsChecked) return;
    setIsAcceptingTerms(true);
    setTermsFeedback(null);

    try {
      const res = await acceptProviderTermsAction(
        readiness.policy.currentTermsVersion,
        locale,
      );
      if (!res.success) {
        setTermsFeedback({ type: "error", message: res.error.message });
        return;
      }

      setReadiness(res.data.readiness);
      onReadinessUpdated?.(res.data.readiness);
      setTermsFeedback({
        type: "success",
        message: t("readiness.termsAcceptedSuccess"),
      });
      router.refresh();
    } catch {
      setTermsFeedback({
        type: "error",
        message: t("feedback.genericError"),
      });
    } finally {
      setIsAcceptingTerms(false);
    }
  };

  const isFullyEligible =
    readiness.canCreateService && readiness.canPublishService;
  const missingItems = readiness.mandatoryRequirements.filter(
    (r) => r.status === "missing",
  );
  const pendingAdminItems = readiness.mandatoryRequirements.filter(
    (r) => r.status === "pending_admin",
  );
  const blockedItems = readiness.mandatoryRequirements.filter(
    (r) => r.status === "blocked",
  );
  const termsRequirement = readiness.mandatoryRequirements.find(
    (r) => r.key === "provider_terms",
  );
  const canShowInlineTerms =
    allowInlineTermsAccept &&
    readiness.hasProviderProfile &&
    termsRequirement?.status === "missing" &&
    readiness.canAccessExistingOrders;

  const headerTitle =
    variant === "blocker"
      ? context === "publish_service"
        ? t("readiness.publishBlockerTitle")
        : t("readiness.createBlockerTitle")
      : t("readiness.cardTitle");

  const headerDescription =
    variant === "blocker"
      ? context === "publish_service"
        ? t("readiness.publishServiceBlockedMessage")
        : t("readiness.createServiceBlockedMessage")
      : isFullyEligible
        ? t("readiness.allRequirementsReadyDesc")
        : t("readiness.cardDesc");

  const renderRequirementRow = (req: ProviderReadinessRequirement) => {
    const isCompleted = req.status === "completed";
    const isPendingAdmin = req.status === "pending_admin";
    const isBlocked = req.status === "blocked";
    const isMissing = req.status === "missing";

    return (
      <li
        key={req.key}
        data-readiness-requirement={req.key}
        data-readiness-status={req.status}
        className={cn(
          "flex flex-col gap-2.5 rounded-lg border p-3.5 transition-colors sm:flex-row sm:items-start sm:justify-between",
          isCompleted
            ? "border-success/30 bg-success-subtle/30"
            : isPendingAdmin
              ? "border-warning/40 bg-warning-subtle/25"
              : isBlocked
                ? "border-destructive/35 bg-destructive-subtle/20"
                : "border-border bg-surface/65",
        )}
      >
        <div className="flex min-w-0 items-start gap-2.5">
          {isCompleted ? (
            <CheckCircle2
              className="mt-0.5 size-4 shrink-0 text-success"
              aria-hidden="true"
            />
          ) : isPendingAdmin ? (
            <Clock
              className="mt-0.5 size-4 shrink-0 text-warning-subtle-foreground"
              aria-hidden="true"
            />
          ) : isBlocked ? (
            <ShieldAlert
              className="mt-0.5 size-4 shrink-0 text-destructive"
              aria-hidden="true"
            />
          ) : (
            <AlertCircle
              className="mt-0.5 size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
          )}

          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-semibold text-foreground sm:text-sm">
                {t(REQUIREMENT_TITLE_KEYS[req.key])}
              </span>

              <Badge
                variant={
                  isCompleted
                    ? "success"
                    : isPendingAdmin
                      ? "warning"
                      : isBlocked
                        ? "destructive"
                        : "outline"
                }
                className="text-[10px]"
              >
                {t(`readiness.statusBadges.${req.status}`)}
              </Badge>
            </div>

            <p className="text-xs leading-relaxed text-muted-foreground">
              {t(DETAIL_MESSAGE_KEYS[req.detailCode])}
            </p>

            {req.reasonText && (
              <p className="rounded-md border border-border/70 bg-background/70 px-2.5 py-1.5 text-xs text-foreground">
                <span className="font-semibold">
                  {t("readiness.adminNoteLabel")}:{" "}
                </span>
                <span>{req.reasonText}</span>
              </p>
            )}
          </div>
        </div>

        {/* Action link ONLY for actionable `missing` requirements — NEVER for `pending_admin` or `blocked` */}
        {isMissing && req.actionHref && req.key !== "provider_terms" && (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="shrink-0 self-start gap-1.5 text-xs"
          >
            <Link href={req.actionHref}>
              <span>{t("readiness.completeStepButton")}</span>
              <ActionArrow className="size-3.5" aria-hidden="true" />
            </Link>
          </Button>
        )}

        {isMissing && req.key === "provider_terms" && !canShowInlineTerms && req.actionHref && (
          <Button
            asChild
            variant="outline"
            size="sm"
            className="shrink-0 self-start gap-1.5 text-xs"
          >
            <Link href={req.actionHref}>
              <span>{t("readiness.completeStepButton")}</span>
              <ActionArrow className="size-3.5" aria-hidden="true" />
            </Link>
          </Button>
        )}
      </li>
    );
  };

  if (variant === "compact") {
    if (isFullyEligible) {
      return null;
    }

    const nonCompleted = readiness.mandatoryRequirements.filter(
      (r) => r.status !== "completed",
    );

    return (
      <Alert
        variant={blockedItems.length > 0 ? "destructive" : "warning"}
        data-provider-readiness-checklist="compact"
        className={cn("space-y-3", className)}
      >
        <AlertCircle className="size-4" aria-hidden="true" />
        <div className="space-y-3">
          <div className="space-y-1">
            <AlertTitle className="text-sm font-semibold">
              {context === "publish_service"
                ? t("readiness.publishBlockerTitle")
                : t("readiness.createBlockerTitle")}
            </AlertTitle>
            <AlertDescription className="text-xs leading-relaxed">
              {context === "publish_service"
                ? t("readiness.publishServiceBlockedMessage")
                : t("readiness.createServiceBlockedMessage")}
            </AlertDescription>
          </div>

          <ul className="space-y-1.5 text-xs">
            {nonCompleted.map((req) => (
              <li
                key={req.key}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 bg-background/70 px-3 py-2"
              >
                <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                  {req.status === "pending_admin" ? (
                    <Clock className="size-3.5 text-warning-subtle-foreground" aria-hidden="true" />
                  ) : req.status === "blocked" ? (
                    <ShieldAlert className="size-3.5 text-destructive" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="size-3.5 text-primary" aria-hidden="true" />
                  )}
                  <span>{t(REQUIREMENT_TITLE_KEYS[req.key])}</span>
                  <Badge variant="outline" className="text-[10px]">
                    {t(`readiness.statusBadges.${req.status}`)}
                  </Badge>
                </span>

                {req.status === "missing" && req.actionHref && (
                  <Link
                    href={req.actionHref}
                    className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                  >
                    <span>{t("readiness.completeStepButton")}</span>
                    <ActionArrow className="size-3" aria-hidden="true" />
                  </Link>
                )}
              </li>
            ))}
          </ul>

          {readiness.primaryNextAction.kind === "complete_requirement" &&
            readiness.primaryNextAction.href && (
              <Button asChild size="sm" className="gap-1.5">
                <Link href={readiness.primaryNextAction.href}>
                  <span>{t("readiness.nextStepPrimaryCta")}</span>
                  <ActionArrow className="size-3.5" aria-hidden="true" />
                </Link>
              </Button>
            )}
        </div>
      </Alert>
    );
  }

  return (
    <Card
      id="provider-readiness"
      data-provider-readiness-checklist={variant}
      className={cn(
        "relative overflow-hidden border shadow-xs",
        variant === "blocker"
          ? blockedItems.length > 0
            ? "border-destructive/40 bg-card"
            : "border-warning/45 bg-card"
          : isFullyEligible
            ? "border-success/35 bg-emerald-card-gradient"
            : "border-border/90 bg-emerald-card-gradient",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className={cn(
          "h-0.5 w-full bg-gradient-to-r from-transparent to-transparent",
          variant === "blocker"
            ? blockedItems.length > 0
              ? "via-destructive/70"
              : "via-warning/80"
            : isFullyEligible
              ? "via-success/75"
              : "via-brand/70",
        )}
      />

      <CardHeader className="space-y-3 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div
              className={cn(
                "flex size-10 shrink-0 items-center justify-center rounded-lg border",
                variant === "blocker"
                  ? blockedItems.length > 0
                    ? "border-destructive/30 bg-destructive-subtle text-destructive"
                    : "border-warning/40 bg-warning-subtle text-warning-subtle-foreground"
                  : isFullyEligible
                    ? "border-success/30 bg-success-subtle text-success"
                    : "border-brand/30 bg-brand-subtle text-brand-text",
              )}
            >
              {variant === "blocker" ? (
                <ShieldAlert className="size-5" aria-hidden="true" />
              ) : isFullyEligible ? (
                <CheckCircle2 className="size-5" aria-hidden="true" />
              ) : (
                <ClipboardList className="size-5" aria-hidden="true" />
              )}
            </div>

            <div className="min-w-0 space-y-1">
              <CardTitle className="text-base font-bold leading-snug text-foreground sm:text-lg">
                {headerTitle}
              </CardTitle>
              <CardDescription className="text-xs leading-relaxed sm:text-sm">
                {headerDescription}
              </CardDescription>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant={
                isFullyEligible
                  ? "success"
                  : pendingAdminItems.length > 0 && missingItems.length === 0
                    ? "warning"
                    : blockedItems.length > 0
                      ? "destructive"
                      : "secondary"
              }
              className="tabular-nums text-xs"
            >
              {readiness.completionPercentage}%
            </Badge>

            <Badge variant="outline" className="text-[11px] tabular-nums">
              {t("readiness.mandatoryProgressCounter", {
                completed: readiness.completedMandatoryCount,
                total: readiness.totalMandatoryCount,
              })}
            </Badge>
          </div>
        </div>

        {/* Accessible Progress Bar */}
        <div className="space-y-1.5">
          <div
            role="progressbar"
            aria-label={t("readiness.progressAriaLabel")}
            aria-valuenow={readiness.completionPercentage}
            aria-valuemin={0}
            aria-valuemax={100}
            className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
          >
            <div
              className={cn(
                "h-full rounded-full transition-all duration-300",
                isFullyEligible
                  ? "bg-success"
                  : blockedItems.length > 0
                    ? "bg-destructive"
                    : "bg-brand",
              )}
              style={{ width: `${readiness.completionPercentage}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
            <span>
              {readiness.canCreateService
                ? t("readiness.serviceCreationAllowedBadge")
                : t("readiness.serviceCreationBlockedBadge")}
            </span>
            {readiness.hasProviderProfile && !isFullyEligible && (
              <span>{t("readiness.savedDataPreservedNote")}</span>
            )}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Pending Admin Review Notice (Explicitly tells user no fix is needed) */}
        {pendingAdminItems.length > 0 && (
          <Alert
            variant="info"
            data-readiness-pending-admin-banner="true"
            className="border-warning/40 bg-warning-subtle/20"
          >
            <Clock className="size-4 text-warning-subtle-foreground" aria-hidden="true" />
            <AlertTitle className="text-xs font-semibold sm:text-sm">
              {t("readiness.pendingAdminBannerTitle")}
            </AlertTitle>
            <AlertDescription className="text-xs leading-relaxed">
              {t("readiness.pendingAdminBannerDesc")}
            </AlertDescription>
          </Alert>
        )}

        {/* Legacy Services & Active Orders Reassurance */}
        {readiness.legacy.transitionState === "legacy_needs_compliance" && (
          <Alert variant="info" data-readiness-legacy-notice="true">
            <Info className="size-4" aria-hidden="true" />
            <AlertTitle className="text-xs font-semibold sm:text-sm">
              {t("readiness.legacyTransitionTitle")}
            </AlertTitle>
            <AlertDescription className="text-xs leading-relaxed">
              {t("readiness.legacyTransitionDesc")}
            </AlertDescription>
          </Alert>
        )}

        {/* Mandatory Requirements Checklist */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("readiness.mandatorySectionTitle")}
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {missingItems.length > 0 && (
                <Badge variant="outline">
                  {t("readiness.missingCountBadge", {
                    count: missingItems.length,
                  })}
                </Badge>
              )}
              {pendingAdminItems.length > 0 && (
                <Badge variant="warning">
                  {t("readiness.pendingAdminCountBadge", {
                    count: pendingAdminItems.length,
                  })}
                </Badge>
              )}
            </div>
          </div>

          <ul className="space-y-2">
            {readiness.mandatoryRequirements.map(renderRequirementRow)}
          </ul>
        </div>

        {/* Inline Provider Terms Acceptance Card (when terms acceptance is missing) */}
        {canShowInlineTerms && (
          <div
            id="provider-terms"
            data-provider-terms-box="true"
            className="space-y-3 rounded-lg border border-primary/30 bg-primary/5 p-4"
          >
            <div className="flex items-start gap-2.5">
              <FileCheck2
                className="mt-0.5 size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="text-xs font-semibold text-foreground sm:text-sm">
                  {t("readiness.termsCardTitle", {
                    version: readiness.policy.currentTermsVersion,
                  })}
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t("readiness.termsCardDesc")}
                </p>
              </div>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 text-xs text-foreground">
              <input
                type="checkbox"
                checked={termsChecked}
                onChange={(e) => setTermsChecked(e.target.checked)}
                disabled={isAcceptingTerms}
                className="mt-0.5 size-4 rounded border-border accent-primary"
              />
              <span className="leading-relaxed">
                {t("readiness.termsCheckboxLabel")}
              </span>
            </label>

            {termsFeedback && (
              <Alert
                variant={
                  termsFeedback.type === "error" ? "destructive" : "success"
                }
              >
                <AlertDescription className="text-xs">
                  {termsFeedback.message}
                </AlertDescription>
              </Alert>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                size="sm"
                disabled={!termsChecked || isAcceptingTerms}
                onClick={() => void handleAcceptTerms()}
                className="gap-1.5"
                data-accept-provider-terms-btn="true"
              >
                {isAcceptingTerms && (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                )}
                <span>{t("readiness.acceptTermsButton")}</span>
              </Button>
            </div>
          </div>
        )}

        {/* Primary Next Action & Existing Orders Preservation Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-4">
          <div className="flex flex-wrap items-center gap-2">
            {readiness.primaryNextAction.kind === "complete_requirement" &&
              readiness.primaryNextAction.href &&
              !(
                readiness.primaryNextAction.requirementKey ===
                  "provider_terms" && canShowInlineTerms
              ) && (
                <Button
                  asChild
                  size="sm"
                  className="gap-1.5 bg-brand text-brand-foreground hover:bg-brand/90"
                  data-readiness-primary-cta="true"
                >
                  <Link href={readiness.primaryNextAction.href}>
                    <span>{t("readiness.nextStepPrimaryCta")}</span>
                    <ActionArrow className="size-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              )}

            {readiness.primaryNextAction.kind === "ready" &&
              variant !== "blocker" && (
                <Button
                  asChild
                  size="sm"
                  className="gap-1.5 bg-brand text-brand-foreground hover:bg-brand/90"
                  data-readiness-primary-cta="true"
                >
                  <Link href={ROUTES.provider.serviceNew}>
                    <span>{t("readiness.createServiceReadyCta")}</span>
                    <ActionArrow className="size-3.5" aria-hidden="true" />
                  </Link>
                </Button>
              )}

            {readiness.primaryNextAction.kind === "await_admin_review" && (
              <span
                data-readiness-awaiting-admin="true"
                className="inline-flex items-center gap-1.5 rounded-md border border-warning/40 bg-warning-subtle/30 px-3 py-1.5 text-xs font-medium text-warning-subtle-foreground"
              >
                <Clock className="size-3.5" aria-hidden="true" />
                <span>{t("readiness.awaitingAdminActionState")}</span>
              </span>
            )}
          </div>

          {readiness.canAccessExistingOrders && (
            <Button
              asChild
              variant="outline"
              size="sm"
              className="gap-1.5 text-xs"
            >
              <Link href={ROUTES.provider.requests}>
                <span>{t("readiness.viewExistingOrdersButton")}</span>
              </Link>
            </Button>
          )}
        </div>

        {/* Optional Profile Enhancements (Strictly Decoupled from Mandatory Requirements) */}
        {showOptionalEnhancements && readiness.optionalEnhancements.length > 0 && (
          <div className="space-y-2.5 border-t border-border/70 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                <span>{t("readiness.optionalSectionTitle")}</span>
              </div>
              <Badge variant="outline" className="text-[10px]">
                {t("readiness.optionalNotBlockingBadge")}
              </Badge>
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              {readiness.optionalEnhancements.map((opt) => (
                <Link
                  key={opt.key}
                  href={opt.actionHref}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border/75 bg-surface/50 px-3 py-2 text-xs transition-colors hover:border-primary/40 hover:bg-surface"
                >
                  <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
                    {opt.completed ? (
                      <CheckCircle2
                        className="size-3.5 shrink-0 text-success"
                        aria-hidden="true"
                      />
                    ) : (
                      <Sparkles
                        className="size-3.5 shrink-0 text-muted-foreground"
                        aria-hidden="true"
                      />
                    )}
                    <span>{t(OPTIONAL_TITLE_KEYS[opt.key])}</span>
                  </span>
                  {opt.count > 0 && (
                    <Badge variant="secondary" className="text-[10px] tabular-nums">
                      {opt.count}
                    </Badge>
                  )}
                </Link>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
