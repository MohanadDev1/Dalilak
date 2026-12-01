"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  Edit3,
  FolderPlus,
  Loader2,
  PauseCircle,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { CategoryIcon } from "@/features/categories/components/category-icon";
import {
  createRhfInvalidHandler,
  focusFirstInvalidField,
} from "@/lib/form-validation";
import { useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type {
  AdminCategoryRecord,
  AdminSubcategoryRecord,
  Locale,
} from "@/types";
import {
  createAdminSubcategoryAction,
  deleteAdminSubcategoryAction,
  toggleSubcategoryActiveStatusAction,
  updateAdminSubcategoryAction,
} from "../actions/category-actions";
import {
  createSubcategoryFormSchema,
  type SubcategoryFormValues,
} from "../lib/category-validation";
import {
  TaxonomyFormFields,
  useCategoryValidationMessages,
} from "./category-form";

export interface SubcategoryManagerProps {
  category: AdminCategoryRecord;
  allCategories: readonly AdminCategoryRecord[];
  canManageCategories?: boolean;
  locale: Locale;
  onFeedback?: (feedback: { type: "success" | "error"; message: string }) => void;
}

interface SubcategoryFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
  parentCategory: AdminCategoryRecord;
  allCategories: readonly AdminCategoryRecord[];
  initialSubcategory?: AdminSubcategoryRecord | null;
  suggestedSortOrder: number;
  locale: Locale;
  onCompleted: (message: string) => void;
}

function SubcategoryFormDialog({
  open,
  onOpenChange,
  mode,
  parentCategory,
  allCategories,
  initialSubcategory,
  suggestedSortOrder,
  locale,
  onCompleted,
}: SubcategoryFormDialogProps) {
  const t = useTranslations("AdminCategories");
  const router = useRouter();
  const validationMessages = useCategoryValidationMessages();

  const schema = React.useMemo(
    () => createSubcategoryFormSchema(validationMessages),
    [validationMessages],
  );

  const [serverError, setServerError] = React.useState<string | null>(null);
  const [isSlugManual, setIsSlugManual] = React.useState(mode === "edit");
  const formRef = React.useRef<HTMLFormElement | null>(null);
  const handleInvalidSubmit = React.useMemo(
    () => createRhfInvalidHandler<SubcategoryFormValues>(formRef),
    [],
  );

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<SubcategoryFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      categoryId: parentCategory.id,
      slug: "",
      nameAr: "",
      nameEn: "",
      descriptionAr: "",
      descriptionEn: "",
      iconName: "Layers",
      sortOrder: suggestedSortOrder,
      isActive: true,
    },
  });

  React.useEffect(() => {
    if (!open) return;
    setServerError(null);

    if (mode === "edit" && initialSubcategory) {
      setIsSlugManual(true);
      reset({
        categoryId: initialSubcategory.categoryId,
        slug: initialSubcategory.slug,
        nameAr: initialSubcategory.nameAr,
        nameEn: initialSubcategory.nameEn,
        descriptionAr: initialSubcategory.descriptionAr ?? "",
        descriptionEn: initialSubcategory.descriptionEn ?? "",
        iconName: initialSubcategory.iconName ?? "",
        sortOrder: initialSubcategory.sortOrder,
        isActive: initialSubcategory.isActive,
      });
    } else {
      setIsSlugManual(false);
      reset({
        categoryId: parentCategory.id,
        slug: "",
        nameAr: "",
        nameEn: "",
        descriptionAr: "",
        descriptionEn: "",
        iconName: "Layers",
        sortOrder: suggestedSortOrder,
        isActive: true,
      });
    }
  }, [
    initialSubcategory,
    mode,
    open,
    parentCategory.id,
    reset,
    suggestedSortOrder,
  ]);

  const selectedParentId = watch("categoryId");
  const isParentLocked =
    mode === "edit" && Boolean(initialSubcategory?.servicesCount);

  const onSubmit = async (values: SubcategoryFormValues) => {
    setServerError(null);

    const result =
      mode === "edit" && initialSubcategory
        ? await updateAdminSubcategoryAction(
            {
              subcategoryId: initialSubcategory.id,
              categoryId: values.categoryId,
              slug: values.slug,
              nameAr: values.nameAr,
              nameEn: values.nameEn,
              descriptionAr: values.descriptionAr,
              descriptionEn: values.descriptionEn,
              iconName: values.iconName || null,
              sortOrder: values.sortOrder,
              isActive: values.isActive,
            },
            locale,
          )
        : await createAdminSubcategoryAction(
            {
              categoryId: values.categoryId,
              slug: values.slug,
              nameAr: values.nameAr,
              nameEn: values.nameEn,
              descriptionAr: values.descriptionAr,
              descriptionEn: values.descriptionEn,
              iconName: values.iconName || null,
              sortOrder: values.sortOrder,
              isActive: values.isActive,
            },
            locale,
          );

    if (!result.success) {
      if (result.error.fieldErrors) {
        for (const [field, msgs] of Object.entries(result.error.fieldErrors)) {
          if (msgs?.[0]) {
            setError(field as keyof SubcategoryFormValues, {
              type: "server",
              message: msgs[0],
            });
          }
        }
        focusFirstInvalidField(formRef.current);
      }
      setServerError(result.error.message);
      return;
    }

    onOpenChange(false);
    onCompleted(
      mode === "edit"
        ? t("feedback.subcategoryUpdated")
        : t("feedback.subcategoryCreated"),
    );
    router.refresh();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <form
          ref={formRef}
          onSubmit={handleSubmit(onSubmit, handleInvalidSubmit)}
          noValidate
          className="space-y-5"
        >
          <DialogHeader>
            <DialogTitle>
              {mode === "edit"
                ? t("subcategoryManager.editTitle")
                : t("subcategoryManager.createTitle")}
            </DialogTitle>
            <DialogDescription>
              {mode === "edit"
                ? t("subcategoryManager.editDesc")
                : t("subcategoryManager.createDesc")}
            </DialogDescription>
          </DialogHeader>

          {serverError && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">
                {serverError}
              </AlertDescription>
            </Alert>
          )}

          <RequiredFieldsLegend />

          {/* Parent Category Selector */}
          <div className="space-y-1.5">
            <Label htmlFor="subcategory-parent-category" required>
              {t("subcategoryManager.parentCategoryLabel")}
            </Label>
            <Select
              value={selectedParentId}
              onValueChange={(val) =>
                setValue("categoryId", val, {
                  shouldValidate: true,
                  shouldDirty: true,
                })
              }
              disabled={isSubmitting || isParentLocked}
            >
              <SelectTrigger
                id="subcategory-parent-category"
                aria-required="true"
                aria-invalid={Boolean(errors.categoryId)}
                aria-describedby={
                  errors.categoryId
                    ? "subcategory-parent-category-error"
                    : undefined
                }
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {allCategories.map((cat) => (
                  <SelectItem key={cat.id} value={cat.id}>
                    {locale === "ar" ? cat.nameAr : cat.nameEn}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {isParentLocked && initialSubcategory && (
              <p className="text-[11px] text-muted-foreground">
                {t("subcategoryManager.parentLockedWithServicesHint", {
                  count: initialSubcategory.servicesCount,
                })}
              </p>
            )}
            <FormFieldError
              id="subcategory-parent-category-error"
              message={errors.categoryId?.message}
            />
          </div>

          <TaxonomyFormFields
            idPrefix={`subcategory-form-${parentCategory.id}`}
            mode={mode}
            isSubmitting={isSubmitting}
            isSlugManual={isSlugManual}
            onSlugManualChange={setIsSlugManual}
            register={register}
            watch={watch}
            setValue={setValue}
            errors={errors}
            hideRequiredLegend
          />

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t("subcategoryManager.cancel")}
            </Button>
            <Button type="submit" disabled={isSubmitting} className="gap-1.5">
              {isSubmitting && <Loader2 className="size-4 animate-spin" />}
              <span>
                {isSubmitting
                  ? t("subcategoryManager.submitting")
                  : mode === "edit"
                    ? t("subcategoryManager.updateSubmit")
                    : t("subcategoryManager.createSubmit")}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

interface SubcategoryDeleteDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subcategory: AdminSubcategoryRecord | null;
  parentCategory: AdminCategoryRecord;
  locale: Locale;
  onCompleted: (message: string) => void;
}

function SubcategoryDeleteDialog({
  open,
  onOpenChange,
  subcategory,
  parentCategory,
  locale,
  onCompleted,
}: SubcategoryDeleteDialogProps) {
  const t = useTranslations("AdminCategories");
  const router = useRouter();

  const [mode, setMode] = React.useState<"reassign" | "clear">("reassign");
  const [targetSubcategoryId, setTargetSubcategoryId] = React.useState("");
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [errorMsg, setErrorMsg] = React.useState<string | null>(null);

  const siblingActiveSubs = React.useMemo(() => {
    if (!subcategory) return [];
    return parentCategory.subcategories.filter(
      (s) => s.id !== subcategory.id && s.isActive,
    );
  }, [parentCategory.subcategories, subcategory]);

  React.useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (siblingActiveSubs.length > 0) {
      setMode("reassign");
      setTargetSubcategoryId(siblingActiveSubs[0]?.id ?? "");
    } else {
      setMode("clear");
      setTargetSubcategoryId("");
    }
  }, [open, siblingActiveSubs]);

  if (!subcategory) return null;

  const hasLinkedServices = subcategory.servicesCount > 0;
  const subDisplayName =
    locale === "ar" ? subcategory.nameAr : subcategory.nameEn;

  const canConfirmDelete =
    !hasLinkedServices ||
    (mode === "reassign" && Boolean(targetSubcategoryId)) ||
    mode === "clear";

  const handleDeactivateInstead = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await toggleSubcategoryActiveStatusAction(
        { subcategoryId: subcategory.id, isActive: false },
        locale,
      );
      if (!res.success) {
        setErrorMsg(res.error.message);
        return;
      }
      onOpenChange(false);
      onCompleted(t("feedback.subcategoryDeactivated"));
      router.refresh();
    } catch {
      setErrorMsg(t("feedback.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !canConfirmDelete) return;
    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await deleteAdminSubcategoryAction(
        {
          subcategoryId: subcategory.id,
          reassignToSubcategoryId:
            hasLinkedServices && mode === "reassign"
              ? targetSubcategoryId
              : null,
          clearSubcategoryReference: hasLinkedServices && mode === "clear",
        },
        locale,
      );
      if (!res.success) {
        setErrorMsg(res.error.message);
        return;
      }
      onOpenChange(false);
      onCompleted(t("feedback.subcategoryDeleted"));
      router.refresh();
    } catch {
      setErrorMsg(t("feedback.genericError"));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={handleConfirmDelete} className="space-y-4">
          <DialogHeader>
            <div className="mb-1 flex items-center gap-2">
              <div className="flex size-9 items-center justify-center rounded-lg bg-destructive-subtle text-destructive-subtle-foreground">
                <AlertTriangle className="size-5" />
              </div>
              <DialogTitle>{t("deleteSubcategoryDialog.title")}</DialogTitle>
            </div>
            <DialogDescription>
              {hasLinkedServices
                ? t("deleteSubcategoryDialog.descBlocked", {
                    name: subDisplayName,
                    count: subcategory.servicesCount,
                  })
                : t("deleteSubcategoryDialog.descSafe", {
                    name: subDisplayName,
                  })}
            </DialogDescription>
          </DialogHeader>

          {hasLinkedServices && (
            <div className="space-y-4">
              <Alert variant="warning">
                <AlertTriangle className="size-4" />
                <AlertDescription className="text-xs leading-relaxed">
                  {t("deleteSubcategoryDialog.blockedNotice", {
                    count: subcategory.servicesCount,
                  })}
                </AlertDescription>
              </Alert>

              {subcategory.isActive && (
                <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface/60 p-3 sm:flex-row sm:items-center sm:justify-between">
                  <p className="text-xs text-muted-foreground">
                    {t("deleteSubcategoryDialog.deactivateInsteadHint")}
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
                    <span>{t("deleteSubcategoryDialog.deactivateButton")}</span>
                  </Button>
                </div>
              )}

              <div className="space-y-3 rounded-lg border border-border p-3.5">
                <Label className="text-xs font-semibold">
                  {t("deleteSubcategoryDialog.modeLabel")}
                </Label>
                <RadioGroup
                  value={mode}
                  onValueChange={(val) => setMode(val as "reassign" | "clear")}
                  className="space-y-2.5"
                >
                  <div className="flex items-start gap-2.5">
                    <RadioGroupItem
                      id="sub-del-reassign"
                      value="reassign"
                      disabled={siblingActiveSubs.length === 0 || isSubmitting}
                      className="mt-0.5"
                    />
                    <div className="flex-1 space-y-2">
                      <Label
                        htmlFor="sub-del-reassign"
                        className={cn(
                          "text-xs font-medium",
                          siblingActiveSubs.length === 0 &&
                            "text-muted-foreground",
                        )}
                      >
                        {t("deleteSubcategoryDialog.modeReassign")}
                      </Label>
                      {siblingActiveSubs.length === 0 ? (
                        <p className="text-[11px] text-muted-foreground">
                          {t(
                            "deleteSubcategoryDialog.noSiblingSubcategoriesNotice",
                          )}
                        </p>
                      ) : (
                        mode === "reassign" && (
                          <Select
                            value={targetSubcategoryId}
                            onValueChange={setTargetSubcategoryId}
                            disabled={isSubmitting}
                          >
                            <SelectTrigger className="h-9 text-xs">
                              <SelectValue
                                placeholder={t(
                                  "deleteSubcategoryDialog.targetPlaceholder",
                                )}
                              />
                            </SelectTrigger>
                            <SelectContent>
                              {siblingActiveSubs.map((sib) => (
                                <SelectItem key={sib.id} value={sib.id}>
                                  {locale === "ar" ? sib.nameAr : sib.nameEn}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )
                      )}
                    </div>
                  </div>

                  <div className="flex items-start gap-2.5">
                    <RadioGroupItem
                      id="sub-del-clear"
                      value="clear"
                      disabled={isSubmitting}
                      className="mt-0.5"
                    />
                    <div className="space-y-0.5">
                      <Label
                        htmlFor="sub-del-clear"
                        className="text-xs font-medium"
                      >
                        {t("deleteSubcategoryDialog.modeClear")}
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        {t("deleteSubcategoryDialog.modeClearHint")}
                      </p>
                    </div>
                  </div>
                </RadioGroup>
              </div>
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
              {t("deleteSubcategoryDialog.cancel")}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={isSubmitting || !canConfirmDelete}
              className="gap-1.5"
            >
              {isSubmitting && <Loader2 className="size-4 animate-spin" />}
              <span>
                {isSubmitting
                  ? t("deleteSubcategoryDialog.submitting")
                  : hasLinkedServices
                    ? t("deleteSubcategoryDialog.reassignAndDeleteButton")
                    : t("deleteSubcategoryDialog.confirmDeleteButton")}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Interactive Subcategory Manager rendered for a parent Category.
 * Allows admins to view, create, edit, activate/deactivate, and safely delete
 * or reassign subcategories without breaking service relationships.
 */
export function SubcategoryManager({
  category,
  allCategories,
  canManageCategories = true,
  locale,
  onFeedback,
}: SubcategoryManagerProps) {
  const t = useTranslations("AdminCategories");
  const router = useRouter();

  const [formOpen, setFormOpen] = React.useState(false);
  const [formMode, setFormMode] = React.useState<"create" | "edit">("create");
  const [editingSub, setEditingSub] =
    React.useState<AdminSubcategoryRecord | null>(null);
  const [deletingSub, setDeletingSub] =
    React.useState<AdminSubcategoryRecord | null>(null);
  const [togglingId, setTogglingId] = React.useState<string | null>(null);

  const nextSortOrder =
    category.subcategories.reduce(
      (max, sub) => Math.max(max, sub.sortOrder),
      0,
    ) + 1;

  const handleOpenCreate = () => {
    setEditingSub(null);
    setFormMode("create");
    setFormOpen(true);
  };

  const handleOpenEdit = (sub: AdminSubcategoryRecord) => {
    setEditingSub(sub);
    setFormMode("edit");
    setFormOpen(true);
  };

  const handleToggleStatus = async (
    sub: AdminSubcategoryRecord,
    nextActive: boolean,
  ) => {
    if (togglingId) return;
    setTogglingId(sub.id);
    try {
      const res = await toggleSubcategoryActiveStatusAction(
        { subcategoryId: sub.id, isActive: nextActive },
        locale,
      );
      if (!res.success) {
        onFeedback?.({ type: "error", message: res.error.message });
        return;
      }
      onFeedback?.({
        type: "success",
        message: nextActive
          ? t("feedback.subcategoryActivated")
          : t("feedback.subcategoryDeactivated"),
      });
      router.refresh();
    } catch {
      onFeedback?.({ type: "error", message: t("feedback.genericError") });
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <div className="space-y-3 rounded-lg border border-border/80 bg-surface/50 p-4">
      {/* Header */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="text-xs font-semibold text-foreground">
            {t("subcategoryManager.sectionTitle", {
              count: category.subcategories.length,
            })}
          </h4>
          {!category.isActive && (
            <Badge variant="warning" className="text-[10px]">
              {t("status.parentInactiveHint")}
            </Badge>
          )}
        </div>

        {canManageCategories && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleOpenCreate}
            className="h-8 gap-1.5 self-start text-xs sm:self-auto"
          >
            <FolderPlus className="size-3.5" />
            <span>{t("actions.addSubcategory")}</span>
          </Button>
        )}
      </div>

      {/* Subcategories List or Empty State */}
      {category.subcategories.length === 0 ? (
        <div className="rounded-md border border-dashed border-border bg-card/60 px-4 py-5 text-center">
          <p className="text-xs font-medium text-foreground">
            {t("subcategoryManager.emptyTitle")}
          </p>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {t("subcategoryManager.emptyDesc")}
          </p>
        </div>
      ) : (
        <div className="grid gap-2.5 lg:grid-cols-2">
          {category.subcategories.map((sub) => {
            const primaryName = locale === "ar" ? sub.nameAr : sub.nameEn;
            const secondaryName = locale === "ar" ? sub.nameEn : sub.nameAr;
            const localizedDesc =
              locale === "ar"
                ? sub.descriptionAr || sub.descriptionEn
                : sub.descriptionEn || sub.descriptionAr;
            const isToggling = togglingId === sub.id;

            return (
              <div
                key={sub.id}
                className={cn(
                  "flex flex-col justify-between gap-3 rounded-md border bg-card p-3 transition-colors",
                  sub.isActive
                    ? "border-border"
                    : "border-border/70 bg-muted/40 opacity-85",
                )}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-primary-subtle text-primary">
                      <CategoryIcon
                        iconName={sub.iconName}
                        className="size-4"
                      />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-xs font-semibold text-foreground">
                          {primaryName}
                        </span>
                        <Badge
                          variant="outline"
                          className="px-1.5 py-0 font-mono text-[10px]"
                        >
                          #{sub.sortOrder}
                        </Badge>
                      </div>
                      <p
                        dir={locale === "ar" ? "ltr" : "rtl"}
                        className="truncate text-[11px] text-muted-foreground text-start"
                      >
                        {secondaryName}
                      </p>
                      <p
                        dir="ltr"
                        className="truncate font-mono text-[10px] text-muted-foreground text-start"
                      >
                        /{sub.slug}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    {sub.isActive ? (
                      <Badge variant="success" className="px-1.5 py-0 text-[10px]">
                        <CheckCircle2 className="size-2.5" />
                        <span>{t("status.active")}</span>
                      </Badge>
                    ) : (
                      <Badge variant="secondary" className="px-1.5 py-0 text-[10px]">
                        <PauseCircle className="size-2.5" />
                        <span>{t("status.inactive")}</span>
                      </Badge>
                    )}
                    <Switch
                      checked={sub.isActive}
                      onCheckedChange={(checked) =>
                        handleToggleStatus(sub, checked)
                      }
                      disabled={!canManageCategories || Boolean(togglingId)}
                      aria-label={`${primaryName} — ${t("table.status")}`}
                    />
                    {isToggling && (
                      <Loader2 className="size-3 animate-spin text-muted-foreground" />
                    )}
                  </div>
                </div>

                {localizedDesc && (
                  <p className="line-clamp-2 text-[11px] leading-relaxed text-muted-foreground">
                    {localizedDesc}
                  </p>
                )}

                <div className="flex items-center justify-between gap-2 border-t border-border/50 pt-2">
                  <Badge
                    variant="outline"
                    className="gap-1 px-2 py-0.5 text-[11px] font-normal tabular-nums"
                  >
                    <Briefcase className="size-3 text-muted-foreground" />
                    <span>
                      {t("table.servicesCount", { count: sub.servicesCount })}
                    </span>
                  </Badge>

                  {canManageCategories && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => handleOpenEdit(sub)}
                        className="min-h-11 h-auto gap-1 px-2.5 py-2 text-xs md:min-h-7 md:h-7 md:px-2 md:py-0"
                      >
                        <Edit3 className="size-3" />
                        <span>{t("actions.editSubcategory")}</span>
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => setDeletingSub(sub)}
                        className="min-h-11 h-auto gap-1 border-destructive/35 bg-destructive-subtle/60 px-2.5 py-2 text-xs text-destructive-subtle-foreground hover:border-destructive/60 hover:bg-destructive-subtle hover:text-destructive-subtle-foreground md:min-h-7 md:h-7 md:px-2 md:py-0"
                      >
                        <Trash2 className="size-3" />
                        <span>{t("actions.deleteSubcategory")}</span>
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Subcategory Modal */}
      <SubcategoryFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        mode={formMode}
        parentCategory={category}
        allCategories={allCategories}
        initialSubcategory={editingSub}
        suggestedSortOrder={nextSortOrder}
        locale={locale}
        onCompleted={(msg) => onFeedback?.({ type: "success", message: msg })}
      />

      {/* Safe Delete / Reassign Subcategory Modal */}
      <SubcategoryDeleteDialog
        open={Boolean(deletingSub)}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setDeletingSub(null);
        }}
        subcategory={deletingSub}
        parentCategory={category}
        locale={locale}
        onCompleted={(msg) => onFeedback?.({ type: "success", message: msg })}
      />
    </div>
  );
}
