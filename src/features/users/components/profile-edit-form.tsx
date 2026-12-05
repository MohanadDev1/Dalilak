"use client";

import * as React from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Globe,
  KeyRound,
  Lock,
  Mail,
  MapPin,
  Save,
  ShieldAlert,
  ShieldCheck,
  User,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Controller, useForm } from "react-hook-form";

import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Heading, Text } from "@/components/ui/typography";
import { ROUTES } from "@/lib/constants";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import {
  createRhfInvalidHandler,
  focusFirstInvalidField,
} from "@/lib/form-validation";
import { Link, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import { updateUserProfileAction } from "../actions";
import { MAX_BIO_LENGTH } from "../constants";
import {
  createUpdateUserProfileSchema,
  type UpdateUserProfileFormValues,
} from "../schemas";
import type { CityCatalogItem, PersonalProfileViewModel } from "../types";
import { calculateProfileCompletion } from "../utils";
import { AvatarUploadField } from "./avatar-upload-field";
import { ChangePasswordCard } from "./change-password-card";
import { ProfileCompletionCard } from "./profile-completion-card";

export interface ProfileEditFormProps {
  profile: PersonalProfileViewModel;
  citiesCatalog: readonly CityCatalogItem[];
  locale: Locale;
}

export function ProfileEditForm({
  profile,
  citiesCatalog,
  locale,
}: ProfileEditFormProps) {
  const tProfile = useTranslations("UserProfile");
  const tValidation = useTranslations("Validation");
  const tCommon = useTranslations("Common");
  const tAuth = useTranslations("Authentication");
  const router = useRouter();

  const [currentAvatarUrl, setCurrentAvatarUrl] = React.useState<string | null>(
    profile.avatarUrl,
  );
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [isUpdateSuccess, setIsUpdateSuccess] = React.useState(false);

  const schema = React.useMemo(
    () =>
      createUpdateUserProfileSchema({
        required: tValidation("required"),
        invalidEmail: tValidation("invalidEmail"),
        fullNameMinLength: tValidation("fullNameMinLength"),
        fullNameMaxLength: tValidation("fullNameMaxLength"),
        bioMaxLength: tValidation("bioMaxLength"),
        cityMinLength: tValidation("cityMinLength"),
        cityMaxLength: tValidation("cityMaxLength"),
        areaMinLength: tValidation("areaMinLength"),
        areaMaxLength: tValidation("areaMaxLength"),
        invalidPhone: tValidation("invalidPhone"),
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
  } = useForm<UpdateUserProfileFormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      fullName: profile.fullName,
      bio: profile.bio ?? "",
      city: profile.city ?? "",
      area: profile.area ?? "",
      phone: profile.phone ?? "",
      contactEmail: profile.contactEmail ?? "",
      isPhoneVisible: profile.isPhoneVisible,
      isEmailVisible: profile.isEmailVisible,
      preferredLocale: profile.preferredLocale,
    },
  });

  const watchedValues = watch();

  const liveCompletion = React.useMemo(
    () =>
      calculateProfileCompletion({
        fullName: watchedValues.fullName,
        avatarUrl: currentAvatarUrl,
        bio: watchedValues.bio,
        city: watchedValues.city,
        area: watchedValues.area,
        phone: watchedValues.phone,
        contactEmail: watchedValues.contactEmail,
      }),
    [
      watchedValues.fullName,
      currentAvatarUrl,
      watchedValues.bio,
      watchedValues.city,
      watchedValues.area,
      watchedValues.phone,
      watchedValues.contactEmail,
    ],
  );

  const selectedCityCatalog = React.useMemo(() => {
    const trimmedCity = (watchedValues.city ?? "").trim().toLowerCase();
    if (!trimmedCity) {
      return undefined;
    }
    return citiesCatalog.find(
      (item) =>
        item.nameAr.toLowerCase() === trimmedCity ||
        item.nameEn.toLowerCase() === trimmedCity ||
        item.slug === trimmedCity,
    );
  }, [citiesCatalog, watchedValues.city]);

  const formRef = React.useRef<HTMLFormElement | null>(null);
  const handleInvalidSubmit = React.useMemo(
    () => createRhfInvalidHandler<UpdateUserProfileFormValues>(formRef),
    [],
  );

  const onSubmit = async (values: UpdateUserProfileFormValues) => {
    setServerError(null);
    setIsUpdateSuccess(false);

    let result;
    try {
      result = await updateUserProfileAction(values, locale, profile.id);
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "ProfileEditForm.submit",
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
            setError(field as keyof UpdateUserProfileFormValues, {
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

    setIsUpdateSuccess(true);
    router.refresh();
  };

  const bioLength = (watchedValues.bio ?? "").length;

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <Heading variant="page">{tProfile("editPageTitle")}</Heading>
          <Text variant="muted">{tProfile("editPageSubtitle")}</Text>
        </div>

        <Button asChild variant="outline" size="sm">
          <Link href={ROUTES.profile.root}>
            <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
            <span>{tProfile("backToProfileButton")}</span>
          </Link>
        </Button>
      </div>

      {/* Live Profile Completion Tracker */}
      <ProfileCompletionCard completion={liveCompletion} />

      {/* Account Settings Section Jump Navigation */}
      <nav
        aria-label={tProfile("editPageTitle")}
        data-account-settings-nav="true"
        className="flex flex-nowrap overflow-x-auto sm:flex-wrap items-center gap-1.5 rounded-xl border border-border/80 bg-surface/65 p-1.5 text-xs"
      >
        {[
          { id: "personal-info", label: tProfile("sections.personalInfoTitle"), icon: User },
          { id: "contact-info", label: tProfile("sections.contactInfoTitle"), icon: Mail },
          { id: "privacy", label: tProfile("sections.privacyTitle"), icon: Lock },
          { id: "language", label: tProfile("sections.languageTitle"), icon: Globe },
          { id: "security", label: tProfile("sections.securityTitle"), icon: KeyRound },
          { id: "trust-center", label: tProfile("sections.trustCenterTitle"), icon: ShieldAlert },
        ].map((sec) => {
          const Icon = sec.icon;
          return (
            <a
              key={sec.id}
              href={`#${sec.id}`}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium text-muted-foreground transition-colors hover:bg-card hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Icon className="size-3.5 text-brand shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap">{sec.label}</span>
            </a>
          );
        })}
      </nav>

      {serverError && (
        <Alert variant="destructive">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{serverError}</AlertDescription>
        </Alert>
      )}

      {isUpdateSuccess && (
        <Alert variant="success">
          <CheckCircle2 aria-hidden="true" />
          <AlertTitle>{tProfile("feedback.updateSuccessTitle")}</AlertTitle>
          <AlertDescription>
            {tProfile("feedback.updateSuccessDescription")}
          </AlertDescription>
        </Alert>
      )}

      {/* 1. Personal Information — Avatar Upload */}
      <Card id="personal-info" className="scroll-mt-24">
        <CardHeader>
          <CardTitle>{tProfile("avatar.sectionTitle")}</CardTitle>
          <CardDescription>{tProfile("avatar.sectionDesc")}</CardDescription>
        </CardHeader>
        <CardContent>
          <AvatarUploadField
            locale={locale}
            fullName={watchedValues.fullName || profile.fullName}
            initialAvatarUrl={profile.avatarUrl}
            disabled={isSubmitting}
            onAvatarChange={(newUrl) => setCurrentAvatarUrl(newUrl)}
          />
        </CardContent>
      </Card>

      {/* 2. Personal Information, Contact Information, Privacy & Language Form */}
      <form
        ref={formRef}
        onSubmit={handleSubmit(onSubmit, handleInvalidSubmit)}
        noValidate
        className="space-y-6"
      >
        <RequiredFieldsLegend />

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                <User className="size-5" aria-hidden="true" />
              </div>
              <div>
                <CardTitle>{tProfile("sections.personalInfoTitle")}</CardTitle>
                <CardDescription>
                  {tProfile("sections.personalInfoDesc")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="profile-full-name" required>
                {tAuth("fullNameLabel")}
              </Label>
              <Input
                id="profile-full-name"
                type="text"
                autoComplete="name"
                placeholder={tAuth("fullNamePlaceholder")}
                disabled={isSubmitting}
                aria-required="true"
                aria-invalid={Boolean(errors.fullName)}
                aria-describedby={
                  errors.fullName ? "profile-full-name-error" : undefined
                }
                {...register("fullName")}
              />
              <FormFieldError
                id="profile-full-name-error"
                message={errors.fullName?.message}
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label htmlFor="profile-bio">
                  {tProfile("sections.bioLabel")}
                </Label>
                <span
                  className={cn(
                    "font-mono text-xs",
                    bioLength > MAX_BIO_LENGTH
                      ? "text-destructive font-semibold"
                      : "text-muted-foreground",
                  )}
                >
                  {bioLength} / {MAX_BIO_LENGTH}
                </span>
              </div>
              <Textarea
                id="profile-bio"
                rows={4}
                placeholder={tProfile("sections.bioPlaceholder")}
                disabled={isSubmitting}
                aria-invalid={Boolean(errors.bio)}
                aria-describedby={
                  errors.bio ? "profile-bio-error" : "profile-bio-hint"
                }
                {...register("bio")}
              />
              {errors.bio ? (
                <FormFieldError
                  id="profile-bio-error"
                  message={errors.bio.message}
                />
              ) : (
                <p
                  id="profile-bio-hint"
                  className="text-xs text-muted-foreground"
                >
                  {tProfile("sections.bioHint")}
                </p>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Geographic Information */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                <MapPin className="size-5" aria-hidden="true" />
              </div>
              <div>
                <CardTitle>{tProfile("sections.locationTitle")}</CardTitle>
                <CardDescription>
                  {tProfile("sections.locationDesc")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-2.5">
                <Label htmlFor="profile-city">
                  {tProfile("sections.cityLabel")}
                </Label>
                <Input
                  id="profile-city"
                  type="text"
                  placeholder={tProfile("sections.cityPlaceholder")}
                  disabled={isSubmitting}
                  aria-invalid={Boolean(errors.city)}
                  aria-describedby={
                    errors.city ? "profile-city-error" : undefined
                  }
                  {...register("city")}
                />
                <FormFieldError
                  id="profile-city-error"
                  message={errors.city?.message}
                />

                <div className="flex flex-wrap gap-1.5 pt-1">
                  {citiesCatalog.map((cityItem) => {
                    const displayLabel =
                      locale === "ar" ? cityItem.nameAr : cityItem.nameEn;
                    const isSelected =
                      (watchedValues.city ?? "").trim() === displayLabel;
                    return (
                      <button
                        key={cityItem.slug}
                        type="button"
                        disabled={isSubmitting}
                        onClick={() =>
                          setValue("city", displayLabel, {
                            shouldValidate: true,
                            shouldDirty: true,
                          })
                        }
                        className={cn(
                          "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          isSelected
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-surface text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {displayLabel}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2.5">
                <Label htmlFor="profile-area">
                  {tProfile("sections.areaLabel")}
                </Label>
                <Input
                  id="profile-area"
                  type="text"
                  placeholder={tProfile("sections.areaPlaceholder")}
                  disabled={isSubmitting}
                  aria-invalid={Boolean(errors.area)}
                  aria-describedby={
                    errors.area ? "profile-area-error" : "profile-area-hint"
                  }
                  {...register("area")}
                />
                {errors.area ? (
                  <FormFieldError
                    id="profile-area-error"
                    message={errors.area.message}
                  />
                ) : (
                  <p
                    id="profile-area-hint"
                    className="text-xs text-muted-foreground"
                  >
                    {tProfile("sections.areaHint")}
                  </p>
                )}

                {selectedCityCatalog &&
                  selectedCityCatalog.areas.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <span className="text-[11px] font-medium text-muted-foreground">
                        {tProfile("sections.suggestedAreasLabel", {
                          city:
                            locale === "ar"
                              ? selectedCityCatalog.nameAr
                              : selectedCityCatalog.nameEn,
                        })}
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {selectedCityCatalog.areas.map((areaItem) => {
                          const areaLabel =
                            locale === "ar"
                              ? areaItem.nameAr
                              : areaItem.nameEn;
                          const isSelected =
                            (watchedValues.area ?? "").trim() === areaLabel;
                          return (
                            <button
                              key={areaItem.slug}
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
                    </div>
                  )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 2. Contact Information */}
        <Card id="contact-info" className="scroll-mt-24">
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                <Mail className="size-5" aria-hidden="true" />
              </div>
              <div>
                <CardTitle>{tProfile("sections.contactInfoTitle")}</CardTitle>
                <CardDescription>
                  {tProfile("sections.contactInfoDesc")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="profile-auth-email">
                {tProfile("sections.authEmailLabel")}
              </Label>
              <Input
                id="profile-auth-email"
                type="email"
                value={profile.authEmail}
                disabled
                readOnly
                dir="ltr"
              />
              <p className="text-xs text-muted-foreground">
                {tProfile("sections.authEmailHint")}
              </p>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="profile-contact-email">
                  {tProfile("sections.contactEmailLabel")}
                </Label>
                <Input
                  id="profile-contact-email"
                  type="email"
                  dir="ltr"
                  placeholder={tProfile("sections.contactEmailPlaceholder")}
                  disabled={isSubmitting}
                  aria-invalid={Boolean(errors.contactEmail)}
                  aria-describedby={
                    errors.contactEmail
                      ? "profile-contact-email-error"
                      : undefined
                  }
                  {...register("contactEmail")}
                />
                <FormFieldError
                  id="profile-contact-email-error"
                  message={errors.contactEmail?.message}
                />
              </div>

              <div className="space-y-2">
                <Label htmlFor="profile-phone">
                  {tProfile("sections.phoneLabel")}
                </Label>
                <Input
                  id="profile-phone"
                  type="tel"
                  dir="ltr"
                  placeholder={tProfile("sections.phonePlaceholder")}
                  disabled={isSubmitting}
                  aria-invalid={Boolean(errors.phone)}
                  aria-describedby={
                    errors.phone ? "profile-phone-error" : "profile-phone-hint"
                  }
                  {...register("phone")}
                />
                {errors.phone ? (
                  <FormFieldError
                    id="profile-phone-error"
                    message={errors.phone.message}
                  />
                ) : (
                  <p
                    id="profile-phone-hint"
                    className="text-xs text-muted-foreground"
                  >
                    {tProfile("sections.phoneHint")}
                  </p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* 3. Privacy Controls */}
        <Card id="privacy" className="scroll-mt-24">
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                <Lock className="size-5" aria-hidden="true" />
              </div>
              <div>
                <CardTitle>{tProfile("sections.privacyTitle")}</CardTitle>
                <CardDescription>
                  {tProfile("sections.privacyDesc")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-start justify-between gap-4 rounded-md border border-border bg-surface/60 p-4">
              <div className="space-y-1">
                <Label
                  htmlFor="profile-phone-privacy"
                  className="cursor-pointer font-semibold"
                >
                  {tProfile("sections.phonePrivacyLabel")}
                </Label>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {tProfile("sections.phonePrivacyHint")}
                </p>
              </div>
              <Controller
                control={control}
                name="isPhoneVisible"
                render={({ field }) => (
                  <Switch
                    id="profile-phone-privacy"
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
                  htmlFor="profile-email-privacy"
                  className="cursor-pointer font-semibold"
                >
                  {tProfile("sections.emailPrivacyLabel")}
                </Label>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {tProfile("sections.emailPrivacyHint")}
                </p>
              </div>
              <Controller
                control={control}
                name="isEmailVisible"
                render={({ field }) => (
                  <Switch
                    id="profile-email-privacy"
                    checked={field.value}
                    onCheckedChange={field.onChange}
                    disabled={isSubmitting}
                  />
                )}
              />
            </div>

            <div className="rounded-md border border-border bg-surface p-3.5 text-xs text-muted-foreground flex items-start gap-2.5">
              <ShieldCheck
                className="size-4 shrink-0 text-primary mt-0.5"
                aria-hidden="true"
              />
              <span>{tProfile("sections.publicSafetyNotice")}</span>
            </div>
          </CardContent>
        </Card>

        {/* 4. Language Preference */}
        <Card id="language" className="scroll-mt-24">
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                <Globe className="size-5" aria-hidden="true" />
              </div>
              <div>
                <CardTitle>{tProfile("sections.languageTitle")}</CardTitle>
                <CardDescription>
                  {tProfile("sections.languageDesc")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-2 max-w-sm">
            <Label htmlFor="profile-preferred-locale">
              {tProfile("preferredLanguageLabel")}
            </Label>
            <Controller
              name="preferredLocale"
              control={control}
              render={({ field }) => (
                <Select
                  value={field.value}
                  onValueChange={(value) => field.onChange(value as Locale)}
                  disabled={isSubmitting}
                >
                  <SelectTrigger
                    id="profile-preferred-locale"
                    className="min-h-11 sm:min-h-10"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ar">{tCommon("locale.ar")}</SelectItem>
                    <SelectItem value="en">{tCommon("locale.en")}</SelectItem>
                  </SelectContent>
                </Select>
              )}
            />
          </CardContent>
        </Card>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <Button
            asChild
            type="button"
            variant="outline"
            disabled={isSubmitting}
          >
            <Link href={ROUTES.profile.root}>{tCommon("cancel")}</Link>
          </Button>
          <Button type="submit" isLoading={isSubmitting} disabled={isSubmitting}>
            {!isSubmitting && <Save className="size-4" aria-hidden="true" />}
            <span>
              {isSubmitting ? tCommon("processing") : tCommon("save")}
            </span>
          </Button>
        </div>
      </form>

      <Separator />

      {/* 5. Security — Authenticated Password Change */}
      <ChangePasswordCard locale={locale} />

      {/* 6. Trust & Safety Center */}
      <Card id="trust-center" className="scroll-mt-24">
        <CardHeader>
          <div className="flex items-center gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
              <ShieldAlert className="size-5" aria-hidden="true" />
            </div>
            <div>
              <CardTitle>{tProfile("sections.trustCenterTitle")}</CardTitle>
              <CardDescription>
                {tProfile("sections.trustCenterDesc")}
              </CardDescription>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <Text variant="muted" className="text-xs leading-relaxed">
            {tProfile("sections.trustCenterBody")}
          </Text>
          <Button asChild variant="outline" size="sm" className="shrink-0 gap-1.5">
            <Link href={ROUTES.customer.trustCenter}>
              <span>{tProfile("sections.openTrustCenterCta")}</span>
              <ArrowRight
                className="size-3.5 rtl:rotate-180"
                aria-hidden="true"
              />
            </Link>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
