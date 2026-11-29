"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  type FieldErrors,
  type Path,
  type PathValue,
  type UseFormRegister,
  type UseFormSetValue,
  type UseFormWatch,
  useForm,
} from "react-hook-form";

import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { CategoryIcon } from "@/features/categories/components/category-icon";
import {
  createRhfInvalidHandler,
  focusFirstInvalidField,
} from "@/lib/form-validation";
import { useRouter } from "@/lib/i18n/navigation";
import type {
  AdminCategoryRecord,
  CategoryValidationMessages,
  Locale,
} from "@/types";
import {
  createAdminCategoryAction,
  updateAdminCategoryAction,
} from "../actions/category-actions";
import {
  type CategoryFormValues,
  createCategoryFormSchema,
  MAX_CATEGORY_DESCRIPTION_LENGTH,
  MAX_CATEGORY_NAME_LENGTH,
  MAX_CATEGORY_SLUG_LENGTH,
  slugifyCategoryName,
  SUPPORTED_CATEGORY_ICONS,
} from "../lib/category-validation";

export function useCategoryValidationMessages(): CategoryValidationMessages {
  const t = useTranslations("AdminCategories");
  return React.useMemo(
    () => ({
      required: t("validation.required"),
      invalidId: t("validation.invalidId"),
      slugInvalid: t("validation.slugInvalid"),
      slugMinLength: t("validation.slugMinLength"),
      slugMaxLength: t("validation.slugMaxLength"),
      nameMinLength: t("validation.nameMinLength"),
      nameMaxLength: t("validation.nameMaxLength"),
      descriptionMaxLength: t("validation.descriptionMaxLength"),
      iconInvalid: t("validation.iconInvalid"),
      sortOrderInvalid: t("validation.sortOrderInvalid"),
      parentCategoryRequired: t("validation.parentCategoryRequired"),
      sameReassignTarget: t("validation.sameReassignTarget"),
      reassignCategoryRequired: t("validation.reassignCategoryRequired"),
    }),
    [t],
  );
}

export interface TaxonomyFormFieldsProps<
  TFormValues extends CategoryFormValues = CategoryFormValues,
> {
  idPrefix: string;
  mode: "create" | "edit";
  isSubmitting: boolean;
  isSlugManual: boolean;
  onSlugManualChange: (manual: boolean) => void;
  register: UseFormRegister<TFormValues>;
  watch: UseFormWatch<TFormValues>;
  setValue: UseFormSetValue<TFormValues>;
  errors: FieldErrors<TFormValues>;
  hideRequiredLegend?: boolean;
}

/**
 * Shared bilingual form fields for both Categories and Subcategories
 * (Arabic & English names/descriptions, kebab-case slug, icon, sort order, active toggle).
 */
export function TaxonomyFormFields<
  TFormValues extends CategoryFormValues = CategoryFormValues,
>({
  idPrefix,
  mode,
  isSubmitting,
  isSlugManual,
  onSlugManualChange,
  register,
  watch,
  setValue,
  errors,
  hideRequiredLegend = false,
}: TaxonomyFormFieldsProps<TFormValues>) {
  const t = useTranslations("AdminCategories");

  const field = <K extends keyof CategoryFormValues>(name: K) =>
    name as unknown as Path<TFormValues>;
  const setFieldValue = <K extends keyof CategoryFormValues>(
    name: K,
    value: CategoryFormValues[K],
    options?: Parameters<UseFormSetValue<TFormValues>>[2],
  ) =>
    setValue(
      field(name),
      value as PathValue<TFormValues, Path<TFormValues>>,
      options,
    );

  const nameEnValue = watch(field("nameEn")) as string;
  const iconValue = watch(field("iconName")) as string;
  const isActiveValue = watch(field("isActive")) as boolean;

  const nameEnField = register(field("nameEn"));
  const slugField = register(field("slug"));

  const handleGenerateSlug = () => {
    const generated = slugifyCategoryName(nameEnValue ?? "");
    if (generated) {
      setFieldValue("slug", generated, {
        shouldValidate: true,
        shouldDirty: true,
      });
      onSlugManualChange(true);
    }
  };

  return (
    <div className="space-y-4">
      {!hideRequiredLegend && <RequiredFieldsLegend />}

      {/* Bilingual Names */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-nameAr`} required>
            {t("fields.nameArLabel")}
          </Label>
          <Input
            id={`${idPrefix}-nameAr`}
            dir="rtl"
            maxLength={MAX_CATEGORY_NAME_LENGTH}
            placeholder={t("fields.nameArPlaceholder")}
            disabled={isSubmitting}
            aria-required="true"
            aria-invalid={Boolean(errors.nameAr)}
            aria-describedby={
              errors.nameAr ? `${idPrefix}-nameAr-error` : undefined
            }
            {...register(field("nameAr"))}
          />
          <FormFieldError
            id={`${idPrefix}-nameAr-error`}
            message={errors.nameAr?.message ? String(errors.nameAr.message) : null}
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-nameEn`} required>
            {t("fields.nameEnLabel")}
          </Label>
          <Input
            id={`${idPrefix}-nameEn`}
            dir="ltr"
            maxLength={MAX_CATEGORY_NAME_LENGTH}
            placeholder={t("fields.nameEnPlaceholder")}
            disabled={isSubmitting}
            aria-required="true"
            aria-invalid={Boolean(errors.nameEn)}
            aria-describedby={
              errors.nameEn ? `${idPrefix}-nameEn-error` : undefined
            }
            name={nameEnField.name}
            ref={nameEnField.ref}
            onBlur={nameEnField.onBlur}
            onChange={(e) => {
              nameEnField.onChange(e);
              if (mode === "create" && !isSlugManual) {
                setFieldValue("slug", slugifyCategoryName(e.target.value), {
                  shouldDirty: true,
                });
              }
            }}
          />
          <FormFieldError
            id={`${idPrefix}-nameEn-error`}
            message={errors.nameEn?.message ? String(errors.nameEn.message) : null}
          />
        </div>
      </div>

      {/* Slug */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <Label htmlFor={`${idPrefix}-slug`} required>
            {t("fields.slugLabel")}
          </Label>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleGenerateSlug}
            disabled={isSubmitting || !nameEnValue?.trim()}
            className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
          >
            <Sparkles className="size-3" />
            <span>{t("fields.slugAutoButton")}</span>
          </Button>
        </div>
        <Input
          id={`${idPrefix}-slug`}
          dir="ltr"
          maxLength={MAX_CATEGORY_SLUG_LENGTH}
          placeholder={t("fields.slugPlaceholder")}
          disabled={isSubmitting}
          aria-required="true"
          aria-invalid={Boolean(errors.slug)}
          aria-describedby={
            errors.slug ? `${idPrefix}-slug-error` : `${idPrefix}-slug-hint`
          }
          className="font-mono text-sm"
          name={slugField.name}
          ref={slugField.ref}
          onBlur={slugField.onBlur}
          onChange={(e) => {
            onSlugManualChange(true);
            slugField.onChange(e);
          }}
        />
        <p id={`${idPrefix}-slug-hint`} className="text-[11px] text-muted-foreground">
          {mode === "edit" ? t("fields.slugEditHint") : t("fields.slugHint")}
        </p>
        <FormFieldError
          id={`${idPrefix}-slug-error`}
          message={errors.slug?.message ? String(errors.slug.message) : null}
        />
      </div>

      {/* Bilingual Descriptions */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-descriptionAr`}>
            {t("fields.descriptionArLabel")}
          </Label>
          <Textarea
            id={`${idPrefix}-descriptionAr`}
            dir="rtl"
            rows={3}
            maxLength={MAX_CATEGORY_DESCRIPTION_LENGTH}
            placeholder={t("fields.descriptionArPlaceholder")}
            disabled={isSubmitting}
            aria-invalid={Boolean(errors.descriptionAr)}
            aria-describedby={
              errors.descriptionAr ? `${idPrefix}-descriptionAr-error` : undefined
            }
            {...register(field("descriptionAr"))}
          />
          <FormFieldError
            id={`${idPrefix}-descriptionAr-error`}
            message={
              errors.descriptionAr?.message
                ? String(errors.descriptionAr.message)
                : null
            }
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-descriptionEn`}>
            {t("fields.descriptionEnLabel")}
          </Label>
          <Textarea
            id={`${idPrefix}-descriptionEn`}
            dir="ltr"
            rows={3}
            maxLength={MAX_CATEGORY_DESCRIPTION_LENGTH}
            placeholder={t("fields.descriptionEnPlaceholder")}
            disabled={isSubmitting}
            aria-invalid={Boolean(errors.descriptionEn)}
            aria-describedby={
              errors.descriptionEn ? `${idPrefix}-descriptionEn-error` : undefined
            }
            {...register(field("descriptionEn"))}
          />
          <FormFieldError
            id={`${idPrefix}-descriptionEn-error`}
            message={
              errors.descriptionEn?.message
                ? String(errors.descriptionEn.message)
                : null
            }
          />
        </div>
      </div>

      {/* Icon & Sort Order */}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-iconName`}>
            {t("fields.iconLabel")}
          </Label>
          <Select
            value={iconValue || "none"}
            onValueChange={(val) =>
              setFieldValue("iconName", val === "none" ? "" : val, {
                shouldValidate: true,
                shouldDirty: true,
              })
            }
            disabled={isSubmitting}
          >
            <SelectTrigger
              id={`${idPrefix}-iconName`}
              aria-invalid={Boolean(errors.iconName)}
              aria-describedby={
                errors.iconName ? `${idPrefix}-iconName-error` : undefined
              }
            >
              <SelectValue placeholder={t("fields.iconPlaceholder")} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("fields.iconNone")}</SelectItem>
              {SUPPORTED_CATEGORY_ICONS.map((icon) => (
                <SelectItem key={icon} value={icon}>
                  <span className="inline-flex items-center gap-2">
                    <CategoryIcon iconName={icon} className="size-4" />
                    <span>{icon}</span>
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FormFieldError
            id={`${idPrefix}-iconName-error`}
            message={
              errors.iconName?.message ? String(errors.iconName.message) : null
            }
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-sortOrder`} required>
            {t("fields.sortOrderLabel")}
          </Label>
          <Input
            id={`${idPrefix}-sortOrder`}
            type="number"
            min={0}
            max={9999}
            dir="ltr"
            disabled={isSubmitting}
            aria-required="true"
            aria-invalid={Boolean(errors.sortOrder)}
            aria-describedby={
              errors.sortOrder ? `${idPrefix}-sortOrder-error` : undefined
            }
            {...register(field("sortOrder"))}
          />
          <FormFieldError
            id={`${idPrefix}-sortOrder-error`}
            message={
              errors.sortOrder?.message ? String(errors.sortOrder.message) : null
            }
          />
        </div>
      </div>

      {/* Active Switch */}
      <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-surface/60 px-4 py-3">
        <div className="space-y-0.5">
          <Label
            htmlFor={`${idPrefix}-isActive`}
            className="text-sm font-medium"
          >
            {t("fields.isActiveLabel")}
          </Label>
          <p className="text-xs text-muted-foreground">
            {t("fields.isActiveHint")}
          </p>
        </div>
        <Switch
          id={`${idPrefix}-isActive`}
          checked={isActiveValue}
          onCheckedChange={(checked) =>
            setFieldValue("isActive", checked, {
              shouldValidate: true,
              shouldDirty: true,
            })
          }
          disabled={isSubmitting}
        />
      </div>
    </div>
  );
}

export interface CategoryFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
  initialCategory?: AdminCategoryRecord | null;
  suggestedSortOrder?: number;
  locale: Locale;
  onCompleted?: (message: string) => void;
}

export function CategoryForm({
  open,
  onOpenChange,
  mode,
  initialCategory,
  suggestedSortOrder = 1,
  locale,
  onCompleted,
}: CategoryFormProps) {
  const t = useTranslations("AdminCategories");
  const router = useRouter();
  const validationMessages = useCategoryValidationMessages();

  const schema = React.useMemo(
    () => createCategoryFormSchema(validationMessages),
    [validationMessages],
  );

  const [serverError, setServerError] = React.useState<string | null>(null);
  const [isSlugManual, setIsSlugManual] = React.useState(mode === "edit");
  const formRef = React.useRef<HTMLFormElement | null>(null);
  const handleInvalidSubmit = React.useMemo(
    () => createRhfInvalidHandler<CategoryFormValues>(formRef),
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
  } = useForm<CategoryFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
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
    if (mode === "edit" && initialCategory) {
      setIsSlugManual(true);
      reset({
        slug: initialCategory.slug,
        nameAr: initialCategory.nameAr,
        nameEn: initialCategory.nameEn,
        descriptionAr: initialCategory.descriptionAr ?? "",
        descriptionEn: initialCategory.descriptionEn ?? "",
        iconName: initialCategory.iconName ?? "",
        sortOrder: initialCategory.sortOrder,
        isActive: initialCategory.isActive,
      });
    } else {
      setIsSlugManual(false);
      reset({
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
  }, [initialCategory, mode, open, reset, suggestedSortOrder]);

  const onSubmit = async (values: CategoryFormValues) => {
    setServerError(null);

    const result =
      mode === "edit" && initialCategory
        ? await updateAdminCategoryAction(
            {
              categoryId: initialCategory.id,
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
        : await createAdminCategoryAction(
            {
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
            setError(field as keyof CategoryFormValues, {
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
    onCompleted?.(
      mode === "edit"
        ? t("feedback.categoryUpdated")
        : t("feedback.categoryCreated"),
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
                ? t("categoryForm.editTitle")
                : t("categoryForm.createTitle")}
            </DialogTitle>
            <DialogDescription>
              {mode === "edit"
                ? t("categoryForm.editDesc")
                : t("categoryForm.createDesc")}
            </DialogDescription>
          </DialogHeader>

          {serverError && (
            <Alert variant="destructive">
              <AlertDescription className="text-xs">
                {serverError}
              </AlertDescription>
            </Alert>
          )}

          <TaxonomyFormFields
            idPrefix="category-form"
            mode={mode}
            isSubmitting={isSubmitting}
            isSlugManual={isSlugManual}
            onSlugManualChange={setIsSlugManual}
            register={register}
            watch={watch}
            setValue={setValue}
            errors={errors}
          />

          <DialogFooter className="gap-2 pt-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={isSubmitting}
            >
              {t("categoryForm.cancel")}
            </Button>
            <Button type="submit" isLoading={isSubmitting} className="gap-1.5">
              <span>
                {isSubmitting
                  ? t("categoryForm.submitting")
                  : mode === "edit"
                    ? t("categoryForm.updateSubmit")
                    : t("categoryForm.createSubmit")}
              </span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
