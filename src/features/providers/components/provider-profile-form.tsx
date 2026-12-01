"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertCircle,
  ArrowLeft,
  Briefcase,
  CheckCircle2,
  Eye,
  FileText,
  Globe,
  MapPin,
  Plus,
  Save,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";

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
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Heading, Text } from "@/components/ui/typography";
import { ProfileImproveAssistant } from "@/features/ai/provider/components/profile-improve-assistant";
import type { ProfileImproveResult } from "@/features/ai/provider/schemas";
import type { CityCatalogItem } from "@/features/users/types";
import { ROUTES } from "@/lib/constants";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import {
  createRhfInvalidHandler,
  focusFirstInvalidField,
} from "@/lib/form-validation";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale, ProviderDeliveryPreference } from "@/types";
import { upsertProviderProfileAction } from "../actions";
import {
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
import { calculateProviderProfileCompletion } from "../utils";
import { ProviderCompletionCard } from "./provider-completion-card";
import { ProviderQualificationsManager } from "./provider-qualifications-manager";

export interface ProviderProfileFormProps {
  workspace: ProviderWorkspaceViewModel;
  categories: readonly ProviderCategoryOption[];
  citiesCatalog: readonly CityCatalogItem[];
  locale: Locale;
}

export function ProviderProfileForm({
  workspace,
  categories,
  citiesCatalog,
  locale,
}: ProviderProfileFormProps) {
  const tProvider = useTranslations("ProviderProfile");
  const tValidation = useTranslations("Validation");
  const tCommon = useTranslations("Common");
  const router = useRouter();

  const [skillInput, setSkillInput] = React.useState("");
  const [qualifications, setQualifications] = React.useState<
    readonly ProviderQualificationItem[]
  >(workspace.qualifications);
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

  const liveCompletion = React.useMemo(
    () =>
      calculateProviderProfileCompletion({
        headlineAr: watchedValues.headlineAr,
        headlineEn: watchedValues.headlineEn,
        bioAr: watchedValues.bioAr,
        bioEn: watchedValues.bioEn,
        primarySpecialization: watchedValues.primarySpecialization,
        primaryCategoryId: watchedValues.primaryCategoryId,
        skills: watchedValues.skills ?? [],
        yearsOfExperience: Number(watchedValues.yearsOfExperience) || 0,
        experienceSummary: watchedValues.experienceSummary,
        city: watchedValues.city,
        area: watchedValues.area,
        qualificationsCount: qualifications.length,
      }),
    [
      watchedValues.headlineAr,
      watchedValues.headlineEn,
      watchedValues.bioAr,
      watchedValues.bioEn,
      watchedValues.primarySpecialization,
      watchedValues.primaryCategoryId,
      watchedValues.skills,
      watchedValues.yearsOfExperience,
      watchedValues.experienceSummary,
      watchedValues.city,
      watchedValues.area,
      qualifications.length,
    ],
  );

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
  const handleInvalidSubmit = React.useMemo(
    () => createRhfInvalidHandler<UpsertProviderProfileFormValues>(formRef),
    [],
  );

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
        for (const [field, messages] of Object.entries(
          result.error.fieldErrors,
        )) {
          const firstMsg = messages?.[0];
          if (firstMsg && field in values) {
            setError(field as keyof UpsertProviderProfileFormValues, {
              type: "server",
              message: firstMsg,
            });
          }
        }
        focusFirstInvalidField(formRef.current);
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

  return (
    <div className="space-y-8">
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
          <Button asChild variant="outline" size="sm">
            <Link href={ROUTES.provider.root}>
              <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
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

      {/* Single Account Business Rule Callout */}
      <FadeIn>
        <div className="rounded-lg border border-border bg-surface p-4 flex items-start gap-3">
          <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <ShieldCheck className="size-5" aria-hidden="true" />
          </div>
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-foreground">
              {tProvider("singleAccountCalloutTitle")}
            </h3>
            <p className="text-xs text-muted-foreground leading-relaxed">
              {tProvider("singleAccountCalloutBody")}
            </p>
          </div>
        </div>
      </FadeIn>

      {/* Live Completion Progress */}
      <FadeIn delay={0.04}>
        <ProviderCompletionCard completion={liveCompletion} />
      </FadeIn>

      {/* AI Provider Profile Improvement Assistant */}
      <FadeIn delay={0.06}>
        <ProfileImproveAssistant
          locale={locale}
          profileSnapshot={{
            displayName: watchedValues.displayName ?? "",
            primaryCategoryName:
              categories.find((c) => c.id === watchedValues.primaryCategoryId)
                ?.nameAr ?? "",
            primarySpecialization: watchedValues.primarySpecialization ?? "",
            headlineAr: watchedValues.headlineAr ?? "",
            headlineEn: watchedValues.headlineEn ?? "",
            bioAr: watchedValues.bioAr ?? "",
            bioEn: watchedValues.bioEn ?? "",
            experienceSummary: watchedValues.experienceSummary ?? "",
            yearsOfExperience: Number(watchedValues.yearsOfExperience) || 0,
            skills: [...(watchedValues.skills ?? [])],
            city: watchedValues.city ?? "",
            area: watchedValues.area ?? "",
            qualificationsCount: qualifications.length,
          }}
          onApplyProfileSuggestion={(suggestion: Partial<ProfileImproveResult>) => {
            setProfileAiUndoSnapshot({
              headlineAr: watchedValues.headlineAr ?? "",
              headlineEn: watchedValues.headlineEn ?? "",
              bioAr: watchedValues.bioAr ?? "",
              bioEn: watchedValues.bioEn ?? "",
              experienceSummary: watchedValues.experienceSummary ?? "",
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
              setValue("experienceSummary", suggestion.experienceSummary, opts);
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
            setValue("headlineAr", profileAiUndoSnapshot.headlineAr, opts);
            setValue("headlineEn", profileAiUndoSnapshot.headlineEn, opts);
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
      </FadeIn>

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

      <form
        ref={formRef}
        onSubmit={handleSubmit(onSubmit, handleInvalidSubmit)}
        noValidate
        className="space-y-6"
      >
        <RequiredFieldsLegend />

        {/* 1. Professional Identity & Specialization */}
        <FadeIn delay={0.08}>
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
            <CardContent className="space-y-5">
              <div className="grid gap-5 sm:grid-cols-2">
                <div className="space-y-2">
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
              </div>
            </CardContent>
          </Card>
        </FadeIn>

        {/* 2. Headline & Professional Biography */}
        <FadeIn delay={0.12}>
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
                  <Label htmlFor="provider-bio-ar" required>
                    {tProvider("form.bioArLabel")}
                  </Label>
                  <Textarea
                    id="provider-bio-ar"
                    rows={5}
                    dir="rtl"
                    placeholder={tProvider("form.bioArPlaceholder")}
                    disabled={isSubmitting}
                    aria-required="true"
                    aria-invalid={Boolean(errors.bioAr)}
                    aria-describedby={
                      errors.bioAr ? "provider-bio-ar-error" : undefined
                    }
                    {...register("bioAr")}
                  />
                  <FormFieldError
                    id="provider-bio-ar-error"
                    message={errors.bioAr?.message}
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor="provider-bio-en">
                    {tProvider("form.bioEnLabel")}
                  </Label>
                  <Textarea
                    id="provider-bio-en"
                    rows={5}
                    dir="ltr"
                    placeholder={tProvider("form.bioEnPlaceholder")}
                    disabled={isSubmitting}
                    aria-invalid={Boolean(errors.bioEn)}
                    aria-describedby={
                      errors.bioEn ? "provider-bio-en-error" : undefined
                    }
                    {...register("bioEn")}
                  />
                  <FormFieldError
                    id="provider-bio-en-error"
                    message={errors.bioEn?.message}
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        </FadeIn>

        {/* 3. Experience & Core Skills */}
        <FadeIn delay={0.16}>
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <Sparkles className="size-5" aria-hidden="true" />
                </div>
                <div>
                  <CardTitle>{tProvider("form.experienceSkillsTitle")}</CardTitle>
                  <CardDescription>
                    {tProvider("form.experienceSkillsDesc")}
                  </CardDescription>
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
                <Label htmlFor="provider-experience-summary">
                  {tProvider("form.experienceSummaryLabel")}
                </Label>
                <Textarea
                  id="provider-experience-summary"
                  rows={3}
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
                <FormFieldError
                  id="provider-experience-summary-error"
                  message={errors.experienceSummary?.message}
                />
              </div>

              {/* Interactive Skills Tag Manager */}
              <div className="space-y-3">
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
        </FadeIn>

        {/* 4. Location & Service Delivery Preferences ('in_person' | 'remote' | 'both') */}
        <FadeIn delay={0.2}>
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <MapPin className="size-5" aria-hidden="true" />
                </div>
                <div>
                  <CardTitle>{tProvider("form.locationDeliveryTitle")}</CardTitle>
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

              {/* Service Delivery Preferences: Strictly In-person, Remote, or Both */}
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
            </CardContent>
          </Card>
        </FadeIn>

        {/* 5. Availability & Profile Visibility */}
        <FadeIn delay={0.24}>
          <Card>
            <CardHeader>
              <div className="flex items-center gap-2.5">
                <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                  <Globe className="size-5" aria-hidden="true" />
                </div>
                <div>
                  <CardTitle>{tProvider("form.visibilitySectionTitle")}</CardTitle>
                  <CardDescription>
                    {tProvider("form.visibilitySectionDesc")}
                  </CardDescription>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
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
            </CardContent>
          </Card>
        </FadeIn>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <Button
            asChild
            type="button"
            variant="outline"
            disabled={isSubmitting}
          >
            <Link href={ROUTES.provider.root}>{tCommon("cancel")}</Link>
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
      </form>

      {/* 6. Qualifications & Private Supporting Documents Manager */}
      {hasCreatedProfile && (
        <FadeIn delay={0.28}>
          <ProviderQualificationsManager
            locale={locale}
            initialQualifications={qualifications}
            onQualificationsChange={(updated) => setQualifications(updated)}
          />
        </FadeIn>
      )}
    </div>
  );
}
