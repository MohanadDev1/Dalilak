"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  Eye,
  FileText,
  FolderKanban,
  Landmark,
  MapPin,
  Plus,
  Save,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Controller, type FieldErrors, useForm } from "react-hook-form";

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
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Heading, Text } from "@/components/ui/typography";
import {
  AiWritingTriggerButton,
  DescriptionRefineToolbar,
  detectPredominantTextLanguage,
  useContextualAiField,
} from "@/features/ai/provider/components/description-refine-toolbar";
import type { ProfileImproveResult } from "@/features/ai/provider/schemas";
import type { ProviderPaymentMethodItem } from "@/features/payments/types";
import type { CityCatalogItem } from "@/features/users/types";
import { ROUTES } from "@/lib/constants";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import { focusFirstInvalidField } from "@/lib/form-validation";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale, ProviderDeliveryPreference } from "@/types";
import { upsertProviderProfileAction } from "../actions";
import {
  MAX_EXPERIENCE_SUMMARY_LENGTH,
  MAX_PROVIDER_BIO_LENGTH,
  MAX_SKILLS_COUNT,
  PROVIDER_DELIVERY_TYPES,
} from "../constants";
import {
  createUpsertProviderProfileSchema,
  type UpsertProviderProfileFormValues,
} from "../schemas";
import type {
  ProviderCategoryOption,
  ProviderQualificationItem,
  ProviderWorkspaceViewModel,
} from "../types";
import type { ProviderProfileEditorTab } from "./provider-profile-experience";

const TabSectionSkeleton = () => (
  <Skeleton className="h-64 w-full rounded-xl" />
);

const ProfileImproveAssistant = dynamic(
  () =>
    import("@/features/ai/provider/components/profile-improve-assistant").then(
      (mod) => mod.ProfileImproveAssistant,
    ),
  { ssr: false, loading: TabSectionSkeleton },
);

const ProviderQualificationsManager = dynamic(
  () =>
    import("./provider-qualifications-manager").then(
      (mod) => mod.ProviderQualificationsManager,
    ),
  { loading: TabSectionSkeleton },
);

const ProviderIdentityVerificationCard = dynamic(
  () =>
    import("@/features/identity-verification").then(
      (mod) => mod.ProviderIdentityVerificationCard,
    ),
  { loading: TabSectionSkeleton },
);

const ProviderPaymentMethodsManager = dynamic(
  () =>
    import(
      "@/features/payments/components/provider-payment-methods-manager"
    ).then((mod) => mod.ProviderPaymentMethodsManager),
  { loading: TabSectionSkeleton },
);

const PortfolioManager = dynamic(
  () =>
    import("@/features/portfolio/components/portfolio-manager").then(
      (mod) => mod.PortfolioManager,
    ),
  { loading: TabSectionSkeleton },
);

export interface ProviderProfileFormProps {
  workspace: ProviderWorkspaceViewModel;
  categories: readonly ProviderCategoryOption[];
  citiesCatalog: readonly CityCatalogItem[];
  locale: Locale;
  initialTab?: ProviderProfileEditorTab;
  onSwitchToOnboarding?: () => void;
}

const SETTINGS_TAB_FIELDS = new Set<keyof UpsertProviderProfileFormValues>([
  "slug",
  "isAvailable",
  "isPublished",
]);

const QUALIFICATIONS_TAB_FIELDS = new Set<keyof UpsertProviderProfileFormValues>([
  "yearsOfExperience",
  "experienceSummary",
]);

export function ProviderProfileForm({
  workspace,
  categories,
  citiesCatalog,
  locale,
  initialTab = "info",
  onSwitchToOnboarding,
}: ProviderProfileFormProps) {
  const tProvider = useTranslations("ProviderProfile");
  const tValidation = useTranslations("Validation");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const BackIcon = locale === "ar" ? ArrowRight : ArrowLeft;

  const [activeTab, setActiveTab] =
    React.useState<ProviderProfileEditorTab>(initialTab);
  const [showAiTools, setShowAiTools] = React.useState(false);
  const [skillInput, setSkillInput] = React.useState("");
  const [qualifications, setQualifications] = React.useState<
    readonly ProviderQualificationItem[]
  >(workspace.qualifications);
  const [paymentMethods, setPaymentMethods] = React.useState<
    readonly ProviderPaymentMethodItem[]
  >(workspace.paymentMethods);
  const [hasCreatedProfile, setHasCreatedProfile] = React.useState(
    workspace.hasProviderProfile,
  );
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [isSavedSuccess, setIsSavedSuccess] = React.useState(false);
  const [profileAiUndoSnapshot, setProfileAiUndoSnapshot] = React.useState<{
    headlineAr: string;
    headlineEn: string;
    bioAr: string;
    bioEn: string;
    experienceSummary: string;
    skills: string[];
  } | null>(null);

  React.useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  const schema = React.useMemo(
    () =>
      createUpsertProviderProfileSchema({
        required: tValidation("required"),
        displayNameMinLength: tValidation("displayNameMinLength"),
        displayNameMaxLength: tValidation("displayNameMaxLength"),
        slugInvalid: tValidation("slugInvalid"),
        headlineMinLength: tValidation("headlineMinLength"),
        headlineMaxLength: tValidation("headlineMaxLength"),
        providerBioMinLength: tValidation("providerBioMinLength"),
        providerBioMaxLength: tValidation("providerBioMaxLength"),
        specializationMinLength: tValidation("specializationMinLength"),
        specializationMaxLength: tValidation("specializationMaxLength"),
        experienceRange: tValidation("experienceRange"),
        experienceSummaryMaxLength: tValidation("experienceSummaryMaxLength"),
        cityMinLength: tValidation("cityMinLength"),
        cityMaxLength: tValidation("cityMaxLength"),
        areaMinLength: tValidation("areaMinLength"),
        areaMaxLength: tValidation("areaMaxLength"),
        skillsLimit: tValidation("skillsLimit"),
      }),
    [tValidation],
  );

  const {
    register,
    control,
    handleSubmit,
    watch,
    setValue,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<UpsertProviderProfileFormValues>({
    resolver: zodResolver(schema),
    shouldUnregister: false,
    defaultValues: {
      displayName: workspace.displayName,
      slug: workspace.slug,
      primaryCategoryId: workspace.primaryCategoryId,
      primarySpecialization: workspace.primarySpecialization,
      headlineAr: workspace.headlineAr,
      headlineEn: workspace.headlineEn,
      bioAr: workspace.bioAr,
      bioEn: workspace.bioEn,
      yearsOfExperience: workspace.yearsOfExperience,
      experienceSummary: workspace.experienceSummary,
      skills: [...workspace.skills],
      city: workspace.city,
      area: workspace.area,
      deliveryPreference: workspace.deliveryPreference,
      isAvailable: workspace.isAvailable,
      isPublished: workspace.isPublished,
    },
  });

  const watchedValues = watch();

  const selectedProfileCategory = React.useMemo(
    () =>
      categories.find((c) => c.id === watchedValues.primaryCategoryId) ?? null,
    [categories, watchedValues.primaryCategoryId],
  );
  const selectedProfileCategoryName = selectedProfileCategory
    ? locale === "ar"
      ? selectedProfileCategory.nameAr
      : selectedProfileCategory.nameEn
    : undefined;

  const applyBioAr = React.useCallback(
    (next: string) =>
      setValue("bioAr", next, { shouldValidate: true, shouldDirty: true }),
    [setValue],
  );
  const applyBioEn = React.useCallback(
    (next: string) =>
      setValue("bioEn", next, { shouldValidate: true, shouldDirty: true }),
    [setValue],
  );
  const applyExperienceSummary = React.useCallback(
    (next: string) =>
      setValue("experienceSummary", next, {
        shouldValidate: true,
        shouldDirty: true,
      }),
    [setValue],
  );

  const bioArAi = useContextualAiField({
    currentValue: watchedValues.bioAr ?? "",
    onApplyValue: applyBioAr,
    maxChars: MAX_PROVIDER_BIO_LENGTH,
  });
  const bioEnAi = useContextualAiField({
    currentValue: watchedValues.bioEn ?? "",
    onApplyValue: applyBioEn,
    maxChars: MAX_PROVIDER_BIO_LENGTH,
  });
  const expSummaryAi = useContextualAiField({
    currentValue: watchedValues.experienceSummary ?? "",
    onApplyValue: applyExperienceSummary,
    maxChars: MAX_EXPERIENCE_SUMMARY_LENGTH,
  });

  const selectedCityCatalog = React.useMemo(() => {
    const trimmedCity = (watchedValues.city ?? "").trim().toLowerCase();
    if (!trimmedCity) return undefined;
    return citiesCatalog.find(
      (c) =>
        c.nameAr.toLowerCase() === trimmedCity ||
        c.nameEn.toLowerCase() === trimmedCity ||
        c.slug === trimmedCity,
    );
  }, [citiesCatalog, watchedValues.city]);

  const handleAddSkill = () => {
    const trimmed = skillInput.trim();
    if (!trimmed) return;
    const currentSkills = watchedValues.skills ?? [];
    if (
      currentSkills.length < MAX_SKILLS_COUNT &&
      !currentSkills.some((s) => s.toLowerCase() === trimmed.toLowerCase())
    ) {
      setValue("skills", [...currentSkills, trimmed], {
        shouldValidate: true,
        shouldDirty: true,
      });
    }
    setSkillInput("");
  };

  const handleRemoveSkill = (skillToRemove: string) => {
    const currentSkills = watchedValues.skills ?? [];
    setValue(
      "skills",
      currentSkills.filter((s) => s !== skillToRemove),
      { shouldValidate: true, shouldDirty: true },
    );
  };

  const formRef = React.useRef<HTMLFormElement | null>(null);

  const resolveTabForField = (
    field: keyof UpsertProviderProfileFormValues,
  ): ProviderProfileEditorTab => {
    if (SETTINGS_TAB_FIELDS.has(field)) return "settings";
    if (QUALIFICATIONS_TAB_FIELDS.has(field)) return "qualifications";
    return "info";
  };

  const handleInvalidSubmit = (
    fieldErrors: FieldErrors<UpsertProviderProfileFormValues>,
  ) => {
    const firstKey = Object.keys(
      fieldErrors,
    )[0] as keyof UpsertProviderProfileFormValues | undefined;
    if (firstKey) {
      setActiveTab(resolveTabForField(firstKey));
    }
    window.requestAnimationFrame(() => {
      focusFirstInvalidField(formRef.current);
    });
  };

  const onSubmit = async (values: UpsertProviderProfileFormValues) => {
    setServerError(null);
    setIsSavedSuccess(false);

    let result;
    try {
      result = await upsertProviderProfileAction(
        values,
        locale,
        workspace.userId,
      );
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "ProviderProfileForm.submit",
      });
      setServerError(resolveUserFacingErrorMessage(err, locale));
      return;
    }

    if (!result.success) {
      if (result.error.fieldErrors) {
        let switchedTab = false;
        for (const [field, messages] of Object.entries(
          result.error.fieldErrors,
        )) {
          const firstMsg = messages?.[0];
          if (firstMsg && field in values) {
            const typedField = field as keyof UpsertProviderProfileFormValues;
            setError(typedField, {
              type: "server",
              message: firstMsg,
            });
            if (!switchedTab) {
              setActiveTab(resolveTabForField(typedField));
              switchedTab = true;
            }
          }
        }
        window.requestAnimationFrame(() => {
          focusFirstInvalidField(formRef.current);
        });
      } else {
        setServerError(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
          }),
        );
      }
      return;
    }

    setHasCreatedProfile(true);
    setIsSavedSuccess(true);
    router.refresh();
  };

  const getDeliveryLabel = (pref: ProviderDeliveryPreference) => {
    if (pref === "in_person") return tProvider("deliveryTypes.in_person");
    if (pref === "remote") return tProvider("deliveryTypes.remote");
    return tProvider("deliveryTypes.both");
  };

  const getDeliveryDesc = (pref: ProviderDeliveryPreference) => {
    if (pref === "in_person") return tProvider("deliveryTypes.in_personDesc");
    if (pref === "remote") return tProvider("deliveryTypes.remoteDesc");
    return tProvider("deliveryTypes.bothDesc");
  };

  const renderFormSaveBar = () => (
    <div className="flex flex-wrap items-center justify-end gap-3 border-t border-border/80 pt-4">
      <Button
        asChild
        type="button"
        variant="outline"
        disabled={isSubmitting}
      >
        <Link href={ROUTES.provider.dashboard}>{tCommon("cancel")}</Link>
      </Button>
      <Button type="submit" isLoading={isSubmitting} disabled={isSubmitting}>
        {!isSubmitting && <Save className="size-4" aria-hidden="true" />}
        <span>
          {isSubmitting
            ? hasCreatedProfile
              ? tProvider("savingChangesButton")
              : tProvider("activatingProfileButton")
            : hasCreatedProfile
              ? tProvider("saveChangesButton")
              : tProvider("activateProfileButton")}
        </span>
      </Button>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <Heading variant="page">
            {hasCreatedProfile
              ? tProvider("editProfileTitle")
              : tProvider("becomeProviderTitle")}
          </Heading>
          <Text variant="muted">
            {hasCreatedProfile
              ? tProvider("editProfileSubtitle")
              : tProvider("becomeProviderSubtitle")}
          </Text>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onSwitchToOnboarding && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onSwitchToOnboarding}
              className="text-xs"
            >
              {tProvider("onboarding.journeyBadge")}
            </Button>
          )}
          <Button asChild variant="outline" size="sm">
            <Link href={ROUTES.provider.dashboard}>
              <BackIcon className="size-4" aria-hidden="true" />
              <span>{tProvider("backToWorkspaceButton")}</span>
            </Link>
          </Button>
          {hasCreatedProfile && watchedValues.slug && (
            <Button asChild variant="secondary" size="sm">
              <Link href={`${ROUTES.providers}/${watchedValues.slug}`}>
                <Eye className="size-4" aria-hidden="true" />
                <span>{tProvider("viewPublicProfileButton")}</span>
              </Link>
            </Button>
          )}
        </div>
      </div>

      {serverError && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{serverError}</AlertDescription>
        </Alert>
      )}

      {isSavedSuccess && (
        <Alert variant="success">
          <CheckCircle2 aria-hidden="true" />
          <AlertTitle>{tProvider("feedback.profileSavedTitle")}</AlertTitle>
          <AlertDescription>
            {tProvider("feedback.profileSavedDesc")}
          </AlertDescription>
        </Alert>
      )}

      {/* 6 Organized Professional Profile Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={(v) => setActiveTab(v as ProviderProfileEditorTab)}
        data-provider-profile-tabs="true"
        className="space-y-6"
      >
        <div className="overflow-x-auto pb-1">
          <TabsList className="h-auto w-max min-w-full justify-start gap-1 p-1.5 sm:w-auto">
            <TabsTrigger
              value="info"
              data-profile-tab="info"
              className="gap-1.5 px-3 py-2 text-xs sm:text-sm"
            >
              <Briefcase className="size-4 shrink-0" aria-hidden="true" />
              <span>{tProvider("editorTabs.info")}</span>
            </TabsTrigger>
            <TabsTrigger
              value="qualifications"
              data-profile-tab="qualifications"
              className="gap-1.5 px-3 py-2 text-xs sm:text-sm"
            >
              <Award className="size-4 shrink-0" aria-hidden="true" />
              <span>{tProvider("editorTabs.qualifications")}</span>
            </TabsTrigger>
            <TabsTrigger
              value="identity"
              data-profile-tab="identity"
              className="gap-1.5 px-3 py-2 text-xs sm:text-sm"
            >
              <ShieldCheck className="size-4 shrink-0" aria-hidden="true" />
              <span>{tProvider("editorTabs.identity")}</span>
            </TabsTrigger>
            <TabsTrigger
              value="payments"
              data-profile-tab="payments"
              className="gap-1.5 px-3 py-2 text-xs sm:text-sm"
            >
              <Landmark className="size-4 shrink-0" aria-hidden="true" />
              <span>{tProvider("editorTabs.payments")}</span>
            </TabsTrigger>
            <TabsTrigger
              value="portfolio"
              data-profile-tab="portfolio"
              className="gap-1.5 px-3 py-2 text-xs sm:text-sm"
            >
              <FolderKanban className="size-4 shrink-0" aria-hidden="true" />
              <span>{tProvider("editorTabs.portfolio")}</span>
            </TabsTrigger>
            <TabsTrigger
              value="settings"
              data-profile-tab="settings"
              className="gap-1.5 px-3 py-2 text-xs sm:text-sm"
            >
              <Settings className="size-4 shrink-0" aria-hidden="true" />
              <span>{tProvider("editorTabs.settings")}</span>
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Single RHF form wrapping `info`, `qualifications` (experience fields), and `settings` */}
        <form
          ref={formRef}
          onSubmit={handleSubmit(onSubmit, handleInvalidSubmit)}
          noValidate
        >
          {/* TAB 1: Professional Information */}
          <TabsContent value="info" className="mt-0 space-y-6">
            {/* Concise Expandable AI Profile Writing Tools */}
            <Card className="border-border/85 bg-surface/45">
              <div className="flex flex-wrap items-center justify-between gap-3 p-4">
                <div className="flex items-center gap-2.5">
                  <div className="flex size-8 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <Sparkles className="size-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-0.5">
                    <span className="block text-xs font-semibold text-foreground">
                      {tProvider("aiToolsToggleLabel")}
                    </span>
                    <span className="block text-[11px] text-muted-foreground">
                      {tProvider("aiToolsToggleDesc")}
                    </span>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  data-profile-ai-tools-toggle="true"
                  aria-expanded={showAiTools}
                  onClick={() => setShowAiTools((v) => !v)}
                  className="gap-1.5 text-xs"
                >
                  <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                  <span>
                    {showAiTools
                      ? tProvider("aiToolsHideButton")
                      : tProvider("aiToolsShowButton")}
                  </span>
                  <ChevronDown
                    className={cn(
                      "size-3.5 transition-transform",
                      showAiTools && "rotate-180",
                    )}
                    aria-hidden="true"
                  />
                </Button>
              </div>

              {showAiTools && (
                <div className="border-t border-border/75 p-4">
                  <ProfileImproveAssistant
                    locale={locale}
                    profileSnapshot={{
                      displayName: watchedValues.displayName ?? "",
                      primaryCategoryName:
                        categories.find(
                          (c) => c.id === watchedValues.primaryCategoryId,
                        )?.nameAr ?? "",
                      primarySpecialization:
                        watchedValues.primarySpecialization ?? "",
                      headlineAr: watchedValues.headlineAr ?? "",
                      headlineEn: watchedValues.headlineEn ?? "",
                      bioAr: watchedValues.bioAr ?? "",
                      bioEn: watchedValues.bioEn ?? "",
                      experienceSummary: watchedValues.experienceSummary ?? "",
                      yearsOfExperience:
                        Number(watchedValues.yearsOfExperience) || 0,
                      skills: [...(watchedValues.skills ?? [])],
                      city: watchedValues.city ?? "",
                      area: watchedValues.area ?? "",
                      qualificationsCount: qualifications.length,
                    }}
                    onApplyProfileSuggestion={(
                      suggestion: Partial<ProfileImproveResult>,
                    ) => {
                      setProfileAiUndoSnapshot({
                        headlineAr: watchedValues.headlineAr ?? "",
                        headlineEn: watchedValues.headlineEn ?? "",
                        bioAr: watchedValues.bioAr ?? "",
                        bioEn: watchedValues.bioEn ?? "",
                        experienceSummary:
                          watchedValues.experienceSummary ?? "",
                        skills: [...(watchedValues.skills ?? [])],
                      });
                      const opts = { shouldValidate: true, shouldDirty: true };
                      if (suggestion.headlineAr) {
                        setValue("headlineAr", suggestion.headlineAr, opts);
                      }
                      if (suggestion.headlineEn) {
                        setValue("headlineEn", suggestion.headlineEn, opts);
                      }
                      if (suggestion.bioAr) {
                        setValue("bioAr", suggestion.bioAr, opts);
                      }
                      if (suggestion.bioEn) {
                        setValue("bioEn", suggestion.bioEn, opts);
                      }
                      if (suggestion.experienceSummary) {
                        setValue(
                          "experienceSummary",
                          suggestion.experienceSummary,
                          opts,
                        );
                      }
                      if (
                        suggestion.organizedSkills &&
                        suggestion.organizedSkills.length > 0
                      ) {
                        setValue(
                          "skills",
                          suggestion.organizedSkills.slice(0, MAX_SKILLS_COUNT),
                          opts,
                        );
                      }
                    }}
                    onUndo={() => {
                      if (!profileAiUndoSnapshot) return;
                      const opts = { shouldValidate: true, shouldDirty: true };
                      setValue(
                        "headlineAr",
                        profileAiUndoSnapshot.headlineAr,
                        opts,
                      );
                      setValue(
                        "headlineEn",
                        profileAiUndoSnapshot.headlineEn,
                        opts,
                      );
                      setValue("bioAr", profileAiUndoSnapshot.bioAr, opts);
                      setValue("bioEn", profileAiUndoSnapshot.bioEn, opts);
                      setValue(
                        "experienceSummary",
                        profileAiUndoSnapshot.experienceSummary,
                        opts,
                      );
                      setValue("skills", profileAiUndoSnapshot.skills, opts);
                      setProfileAiUndoSnapshot(null);
                    }}
                    canUndo={Boolean(profileAiUndoSnapshot)}
                  />
                </div>
              )}
            </Card>

            <RequiredFieldsLegend />

            {/* Core Identity & Specialization */}
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2.5">
                  <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <Briefcase className="size-5" aria-hidden="true" />
                  </div>
                  <div>
                    <CardTitle>{tProvider("form.identitySectionTitle")}</CardTitle>
                    <CardDescription>
                      {tProvider("form.identitySectionDesc")}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor="provider-display-name" required>
                    {tProvider("form.displayNameLabel")}
                  </Label>
                  <Input
                    id="provider-display-name"
                    type="text"
                    placeholder={tProvider("form.displayNamePlaceholder")}
                    disabled={isSubmitting}
                    aria-required="true"
                    aria-invalid={Boolean(errors.displayName)}
                    aria-describedby={
                      errors.displayName
                        ? "provider-display-name-error"
                        : undefined
                    }
                    {...register("displayName")}
                  />
                  <FormFieldError
                    id="provider-display-name-error"
                    message={errors.displayName?.message}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="provider-category">
                    {tProvider("form.primaryCategoryLabel")}
                  </Label>
                  <Controller
                    name="primaryCategoryId"
                    control={control}
                    render={({ field }) => (
                      <Select
                        value={field.value ? field.value : "__none__"}
                        onValueChange={(value) =>
                          field.onChange(value === "__none__" ? "" : value)
                        }
                        disabled={isSubmitting}
                      >
                        <SelectTrigger
                          id="provider-category"
                          className="min-h-11 sm:min-h-10"
                        >
                          <SelectValue
                            placeholder={tProvider(
                              "form.primaryCategoryPlaceholder",
                            )}
                          />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="__none__">
                            {tProvider("form.primaryCategoryPlaceholder")}
                          </SelectItem>
                          {categories.map((cat) => (
                            <SelectItem key={cat.slug} value={cat.id}>
                              {locale === "ar" ? cat.nameAr : cat.nameEn}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="provider-specialization" required>
                    {tProvider("form.primarySpecializationLabel")}
                  </Label>
                  <Input
                    id="provider-specialization"
                    type="text"
                    placeholder={tProvider(
                      "form.primarySpecializationPlaceholder",
                    )}
                    disabled={isSubmitting}
                    aria-required="true"
                    aria-invalid={Boolean(errors.primarySpecialization)}
                    aria-describedby={
                      errors.primarySpecialization
                        ? "provider-specialization-error"
                        : undefined
                    }
                    {...register("primarySpecialization")}
                  />
                  <FormFieldError
                    id="provider-specialization-error"
                    message={errors.primarySpecialization?.message}
                  />
                </div>
              </CardContent>
            </Card>

            {/* Headline, Biography & Skills */}
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2.5">
                  <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <FileText className="size-5" aria-hidden="true" />
                  </div>
                  <div>
                    <CardTitle>{tProvider("form.headlineSectionTitle")}</CardTitle>
                    <CardDescription>
                      {tProvider("form.headlineSectionDesc")}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="provider-headline-ar" required>
                      {tProvider("form.headlineArLabel")}
                    </Label>
                    <Input
                      id="provider-headline-ar"
                      type="text"
                      dir="rtl"
                      placeholder={tProvider("form.headlineArPlaceholder")}
                      disabled={isSubmitting}
                      aria-required="true"
                      aria-invalid={Boolean(errors.headlineAr)}
                      aria-describedby={
                        errors.headlineAr
                          ? "provider-headline-ar-error"
                          : undefined
                      }
                      {...register("headlineAr")}
                    />
                    <FormFieldError
                      id="provider-headline-ar-error"
                      message={errors.headlineAr?.message}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="provider-headline-en">
                      {tProvider("form.headlineEnLabel")}
                    </Label>
                    <Input
                      id="provider-headline-en"
                      type="text"
                      dir="ltr"
                      placeholder={tProvider("form.headlineEnPlaceholder")}
                      disabled={isSubmitting}
                      aria-invalid={Boolean(errors.headlineEn)}
                      aria-describedby={
                        errors.headlineEn
                          ? "provider-headline-en-error"
                          : undefined
                      }
                      {...register("headlineEn")}
                    />
                    <FormFieldError
                      id="provider-headline-en-error"
                      message={errors.headlineEn?.message}
                    />
                  </div>
                </div>

                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor="provider-bio-ar" required>
                        {tProvider("form.bioArLabel")}
                      </Label>
                      <AiWritingTriggerButton
                        fieldId="provider-bio-ar"
                        isOpen={bioArAi.isOpen}
                        onToggle={bioArAi.toggleOpen}
                        canUndo={bioArAi.canUndo}
                        onUndo={bioArAi.undoLastApply}
                        disabled={isSubmitting}
                      />
                    </div>
                    <Textarea
                      id="provider-bio-ar"
                      rows={5}
                      dir="rtl"
                      maxLength={MAX_PROVIDER_BIO_LENGTH}
                      placeholder={tProvider("form.bioArPlaceholder")}
                      disabled={isSubmitting}
                      aria-required="true"
                      aria-invalid={Boolean(errors.bioAr)}
                      aria-describedby={
                        errors.bioAr ? "provider-bio-ar-error" : undefined
                      }
                      {...register("bioAr")}
                    />
                    {bioArAi.isOpen && (
                      <DescriptionRefineToolbar
                        fieldType="profile_bio"
                        targetLanguage="ar"
                        locale={locale}
                        currentTitle={
                          watchedValues.headlineAr ||
                          watchedValues.headlineEn ||
                          ""
                        }
                        currentDescription={watchedValues.bioAr ?? ""}
                        counterpartText={watchedValues.bioEn ?? ""}
                        categoryName={selectedProfileCategoryName}
                        specialization={
                          watchedValues.primarySpecialization || undefined
                        }
                        skills={watchedValues.skills ?? []}
                        yearsOfExperience={
                          Number(watchedValues.yearsOfExperience) || undefined
                        }
                        deliveryType={watchedValues.deliveryPreference}
                        city={watchedValues.city || undefined}
                        maxChars={MAX_PROVIDER_BIO_LENGTH}
                        disabled={isSubmitting}
                        canExternalUndo={bioArAi.canUndo}
                        onExternalUndo={bioArAi.undoLastApply}
                        onApplyDescription={bioArAi.applyGeneratedText}
                        onClose={() => bioArAi.setIsOpen(false)}
                      />
                    )}
                    <FormFieldError
                      id="provider-bio-ar-error"
                      message={errors.bioAr?.message}
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor="provider-bio-en">
                        {tProvider("form.bioEnLabel")}
                      </Label>
                      <AiWritingTriggerButton
                        fieldId="provider-bio-en"
                        isOpen={bioEnAi.isOpen}
                        onToggle={bioEnAi.toggleOpen}
                        canUndo={bioEnAi.canUndo}
                        onUndo={bioEnAi.undoLastApply}
                        disabled={isSubmitting}
                      />
                    </div>
                    <Textarea
                      id="provider-bio-en"
                      rows={5}
                      dir="ltr"
                      maxLength={MAX_PROVIDER_BIO_LENGTH}
                      placeholder={tProvider("form.bioEnPlaceholder")}
                      disabled={isSubmitting}
                      aria-invalid={Boolean(errors.bioEn)}
                      aria-describedby={
                        errors.bioEn ? "provider-bio-en-error" : undefined
                      }
                      {...register("bioEn")}
                    />
                    {bioEnAi.isOpen && (
                      <DescriptionRefineToolbar
                        fieldType="profile_bio"
                        targetLanguage="en"
                        locale={locale}
                        currentTitle={
                          watchedValues.headlineEn ||
                          watchedValues.headlineAr ||
                          ""
                        }
                        currentDescription={watchedValues.bioEn ?? ""}
                        counterpartText={watchedValues.bioAr ?? ""}
                        categoryName={selectedProfileCategoryName}
                        specialization={
                          watchedValues.primarySpecialization || undefined
                        }
                        skills={watchedValues.skills ?? []}
                        yearsOfExperience={
                          Number(watchedValues.yearsOfExperience) || undefined
                        }
                        deliveryType={watchedValues.deliveryPreference}
                        city={watchedValues.city || undefined}
                        maxChars={MAX_PROVIDER_BIO_LENGTH}
                        disabled={isSubmitting}
                        canExternalUndo={bioEnAi.canUndo}
                        onExternalUndo={bioEnAi.undoLastApply}
                        onApplyDescription={bioEnAi.applyGeneratedText}
                        onClose={() => bioEnAi.setIsOpen(false)}
                      />
                    )}
                    <FormFieldError
                      id="provider-bio-en-error"
                      message={errors.bioEn?.message}
                    />
                  </div>
                </div>

                {/* Skills Manager */}
                <div className="space-y-3 pt-1">
                  <Label htmlFor="provider-skill-input">
                    {tProvider("form.skillsLabel")}
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="provider-skill-input"
                      type="text"
                      value={skillInput}
                      onChange={(e) => setSkillInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleAddSkill();
                        }
                      }}
                      placeholder={tProvider("form.skillsPlaceholder")}
                      disabled={isSubmitting}
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleAddSkill}
                      disabled={isSubmitting || !skillInput.trim()}
                    >
                      <Plus className="size-4" aria-hidden="true" />
                      <span>{tProvider("form.addSkillButton")}</span>
                    </Button>
                  </div>

                  {(watchedValues.skills ?? []).length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {tProvider("form.noSkillsAddedYet")}
                    </p>
                  ) : (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {(watchedValues.skills ?? []).map((skill) => (
                        <Badge
                          key={skill}
                          variant="secondary"
                          className="flex items-center gap-1.5 py-1 ps-3 pe-2 text-xs"
                        >
                          <span>{skill}</span>
                          <button
                            type="button"
                            onClick={() => handleRemoveSkill(skill)}
                            aria-label={tProvider("form.removeSkillLabel", {
                              skill,
                            })}
                            className="rounded-full p-0.5 hover:bg-background/80 cursor-pointer"
                          >
                            <X className="size-3" aria-hidden="true" />
                          </button>
                        </Badge>
                      ))}
                    </div>
                  )}

                  <FormFieldError
                    id="provider-skills-error"
                    message={errors.skills?.message}
                  />
                </div>
              </CardContent>
            </Card>

            {/* Location & Delivery Preferences */}
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2.5">
                  <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <MapPin className="size-5" aria-hidden="true" />
                  </div>
                  <div>
                    <CardTitle>
                      {tProvider("form.locationDeliveryTitle")}
                    </CardTitle>
                    <CardDescription>
                      {tProvider("form.locationDeliveryDesc")}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-2.5">
                    <Label htmlFor="provider-city" required>
                      {tProvider("form.cityLabel")}
                    </Label>
                    <Input
                      id="provider-city"
                      type="text"
                      placeholder={tProvider("form.cityPlaceholder")}
                      disabled={isSubmitting}
                      aria-required="true"
                      aria-invalid={Boolean(errors.city)}
                      aria-describedby={
                        errors.city ? "provider-city-error" : undefined
                      }
                      {...register("city")}
                    />
                    <FormFieldError
                      id="provider-city-error"
                      message={errors.city?.message}
                    />

                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {citiesCatalog.map((c) => {
                        const label = locale === "ar" ? c.nameAr : c.nameEn;
                        const isSelected =
                          (watchedValues.city ?? "").trim() === label;
                        return (
                          <button
                            key={c.slug}
                            type="button"
                            disabled={isSubmitting}
                            onClick={() =>
                              setValue("city", label, {
                                shouldValidate: true,
                                shouldDirty: true,
                              })
                            }
                            className={cn(
                              "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                              isSelected
                                ? "border-primary bg-primary text-primary-foreground"
                                : "border-border bg-surface text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <Label htmlFor="provider-area" required>
                      {tProvider("form.areaLabel")}
                    </Label>
                    <Input
                      id="provider-area"
                      type="text"
                      placeholder={tProvider("form.areaPlaceholder")}
                      disabled={isSubmitting}
                      aria-required="true"
                      aria-invalid={Boolean(errors.area)}
                      aria-describedby={
                        errors.area ? "provider-area-error" : undefined
                      }
                      {...register("area")}
                    />
                    <FormFieldError
                      id="provider-area-error"
                      message={errors.area?.message}
                    />

                    {selectedCityCatalog &&
                      selectedCityCatalog.areas.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-1">
                          {selectedCityCatalog.areas.map((a) => {
                            const areaLabel =
                              locale === "ar" ? a.nameAr : a.nameEn;
                            const isSelected =
                              (watchedValues.area ?? "").trim() === areaLabel;
                            return (
                              <button
                                key={a.slug}
                                type="button"
                                disabled={isSubmitting}
                                onClick={() =>
                                  setValue("area", areaLabel, {
                                    shouldValidate: true,
                                    shouldDirty: true,
                                  })
                                }
                                className={cn(
                                  "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer",
                                  isSelected
                                    ? "border-primary bg-primary text-primary-foreground"
                                    : "border-border bg-surface text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {areaLabel}
                              </button>
                            );
                          })}
                        </div>
                      )}
                  </div>
                </div>

                <div className="space-y-3">
                  <div>
                    <Label>{tProvider("deliveryTypes.label")}</Label>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {tProvider("deliveryTypes.description")}
                    </p>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-3">
                    {PROVIDER_DELIVERY_TYPES.map((pref) => {
                      const isSelected =
                        watchedValues.deliveryPreference === pref;
                      return (
                        <button
                          key={pref}
                          type="button"
                          disabled={isSubmitting}
                          onClick={() =>
                            setValue("deliveryPreference", pref, {
                              shouldValidate: true,
                              shouldDirty: true,
                            })
                          }
                          aria-pressed={isSelected}
                          className={cn(
                            "flex flex-col items-start gap-1.5 rounded-lg border p-4 text-start transition-colors cursor-pointer",
                            isSelected
                              ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                              : "border-border bg-surface/50 hover:bg-surface",
                          )}
                        >
                          <span className="text-sm font-semibold text-foreground">
                            {getDeliveryLabel(pref)}
                          </span>
                          <span className="text-xs text-muted-foreground leading-relaxed">
                            {getDeliveryDesc(pref)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {renderFormSaveBar()}
              </CardContent>
            </Card>
          </TabsContent>

          {/* TAB 2 (Part A — Experience fields inside main form): Qualifications & Experience */}
          <TabsContent value="qualifications" className="mt-0 space-y-6">
            <Card>
              <CardHeader>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                      <Sparkles className="size-5" aria-hidden="true" />
                    </div>
                    <div>
                      <CardTitle>
                        {tProvider("form.experienceSkillsTitle")}
                      </CardTitle>
                      <CardDescription>
                        {tProvider("form.experienceSkillsDesc")}
                      </CardDescription>
                    </div>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="max-w-xs space-y-2">
                  <Label htmlFor="provider-years-experience">
                    {tProvider("form.yearsExperienceLabel")}
                  </Label>
                  <Input
                    id="provider-years-experience"
                    type="number"
                    min={0}
                    max={70}
                    dir="ltr"
                    disabled={isSubmitting}
                    aria-invalid={Boolean(errors.yearsOfExperience)}
                    aria-describedby={
                      errors.yearsOfExperience
                        ? "provider-years-experience-error"
                        : undefined
                    }
                    {...register("yearsOfExperience", { valueAsNumber: true })}
                  />
                  <FormFieldError
                    id="provider-years-experience-error"
                    message={errors.yearsOfExperience?.message}
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="provider-experience-summary">
                      {tProvider("form.experienceSummaryLabel")}
                    </Label>
                    <AiWritingTriggerButton
                      fieldId="provider-experience-summary"
                      isOpen={expSummaryAi.isOpen}
                      onToggle={expSummaryAi.toggleOpen}
                      canUndo={expSummaryAi.canUndo}
                      onUndo={expSummaryAi.undoLastApply}
                      disabled={isSubmitting}
                    />
                  </div>
                  <Textarea
                    id="provider-experience-summary"
                    rows={3}
                    maxLength={MAX_EXPERIENCE_SUMMARY_LENGTH}
                    placeholder={tProvider("form.experienceSummaryPlaceholder")}
                    disabled={isSubmitting}
                    aria-invalid={Boolean(errors.experienceSummary)}
                    aria-describedby={
                      errors.experienceSummary
                        ? "provider-experience-summary-error"
                        : undefined
                    }
                    {...register("experienceSummary")}
                  />
                  {expSummaryAi.isOpen && (
                    <DescriptionRefineToolbar
                      fieldType="experience_summary"
                      targetLanguage={detectPredominantTextLanguage(
                        watchedValues.experienceSummary ?? "",
                        locale,
                      )}
                      locale={locale}
                      currentTitle={
                        watchedValues.headlineAr ||
                        watchedValues.headlineEn ||
                        ""
                      }
                      currentDescription={watchedValues.experienceSummary ?? ""}
                      categoryName={selectedProfileCategoryName}
                      specialization={
                        watchedValues.primarySpecialization || undefined
                      }
                      skills={watchedValues.skills ?? []}
                      yearsOfExperience={
                        Number(watchedValues.yearsOfExperience) || undefined
                      }
                      city={watchedValues.city || undefined}
                      maxChars={MAX_EXPERIENCE_SUMMARY_LENGTH}
                      disabled={isSubmitting}
                      canExternalUndo={expSummaryAi.canUndo}
                      onExternalUndo={expSummaryAi.undoLastApply}
                      onApplyDescription={expSummaryAi.applyGeneratedText}
                      onClose={() => expSummaryAi.setIsOpen(false)}
                    />
                  )}
                  <FormFieldError
                    id="provider-experience-summary-error"
                    message={errors.experienceSummary?.message}
                  />
                </div>

                {renderFormSaveBar()}
              </CardContent>
            </Card>
          </TabsContent>

          {/* TAB 6: Settings (URL Slug, Availability, Publication, Single Account Rule) */}
          <TabsContent value="settings" className="mt-0 space-y-6">
            <Card>
              <CardHeader>
                <div className="flex items-center gap-2.5">
                  <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <Settings className="size-5" aria-hidden="true" />
                  </div>
                  <div>
                    <CardTitle>{tProvider("form.visibilitySectionTitle")}</CardTitle>
                    <CardDescription>
                      {tProvider("form.visibilitySectionDesc")}
                    </CardDescription>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-5">
                <div className="max-w-lg space-y-2">
                  <Label htmlFor="provider-slug" required>
                    {tProvider("form.slugLabel")}
                  </Label>
                  <Input
                    id="provider-slug"
                    type="text"
                    dir="ltr"
                    placeholder={tProvider("form.slugPlaceholder")}
                    disabled={isSubmitting}
                    aria-required="true"
                    aria-invalid={Boolean(errors.slug)}
                    aria-describedby={
                      errors.slug ? "provider-slug-error" : "provider-slug-hint"
                    }
                    {...register("slug")}
                  />
                  {errors.slug ? (
                    <FormFieldError
                      id="provider-slug-error"
                      message={errors.slug.message}
                    />
                  ) : (
                    <p
                      id="provider-slug-hint"
                      className="font-mono text-xs text-muted-foreground"
                      dir="ltr"
                    >
                      {tProvider("form.slugHint", {
                        slug: watchedValues.slug || "specialist",
                      })}
                    </p>
                  )}
                </div>

                <div className="flex items-start justify-between gap-4 rounded-md border border-border bg-surface/60 p-4">
                  <div className="space-y-1">
                    <Label
                      htmlFor="provider-is-available"
                      className="cursor-pointer font-semibold"
                    >
                      {tProvider("form.isAvailableLabel")}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {tProvider("form.isAvailableHint")}
                    </p>
                  </div>
                  <Controller
                    control={control}
                    name="isAvailable"
                    render={({ field }) => (
                      <Switch
                        id="provider-is-available"
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        disabled={isSubmitting}
                      />
                    )}
                  />
                </div>

                <div className="flex items-start justify-between gap-4 rounded-md border border-border bg-surface/60 p-4">
                  <div className="space-y-1">
                    <Label
                      htmlFor="provider-is-published"
                      className="cursor-pointer font-semibold"
                    >
                      {tProvider("form.isPublishedLabel")}
                    </Label>
                    <p className="text-xs text-muted-foreground">
                      {tProvider("form.isPublishedHint")}
                    </p>
                  </div>
                  <Controller
                    control={control}
                    name="isPublished"
                    render={({ field }) => (
                      <Switch
                        id="provider-is-published"
                        checked={field.value}
                        onCheckedChange={field.onChange}
                        disabled={isSubmitting}
                      />
                    )}
                  />
                </div>

                <div className="rounded-lg border border-border bg-surface p-4 flex items-start gap-3">
                  <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <ShieldCheck className="size-4" aria-hidden="true" />
                  </div>
                  <div className="space-y-1">
                    <h3 className="text-xs font-semibold text-foreground">
                      {tProvider("singleAccountCalloutTitle")}
                    </h3>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {tProvider("singleAccountCalloutBody")}
                    </p>
                  </div>
                </div>

                {renderFormSaveBar()}
              </CardContent>
            </Card>
          </TabsContent>
        </form>

        {/* TAB 2 (Part B — Standalone Qualifications Manager outside nested `<form>`): */}
        {activeTab === "qualifications" && hasCreatedProfile && (
          <ProviderQualificationsManager
            locale={locale}
            initialQualifications={qualifications}
            onQualificationsChange={(updated) => setQualifications(updated)}
          />
        )}

        {/* TAB 3: Identity Verification */}
        <TabsContent value="identity" className="mt-0">
          {activeTab === "identity" && (
            <ProviderIdentityVerificationCard
              locale={locale}
              initialStatus={workspace.ownIdentityStatus ?? null}
              hasProviderProfile={hasCreatedProfile}
            />
          )}
        </TabsContent>

        {/* TAB 4: Payment Methods */}
        <TabsContent value="payments" className="mt-0">
          {activeTab === "payments" &&
            (hasCreatedProfile ? (
              <ProviderPaymentMethodsManager
                locale={locale}
                initialMethods={paymentMethods}
                onMethodsChange={(next) => setPaymentMethods(next)}
              />
            ) : (
              <Alert variant="info">
                <AlertCircle className="size-4" aria-hidden="true" />
                <AlertDescription>
                  {tProvider("onboarding.saveBasicBeforeStepNotice")}
                </AlertDescription>
              </Alert>
            ))}
        </TabsContent>

        {/* TAB 5: Portfolio */}
        <TabsContent value="portfolio" className="mt-0">
          {activeTab === "portfolio" &&
            (hasCreatedProfile ? (
              <PortfolioManager
                initialItems={[...workspace.portfolioItems]}
                locale={locale}
                providerContext={{
                  categoryName: selectedProfileCategoryName,
                  specialization:
                    watchedValues.primarySpecialization || undefined,
                  skills: watchedValues.skills ?? [],
                }}
              />
            ) : (
              <Alert variant="info">
                <AlertCircle className="size-4" aria-hidden="true" />
                <AlertDescription>
                  {tProvider("onboarding.saveBasicBeforeStepNotice")}
                </AlertDescription>
              </Alert>
            ))}
        </TabsContent>
      </Tabs>
    </div>
  );
}
