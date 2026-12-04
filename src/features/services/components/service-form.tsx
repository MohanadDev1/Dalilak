"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, CheckCircle2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

import {
  FileAttachmentField,
  type FileUploadStatus,
} from "@/components/shared/file-attachment-field";
import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
import { FadeIn } from "@/components/shared/motion-primitives";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Heading, Text } from "@/components/ui/typography";
import { CategoryMismatchAlert } from "@/features/ai/provider/components/category-mismatch-alert";
import { DescriptionRefineToolbar } from "@/features/ai/provider/components/description-refine-toolbar";
import { ServiceDraftAssistantPanel } from "@/features/ai/provider/components/service-draft-assistant-panel";
import type { ServiceDraftSuggestion } from "@/features/ai/provider/schemas";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import { ProviderReadinessChecklist } from "@/features/providers/components/provider-readiness-checklist";
import type { CityCatalogItem } from "@/features/users/types";
import { ROUTES } from "@/lib/constants";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import {
  createRhfInvalidHandler,
  focusFirstInvalidField,
} from "@/lib/form-validation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type {
  Locale,
  ProviderDeliveryPreference,
  ServicePricingModel,
  ServicePublicationStatus,
} from "@/types";
import { createServiceAction, updateServiceAction } from "../actions";
import {
  ALLOWED_SERVICE_IMAGE_MIME_TYPES,
  SERVICE_DELIVERY_TYPES,
  SERVICE_PRICING_MODELS,
  SERVICE_STATUSES,
  SUGGESTED_PRICING_UNIT_KEYS,
  SUPPORTED_SERVICE_CURRENCIES,
} from "../constants";
import {
  createServiceFormSchema,
  type ServiceFormValues,
  validateServiceCoverImageMetadata,
} from "../schemas";
import type {
  ProviderServicesWorkspaceViewModel,
  ServiceItemViewModel,
} from "../types";

export interface ServiceFormProps {
  mode: "create" | "edit";
  workspace: ProviderServicesWorkspaceViewModel;
  categories: readonly CategoryWithSubcategories[];
  citiesCatalog: readonly CityCatalogItem[];
  initialService?: ServiceItemViewModel | null;
  locale: Locale;
}

export function ServiceForm({
  mode,
  workspace,
  categories,
  citiesCatalog,
  initialService,
  locale,
}: ServiceFormProps) {
  const tServices = useTranslations("Services");
  const tVal = useTranslations("Validation");
  const tCommon = useTranslations("Common");
  const router = useRouter();

  const formRef = React.useRef<HTMLFormElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const handleInvalidSubmit = React.useMemo(
    () =>
      createRhfInvalidHandler<ServiceFormValues>(formRef, [
        "titleAr",
        "titleEn",
        "descriptionAr",
        "descriptionEn",
        "categoryId",
        "subcategoryId",
        "priceAmount",
        "currencyCode",
        "pricingUnit",
        "city",
        "area",
      ]),
    [],
  );
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(
    initialService?.coverImageUrl ?? null,
  );
  const [removeExistingImage, setRemoveExistingImage] = React.useState(false);
  const [imageError, setImageError] = React.useState<string | null>(null);
  const [imageUploadStatus, setImageUploadStatus] =
    React.useState<FileUploadStatus>(() =>
      initialService?.coverImageUrl ? "selected" : "idle",
    );
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [isSuccess, setIsSuccess] = React.useState(false);
  const [draftUndoSnapshot, setDraftUndoSnapshot] =
    React.useState<Partial<ServiceFormValues> | null>(null);
  const [categoryUndoSnapshot, setCategoryUndoSnapshot] = React.useState<{
    categoryId: string;
    subcategoryId: string;
  } | null>(null);

  const validationMessages = React.useMemo(
    () => ({
      required: tVal("required"),
      serviceTitleMinLength: tVal("serviceTitleMinLength"),
      serviceTitleMaxLength: tVal("serviceTitleMaxLength"),
      serviceDescMinLength: tVal("serviceDescMinLength"),
      serviceDescMaxLength: tVal("serviceDescMaxLength"),
      serviceCategoryRequired: tVal("serviceCategoryRequired"),
      serviceSubcategoryMismatch: tVal("serviceSubcategoryMismatch"),
      servicePriceInvalid: tVal("servicePriceInvalid"),
      serviceCurrencyInvalid: tVal("serviceCurrencyInvalid"),
      servicePricingUnitMaxLength: tVal("servicePricingUnitMaxLength"),
      cityMinLength: tVal("cityMinLength"),
      cityMaxLength: tVal("cityMaxLength"),
      areaMinLength: tVal("areaMinLength"),
      areaMaxLength: tVal("areaMaxLength"),
      serviceImageInvalidType: tVal("serviceImageInvalidType"),
      serviceImageTooLarge: tVal("serviceImageTooLarge"),
    }),
    [tVal],
  );

  const schema = React.useMemo(
    () => createServiceFormSchema(validationMessages),
    [validationMessages],
  );

  const defaultCategoryId =
    initialService?.categoryId ?? categories[0]?.id ?? "";

  const {
    register,
    handleSubmit,
    watch,
    getValues,
    setValue,
    clearErrors,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ServiceFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      titleAr: initialService?.titleAr ?? "",
      titleEn: initialService?.titleEn ?? "",
      descriptionAr: initialService?.descriptionAr ?? "",
      descriptionEn: initialService?.descriptionEn ?? "",
      categoryId: defaultCategoryId,
      subcategoryId: initialService?.subcategoryId ?? "none",
      pricingModel: initialService?.pricingModel ?? "fixed",
      priceAmount:
        initialService?.priceAmount !== null &&
        initialService?.priceAmount !== undefined
          ? String(initialService.priceAmount)
          : initialService?.pricingModel === "custom_quote"
            ? ""
            : "0",
      currencyCode: initialService?.currencyCode ?? "YER",
      pricingUnit: initialService?.pricingUnit ?? "",
      deliveryType:
        initialService?.deliveryType ??
        workspace.providerDeliveryPreference ??
        "both",
      city: initialService?.city ?? workspace.providerCity ?? "",
      area: initialService?.area ?? workspace.providerArea ?? "",
      status: initialService?.status ?? "published",
    },
  });

  const selectedCategoryId = watch("categoryId");
  const selectedSubcategoryId = watch("subcategoryId");
  const selectedPricingModel = watch("pricingModel");
  const selectedDeliveryType = watch("deliveryType");
  const selectedStatus = watch("status");
  const selectedCurrency = watch("currencyCode");
  const watchedCity = watch("city");
  const watchedTitleAr = watch("titleAr");
  const watchedTitleEn = watch("titleEn");
  const watchedDescriptionAr = watch("descriptionAr");
  const watchedDescriptionEn = watch("descriptionEn");
  const isCustomQuote = selectedPricingModel === "custom_quote";

  const activeCategoryObj = React.useMemo(
    () =>
      categories.find(
        (cat) =>
          cat.id === selectedCategoryId || cat.slug === selectedCategoryId,
      ) ?? null,
    [categories, selectedCategoryId],
  );

  const availableSubcategories = React.useMemo(
    () => activeCategoryObj?.subcategories ?? [],
    [activeCategoryObj],
  );

  const matchedCityCatalog = React.useMemo(() => {
    const normalized = watchedCity?.trim().toLowerCase() ?? "";
    if (!normalized) {
      return null;
    }
    return (
      citiesCatalog.find(
        (c) =>
          c.nameAr.toLowerCase() === normalized ||
          c.nameEn.toLowerCase() === normalized ||
          c.slug === normalized,
      ) ?? null
    );
  }, [citiesCatalog, watchedCity]);

  React.useEffect(() => {
    return () => {
      if (previewUrl && previewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  if (!workspace.hasProviderProfile || (mode === "create" && !workspace.readiness.canCreateService)) {
    return (
      <ProviderReadinessChecklist
        readiness={workspace.readiness}
        locale={locale}
        variant="blocker"
        context="create_service"
        showOptionalEnhancements={false}
      />
    );
  }

  const handleFileSelect = (file: File | null) => {
    setImageError(null);
    if (!file) {
      return;
    }

    const validation = validateServiceCoverImageMetadata(file, {
      serviceImageInvalidType: validationMessages.serviceImageInvalidType,
      serviceImageTooLarge: validationMessages.serviceImageTooLarge,
    });

    if (!validation.valid) {
      const isTooLarge =
        validation.error === validationMessages.serviceImageTooLarge;
      if (previewUrl && previewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(previewUrl);
      }
      setSelectedFile(null);
      setPreviewUrl(null);
      setRemoveExistingImage(true);
      setImageError(validation.error);
      setImageUploadStatus(isTooLarge ? "error_too_large" : "error_invalid_type");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }

    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }

    const objectUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(objectUrl);
    setRemoveExistingImage(false);
    setImageUploadStatus("selected");
  };

  const handleRemoveImage = () => {
    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(null);
    setPreviewUrl(null);
    setRemoveExistingImage(true);
    setImageError(null);
    setImageUploadStatus("idle");
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const onSubmit = async (values: ServiceFormValues) => {
    setServerError(null);
    setIsSuccess(false);
    if (selectedFile) {
      setImageUploadStatus("uploading");
      setImageError(null);
    }

    const formData = new FormData();
    formData.set("titleAr", values.titleAr);
    formData.set("titleEn", values.titleEn);
    formData.set("descriptionAr", values.descriptionAr);
    formData.set("descriptionEn", values.descriptionEn);
    formData.set("categoryId", values.categoryId);
    formData.set(
      "subcategoryId",
      values.subcategoryId === "none" ? "" : values.subcategoryId,
    );
    formData.set("pricingModel", values.pricingModel);
    formData.set(
      "priceAmount",
      values.priceAmount === null || values.priceAmount === undefined
        ? ""
        : String(values.priceAmount),
    );
    formData.set("currencyCode", values.currencyCode);
    formData.set("pricingUnit", values.pricingUnit);
    formData.set("deliveryType", values.deliveryType);
    formData.set("city", values.city);
    formData.set("area", values.area);
    formData.set("status", values.status);
    formData.set("removeCoverImage", removeExistingImage ? "true" : "false");

    if (selectedFile) {
      formData.set("coverImage", selectedFile);
    }

    let result;
    try {
      result =
        mode === "edit" && initialService
          ? await updateServiceAction(initialService.id, formData, locale)
          : await createServiceAction(formData, locale);
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "ServiceForm.submit",
      });
      const fallbackMsg = resolveUserFacingErrorMessage(err, locale);
      if (selectedFile) {
        setImageUploadStatus("error_upload_failed");
        setImageError(fallbackMsg);
      }
      setServerError(fallbackMsg);
      return;
    }

    if (!result.success) {
      if (result.error.fieldErrors) {
        for (const [field, messages] of Object.entries(
          result.error.fieldErrors,
        )) {
          if (messages?.[0]) {
            setError(field as keyof ServiceFormValues, {
              type: "server",
              message: messages[0],
            });
          }
        }
        focusFirstInvalidField(formRef.current, [
          "titleAr",
          "titleEn",
          "descriptionAr",
          "descriptionEn",
          "categoryId",
          "subcategoryId",
          "priceAmount",
          "currencyCode",
          "pricingUnit",
          "city",
          "area",
        ]);
      }
      const safeMsg = resolveUserFacingErrorMessage(result.error, locale, {
        domainMessage: result.error.message,
      });
      if (selectedFile) {
        setImageUploadStatus("error_upload_failed");
        setImageError(safeMsg);
      }
      setServerError(safeMsg);
      return;
    }

    if (selectedFile) {
      setImageUploadStatus("success");
    }
    setIsSuccess(true);
    startNavigationProgress(tCommon("loadingExperience.redirecting"));
    router.push(ROUTES.provider.services);
    router.refresh();
  };

  const handleApplyAiDraft = (draft: ServiceDraftSuggestion) => {
    const current = getValues();
    setDraftUndoSnapshot({
      titleAr: current.titleAr,
      titleEn: current.titleEn,
      descriptionAr: current.descriptionAr,
      descriptionEn: current.descriptionEn,
      categoryId: current.categoryId,
      subcategoryId: current.subcategoryId,
      pricingModel: current.pricingModel,
      priceAmount: current.priceAmount,
      currencyCode: current.currencyCode,
      pricingUnit: current.pricingUnit,
      deliveryType: current.deliveryType,
      city: current.city,
      area: current.area,
    });

    const opts = { shouldValidate: true, shouldDirty: true };
    if (draft.titleAr) setValue("titleAr", draft.titleAr, opts);
    if (draft.titleEn) setValue("titleEn", draft.titleEn, opts);
    if (draft.descriptionAr) setValue("descriptionAr", draft.descriptionAr, opts);
    if (draft.descriptionEn) setValue("descriptionEn", draft.descriptionEn, opts);
    if (draft.categoryId) {
      setValue("categoryId", draft.categoryId, opts);
      setValue("subcategoryId", draft.subcategoryId ?? "none", opts);
    }
    if (draft.pricingModel) setValue("pricingModel", draft.pricingModel, opts);
    if (draft.priceAmount !== null) {
      setValue("priceAmount", String(draft.priceAmount), opts);
    }
    if (draft.currencyCode) setValue("currencyCode", draft.currencyCode, opts);
    if (draft.pricingUnit) setValue("pricingUnit", draft.pricingUnit, opts);
    if (draft.deliveryType) setValue("deliveryType", draft.deliveryType, opts);
    if (draft.city) setValue("city", draft.city, opts);
    if (draft.area) setValue("area", draft.area, opts);
  };

  const handleUndoAiDraft = () => {
    if (!draftUndoSnapshot) return;
    const opts = { shouldValidate: true, shouldDirty: true };
    for (const [key, val] of Object.entries(draftUndoSnapshot)) {
      if (val !== undefined) {
        setValue(key as keyof ServiceFormValues, val as never, opts);
      }
    }
    setDraftUndoSnapshot(null);
  };

  const handleApplySuggestedCategory = (
    nextCategoryId: string,
    nextSubcategoryId: string | null,
  ) => {
    setCategoryUndoSnapshot({
      categoryId: getValues("categoryId"),
      subcategoryId: getValues("subcategoryId"),
    });
    const opts = { shouldValidate: true, shouldDirty: true };
    setValue("categoryId", nextCategoryId, opts);
    setValue("subcategoryId", nextSubcategoryId ?? "none", opts);
  };

  const handleUndoCategoryChange = () => {
    if (!categoryUndoSnapshot) return;
    const opts = { shouldValidate: true, shouldDirty: true };
    setValue("categoryId", categoryUndoSnapshot.categoryId, opts);
    setValue("subcategoryId", categoryUndoSnapshot.subcategoryId, opts);
    setCategoryUndoSnapshot(null);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <Heading variant="page">
            {mode === "create"
              ? tServices("createServiceTitle")
              : tServices("editServiceTitle")}
          </Heading>
          <Text variant="muted">
            {mode === "create"
              ? tServices("createServiceSubtitle")
              : tServices("editServiceSubtitle")}
          </Text>
        </div>

        <Button asChild variant="outline" size="sm">
          <Link href={ROUTES.provider.services}>
            <ArrowLeft
              className="size-4 rtl:rotate-180"
              aria-hidden="true"
            />
            <span>{tServices("backToProviderServices")}</span>
          </Link>
        </Button>
      </div>

      {serverError && (
        <Alert variant="destructive">
          <AlertTitle>{tCommon("status")}</AlertTitle>
          <AlertDescription>{serverError}</AlertDescription>
        </Alert>
      )}

      {mode === "edit" && !workspace.readiness.canPublishService && (
        <ProviderReadinessChecklist
          readiness={workspace.readiness}
          locale={locale}
          variant="compact"
          context="publish_service"
        />
      )}

      {isSuccess && (
        <Alert variant="success">
          <CheckCircle2 className="size-4" aria-hidden="true" />
          <AlertTitle>
            {mode === "create"
              ? tServices("feedback.serviceCreatedTitle")
              : tServices("feedback.serviceUpdatedTitle")}
          </AlertTitle>
          <AlertDescription>
            {mode === "create"
              ? tServices("feedback.serviceCreatedDesc")
              : tServices("feedback.serviceUpdatedDesc")}
          </AlertDescription>
        </Alert>
      )}

      {/* AI Provider Service Creation Assistant (non-blocking, review-before-apply) */}
      <ServiceDraftAssistantPanel
        locale={locale}
        currentCategoryId={selectedCategoryId}
        providerCity={workspace.providerCity}
        providerArea={workspace.providerArea}
        providerDeliveryPreference={workspace.providerDeliveryPreference}
        onApplyDraft={handleApplyAiDraft}
        onUndoDraft={handleUndoAiDraft}
        canUndo={Boolean(draftUndoSnapshot)}
      />

      <form
        ref={formRef}
        onSubmit={handleSubmit(onSubmit, handleInvalidSubmit)}
        noValidate
        className="space-y-6"
      >
        <RequiredFieldsLegend />

        {/* Section 1: Service Title & Description */}
        <FadeIn>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {tServices("form.basicSectionTitle")}
              </CardTitle>
              <CardDescription>
                {tServices("form.basicSectionDesc")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="titleAr" required>
                    {tServices("form.titleArLabel")}
                  </Label>
                  <Input
                    id="titleAr"
                    dir="rtl"
                    placeholder={tServices("form.titleArPlaceholder")}
                    aria-required="true"
                    aria-invalid={Boolean(errors.titleAr)}
                    aria-describedby={
                      errors.titleAr ? "titleAr-error" : undefined
                    }
                    {...register("titleAr")}
                  />
                  <FormFieldError
                    id="titleAr-error"
                    message={errors.titleAr?.message}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="titleEn">
                    {tServices("form.titleEnLabel")}
                  </Label>
                  <Input
                    id="titleEn"
                    dir="ltr"
                    placeholder={tServices("form.titleEnPlaceholder")}
                    aria-invalid={Boolean(errors.titleEn)}
                    aria-describedby={
                      errors.titleEn ? "titleEn-error" : undefined
                    }
                    {...register("titleEn")}
                  />
                  <FormFieldError
                    id="titleEn-error"
                    message={errors.titleEn?.message}
                  />
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="descriptionAr" required>
                    {tServices("form.descriptionArLabel")}
                  </Label>
                  <Textarea
                    id="descriptionAr"
                    dir="rtl"
                    rows={5}
                    placeholder={tServices("form.descriptionArPlaceholder")}
                    aria-required="true"
                    aria-invalid={Boolean(errors.descriptionAr)}
                    aria-describedby={
                      errors.descriptionAr ? "descriptionAr-error" : undefined
                    }
                    {...register("descriptionAr")}
                  />
                  <DescriptionRefineToolbar
                    targetLanguage="ar"
                    locale={locale}
                    currentTitle={watchedTitleAr ?? ""}
                    currentDescription={watchedDescriptionAr ?? ""}
                    categoryName={
                      activeCategoryObj
                        ? locale === "ar"
                          ? activeCategoryObj.nameAr
                          : activeCategoryObj.nameEn
                        : undefined
                    }
                    onApplyDescription={(next) =>
                      setValue("descriptionAr", next, {
                        shouldValidate: true,
                        shouldDirty: true,
                      })
                    }
                    onApplySuggestedTitle={(nextTitle) =>
                      setValue("titleAr", nextTitle, {
                        shouldValidate: true,
                        shouldDirty: true,
                      })
                    }
                  />
                  <FormFieldError
                    id="descriptionAr-error"
                    message={errors.descriptionAr?.message}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="descriptionEn">
                    {tServices("form.descriptionEnLabel")}
                  </Label>
                  <Textarea
                    id="descriptionEn"
                    dir="ltr"
                    rows={5}
                    placeholder={tServices("form.descriptionEnPlaceholder")}
                    aria-invalid={Boolean(errors.descriptionEn)}
                    aria-describedby={
                      errors.descriptionEn ? "descriptionEn-error" : undefined
                    }
                    {...register("descriptionEn")}
                  />
                  <DescriptionRefineToolbar
                    targetLanguage="en"
                    locale={locale}
                    currentTitle={watchedTitleEn ?? ""}
                    currentDescription={watchedDescriptionEn ?? ""}
                    categoryName={
                      activeCategoryObj
                        ? locale === "ar"
                          ? activeCategoryObj.nameAr
                          : activeCategoryObj.nameEn
                        : undefined
                    }
                    onApplyDescription={(next) =>
                      setValue("descriptionEn", next, {
                        shouldValidate: true,
                        shouldDirty: true,
                      })
                    }
                    onApplySuggestedTitle={(nextTitle) =>
                      setValue("titleEn", nextTitle, {
                        shouldValidate: true,
                        shouldDirty: true,
                      })
                    }
                  />
                  <FormFieldError
                    id="descriptionEn-error"
                    message={errors.descriptionEn?.message}
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        </FadeIn>

        {/* Section 2: Category & Optional Subcategory */}
        <FadeIn delay={0.04}>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {tServices("form.taxonomySectionTitle")}
              </CardTitle>
              <CardDescription>
                {tServices("form.taxonomySectionDesc")}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="categoryId" required>
                  {tServices("form.categoryLabel")}
                </Label>
                <Select
                  value={selectedCategoryId}
                  onValueChange={(val) => {
                    setValue("categoryId", val, {
                      shouldValidate: true,
                      shouldDirty: true,
                    });
                    setValue("subcategoryId", "none", {
                      shouldValidate: true,
                      shouldDirty: true,
                    });
                  }}
                >
                  <SelectTrigger
                    id="categoryId"
                    aria-required="true"
                    aria-invalid={Boolean(errors.categoryId)}
                    aria-describedby={
                      errors.categoryId ? "categoryId-error" : undefined
                    }
                  >
                    <SelectValue
                      placeholder={tServices("form.categoryPlaceholder")}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    {categories.map((cat) => (
                      <SelectItem key={cat.id} value={cat.id}>
                        {locale === "ar" ? cat.nameAr : cat.nameEn}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormFieldError
                  id="categoryId-error"
                  message={errors.categoryId?.message}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="subcategoryId">
                  {tServices("form.subcategoryLabel")}
                </Label>
                <Select
                  value={selectedSubcategoryId || "none"}
                  onValueChange={(val) =>
                    setValue("subcategoryId", val, {
                      shouldValidate: true,
                      shouldDirty: true,
                    })
                  }
                >
                  <SelectTrigger
                    id="subcategoryId"
                    aria-invalid={Boolean(errors.subcategoryId)}
                    aria-describedby={
                      errors.subcategoryId ? "subcategoryId-error" : undefined
                    }
                  >
                    <SelectValue
                      placeholder={tServices("form.subcategoryPlaceholder")}
                    />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">
                      {tServices("form.subcategoryNoneOption")}
                    </SelectItem>
                    {availableSubcategories.map((sub) => (
                      <SelectItem key={sub.id} value={sub.id}>
                        {locale === "ar" ? sub.nameAr : sub.nameEn}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormFieldError
                  id="subcategoryId-error"
                  message={errors.subcategoryId?.message}
                />
              </div>

              <CategoryMismatchAlert
                titleAr={watchedTitleAr ?? ""}
                titleEn={watchedTitleEn ?? ""}
                descriptionAr={watchedDescriptionAr ?? ""}
                descriptionEn={watchedDescriptionEn ?? ""}
                selectedCategoryId={selectedCategoryId}
                selectedSubcategoryId={selectedSubcategoryId}
                locale={locale}
                onApplySuggestedCategory={handleApplySuggestedCategory}
                onUndoCategoryChange={handleUndoCategoryChange}
                canUndoCategory={Boolean(categoryUndoSnapshot)}
              />
            </CardContent>
          </Card>
        </FadeIn>

        {/* Section 3: Price, Currency & Optional Pricing Unit */}
        <FadeIn delay={0.08}>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {tServices("form.pricingSectionTitle")}
              </CardTitle>
              <CardDescription>
                {tServices("form.pricingSectionDesc")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-2.5">
                <Label required>{tServices("pricingModels.label")}</Label>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {SERVICE_PRICING_MODELS.map((model: ServicePricingModel) => {
                    const isSelected = selectedPricingModel === model;
                    return (
                      <button
                        key={model}
                        type="button"
                        onClick={() => {
                          setValue("pricingModel", model, {
                            shouldValidate: true,
                            shouldDirty: true,
                          });
                          if (model === "custom_quote") {
                            clearErrors("priceAmount");
                          }
                        }}
                        className={cn(
                          "flex flex-col items-start gap-1 rounded-lg border p-3.5 text-start transition-colors",
                          isSelected
                            ? "border-primary bg-primary/8 ring-1 ring-primary"
                            : "border-border bg-surface/50 hover:bg-surface",
                        )}
                      >
                        <span className="text-sm font-semibold text-foreground">
                          {tServices(`pricingModels.${model}`)}
                        </span>
                        <span className="text-xs text-muted-foreground leading-relaxed">
                          {tServices(`pricingModels.${model}Desc`)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-3">
                <div className="space-y-2">
                  <Label htmlFor="priceAmount" required={!isCustomQuote}>
                    {isCustomQuote
                      ? tServices("pricingModels.optionalPriceLabel")
                      : tServices("form.priceAmountLabel")}
                  </Label>
                  <Input
                    id="priceAmount"
                    type="number"
                    min={0}
                    step="any"
                    dir="ltr"
                    placeholder={
                      isCustomQuote
                        ? ""
                        : tServices("form.priceAmountPlaceholder")
                    }
                    aria-required={!isCustomQuote || undefined}
                    aria-invalid={Boolean(errors.priceAmount)}
                    aria-describedby={
                      errors.priceAmount
                        ? "priceAmount-error"
                        : isCustomQuote
                          ? "priceAmount-hint"
                          : undefined
                    }
                    {...register("priceAmount")}
                  />
                  {isCustomQuote && !errors.priceAmount && (
                    <p
                      id="priceAmount-hint"
                      className="text-xs text-muted-foreground"
                    >
                      {tServices("pricingModels.customQuotePriceHint")}
                    </p>
                  )}
                  <FormFieldError
                    id="priceAmount-error"
                    message={errors.priceAmount?.message}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="currencyCode" required>
                    {tServices("form.currencyLabel")}
                  </Label>
                  <Select
                    value={selectedCurrency}
                    onValueChange={(val) =>
                      setValue("currencyCode", val, {
                        shouldValidate: true,
                        shouldDirty: true,
                      })
                    }
                  >
                    <SelectTrigger
                      id="currencyCode"
                      aria-required="true"
                      aria-invalid={Boolean(errors.currencyCode)}
                      aria-describedby={
                        errors.currencyCode ? "currencyCode-error" : undefined
                      }
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {SUPPORTED_SERVICE_CURRENCIES.map((curr) => (
                        <SelectItem key={curr} value={curr}>
                          {curr}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FormFieldError
                    id="currencyCode-error"
                    message={errors.currencyCode?.message}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="pricingUnit">
                    {tServices("form.pricingUnitLabel")}
                  </Label>
                  <Input
                    id="pricingUnit"
                    placeholder={tServices("form.pricingUnitPlaceholder")}
                    aria-invalid={Boolean(errors.pricingUnit)}
                    aria-describedby={
                      errors.pricingUnit ? "pricingUnit-error" : undefined
                    }
                    {...register("pricingUnit")}
                  />
                  <FormFieldError
                    id="pricingUnit-error"
                    message={errors.pricingUnit?.message}
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {SUGGESTED_PRICING_UNIT_KEYS.map((unitKey) => {
                  const label = tServices(`pricingUnits.${unitKey}`);
                  return (
                    <button
                      key={unitKey}
                      type="button"
                      onClick={() =>
                        setValue("pricingUnit", label, {
                          shouldValidate: true,
                          shouldDirty: true,
                        })
                      }
                      className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs text-muted-foreground hover:border-primary/40 hover:text-foreground transition-colors"
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        </FadeIn>

        {/* Section 4: Delivery Type & Location */}
        <FadeIn delay={0.12}>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {tServices("form.deliveryLocationSectionTitle")}
              </CardTitle>
              <CardDescription>
                {tServices("form.deliveryLocationSectionDesc")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="space-y-2.5">
                <Label>{tServices("deliveryTypes.label")}</Label>
                <div className="grid gap-3 sm:grid-cols-3">
                  {SERVICE_DELIVERY_TYPES.map(
                    (type: ProviderDeliveryPreference) => {
                      const isSelected = selectedDeliveryType === type;
                      return (
                        <button
                          key={type}
                          type="button"
                          onClick={() =>
                            setValue("deliveryType", type, {
                              shouldValidate: true,
                              shouldDirty: true,
                            })
                          }
                          className={cn(
                            "flex flex-col items-start gap-1 rounded-lg border p-3.5 text-start transition-colors",
                            isSelected
                              ? "border-primary bg-primary/8 ring-1 ring-primary"
                              : "border-border bg-surface/50 hover:bg-surface",
                          )}
                        >
                          <span className="text-sm font-semibold text-foreground">
                            {tServices(`deliveryTypes.${type}`)}
                          </span>
                          <span className="text-xs text-muted-foreground leading-relaxed">
                            {tServices(`deliveryTypes.${type}Desc`)}
                          </span>
                        </button>
                      );
                    },
                  )}
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="city">{tServices("form.cityLabel")}</Label>
                  <Input
                    id="city"
                    placeholder={tServices("form.cityPlaceholder")}
                    aria-invalid={Boolean(errors.city)}
                    aria-describedby={errors.city ? "city-error" : undefined}
                    {...register("city")}
                  />
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {citiesCatalog.map((cityItem) => {
                      const cityName =
                        locale === "ar" ? cityItem.nameAr : cityItem.nameEn;
                      return (
                        <button
                          key={cityItem.slug}
                          type="button"
                          onClick={() =>
                            setValue("city", cityName, {
                              shouldValidate: true,
                              shouldDirty: true,
                            })
                          }
                          className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs text-muted-foreground hover:border-primary/40 hover:text-foreground transition-colors"
                        >
                          {cityName}
                        </button>
                      );
                    })}
                  </div>
                  <FormFieldError
                    id="city-error"
                    message={errors.city?.message}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="area">{tServices("form.areaLabel")}</Label>
                  <Input
                    id="area"
                    placeholder={tServices("form.areaPlaceholder")}
                    aria-invalid={Boolean(errors.area)}
                    aria-describedby={errors.area ? "area-error" : undefined}
                    {...register("area")}
                  />
                  {matchedCityCatalog && (
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {matchedCityCatalog.areas.map((dist) => {
                        const distName =
                          locale === "ar" ? dist.nameAr : dist.nameEn;
                        return (
                          <button
                            key={dist.slug}
                            type="button"
                            onClick={() =>
                              setValue("area", distName, {
                                shouldValidate: true,
                                shouldDirty: true,
                              })
                            }
                            className="rounded-full border border-border bg-surface px-2.5 py-0.5 text-xs text-muted-foreground hover:border-primary/40 hover:text-foreground transition-colors"
                          >
                            {distName}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <FormFieldError
                    id="area-error"
                    message={errors.area?.message}
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        </FadeIn>

        {/* Section 5: Cover Image Upload & Preview */}
        <FadeIn delay={0.16}>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {tServices("form.coverImageSectionTitle")}
              </CardTitle>
              <CardDescription>
                {tServices("form.coverImageSectionDesc")}
              </CardDescription>
            </CardHeader>
            <CardContent className="min-w-0 space-y-4">
              <FileAttachmentField
                id="service-cover-image"
                inputRef={fileInputRef}
                accept={ALLOWED_SERVICE_IMAGE_MIME_TYPES.join(",")}
                selectedFile={selectedFile}
                previewUrl={previewUrl}
                previewAlt="Service cover preview"
                existingFileLabel={
                  initialService?.titleAr ||
                  tServices("form.coverImageSectionTitle")
                }
                status={
                  isSubmitting && selectedFile ? "uploading" : imageUploadStatus
                }
                statusMessage={imageError}
                hintText={tServices("form.coverImageHint")}
                disabled={isSubmitting}
                chooseFileLabel={tServices("form.selectCoverImage")}
                replaceLabel={tServices("form.replaceCoverImage")}
                removeLabel={tServices("form.removeCoverImage")}
                onFileSelect={handleFileSelect}
                onRemove={handleRemoveImage}
              />
            </CardContent>
          </Card>
        </FadeIn>

        {/* Section 6: Publication Status */}
        <FadeIn delay={0.2}>
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {tServices("form.publicationSectionTitle")}
              </CardTitle>
              <CardDescription>
                {tServices("form.publicationSectionDesc")}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid gap-3 sm:grid-cols-3">
                {SERVICE_STATUSES.map((st: ServicePublicationStatus) => {
                  const isSelected = selectedStatus === st;
                  const isPublishLocked =
                    st === "published" &&
                    !workspace.readiness.canPublishService &&
                    initialService?.status !== "published";
                  return (
                    <button
                      key={st}
                      type="button"
                      disabled={isPublishLocked}
                      onClick={() =>
                        setValue("status", st, {
                          shouldValidate: true,
                          shouldDirty: true,
                        })
                      }
                      className={cn(
                        "flex flex-col items-start gap-1.5 rounded-lg border p-3.5 text-start transition-colors",
                        isPublishLocked
                          ? "cursor-not-allowed border-border/60 bg-muted/50 opacity-60"
                          : isSelected
                            ? "border-primary bg-primary/8 ring-1 ring-primary"
                            : "border-border bg-surface/50 hover:bg-surface",
                      )}
                    >
                      <div className="flex items-center gap-2">
                        <Badge
                          variant={
                            st === "published"
                              ? "success"
                              : st === "draft"
                                ? "secondary"
                                : "outline"
                          }
                          className="text-xs"
                        >
                          {tServices(`status.${st}`)}
                        </Badge>
                      </div>
                      <span className="text-xs text-muted-foreground leading-relaxed">
                        {tServices(`status.${st}Desc`)}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-3 pt-2">
                <Button asChild variant="outline">
                  <Link href={ROUTES.provider.services}>
                    {tCommon("cancel")}
                  </Link>
                </Button>

                <Button
                  type="submit"
                  isLoading={isSubmitting || isSuccess}
                  disabled={isSubmitting || isSuccess}
                >
                  {isSuccess
                    ? tCommon("loadingExperience.redirecting")
                    : isSubmitting
                      ? mode === "create"
                        ? tServices("form.creatingServiceSubmitButton")
                        : tServices("form.savingServiceButton")
                      : mode === "create"
                        ? tServices("form.createServiceSubmitButton")
                        : tServices("form.saveServiceButton")}
                </Button>
              </div>
            </CardContent>
          </Card>
        </FadeIn>
      </form>
    </div>
  );
}
