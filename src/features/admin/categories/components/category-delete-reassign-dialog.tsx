"use client";

import * as React from "react";
import {
  AlertTriangle,
  ArrowRightLeft,
  Loader2,
  PauseCircle,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { FormFieldError } from "@/components/shared/form-field-error";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { focusFirstInvalidField } from "@/lib/form-validation";
import { useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { AdminCategoryRecord, Locale } from "@/types";
import {
  deleteAdminCategoryAction,
  reassignCategoryServicesAction,
  toggleCategoryActiveStatusAction,
} from "../actions/category-actions";
import {
  doesCategoryRequireReassignment,
  resolveReassignFeedback,
} from "../lib/category-delete-policy";

export interface CategoryDeleteReassignDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  intent: "delete" | "reassign";
  category: AdminCategoryRecord | null;
  allCategories: readonly AdminCategoryRecord[];
  locale: Locale;
  onCompleted: (message: string) => void;
}

export function CategoryDeleteReassignDialog({
  open,
  onOpenChange,
  intent,
  category,
  allCategories,
  locale,
  onCompleted,
}: CategoryDeleteReassignDialogProps) {
  const t = useTranslations("AdminCategories");
  const router = useRouter();

  const [targetCategoryId, setTargetCategoryId] = React.useState("");
  const [targetSubcategoryId, setTargetSubcategoryId] = React.useState("none");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);
  const [targetCategoryError, setTargetCategoryError] = React.useState<
    string | null
  >(null);
  const formRef = React.useRef<HTMLFormElement | null>(null);

  const availableTargetCategories = React.useMemo(() => {
    if (!category) return [];
    return allCategories.filter((c) => c.id !== category.id && c.isActive);
  }, [allCategories, category]);

  const selectedTargetCategory = React.useMemo(
    () =>
      availableTargetCategories.find((c) => c.id === targetCategoryId) ?? null,
    [availableTargetCategories, targetCategoryId],
  );

  const availableTargetSubcategories = React.useMemo(() => {
    if (!selectedTargetCategory) return [];
    return selectedTargetCategory.subcategories.filter((s) => s.isActive);
  }, [selectedTargetCategory]);

  React.useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setTargetCategoryError(null);
    setTargetCategoryId(availableTargetCategories[0]?.id ?? "");
    setTargetSubcategoryId("none");
  }, [availableTargetCategories, open]);

  if (!category) return null;

  const displayName = locale === "ar" ? category.nameAr : category.nameEn;
  const hasServices = category.servicesCount > 0;
  const hasSubcategories = category.subcategories.length > 0;
  const hasProviders = category.providersCount > 0;
  const requiresReassignmentForDelete = doesCategoryRequireReassignment({
    servicesCount: category.servicesCount,
    providersCount: category.providersCount,
    subcategoriesCount: category.subcategories.length,
  });

  const handleDeactivateInstead = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await toggleCategoryActiveStatusAction(
        { categoryId: category.id, isActive: false },
        locale,
      );
      if (!res.success) {
        setErrorMsg(res.error.message);
        return;
      }
      onOpenChange(false);
      onCompleted(t("feedback.categoryDeactivated"));
      router.refresh();
    } catch {
      setErrorMsg(t("feedback.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReassignOnly = async () => {
    if (isSubmitting) return;
    if (!targetCategoryId) {
      setTargetCategoryError(t("validation.reassignCategoryRequired"));
      focusFirstInvalidField(formRef.current, ["reassign-target-category"], {
        requireAriaInvalid: true,
      });
      return;
    }
    setIsSubmitting(true);
    setErrorMsg(null);
    setTargetCategoryError(null);
    try {
      const res = await reassignCategoryServicesAction(
        {
          sourceCategoryId: category.id,
          targetCategoryId,
          targetSubcategoryId:
            targetSubcategoryId !== "none" ? targetSubcategoryId : null,
        },
        locale,
      );
      if (!res.success) {
        setErrorMsg(res.error.message);
        return;
      }
      onOpenChange(false);
      const feedbackSummary = resolveReassignFeedback(res.data);
      const successMessage =
        feedbackSummary.kind === "both"
          ? t("feedback.servicesAndProvidersReassigned", {
              services: feedbackSummary.servicesCount,
              providers: feedbackSummary.providersCount,
            })
          : feedbackSummary.kind === "services"
            ? t("feedback.servicesReassigned", {
                count: feedbackSummary.servicesCount,
              })
            : feedbackSummary.kind === "providers"
              ? t("feedback.providersReassigned", {
                  count: feedbackSummary.providersCount,
                })
              : t("feedback.nothingToReassign");
      onCompleted(successMessage);
      router.refresh();
    } catch {
      setErrorMsg(t("feedback.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (intent === "reassign") {
      await handleReassignOnly();
      return;
    }

    if (requiresReassignmentForDelete && !targetCategoryId) {
      setTargetCategoryError(t("validation.reassignCategoryRequired"));
      focusFirstInvalidField(formRef.current, ["reassign-target-category"], {
        requireAriaInvalid: true,
      });
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);
    setTargetCategoryError(null);
    try {
      const res = await deleteAdminCategoryAction(
        {
          categoryId: category.id,
          reassignToCategoryId: requiresReassignmentForDelete
            ? targetCategoryId || null
            : null,
          reassignToSubcategoryId:
            requiresReassignmentForDelete &&
            targetCategoryId &&
            targetSubcategoryId !== "none"
              ? targetSubcategoryId
              : null,
        },
        locale,
      );
      if (!res.success) {
        setErrorMsg(res.error.message);
        return;
      }
      onOpenChange(false);
      onCompleted(t("feedback.categoryDeleted"));
      router.refresh();
    } catch {
      setErrorMsg(t("feedback.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const canConfirmDelete =
    !requiresReassignmentForDelete || Boolean(targetCategoryId);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <form
          ref={formRef}
          onSubmit={handleDelete}
          noValidate
          className="space-y-4"
        >
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2">
              <div
                className={cn(
                  "flex size-9 items-center justify-center rounded-lg",
                  intent === "reassign"
                    ? "bg-info-subtle text-info-subtle-foreground"
                    : "bg-destructive-subtle text-destructive-subtle-foreground",
                )}
              >
                {intent === "reassign" ? (
                  <ArrowRightLeft className="size-5" />
                ) : (
                  <AlertTriangle className="size-5" />
                )}
              </div>
              <DialogTitle>
                {intent === "reassign"
                  ? t("deleteCategoryDialog.reassignTitle")
                  : t("deleteCategoryDialog.title")}
              </DialogTitle>
            </div>
            <DialogDescription>
              {intent === "reassign"
                ? t("deleteCategoryDialog.reassignDesc", { name: displayName })
                : requiresReassignmentForDelete
                  ? t("deleteCategoryDialog.descBlocked", { name: displayName })
                  : t("deleteCategoryDialog.descSafe", { name: displayName })}
            </DialogDescription>
          </DialogHeader>

          {/* Dependency Summary */}
          {(hasServices || hasSubcategories || hasProviders) && (
            <Alert variant={requiresReassignmentForDelete ? "warning" : "info"}>
              <AlertTriangle className="size-4" />
              <AlertDescription className="space-y-1 text-xs leading-relaxed">
                <p>
                  {t("deleteCategoryDialog.dependencySummary", {
                    services: category.servicesCount,
                    subcategories: category.subcategories.length,
                    providers: category.providersCount,
                  })}
                </p>
                {intent === "delete" && requiresReassignmentForDelete && (
                  <p className="font-medium">
                    {t("deleteCategoryDialog.safeReassignmentRequired")}
                  </p>
                )}
              </AlertDescription>
            </Alert>
          )}

          {/* Recommend deactivation instead */}
          {intent === "delete" &&
            requiresReassignmentForDelete &&
            category.isActive && (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="text-xs text-muted-foreground">
                  {t("deleteCategoryDialog.recommendDeactivate")}
                </p>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleDeactivateInstead}
                  disabled={isSubmitting}
                  className="shrink-0 gap-1.5"
                >
                  <PauseCircle className="size-3.5" />
                  <span>{t("deleteCategoryDialog.deactivateInstead")}</span>
                </Button>
              </div>
            )}

          {/* Reassignment Selectors */}
          {(intent === "reassign" ||
            requiresReassignmentForDelete ||
            hasProviders) && (
            <div className="space-y-3 rounded-lg border border-border p-4">
              {availableTargetCategories.length === 0 ? (
                <p className="text-xs text-destructive">
                  {t("deleteCategoryDialog.noTargetCategoriesNotice")}
                </p>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <Label
                      htmlFor="reassign-target-category"
                      required={
                        intent === "reassign" || requiresReassignmentForDelete
                      }
                      className="text-xs font-medium"
                    >
                      {t("deleteCategoryDialog.targetCategoryLabel")}
                    </Label>
                    <Select
                      value={targetCategoryId}
                      onValueChange={(val) => {
                        setTargetCategoryId(val);
                        setTargetSubcategoryId("none");
                        if (targetCategoryError) setTargetCategoryError(null);
                      }}
                      disabled={isSubmitting}
                    >
                      <SelectTrigger
                        id="reassign-target-category"
                        aria-required={
                          intent === "reassign" ||
                          requiresReassignmentForDelete ||
                          undefined
                        }
                        aria-invalid={Boolean(targetCategoryError)}
                        aria-describedby={
                          targetCategoryError
                            ? "reassign-target-category-error"
                            : undefined
                        }
                      >
                        <SelectValue
                          placeholder={t(
                            "deleteCategoryDialog.targetCategoryPlaceholder",
                          )}
                        />
                      </SelectTrigger>
                      <SelectContent>
                        {availableTargetCategories.map((target) => (
                          <SelectItem key={target.id} value={target.id}>
                            {locale === "ar" ? target.nameAr : target.nameEn}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormFieldError
                      id="reassign-target-category-error"
                      message={targetCategoryError}
                    />
                  </div>

                  {selectedTargetCategory && (
                    <div className="space-y-1.5">
                      <Label
                        htmlFor="reassign-target-subcategory"
                        className="text-xs font-medium"
                      >
                        {t("deleteCategoryDialog.targetSubcategoryLabel")}
                      </Label>
                      <Select
                        value={targetSubcategoryId}
                        onValueChange={setTargetSubcategoryId}
                        disabled={isSubmitting}
                      >
                        <SelectTrigger id="reassign-target-subcategory">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="none">
                            {t("deleteCategoryDialog.targetSubcategoryNone")}
                          </SelectItem>
                          {availableTargetSubcategories.map((sub) => (
                            <SelectItem key={sub.id} value={sub.id}>
                              {locale === "ar" ? sub.nameAr : sub.nameEn}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                  )}

                  {intent === "delete" && requiresReassignmentForDelete && (
                    <p className="text-[11px] text-muted-foreground">
                      {t("deleteCategoryDialog.migrationNotice", {
                        services: category.servicesCount,
                        providers: category.providersCount,
                        subcategories: category.subcategories.length,
                      })}
                    </p>
                  )}
                </>
              )}
            </div>
          )}

          {errorMsg && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">{errorMsg}</AlertDescription>
            </Alert>
          )}

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t("deleteCategoryDialog.cancel")}
            </Button>

            {intent === "delete" &&
              (hasServices || hasProviders) &&
              availableTargetCategories.length > 0 && (
                <Button
                  type="button"
                  variant="secondary"
                  onClick={handleReassignOnly}
                  disabled={isSubmitting || !targetCategoryId}
                  className="gap-1.5"
                >
                  <ArrowRightLeft className="size-3.5" />
                  <span>{t("deleteCategoryDialog.reassignOnlyButton")}</span>
                </Button>
              )}

            {intent === "reassign" ? (
              <Button
                type="submit"
                disabled={
                  isSubmitting ||
                  !targetCategoryId ||
                  (!hasServices && !hasProviders)
                }
                className="gap-1.5"
              >
                {isSubmitting && <Loader2 className="size-4 animate-spin" />}
                <span>
                  {isSubmitting
                    ? t("deleteCategoryDialog.submitting")
                    : t("deleteCategoryDialog.confirmReassignButton")}
                </span>
              </Button>
            ) : (
              <Button
                type="submit"
                variant="destructive"
                disabled={isSubmitting || !canConfirmDelete}
                className="gap-1.5"
              >
                {isSubmitting && <Loader2 className="size-4 animate-spin" />}
                <span>
                  {isSubmitting
                    ? t("deleteCategoryDialog.submitting")
                    : requiresReassignmentForDelete
                      ? t("deleteCategoryDialog.reassignAndDeleteButton")
                      : t("deleteCategoryDialog.confirmDeleteButton")}
                </span>
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
