"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowLeft,
  CheckCircle2,
  ImagePlus,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";

import { FadeIn } from "@/components/shared/motion-primitives";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Heading,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  Text,
} from "@/components/ui";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import type { CityCatalogItem } from "@/features/users/types";
import { ROUTES } from "@/lib/constants";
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

  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(
    initialService?.coverImageUrl ?? null,
  );
  const [removeExistingImage, setRemoveExistingImage] = React.useState(false);
  const [imageError, setImageError] = React.useState<string | null>(null);
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [isSuccess, setIsSuccess] = React.useState(false);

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

  if (!workspace.hasProviderProfile) {
    return (
      <Card>
        <CardContent className="p-8 text-center space-y-4">
          <Heading variant="section" as="h2">
            {tServices("providerActivationRequiredTitle")}
          </Heading>
          <Text variant="muted" className="max-w-md mx-auto">
            {tServices("providerActivationRequiredDesc")}
          </Text>
          <div>
            <Button asChild>
              <Link href={ROUTES.provider.profile}>
                {tServices("activateProviderProfileButton")}
              </Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setImageError(null);
    const file = event.target.files?.[0] ?? null;
    if (!file) {
      return;
    }

    const validation = validateServiceCoverImageMetadata(file, {
      serviceImageInvalidType: validationMessages.serviceImageInvalidType,
      serviceImageTooLarge: validationMessages.serviceImageTooLarge,
    });

    if (!validation.valid) {
      setImageError(validation.error);
      event.target.value = "";
      return;
    }

    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }

    const objectUrl = URL.createObjectURL(file);
    setSelectedFile(file);
    setPreviewUrl(objectUrl);
    setRemoveExistingImage(false);
  };

  const handleRemoveImage = () => {
    if (previewUrl && previewUrl.startsWith("blob:")) {
      URL.revokeObjectURL(previewUrl);
    }
    setSelectedFile(null);
    setPreviewUrl(null);
    setRemoveExistingImage(true);
    setImageError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const onSubmit = async (values: ServiceFormValues) => {
    setServerError(null);
    setIsSuccess(false);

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

    const result =
      mode === "edit" && initialService
        ? await updateServiceAction(initialService.id, formData, locale)
        : await createServiceAction(formData, locale);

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
      }
      setServerError(result.error.message);
      return;
    }

    setIsSuccess(true);
    startNavigationProgress(tCommon("loadingExperience.redirecting"));
    router.push(ROUTES.provider.services);
    router.refresh();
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

      <form
        onSubmit={handleSubmit(onSubmit)}
        noValidate
        className="space-y-6"
      >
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
                  <Label htmlFor="titleAr">
                    {tServices("form.titleArLabel")}
                  </Label>
                  <Input
                    id="titleAr"
                    dir="rtl"
                    placeholder={tServices("form.titleArPlaceholder")}
                    aria-invalid={Boolean(errors.titleAr)}
                    {...register("titleAr")}
                  />
                  {errors.titleAr && (
                    <p role="alert" className="text-xs text-destructive">
                      {errors.titleAr.message}
                    </p>
                  )}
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
                    {...register("titleEn")}
                  />
                  {errors.titleEn && (
                    <p role="alert" className="text-xs text-destructive">
                      {errors.titleEn.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor="descriptionAr">
                    {tServices("form.descriptionArLabel")}
                  </Label>
                  <Textarea
                    id="descriptionAr"
                    dir="rtl"
                    rows={5}
                    placeholder={tServices("form.descriptionArPlaceholder")}
                    aria-invalid={Boolean(errors.descriptionAr)}
                    {...register("descriptionAr")}
                  />
                  {errors.descriptionAr && (
                    <p role="alert" className="text-xs text-destructive">
                      {errors.descriptionAr.message}
                    </p>
                  )}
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
                    {...register("descriptionEn")}
                  />
                  {errors.descriptionEn && (
                    <p role="alert" className="text-xs text-destructive">
                      {errors.descriptionEn.message}
                    </p>
                  )}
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
                <Label htmlFor="categoryId">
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
                  <SelectTrigger id="categoryId">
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
                {errors.categoryId && (
                  <p role="alert" className="text-xs text-destructive">
                    {errors.categoryId.message}
                  </p>
                )}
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
                  <SelectTrigger id="subcategoryId">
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
                {errors.subcategoryId && (
                  <p role="alert" className="text-xs text-destructive">
                    {errors.subcategoryId.message}
                  </p>
                )}
              </div>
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
                <Label>{tServices("pricingModels.label")}</Label>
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
                  <Label htmlFor="priceAmount">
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
                    aria-invalid={Boolean(errors.priceAmount)}
                    {...register("priceAmount")}
                  />
                  {isCustomQuote && !errors.priceAmount && (
                    <p className="text-xs text-muted-foreground">
                      {tServices("pricingModels.customQuotePriceHint")}
                    </p>
                  )}
                  {errors.priceAmount && (
                    <p role="alert" className="text-xs text-destructive">
                      {errors.priceAmount.message}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="currencyCode">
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
                    <SelectTrigger id="currencyCode">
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
                  {errors.currencyCode && (
                    <p role="alert" className="text-xs text-destructive">
                      {errors.currencyCode.message}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="pricingUnit">
                    {tServices("form.pricingUnitLabel")}
                  </Label>
                  <Input
                    id="pricingUnit"
                    placeholder={tServices("form.pricingUnitPlaceholder")}
                    aria-invalid={Boolean(errors.pricingUnit)}
                    {...register("pricingUnit")}
                  />
                  {errors.pricingUnit && (
                    <p role="alert" className="text-xs text-destructive">
                      {errors.pricingUnit.message}
                    </p>
                  )}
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
                  {errors.city && (
                    <p role="alert" className="text-xs text-destructive">
                      {errors.city.message}
                    </p>
                  )}
                </div>

                <div className="space-y-2">
                  <Label htmlFor="area">{tServices("form.areaLabel")}</Label>
                  <Input
                    id="area"
                    placeholder={tServices("form.areaPlaceholder")}
                    aria-invalid={Boolean(errors.area)}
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
                  {errors.area && (
                    <p role="alert" className="text-xs text-destructive">
                      {errors.area.message}
                    </p>
                  )}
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
            <CardContent className="space-y-4">
              <input
                ref={fileInputRef}
                type="file"
                accept={ALLOWED_SERVICE_IMAGE_MIME_TYPES.join(",")}
                onChange={handleFileChange}
                className="sr-only"
              />

              {previewUrl ? (
                <div className="space-y-3">
                  <div className="relative aspect-[16/9] max-w-lg overflow-hidden rounded-xl border border-border bg-surface">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={previewUrl}
                      alt="Service cover preview"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <ImagePlus className="size-4" aria-hidden="true" />
                      <span>{tServices("form.replaceCoverImage")}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={handleRemoveImage}
                      className="text-destructive hover:text-destructive"
                    >
                      <Trash2 className="size-4" aria-hidden="true" />
                      <span>{tServices("form.removeCoverImage")}</span>
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-xl border border-dashed border-border bg-surface/40 p-6">
                  <div className="space-y-1">
                    <span className="text-sm font-medium text-foreground block">
                      {tServices("form.selectCoverImage")}
                    </span>
                    <span className="text-xs text-muted-foreground block">
                      {tServices("form.coverImageHint")}
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImagePlus className="size-4" aria-hidden="true" />
                    <span>{tServices("form.selectCoverImage")}</span>
                  </Button>
                </div>
              )}

              {imageError && (
                <p role="alert" className="text-xs text-destructive">
                  {imageError}
                </p>
              )}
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
                  return (
                    <button
                      key={st}
                      type="button"
                      onClick={() =>
                        setValue("status", st, {
                          shouldValidate: true,
                          shouldDirty: true,
                        })
                      }
                      className={cn(
                        "flex flex-col items-start gap-1.5 rounded-lg border p-3.5 text-start transition-colors",
                        isSelected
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
