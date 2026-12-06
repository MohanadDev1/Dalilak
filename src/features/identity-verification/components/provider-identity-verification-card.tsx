"use client";

import * as React from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Clock,
  FileCheck2,
  IdCard,
  Info,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Upload,
  XCircle,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import {
  getProviderOwnIdentityStatusAction,
  submitProviderIdentityVerificationAction,
} from "../actions/provider-identity-actions";
import {
  ALLOWED_IDENTITY_MIME_TYPES,
  IDENTITY_REQUIRED_SIDES_BY_TYPE,
  MAX_IDENTITY_FILE_SIZE_BYTES,
  type IdentityDocumentSide,
  type IdentityDocumentType,
  type IdentityVerificationStatus,
} from "../constants";
import type { ProviderOwnIdentityStatus } from "../types";

type MissingIdentityField =
  | {
      kind: "side";
      side: IdentityDocumentSide;
      label: string;
    }
  | {
      kind: "consent";
      label: string;
    };

export interface ProviderIdentityVerificationCardProps {
  locale: Locale;
  initialStatus?: ProviderOwnIdentityStatus | null;
  hasProviderProfile?: boolean;
  compact?: boolean;
  onStatusChanged?: (status: IdentityVerificationStatus) => void;
}

function formatDate(value: string | null | undefined, locale: Locale): string {
  if (!value) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      year: "numeric",
      month: "short",
      day: "numeric",
    }).format(new Date(value));
  } catch {
    return value;
  }
}

function getStatusBadgeVariant(
  status: IdentityVerificationStatus,
): "success" | "warning" | "destructive" | "secondary" | "outline" {
  switch (status) {
    case "approved":
      return "success";
    case "submitted":
    case "screening_pending":
    case "screening_completed":
    case "under_review":
      return "warning";
    case "resubmission_required":
    case "rejected":
      return "destructive";
    default:
      return "outline";
  }
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function ProviderIdentityVerificationCard({
  locale,
  initialStatus = null,
  hasProviderProfile = true,
  compact = false,
  onStatusChanged,
}: ProviderIdentityVerificationCardProps) {
  const t = useTranslations("IdentityVerification");

  const [identityState, setIdentityState] =
    React.useState<ProviderOwnIdentityStatus | null>(initialStatus);
  const [loadingInitial, setLoadingInitial] = React.useState(!initialStatus);
  const [documentType, setDocumentType] =
    React.useState<IdentityDocumentType>("national_id");
  const [selectedFiles, setSelectedFiles] = React.useState<
    Partial<Record<IdentityDocumentSide, File | null>>
  >({});
  const [consentAccepted, setConsentAccepted] = React.useState(false);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [uploadProgress, setUploadProgress] = React.useState<number>(0);
  const [feedback, setFeedback] = React.useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);
  const [missingFieldsDialog, setMissingFieldsDialog] = React.useState<
    MissingIdentityField[] | null
  >(null);
  const [highlightedMissingSides, setHighlightedMissingSides] = React.useState<
    Partial<Record<IdentityDocumentSide, boolean>>
  >({});
  const [highlightedMissingConsent, setHighlightedMissingConsent] =
    React.useState(false);

  const loadOwnStatus = React.useCallback(async () => {
    setLoadingInitial(true);
    try {
      const res = await getProviderOwnIdentityStatusAction(locale);
      if (res.success) {
        setIdentityState(res.data);
        onStatusChanged?.(res.data.status);
      }
    } finally {
      setLoadingInitial(false);
    }
  }, [locale, onStatusChanged]);

  React.useEffect(() => {
    if (initialStatus) {
      setIdentityState(initialStatus);
      setLoadingInitial(false);
      return;
    }
    if (!hasProviderProfile) {
      setLoadingInitial(false);
      return;
    }
    void loadOwnStatus();
  }, [hasProviderProfile, initialStatus, loadOwnStatus]);

  const effectiveStatus: IdentityVerificationStatus =
    identityState?.status ?? "not_submitted";
  const effectiveHasProfile = Boolean(
    identityState?.hasProviderProfile || hasProviderProfile,
  );
  const canSubmit =
    effectiveHasProfile &&
    (effectiveStatus === "not_submitted" ||
      effectiveStatus === "resubmission_required" ||
      effectiveStatus === "rejected");

  const requiredSides = IDENTITY_REQUIRED_SIDES_BY_TYPE[documentType];

  const getMissingDocumentSides = React.useCallback((): MissingIdentityField[] => {
    const missing: MissingIdentityField[] = [];
    for (const side of requiredSides) {
      if (!selectedFiles[side]) {
        missing.push({
          kind: "side",
          side,
          label: t(`sides.${side}`),
        });
      }
    }
    return missing;
  }, [requiredSides, selectedFiles, t]);

  const highlightSidesMap = React.useCallback(
    (fields: MissingIdentityField[]) => {
      const next: Partial<Record<IdentityDocumentSide, boolean>> = {};
      for (const f of fields) {
        if (f.kind === "side") {
          next[f.side] = true;
        }
      }
      setHighlightedMissingSides(next);
    },
    [],
  );

  const handleCloseMissingDialog = React.useCallback(() => {
    const firstMissing = missingFieldsDialog?.[0];
    setMissingFieldsDialog(null);
    if (!firstMissing || typeof document === "undefined") return;
    window.requestAnimationFrame(() => {
      const targetId =
        firstMissing.kind === "side"
          ? `identity-file-${firstMissing.side}`
          : "identity-privacy-consent";
      const el = document.getElementById(targetId);
      if (el) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        el.focus();
      }
    });
  }, [missingFieldsDialog]);

  const handleConsentChange = (checked: boolean) => {
    setFeedback(null);
    if (checked) {
      const missingSides = getMissingDocumentSides();
      if (missingSides.length > 0) {
        setConsentAccepted(false);
        highlightSidesMap(missingSides);
        setHighlightedMissingConsent(false);
        setMissingFieldsDialog(missingSides);
        return;
      }
    }
    setConsentAccepted(checked);
    if (checked) {
      setHighlightedMissingConsent(false);
    }
  };

  const handleFileChange = (
    side: IdentityDocumentSide,
    file: File | null,
  ) => {
    setFeedback(null);
    if (!file) {
      setSelectedFiles((prev) => ({ ...prev, [side]: null }));
      return;
    }

    if (
      !(ALLOWED_IDENTITY_MIME_TYPES as readonly string[]).includes(
        file.type.toLowerCase(),
      )
    ) {
      setFeedback({
        type: "error",
        message: t("validation.invalidFileType"),
      });
      return;
    }

    if (file.size > MAX_IDENTITY_FILE_SIZE_BYTES) {
      setFeedback({
        type: "error",
        message: t("validation.fileTooLarge"),
      });
      return;
    }

    setSelectedFiles((prev) => ({ ...prev, [side]: file }));
    setHighlightedMissingSides((prev) => ({ ...prev, [side]: false }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit || isSubmitting) return;

    setFeedback(null);

    const missingFields: MissingIdentityField[] = [...getMissingDocumentSides()];
    if (!consentAccepted) {
      missingFields.push({
        kind: "consent",
        label: t("validation.missingConsentItem"),
      });
    }

    if (missingFields.length > 0) {
      highlightSidesMap(missingFields);
      setHighlightedMissingConsent(!consentAccepted);
      setMissingFieldsDialog(missingFields);
      return;
    }

    setIsSubmitting(true);
    setUploadProgress(25);

    const progressTimer = window.setInterval(() => {
      setUploadProgress((prev) => (prev < 85 ? prev + 15 : prev));
    }, 350);

    try {
      const formData = new FormData();
      formData.append("documentType", documentType);
      formData.append("consentAccepted", "true");
      for (const side of requiredSides) {
        const file = selectedFiles[side];
        if (file) {
          formData.append(`file_${side}`, file);
        }
      }

      const result = await submitProviderIdentityVerificationAction(
        formData,
        locale,
      );

      window.clearInterval(progressTimer);

      if (!result.success) {
        setUploadProgress(0);
        setFeedback({
          type: "error",
          message: result.error.message,
        });
        return;
      }

      setUploadProgress(100);
      setSelectedFiles({});
      setConsentAccepted(false);
      setFeedback({
        type: "success",
        message: t("feedback.submittedSuccess"),
      });

      await loadOwnStatus();
    } catch {
      window.clearInterval(progressTimer);
      setUploadProgress(0);
      setFeedback({
        type: "error",
        message: t("feedback.submitError"),
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const isInReviewState =
    effectiveStatus === "submitted" ||
    effectiveStatus === "screening_pending" ||
    effectiveStatus === "screening_completed" ||
    effectiveStatus === "under_review";

  return (
    <Card
      data-provider-identity-card="true"
      className={cn(
        "border-border/80 bg-card shadow-xs",
        compact && "border-primary/25",
      )}
    >
      <CardHeader className="space-y-2 pb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
              <IdCard className="size-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <CardTitle className="text-base sm:text-lg">
                {t("title")}
              </CardTitle>
              <CardDescription className="text-xs sm:text-sm leading-relaxed">
                {t("subtitle")}
              </CardDescription>
            </div>
          </div>

          <Badge variant={getStatusBadgeVariant(effectiveStatus)}>
            {t(`statuses.${effectiveStatus}`)}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Why identity verification is required */}
        <div className="rounded-lg border border-border/70 bg-muted/35 p-3.5 text-xs leading-relaxed text-muted-foreground">
          <div className="flex items-start gap-2">
            <Info
              className="mt-0.5 size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="font-semibold text-foreground">{t("whyTitle")}</p>
              <p>{t("whyDescription")}</p>
              <p className="text-[11px] text-muted-foreground">
                {t("separateFromQualificationsNotice")}
              </p>
            </div>
          </div>
        </div>

        {loadingInitial && (
          <div className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
            <Loader2 className="size-4 animate-spin text-primary" />
            <span>{t("loadingStatus")}</span>
          </div>
        )}

        {!loadingInitial && !effectiveHasProfile && (
          <Alert>
            <AlertCircle className="size-4" />
            <AlertTitle className="text-sm">
              {t("saveProfileFirstTitle")}
            </AlertTitle>
            <AlertDescription className="text-xs">
              {t("saveProfileFirstDesc")}
            </AlertDescription>
          </Alert>
        )}

        {feedback && (
          <Alert variant={feedback.type === "error" ? "destructive" : "default"}>
            {feedback.type === "error" ? (
              <AlertCircle className="size-4" />
            ) : (
              <CheckCircle2 className="size-4 text-primary" />
            )}
            <AlertDescription className="text-xs leading-relaxed">
              {feedback.message}
            </AlertDescription>
          </Alert>
        )}

        {/* Approved Status Banner */}
        {!loadingInitial && effectiveStatus === "approved" && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
            <div className="flex items-start gap-3">
              <ShieldCheck
                className="mt-0.5 size-5 shrink-0 text-emerald-600 dark:text-emerald-400"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">
                  {t("approvedBanner.title")}
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {t("approvedBanner.description")}
                </p>
                {identityState?.verifiedAt && (
                  <p className="text-[11px] text-muted-foreground">
                    {t("approvedBanner.verifiedOn", {
                      date: formatDate(identityState.verifiedAt, locale),
                    })}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Under-Review / Submitted Status Banner */}
        {!loadingInitial && isInReviewState && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-2.5">
            <div className="flex items-start gap-3">
              <Clock
                className="mt-0.5 size-5 shrink-0 text-amber-600 dark:text-amber-400"
                aria-hidden="true"
              />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-foreground">
                  {effectiveStatus === "under_review"
                    ? t("underReviewBanner.title")
                    : t("submittedBanner.title")}
                </p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {effectiveStatus === "under_review"
                    ? t("underReviewBanner.description")
                    : t("submittedBanner.description")}
                </p>
                {identityState?.submission && (
                  <p className="text-[11px] text-muted-foreground">
                    {t("submissionMeta", {
                      version: identityState.submission.submissionVersion,
                      type: t(
                        `documentTypes.${identityState.submission.documentType}`,
                      ),
                      date: formatDate(
                        identityState.submission.submittedAt,
                        locale,
                      ),
                    })}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Resubmission Required Instructions */}
        {!loadingInitial && effectiveStatus === "resubmission_required" && (
          <Alert variant="destructive">
            <RefreshCw className="size-4" />
            <AlertTitle className="text-sm">
              {t("resubmissionBanner.title")}
            </AlertTitle>
            <AlertDescription className="space-y-1.5 text-xs leading-relaxed">
              <p>{t("resubmissionBanner.description")}</p>
              {identityState?.submission?.resubmissionInstructions && (
                <p className="rounded-md bg-background/80 p-2.5 font-medium text-foreground">
                  {identityState.submission.resubmissionInstructions}
                </p>
              )}
            </AlertDescription>
          </Alert>
        )}

        {/* Rejection Reason Banner */}
        {!loadingInitial && effectiveStatus === "rejected" && (
          <Alert variant="destructive">
            <XCircle className="size-4" />
            <AlertTitle className="text-sm">
              {t("rejectedBanner.title")}
            </AlertTitle>
            <AlertDescription className="space-y-1.5 text-xs leading-relaxed">
              <p>{t("rejectedBanner.description")}</p>
              {identityState?.submission?.rejectionReason && (
                <p className="rounded-md bg-background/80 p-2.5 font-medium text-foreground">
                  {identityState.submission.rejectionReason}
                </p>
              )}
            </AlertDescription>
          </Alert>
        )}

        {/* Submission / Resubmission Upload Form */}
        {!loadingInitial && canSubmit && (
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Step A: Choose Document Type */}
            <div className="space-y-2.5">
              <Label className="text-xs font-semibold text-foreground">
                {t("form.documentTypeLabel")}
              </Label>
              <RadioGroup
                value={documentType}
                onValueChange={(val) => {
                  const next =
                    val === "passport" ? "passport" : "national_id";
                  setDocumentType(next);
                  setSelectedFiles({});
                  setConsentAccepted(false);
                  setHighlightedMissingSides({});
                  setHighlightedMissingConsent(false);
                  setMissingFieldsDialog(null);
                  setFeedback(null);
                }}
                className="grid gap-3 sm:grid-cols-2"
              >
                <label
                  htmlFor="id-type-national"
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors",
                    documentType === "national_id"
                      ? "border-primary bg-primary/5"
                      : "border-border hover:bg-muted/40",
                  )}
                >
                  <RadioGroupItem
                    id="id-type-national"
                    value="national_id"
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <span className="block text-sm font-semibold text-foreground">
                      {t("documentTypes.national_id")}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {t("documentRequirements.national_id")}
                    </span>
                  </div>
                </label>

                <label
                  htmlFor="id-type-passport"
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-lg border p-3.5 transition-colors",
                    documentType === "passport"
                      ? "border-primary bg-primary/5"
                      : "border-border hover:bg-muted/40",
                  )}
                >
                  <RadioGroupItem
                    id="id-type-passport"
                    value="passport"
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <span className="block text-sm font-semibold text-foreground">
                      {t("documentTypes.passport")}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {t("documentRequirements.passport")}
                    </span>
                  </div>
                </label>
              </RadioGroup>
            </div>

            {/* Step B: Required Side Uploads */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Label className="text-xs font-semibold text-foreground">
                  {t("form.uploadDocumentsLabel")}
                </Label>
                <span className="text-[11px] text-muted-foreground">
                  {t("form.fileConstraintsHint")}
                </span>
              </div>

              <div
                className={cn(
                  "grid gap-3",
                  requiredSides.length > 1 ? "sm:grid-cols-2" : "grid-cols-1",
                )}
              >
                {requiredSides.map((side) => {
                  const chosen = selectedFiles[side];
                  const isMissingHighlighted = Boolean(
                    highlightedMissingSides[side] && !chosen,
                  );
                  const inputId = `identity-file-${side}`;
                  return (
                    <div
                      key={side}
                      className={cn(
                        "rounded-lg border border-dashed p-4 transition-colors",
                        isMissingHighlighted
                          ? "border-destructive bg-destructive/5"
                          : chosen
                            ? "border-primary/60 bg-primary/5"
                            : "border-border bg-surface/40",
                      )}
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        <Label
                          htmlFor={inputId}
                          className="block text-xs font-semibold text-foreground"
                        >
                          {t(`sides.${side}`)}
                        </Label>
                        {isMissingHighlighted && (
                          <Badge
                            variant="destructive"
                            className="text-[10px] px-1.5 py-0"
                          >
                            {t("validation.missingFieldBadge")}
                          </Badge>
                        )}
                      </div>
                      <input
                        id={inputId}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        disabled={isSubmitting}
                        onChange={(ev) =>
                          handleFileChange(side, ev.target.files?.[0] ?? null)
                        }
                        className="block w-full cursor-pointer text-xs text-muted-foreground file:me-3 file:rounded-md file:border-0 file:bg-primary/10 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary hover:file:bg-primary/20"
                      />
                      {chosen ? (
                        <div className="mt-2.5 flex items-center gap-1.5 text-xs text-primary">
                          <FileCheck2 className="size-3.5 shrink-0" />
                          <span className="truncate font-medium">
                            {chosen.name}
                          </span>
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            ({formatFileSize(chosen.size)})
                          </span>
                        </div>
                      ) : (
                        <p className="mt-2 text-[11px] text-muted-foreground">
                          {t("form.clearPhotoTip")}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Step C: Privacy Notice & Explicit Consent */}
            <label
              className={cn(
                "flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-xs leading-relaxed transition-colors",
                highlightedMissingConsent && !consentAccepted
                  ? "border-destructive bg-destructive/5"
                  : "border-border/70 bg-muted/25",
              )}
            >
              <input
                id="identity-privacy-consent"
                type="checkbox"
                checked={consentAccepted}
                disabled={isSubmitting}
                onChange={(ev) => handleConsentChange(ev.target.checked)}
                className="mt-0.5 size-4 rounded border-border accent-primary"
              />
              <span className="text-muted-foreground">
                {t("form.privacyConsentLabel")}
              </span>
            </label>

            {/* Upload Progress Bar */}
            {isSubmitting && (
              <div className="space-y-1.5" aria-live="polite">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Loader2 className="size-3.5 animate-spin text-primary" />
                    <span>{t("form.uploadingProgress")}</span>
                  </span>
                  <span className="font-mono">{uploadProgress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-300"
                    style={{ width: `${uploadProgress}%` }}
                  />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="submit"
                disabled={isSubmitting}
                className="gap-2"
                data-identity-submit-button="true"
              >
                {isSubmitting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Upload className="size-4" aria-hidden="true" />
                )}
                <span>
                  {effectiveStatus === "resubmission_required" ||
                  effectiveStatus === "rejected"
                    ? t("form.resubmitButton")
                    : t("form.submitButton")}
                </span>
              </Button>
            </div>
          </form>
        )}
      </CardContent>

      {/* Warning Dialog for Missing Identity Document Sides / Privacy Consent */}
      <Dialog
        open={Boolean(missingFieldsDialog && missingFieldsDialog.length > 0)}
        onOpenChange={(open) => {
          if (!open) handleCloseMissingDialog();
        }}
      >
        <DialogContent data-identity-missing-fields-dialog="true">
          <DialogHeader>
            <div className="flex items-center gap-2.5 text-destructive">
              <AlertTriangle className="size-5 shrink-0" aria-hidden="true" />
              <DialogTitle>{t("validation.missingFieldsModalTitle")}</DialogTitle>
            </div>
            <DialogDescription className="pt-1 leading-relaxed">
              {t("validation.missingFieldsModalDescription", {
                documentType: t(`documentTypes.${documentType}`),
              })}
            </DialogDescription>
          </DialogHeader>

          <ul
            className="space-y-2 rounded-xl border border-destructive/30 bg-destructive/5 p-3.5 text-xs"
            role="list"
          >
            {missingFieldsDialog?.map((item) => (
              <li
                key={item.kind === "side" ? `side-${item.side}` : "consent"}
                data-missing-identity-field={
                  item.kind === "side" ? item.side : "consent"
                }
                className="flex items-center gap-2 font-semibold text-destructive"
              >
                <XCircle className="size-4 shrink-0" aria-hidden="true" />
                <span>
                  {item.kind === "side"
                    ? t("validation.missingSideItem", { side: item.label })
                    : item.label}
                </span>
              </li>
            ))}
          </ul>

          <DialogFooter>
            <Button
              type="button"
              onClick={handleCloseMissingDialog}
              data-identity-missing-dialog-confirm="true"
            >
              {t("validation.missingFieldsModalConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
