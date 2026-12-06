"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  FileText,
  ImageIcon,
  Pencil,
  Rocket,
  Sparkles,
  Wallet,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { type FieldErrors, useForm } from "react-hook-form";

import {
  FileAttachmentField,
  type FileUploadStatus,
} from "@/components/shared/file-attachment-field";
import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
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
import {
  AiWritingTriggerButton,
  DescriptionRefineToolbar,
  useContextualAiField,
} from "@/features/ai/provider/components/description-refine-toolbar";
import { ServiceDraftAssistantPanel } from "@/features/ai/provider/components/service-draft-assistant-panel";
import type { ServiceDraftSuggestion } from "@/features/ai/provider/schemas";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import { ProviderReadinessChecklist } from "@/features/providers/components/provider-readiness-checklist";
import type { CityCatalogItem } from "@/features/users/types";
import { ROUTES } from "@/lib/constants";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import { focusFirstInvalidField } from "@/lib/form-validation";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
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
  MAX_SERVICE_DESC_LENGTH,
  SERVICE_DELIVERY_TYPES,
  SERVICE_FORM_STEPS,
  SERVICE_PRICING_MODELS,
  SERVICE_STATUSES,
  SUGGESTED_PRICING_UNIT_KEYS,
  SUPPORTED_SERVICE_CURRENCIES,
  type ServiceFormStepId,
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
import { formatServicePrice } from "../utils";

export { SERVICE_FORM_STEPS, type ServiceFormStepId };

const CONTENT_STEP_FIELDS: Array<keyof ServiceFormValues> = [
  "titleAr",
  "titleEn",
  "descriptionAr",
  "descriptionEn",
  "categoryId",
  "subcategoryId",
];

const PRICING_STEP_FIELDS: Array<keyof ServiceFormValues> = [
  "pricingModel",
  "priceAmount",
  "currencyCode",
  "pricingUnit",
  "deliveryType",
  "city",
  "area",
];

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
  const isRtl = locale === "ar";
  const NextIcon = isRtl ? ArrowLeft : ArrowRight;
  const PrevIcon = isRtl ? ArrowRight : ArrowLeft;

  const formRef = React.useRef<HTMLFormElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const [activeStep, setActiveStep] =
    React.useState<ServiceFormStepId>("content");
  const [showAiDraftPanel, setShowAiDraftPanel] = React.useState(false);
  const [showAiRefineTools, setShowAiRefineTools] = React.useState(false);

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
    trigger,
    watch,
    getValues,
    setValue,
    clearErrors,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ServiceFormValues>({
    resolver: zodResolver(schema),
    shouldUnregister: false,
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
      status:
        initialService?.status ??
        (workspace.readiness.canPublishService ? "published" : "draft"),
    },
  });

  const selectedCategoryId = watch("categoryId");
  const selectedSubcategoryId = watch("subcategoryId");
  const selectedPricingModel = watch("pricingModel");
  const selectedDeliveryType = watch("deliveryType");
  const selectedStatus = watch("status");
  const selectedCurrency = watch("currencyCode");
  const watchedPriceAmount = watch("priceAmount");
  const watchedPricingUnit = watch("pricingUnit");
  const watchedCity = watch("city");
  const watchedArea = watch("area");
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

  const activeSubcategoryObj = React.useMemo(
    () =>
      availableSubcategories.find((s) => s.id === selectedSubcategoryId) ??
      null,
    [availableSubcategories, selectedSubcategoryId],
  );

  const applyDescriptionAr = React.useCallback(
    (next: string) =>
      setValue("descriptionAr", next, {
        shouldValidate: true,
        shouldDirty: true,
      }),
    [setValue],
  );
  const applyDescriptionEn = React.useCallback(
    (next: string) =>
      setValue("descriptionEn", next, {
        shouldValidate: true,
        shouldDirty: true,
      }),
    [setValue],
  );

  const descArAi = useContextualAiField({
    currentValue: watchedDescriptionAr ?? "",
    onApplyValue: applyDescriptionAr,
    maxChars: MAX_SERVICE_DESC_LENGTH,
  });
  const descEnAi = useContextualAiField({
    currentValue: watchedDescriptionEn ?? "",
    onApplyValue: applyDescriptionEn,
    maxChars: MAX_SERVICE_DESC_LENGTH,
  });

  const activeCategoryName = activeCategoryObj
    ? locale === "ar"
      ? activeCategoryObj.nameAr
      : activeCategoryObj.nameEn
    : undefined;
  const activeSubcategoryName = activeSubcategoryObj
    ? locale === "ar"
      ? activeSubcategoryObj.nameAr
      : activeSubcategoryObj.nameEn
    : undefined;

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

  if (
    !workspace.hasProviderProfile ||
    (mode === "create" && !workspace.readiness.canCreateService)
  ) {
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

  const resolveStepForField = (field: keyof ServiceFormValues): ServiceFormStepId => {
    if (CONTENT_STEP_FIELDS.includes(field)) return "content";
    if (PRICING_STEP_FIELDS.includes(field)) return "pricing";
    return "review";
  };

  const handleInvalidSubmit = (fieldErrors: FieldErrors<ServiceFormValues>) => {
    const firstKey = Object.keys(fieldErrors)[0] as
      | keyof ServiceFormValues
      | undefined;
    if (firstKey) {
      setActiveStep(resolveStepForField(firstKey));
    }
    window.requestAnimationFrame(() => {
      focusFirstInvalidField(formRef.current, [
        ...CONTENT_STEP_FIELDS,
        ...PRICING_STEP_FIELDS,
      ]);
    });
  };

  const handleAdvanceStep = async (target: ServiceFormStepId) => {
    setServerError(null);
    const currentIdx = SERVICE_FORM_STEPS.indexOf(activeStep);
    const targetIdx = SERVICE_FORM_STEPS.indexOf(target);

    if (targetIdx > currentIdx) {
      if (activeStep === "content") {
        const valid = await trigger(CONTENT_STEP_FIELDS);
        if (!valid) {
          focusFirstInvalidField(formRef.current, CONTENT_STEP_FIELDS);
          return;
        }
      } else if (activeStep === "pricing") {
        const valid = await trigger(PRICING_STEP_FIELDS);
        if (!valid) {
          focusFirstInvalidField(formRef.current, PRICING_STEP_FIELDS);
          return;
        }
      }
    }

    setActiveStep(target);
  };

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
        let switched = false;
        for (const [field, messages] of Object.entries(
          result.error.fieldErrors,
        )) {
          if (messages?.[0]) {
            const typedField = field as keyof ServiceFormValues;
            setError(typedField, {
              type: "server",
              message: messages[0],
            });
            if (!switched) {
              setActiveStep(resolveStepForField(typedField));
              switched = true;
            }
          }
        }
        window.requestAnimationFrame(() => {
          focusFirstInvalidField(formRef.current, [
            ...CONTENT_STEP_FIELDS,
            ...PRICING_STEP_FIELDS,
          ]);
        });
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

  const stepMeta: Array<{
    id: ServiceFormStepId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: "content",
      label: tServices("wizardSteps.content"),
      icon: FileText,
    },
    {
      id: "pricing",
      label: tServices("wizardSteps.pricing"),
      icon: Wallet,
    },
    {
      id: "cover",
      label: tServices("wizardSteps.cover"),
      icon: ImageIcon,
    },
    {
      id: "review",
      label: tServices("wizardSteps.review"),
      icon: Rocket,
    },
  ];

  const activeStepIndex = SERVICE_FORM_STEPS.indexOf(activeStep);
  const parsedPreviewPrice =
    watchedPriceAmount === "" ||
    watchedPriceAmount === null ||
    watchedPriceAmount === undefined
      ? null
      : Number(watchedPriceAmount);

  return (
    <div className="space-y-6">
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
            <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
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

      {/* 4-Step Service Wizard Stepper */}
      <nav
        aria-label={tServices("wizardSteps.ariaLabel")}
        data-service-form-stepper="true"
        className="rounded-xl border border-border/90 bg-emerald-card-gradient p-3 sm:p-4 shadow-xs"
      >
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {stepMeta.map((step, idx) => {
            const Icon = step.icon;
            const isCurrent = activeStep === step.id;
            const isCompleted = idx < activeStepIndex;
            return (
              <li key={step.id}>
                <button
                  type="button"
                  data-service-step-tab={step.id}
                  aria-current={isCurrent ? "step" : undefined}
                  onClick={() => void handleAdvanceStep(step.id)}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg border p-2.5 text-start transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    isCurrent
                      ? "border-primary bg-primary/10 text-foreground shadow-2xs"
                      : isCompleted
                        ? "border-success/35 bg-success-subtle/40 text-foreground hover:border-success/60"
                        : "border-border/80 bg-surface/60 text-muted-foreground hover:text-foreground",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold font-mono",
                      isCompleted
                        ? "bg-success text-success-foreground"
                        : isCurrent
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {isCompleted ? (
                      <Check className="size-3.5" aria-hidden="true" />
                    ) : (
                      idx + 1
                    )}
                  </span>
                  <span className="flex min-w-0 items-center gap-1.5 truncate text-xs font-semibold">
                    <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate">{step.label}</span>
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </nav>

      <form
        ref={formRef}
        onSubmit={handleSubmit(onSubmit, handleInvalidSubmit)}
        noValidate
        className="space-y-6"
      >
        {/* ================================================================= */}
        {/* STEP 1 (`content`): Content & Category + Grouped AI Writing Tools */}
        {/* ================================================================= */}
        {activeStep === "content" && (
          <div data-service-step-panel="content" className="space-y-6">
            {/* Grouped Expandable AI Draft Assistant */}
            <Card className="border-border/85 bg-surface/45">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex items-center gap-2.5">
                  <div className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <Sparkles className="size-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-0.5">
                    <span className="block text-xs font-semibold text-foreground">
                      {tServices("aiTools.draftToggleTitle")}
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      {tServices("aiTools.draftToggleDesc")}
                    </span>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-service-ai-draft-toggle="true"
                  aria-expanded={showAiDraftPanel}
                  onClick={() => setShowAiDraftPanel((v) => !v)}
                  className="gap-1.5 text-xs"
                >
                  <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                  <span>
                    {showAiDraftPanel
                      ? tServices("aiTools.hideButton")
                      : tServices("aiTools.showDraftButton")}
                  </span>
                  <ChevronDown
                    className={cn(
                      "size-3.5 transition-transform",
                      showAiDraftPanel && "rotate-180",
                    )}
                    aria-hidden="true"
                  />
                </Button>
              </div>

              {showAiDraftPanel && (
                <div className="border-t border-border/75 p-4">
                  <ServiceDraftAssistantPanel
                    locale={locale}
                    currentCategoryId={selectedCategoryId}
                    providerCity={workspace.providerCity}
                    providerArea={workspace.providerArea}
                    providerDeliveryPreference={
                      workspace.providerDeliveryPreference
                    }
                    onApplyDraft={handleApplyAiDraft}
                    onUndoDraft={handleUndoAiDraft}
                    canUndo={Boolean(draftUndoSnapshot)}
                  />
                </div>
              )}
            </Card>

            <RequiredFieldsLegend />

            {/* Title & Description */}
            <Card>
              <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <CardTitle className="text-lg">
                    {tServices("form.basicSectionTitle")}
                  </CardTitle>
                  <CardDescription>
                    {tServices("form.basicSectionDesc")}
                  </CardDescription>
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  data-service-ai-refine-toggle="true"
                  aria-expanded={showAiRefineTools || descArAi.isOpen || descEnAi.isOpen}
                  onClick={() => {
                    const nextOpen = !(showAiRefineTools || descArAi.isOpen || descEnAi.isOpen);
                    setShowAiRefineTools(nextOpen);
                    descArAi.setIsOpen(nextOpen);
                    descEnAi.setIsOpen(nextOpen);
                  }}
                  className="gap-1.5 self-start text-xs text-primary hover:text-primary sm:self-auto"
                >
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  <span>
                    {showAiRefineTools
                      ? tServices("aiTools.hideButton")
                      : tServices("aiTools.refineToggleButton")}
                  </span>
                  <ChevronDown
                    className={cn(
                      "size-3.5 transition-transform",
                      showAiRefineTools && "rotate-180",
                    )}
                    aria-hidden="true"
                  />
                </Button>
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
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor="descriptionAr" required>
                        {tServices("form.descriptionArLabel")}
                      </Label>
                      <AiWritingTriggerButton
                        fieldId="service-description-ar"
                        isOpen={showAiRefineTools || descArAi.isOpen}
                        onToggle={() => {
                          if (showAiRefineTools) setShowAiRefineTools(false);
                          descArAi.toggleOpen();
                        }}
                        canUndo={descArAi.canUndo}
                        onUndo={descArAi.undoLastApply}
                        disabled={isSubmitting}
                      />
                    </div>
                    <Textarea
                      id="descriptionAr"
                      dir="rtl"
                      rows={5}
                      maxLength={MAX_SERVICE_DESC_LENGTH}
                      placeholder={tServices("form.descriptionArPlaceholder")}
                      aria-required="true"
                      aria-invalid={Boolean(errors.descriptionAr)}
                      aria-describedby={
                        errors.descriptionAr ? "descriptionAr-error" : undefined
                      }
                      {...register("descriptionAr")}
                    />
                    {(showAiRefineTools || descArAi.isOpen) && (
                      <DescriptionRefineToolbar
                        fieldType="service_description"
                        targetLanguage="ar"
                        locale={locale}
                        currentTitle={watchedTitleAr || watchedTitleEn || ""}
                        currentDescription={watchedDescriptionAr ?? ""}
                        counterpartText={watchedDescriptionEn ?? ""}
                        categoryName={activeCategoryName}
                        subcategoryName={activeSubcategoryName}
                        deliveryType={selectedDeliveryType}
                        city={watchedCity || undefined}
                        maxChars={MAX_SERVICE_DESC_LENGTH}
                        disabled={isSubmitting}
                        canExternalUndo={descArAi.canUndo}
                        onExternalUndo={descArAi.undoLastApply}
                        onApplyDescription={descArAi.applyGeneratedText}
                        onApplySuggestedTitle={(nextTitle) =>
                          setValue("titleAr", nextTitle, {
                            shouldValidate: true,
                            shouldDirty: true,
                          })
                        }
                        onClose={() => {
                          setShowAiRefineTools(false);
                          descArAi.setIsOpen(false);
                        }}
                      />
                    )}
                    <FormFieldError
                      id="descriptionAr-error"
                      message={errors.descriptionAr?.message}
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor="descriptionEn">
                        {tServices("form.descriptionEnLabel")}
                      </Label>
                      <AiWritingTriggerButton
                        fieldId="service-description-en"
                        isOpen={showAiRefineTools || descEnAi.isOpen}
                        onToggle={() => {
                          if (showAiRefineTools) setShowAiRefineTools(false);
                          descEnAi.toggleOpen();
                        }}
                        canUndo={descEnAi.canUndo}
                        onUndo={descEnAi.undoLastApply}
                        disabled={isSubmitting}
                      />
                    </div>
                    <Textarea
                      id="descriptionEn"
                      dir="ltr"
                      rows={5}
                      maxLength={MAX_SERVICE_DESC_LENGTH}
                      placeholder={tServices("form.descriptionEnPlaceholder")}
                      aria-invalid={Boolean(errors.descriptionEn)}
                      aria-describedby={
                        errors.descriptionEn ? "descriptionEn-error" : undefined
                      }
                      {...register("descriptionEn")}
                    />
                    {(showAiRefineTools || descEnAi.isOpen) && (
                      <DescriptionRefineToolbar
                        fieldType="service_description"
                        targetLanguage="en"
                        locale={locale}
                        currentTitle={watchedTitleEn || watchedTitleAr || ""}
                        currentDescription={watchedDescriptionEn ?? ""}
                        counterpartText={watchedDescriptionAr ?? ""}
                        categoryName={activeCategoryName}
                        subcategoryName={activeSubcategoryName}
                        deliveryType={selectedDeliveryType}
                        city={watchedCity || undefined}
                        maxChars={MAX_SERVICE_DESC_LENGTH}
                        disabled={isSubmitting}
                        canExternalUndo={descEnAi.canUndo}
                        onExternalUndo={descEnAi.undoLastApply}
                        onApplyDescription={descEnAi.applyGeneratedText}
                        onApplySuggestedTitle={(nextTitle) =>
                          setValue("titleEn", nextTitle, {
                            shouldValidate: true,
                            shouldDirty: true,
                          })
                        }
                        onClose={() => {
                          setShowAiRefineTools(false);
                          descEnAi.setIsOpen(false);
                        }}
                      />
                    )}
                    <FormFieldError
                      id="descriptionEn-error"
                      message={errors.descriptionEn?.message}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Category & Subcategory */}
            <Card>
              <CardHeader>
                <CardTitle className="text-lg">
                  {tServices("form.taxonomySectionTitle")}
                </CardTitle>
                <CardDescription>
                  {tServices("form.taxonomySectionDesc")}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid gap-5 sm:grid-cols-2">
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
                          errors.subcategoryId
                            ? "subcategoryId-error"
                            : undefined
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
                </div>

                <div className="flex items-center justify-end border-t border-border pt-4">
                  <Button
                    type="button"
                    onClick={() => void handleAdvanceStep("pricing")}
                    data-service-step-next="content"
                    className="gap-2"
                  >
                    <span>{tServices("wizardSteps.nextStep")}</span>
                    <NextIcon className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ================================================================= */}
        {/* STEP 2 (`pricing`): Pricing & Delivery                            */}
        {/* ================================================================= */}
        {activeStep === "pricing" && (
          <div data-service-step-panel="pricing" className="space-y-6">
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

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setActiveStep("content")}
                    className="gap-1.5"
                  >
                    <PrevIcon className="size-4" aria-hidden="true" />
                    <span>{tServices("wizardSteps.previousStep")}</span>
                  </Button>

                  <Button
                    type="button"
                    onClick={() => void handleAdvanceStep("cover")}
                    data-service-step-next="pricing"
                    className="gap-2"
                  >
                    <span>{tServices("wizardSteps.nextStep")}</span>
                    <NextIcon className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          </div>
        )}

        {/* ================================================================= */}
        {/* STEP 3 (`cover`): Cover & Details                                 */}
        {/* ================================================================= */}
        {activeStep === "cover" && (
          <Card data-service-step-panel="cover">
            <CardHeader>
              <CardTitle className="text-lg">
                {tServices("form.coverImageSectionTitle")}
              </CardTitle>
              <CardDescription>
                {tServices("form.coverImageSectionDesc")}
              </CardDescription>
            </CardHeader>
            <CardContent className="min-w-0 space-y-6">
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

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setActiveStep("pricing")}
                  className="gap-1.5"
                >
                  <PrevIcon className="size-4" aria-hidden="true" />
                  <span>{tServices("wizardSteps.previousStep")}</span>
                </Button>

                <Button
                  type="button"
                  onClick={() => void handleAdvanceStep("review")}
                  data-service-step-next="cover"
                  className="gap-2"
                >
                  <span>{tServices("wizardSteps.nextStep")}</span>
                  <NextIcon className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </CardContent>
          </Card>
        )}

        {/* ================================================================= */}
        {/* STEP 4 (`review`): Review & Publication                           */}
        {/* ================================================================= */}
        {activeStep === "review" && (
          <div data-service-step-panel="review" className="space-y-6">
            {/* Structured Service Review Summary */}
            <Card className="border-border/90 bg-surface/35">
              <CardHeader>
                <CardTitle className="text-lg">
                  {tServices("wizardSteps.reviewSummaryTitle")}
                </CardTitle>
                <CardDescription>
                  {tServices("wizardSteps.reviewSummaryDesc")}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="flex items-start justify-between gap-2 rounded-lg border border-border bg-card p-3.5">
                    <div className="min-w-0 space-y-1">
                      <span className="block text-[11px] text-muted-foreground">
                        {tServices("wizardSteps.content")}
                      </span>
                      <p className="truncate text-sm font-semibold text-foreground">
                        {watchedTitleAr || "—"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {activeCategoryObj
                          ? locale === "ar"
                            ? activeCategoryObj.nameAr
                            : activeCategoryObj.nameEn
                          : "—"}
                        {activeSubcategoryObj
                          ? ` • ${locale === "ar" ? activeSubcategoryObj.nameAr : activeSubcategoryObj.nameEn}`
                          : ""}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setActiveStep("content")}
                      className="h-7 shrink-0 gap-1 px-2 text-xs"
                    >
                      <Pencil className="size-3" aria-hidden="true" />
                      <span>{tServices("actions.edit")}</span>
                    </Button>
                  </div>

                  <div className="flex items-start justify-between gap-2 rounded-lg border border-border bg-card p-3.5">
                    <div className="min-w-0 space-y-1">
                      <span className="block text-[11px] text-muted-foreground">
                        {tServices("wizardSteps.pricing")}
                      </span>
                      <p className="text-sm font-semibold text-foreground">
                        {formatServicePrice(
                          Number.isFinite(parsedPreviewPrice)
                            ? parsedPreviewPrice
                            : null,
                          selectedCurrency || "YER",
                          watchedPricingUnit || null,
                          locale,
                          selectedPricingModel,
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {tServices(`deliveryTypes.${selectedDeliveryType}`)}
                        {watchedCity
                          ? ` • ${[watchedCity, watchedArea].filter(Boolean).join(" - ")}`
                          : ""}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setActiveStep("pricing")}
                      className="h-7 shrink-0 gap-1 px-2 text-xs"
                    >
                      <Pencil className="size-3" aria-hidden="true" />
                      <span>{tServices("actions.edit")}</span>
                    </Button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-card p-3.5">
                  <div className="space-y-0.5">
                    <span className="block text-[11px] text-muted-foreground">
                      {tServices("wizardSteps.cover")}
                    </span>
                    <span className="block text-xs font-medium text-foreground">
                      {previewUrl
                        ? tServices("wizardSteps.coverAttached")
                        : tServices("wizardSteps.coverOptionalNone")}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setActiveStep("cover")}
                    className="h-7 shrink-0 gap-1 px-2 text-xs"
                  >
                    <Pencil className="size-3" aria-hidden="true" />
                    <span>{tServices("actions.edit")}</span>
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Publication Status & Submit */}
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

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setActiveStep("cover")}
                    disabled={isSubmitting || isSuccess}
                    className="gap-1.5"
                  >
                    <PrevIcon className="size-4" aria-hidden="true" />
                    <span>{tServices("wizardSteps.previousStep")}</span>
                  </Button>

                  <div className="flex items-center gap-3">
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
                </div>
              </CardContent>
            </Card>
          </div>
        )}
      </form>
    </div>
  );
}
