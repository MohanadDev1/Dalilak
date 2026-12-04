"use client";

import * as React from "react";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  FolderSync,
  Loader2,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { Locale } from "@/types";
import {
  deactivateAdminServiceAction,
  deleteAdminServiceAction,
  reactivateAdminServiceAction,
  recategorizeAdminServiceAction,
} from "../actions/service-admin-actions";
import { MIN_ADMIN_SERVICE_REASON_LENGTH } from "../lib/service-admin-schemas";
import type {
  AdminServiceCategoryFilterOption,
  AdminServiceListItem,
  AdminServiceReactivationBlockReason,
  AdminServiceSubcategoryFilterOption,
} from "../types";

const NO_SUBCATEGORY_VALUE = "__none__";

function resolveServiceDisplayTitle(
  service: Pick<AdminServiceListItem, "titleAr" | "titleEn">,
  locale: Locale,
): string {
  if (locale === "en" && service.titleEn?.trim()) {
    return service.titleEn.trim();
  }
  return service.titleAr;
}

function getBlockReasonTranslationKey(
  reason: AdminServiceReactivationBlockReason | null,
):
  | "reactivateBlock.providerSuspended"
  | "reactivateBlock.providerUnpublished"
  | "reactivateBlock.providerIdentityUnapproved"
  | "reactivateBlock.providerPublicationRestricted"
  | "reactivateBlock.providerRequirementsIncomplete"
  | "reactivateBlock.categoryInactive"
  | "reactivateBlock.subcategoryInactive"
  | "reactivateBlock.alreadyPublished"
  | null {
  switch (reason) {
    case "provider_suspended":
      return "reactivateBlock.providerSuspended";
    case "provider_unpublished":
      return "reactivateBlock.providerUnpublished";
    case "provider_identity_unapproved":
      return "reactivateBlock.providerIdentityUnapproved";
    case "provider_publication_restricted":
      return "reactivateBlock.providerPublicationRestricted";
    case "provider_requirements_incomplete":
      return "reactivateBlock.providerRequirementsIncomplete";
    case "category_inactive":
      return "reactivateBlock.categoryInactive";
    case "subcategory_inactive":
      return "reactivateBlock.subcategoryInactive";
    case "already_published":
      return "reactivateBlock.alreadyPublished";
    default:
      return null;
  }
}

// ============================================================================
// 1. Deactivate Service Dialog (Mandatory Reason)
// ============================================================================
export interface DeactivateServiceDialogProps {
  open: boolean;
  service: AdminServiceListItem | null;
  locale: Locale;
  onOpenChange: (open: boolean) => void;
  onSuccess: (message: string) => void;
}

export function DeactivateServiceDialog({
  open,
  service,
  locale,
  onOpenChange,
  onSuccess,
}: DeactivateServiceDialogProps) {
  const t = useTranslations("AdminServices");
  const [reason, setReason] = React.useState("");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [isPending, startTransition] = React.useTransition();

  React.useEffect(() => {
    if (open) {
      setReason("");
      setErrorMessage(null);
    }
  }, [open, service?.id]);

  if (!service) return null;

  const displayTitle = resolveServiceDisplayTitle(service, locale);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);

    const trimmed = reason.trim();
    if (!trimmed) {
      setErrorMessage(t("validation.reasonRequired"));
      return;
    }
    if (trimmed.length < MIN_ADMIN_SERVICE_REASON_LENGTH) {
      setErrorMessage(t("validation.reasonMinLength"));
      return;
    }

    startTransition(async () => {
      const res = await deactivateAdminServiceAction(
        { serviceId: service.id, reason: trimmed },
        locale,
      );
      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }
      onOpenChange(false);
      onSuccess(t("feedback.serviceDeactivated"));
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isPending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-warning-subtle-foreground">
              <Ban className="size-5 shrink-0" aria-hidden="true" />
              {t("dialogs.deactivateTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("dialogs.deactivateDescription", {
                title: displayTitle,
                provider: service.provider.displayName,
              })}
            </DialogDescription>
          </DialogHeader>

          {errorMessage ? (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
              <AlertTitle>{t("feedback.errorBannerTitle")}</AlertTitle>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="deactivate-service-reason">
              {t("dialogs.reasonLabel")}{" "}
              <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="deactivate-service-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("dialogs.deactivateReasonPlaceholder")}
              rows={4}
              maxLength={500}
              disabled={isPending}
              required
            />
            <p className="text-xs text-muted-foreground">
              {t("dialogs.deactivateNotificationHint")}
            </p>
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isPending}
            >
              {t("actions.cancel")}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={isPending}
              className="gap-2"
            >
              {isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Ban className="size-4" aria-hidden="true" />
              )}
              {t("dialogs.confirmDeactivate")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// 2. Reactivate Service Dialog (With Eligibility Verification)
// ============================================================================
export interface ReactivateServiceDialogProps {
  open: boolean;
  service: AdminServiceListItem | null;
  locale: Locale;
  onOpenChange: (open: boolean) => void;
  onSuccess: (message: string) => void;
}

export function ReactivateServiceDialog({
  open,
  service,
  locale,
  onOpenChange,
  onSuccess,
}: ReactivateServiceDialogProps) {
  const t = useTranslations("AdminServices");
  const [reason, setReason] = React.useState("");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [isPending, startTransition] = React.useTransition();

  React.useEffect(() => {
    if (open) {
      setReason("");
      setErrorMessage(null);
    }
  }, [open, service?.id]);

  if (!service) return null;

  const displayTitle = resolveServiceDisplayTitle(service, locale);
  const blockKey = getBlockReasonTranslationKey(service.reactivationBlockReason);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!service.canReactivate) return;
    setErrorMessage(null);

    startTransition(async () => {
      const res = await reactivateAdminServiceAction(
        {
          serviceId: service.id,
          reason: reason.trim() || undefined,
        },
        locale,
      );
      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }
      onOpenChange(false);
      onSuccess(t("feedback.serviceReactivated"));
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isPending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-success-subtle-foreground">
              <CheckCircle2 className="size-5 shrink-0" aria-hidden="true" />
              {t("dialogs.reactivateTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("dialogs.reactivateDescription", {
                title: displayTitle,
                provider: service.provider.displayName,
              })}
            </DialogDescription>
          </DialogHeader>

          {!service.canReactivate && blockKey ? (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
              <AlertTitle>{t("dialogs.reactivateBlockedTitle")}</AlertTitle>
              <AlertDescription>{t(blockKey)}</AlertDescription>
            </Alert>
          ) : null}

          {errorMessage ? (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
              <AlertTitle>{t("feedback.errorBannerTitle")}</AlertTitle>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          {service.canReactivate ? (
            <div className="space-y-2">
              <Label htmlFor="reactivate-service-reason">
                {t("dialogs.optionalNoteLabel")}
              </Label>
              <Textarea
                id="reactivate-service-reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={t("dialogs.reactivateReasonPlaceholder")}
                rows={3}
                maxLength={500}
                disabled={isPending}
              />
            </div>
          ) : null}

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isPending}
            >
              {t("actions.cancel")}
            </Button>
            <Button
              type="submit"
              disabled={isPending || !service.canReactivate}
              className="gap-2"
            >
              {isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="size-4" aria-hidden="true" />
              )}
              {t("dialogs.confirmReactivate")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// 3. Recategorize Service Dialog (Category + Dependent Subcategory)
// ============================================================================
export interface RecategorizeServiceDialogProps {
  open: boolean;
  service: AdminServiceListItem | null;
  categories: AdminServiceCategoryFilterOption[];
  subcategories: AdminServiceSubcategoryFilterOption[];
  locale: Locale;
  onOpenChange: (open: boolean) => void;
  onSuccess: (message: string) => void;
}

export function RecategorizeServiceDialog({
  open,
  service,
  categories,
  subcategories,
  locale,
  onOpenChange,
  onSuccess,
}: RecategorizeServiceDialogProps) {
  const t = useTranslations("AdminServices");
  const [categoryId, setCategoryId] = React.useState("");
  const [subcategoryId, setSubcategoryId] = React.useState(NO_SUBCATEGORY_VALUE);
  const [reason, setReason] = React.useState("");
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [isPending, startTransition] = React.useTransition();

  const activeCategories = React.useMemo(
    () => categories.filter((c) => c.isActive),
    [categories],
  );

  const availableSubcategories = React.useMemo(
    () =>
      subcategories.filter(
        (sc) => sc.isActive && sc.categoryId === categoryId,
      ),
    [subcategories, categoryId],
  );

  React.useEffect(() => {
    if (open && service) {
      setCategoryId(service.category.id);
      setSubcategoryId(service.subcategory?.id ?? NO_SUBCATEGORY_VALUE);
      setReason("");
      setErrorMessage(null);
    }
  }, [open, service]);

  if (!service) return null;

  const displayTitle = resolveServiceDisplayTitle(service, locale);
  const currentCatName =
    locale === "ar" ? service.category.nameAr : service.category.nameEn;
  const currentSubName = service.subcategory
    ? locale === "ar"
      ? service.subcategory.nameAr
      : service.subcategory.nameEn
    : null;

  const handleCategoryChange = (nextCategoryId: string) => {
    setCategoryId(nextCategoryId);
    setSubcategoryId(NO_SUBCATEGORY_VALUE);
  };

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);

    if (!categoryId) {
      setErrorMessage(t("validation.categoryRequired"));
      return;
    }

    const resolvedSubId =
      subcategoryId === NO_SUBCATEGORY_VALUE ? null : subcategoryId;

    if (
      categoryId === service.category.id &&
      resolvedSubId === (service.subcategory?.id ?? null)
    ) {
      setErrorMessage(t("feedback.noCategoryChange"));
      return;
    }

    startTransition(async () => {
      const res = await recategorizeAdminServiceAction(
        {
          serviceId: service.id,
          categoryId,
          subcategoryId: resolvedSubId,
          reason: reason.trim() || undefined,
        },
        locale,
      );
      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }
      onOpenChange(false);
      onSuccess(t("feedback.serviceRecategorized"));
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isPending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderSync className="size-5 shrink-0 text-primary" aria-hidden="true" />
              {t("dialogs.recategorizeTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("dialogs.recategorizeDescription", { title: displayTitle })}
            </DialogDescription>
          </DialogHeader>

          <div className="rounded-lg border border-border/80 bg-muted/40 p-3 text-xs">
            <span className="font-medium text-muted-foreground">
              {t("dialogs.currentCategoryLabel")}:{" "}
            </span>
            <span className="font-semibold text-foreground">
              {currentCatName}
              {currentSubName ? ` / ${currentSubName}` : ""}
            </span>
          </div>

          {errorMessage ? (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
              <AlertTitle>{t("feedback.errorBannerTitle")}</AlertTitle>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="recat-category-select">
              {t("dialogs.newCategoryLabel")}{" "}
              <span className="text-destructive">*</span>
            </Label>
            <Select
              value={categoryId}
              onValueChange={handleCategoryChange}
              disabled={isPending}
            >
              <SelectTrigger id="recat-category-select">
                <SelectValue placeholder={t("filters.categoryPlaceholder")} />
              </SelectTrigger>
              <SelectContent>
                {activeCategories.map((cat) => (
                  <SelectItem key={cat.id} value={cat.id}>
                    {locale === "ar" ? cat.nameAr : cat.nameEn}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="recat-subcategory-select">
              {t("dialogs.newSubcategoryLabel")}
            </Label>
            <Select
              value={subcategoryId}
              onValueChange={setSubcategoryId}
              disabled={isPending || !categoryId}
            >
              <SelectTrigger id="recat-subcategory-select">
                <SelectValue placeholder={t("dialogs.noSubcategoryOption")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_SUBCATEGORY_VALUE}>
                  {t("dialogs.noSubcategoryOption")}
                </SelectItem>
                {availableSubcategories.map((sc) => (
                  <SelectItem key={sc.id} value={sc.id}>
                    {locale === "ar" ? sc.nameAr : sc.nameEn}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="recat-reason">{t("dialogs.optionalNoteLabel")}</Label>
            <Textarea
              id="recat-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={t("dialogs.recategorizeReasonPlaceholder")}
              rows={3}
              maxLength={500}
              disabled={isPending}
            />
          </div>

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isPending}
            >
              {t("actions.cancel")}
            </Button>
            <Button type="submit" disabled={isPending} className="gap-2">
              {isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <FolderSync className="size-4" aria-hidden="true" />
              )}
              {t("dialogs.confirmRecategorize")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

// ============================================================================
// 4. Delete Service Dialog (Explicit Confirmation + Relationship Guard)
// ============================================================================
export interface DeleteServiceDialogProps {
  open: boolean;
  service: AdminServiceListItem | null;
  locale: Locale;
  onOpenChange: (open: boolean) => void;
  onSuccess: (message: string) => void;
}

export function DeleteServiceDialog({
  open,
  service,
  locale,
  onOpenChange,
  onSuccess,
}: DeleteServiceDialogProps) {
  const t = useTranslations("AdminServices");
  const [reason, setReason] = React.useState("");
  const [confirmed, setConfirmed] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [isPending, startTransition] = React.useTransition();

  React.useEffect(() => {
    if (open) {
      setReason("");
      setConfirmed(false);
      setErrorMessage(null);
    }
  }, [open, service?.id]);

  if (!service) return null;

  const displayTitle = resolveServiceDisplayTitle(service, locale);
  const hasActiveRequests = service.activeRequestsCount > 0;
  const hasAnyRequests = service.requestsCount > 0;
  const deletionBlocked = !service.canDelete || hasAnyRequests;

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (deletionBlocked) return;
    setErrorMessage(null);

    const trimmed = reason.trim();
    if (!trimmed) {
      setErrorMessage(t("validation.reasonRequired"));
      return;
    }
    if (trimmed.length < MIN_ADMIN_SERVICE_REASON_LENGTH) {
      setErrorMessage(t("validation.reasonMinLength"));
      return;
    }
    if (!confirmed) {
      setErrorMessage(t("validation.confirmationRequired"));
      return;
    }

    startTransition(async () => {
      const res = await deleteAdminServiceAction(
        {
          serviceId: service.id,
          reason: trimmed,
          confirmed: true,
        },
        locale,
      );
      if (!res.success) {
        setErrorMessage(res.error.message);
        return;
      }
      onOpenChange(false);
      onSuccess(t("feedback.serviceDeleted"));
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !isPending && onOpenChange(next)}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="size-5 shrink-0" aria-hidden="true" />
              {t("dialogs.deleteTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("dialogs.deleteDescription", {
                title: displayTitle,
                provider: service.provider.displayName,
              })}
            </DialogDescription>
          </DialogHeader>

          {deletionBlocked ? (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
              <AlertTitle>{t("dialogs.deleteBlockedTitle")}</AlertTitle>
              <AlertDescription>
                {hasActiveRequests
                  ? t("feedback.serviceHasActiveRequests", {
                      count: service.activeRequestsCount,
                    })
                  : t("feedback.serviceHasHistoricalRequests", {
                      count: service.requestsCount,
                    })}
              </AlertDescription>
            </Alert>
          ) : null}

          {errorMessage ? (
            <Alert variant="destructive">
              <AlertTriangle className="size-4" aria-hidden="true" />
              <AlertTitle>{t("feedback.errorBannerTitle")}</AlertTitle>
              <AlertDescription>{errorMessage}</AlertDescription>
            </Alert>
          ) : null}

          {!deletionBlocked ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="delete-service-reason">
                  {t("dialogs.reasonLabel")}{" "}
                  <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  id="delete-service-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={t("dialogs.deleteReasonPlaceholder")}
                  rows={3}
                  maxLength={500}
                  disabled={isPending}
                  required
                />
              </div>

              <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-xs text-foreground">
                <input
                  type="checkbox"
                  checked={confirmed}
                  onChange={(e) => setConfirmed(e.target.checked)}
                  disabled={isPending}
                  className="mt-0.5 size-4 rounded border-destructive accent-destructive"
                />
                <span>{t("dialogs.deleteConfirmCheckbox")}</span>
              </label>
            </>
          ) : null}

          <DialogFooter className="gap-2 sm:gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isPending}
            >
              {t("actions.cancel")}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={isPending || deletionBlocked || !confirmed}
              className="gap-2"
            >
              {isPending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Trash2 className="size-4" aria-hidden="true" />
              )}
              {t("dialogs.confirmDelete")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
