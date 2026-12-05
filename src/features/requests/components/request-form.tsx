"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Edit3,
  FileText,
  Globe,
  Info,
  MapPin,
  Send,
  ShieldCheck,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { focusFirstInvalidField } from "@/lib/form-validation";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type {
  ServiceRequest,
  ServiceRequestDeliveryType,
} from "@/types/service-request";
import { createServiceRequestAction } from "../actions/request-actions";
import {
  MAX_REQUEST_DESC_LENGTH,
  MIN_LOCATION_LENGTH,
  MIN_REQUEST_DESC_LENGTH,
} from "../lib/request-validation";
import { RequestConfirmation } from "./request-confirmation";

export interface RequestServiceContextSummary {
  title: string;
  providerName: string;
  pricingDisplay: string;
  pricingModelLabel?: string;
}

export interface RequestFormProps {
  serviceId: string;
  providerId: string;
  supportedDeliveryType?: ServiceRequestDeliveryType;
  defaultLocation?: string;
  serviceSummary?: RequestServiceContextSummary;
  locale?: Locale;
  onSuccess?: (request: ServiceRequest) => void;
  onCancel?: () => void;
}

type RequestWizardStep = "details" | "review";

export function RequestForm({
  serviceId,
  providerId,
  supportedDeliveryType = "in_person",
  defaultLocation = "",
  serviceSummary,
  locale = "ar",
  onSuccess,
  onCancel,
}: RequestFormProps) {
  const tReq = useTranslations("Requests");

  const [step, setStep] = React.useState<RequestWizardStep>("details");
  const [submittedRequest, setSubmittedRequest] =
    React.useState<ServiceRequest | null>(null);

  const [description, setDescription] = React.useState("");
  const [deliveryType, setDeliveryType] =
    React.useState<ServiceRequestDeliveryType>(
      supportedDeliveryType === "both" ? "in_person" : supportedDeliveryType,
    );
  const [location, setLocation] = React.useState(
    supportedDeliveryType === "remote" ? "" : defaultLocation,
  );

  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [generalError, setGeneralError] = React.useState<string | null>(null);
  const [existingActiveRequestId, setExistingActiveRequestId] = React.useState<
    string | null
  >(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>(
    {},
  );

  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const formRef = React.useRef<HTMLFormElement | null>(null);
  const submitLockRef = React.useRef(false);

  const isSingleDeliveryMode = supportedDeliveryType !== "both";
  const isLocationRequired =
    deliveryType === "in_person" || deliveryType === "both";
  const isRemoteSelected = deliveryType === "remote";

  const ForwardIcon = locale === "ar" ? ArrowLeft : ArrowRight;
  const BackIcon = locale === "ar" ? ArrowRight : ArrowLeft;

  const deliveryLabel =
    deliveryType === "in_person"
      ? tReq("deliveryInPerson")
      : deliveryType === "remote"
        ? tReq("deliveryRemote")
        : tReq("deliveryBoth");

  const clearFieldError = (field: string) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const scrollJourneyTop = () => {
    if (!containerRef.current || typeof window === "undefined") return;
    const prefersReduced =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    containerRef.current.scrollIntoView({
      behavior: prefersReduced ? "auto" : "smooth",
      block: "start",
    });
  };

  const validateDetailsStep = (): boolean => {
    setGeneralError(null);
    const errors: Record<string, string> = {};

    const trimmedLoc = location.trim();
    if (
      isLocationRequired &&
      (!trimmedLoc || trimmedLoc.length < MIN_LOCATION_LENGTH)
    ) {
      errors.location = tReq("locationRequiredError");
    }

    const trimmedDesc = description.trim();
    if (!trimmedDesc) {
      errors.description = tReq("validation.descriptionRequired");
    } else if (trimmedDesc.length < MIN_REQUEST_DESC_LENGTH) {
      errors.description = tReq("validation.descriptionMinLength", {
        min: MIN_REQUEST_DESC_LENGTH,
      });
    } else if (trimmedDesc.length > MAX_REQUEST_DESC_LENGTH) {
      errors.description = tReq("validation.descriptionMaxLength", {
        max: MAX_REQUEST_DESC_LENGTH,
      });
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      focusFirstInvalidField(
        formRef.current,
        ["req-location", "req-description"],
        { requireAriaInvalid: true },
      );
      return false;
    }

    setFieldErrors({});
    return true;
  };

  const handleContinueToReview = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validateDetailsStep()) return;
    setStep("review");
    scrollJourneyTop();
  };

  const handleReturnToDetails = () => {
    if (isSubmitting) return;
    setGeneralError(null);
    setStep("details");
    scrollJourneyTop();
  };

  const handleFinalSubmit = async () => {
    if (isSubmitting || submitLockRef.current) return;
    if (!validateDetailsStep()) {
      setStep("details");
      return;
    }

    submitLockRef.current = true;
    setGeneralError(null);
    setExistingActiveRequestId(null);
    const trimmedDesc = description.trim();
    const effectiveLocation = isRemoteSelected
      ? null
      : location.trim() || null;

    try {
      setIsSubmitting(true);
      const res = await createServiceRequestAction(
        {
          service_id: serviceId,
          provider_id: providerId,
          description: trimmedDesc,
          delivery_type: deliveryType,
          location: effectiveLocation,
        },
        locale,
      );

      if (!res.success) {
        if (res.error.fieldErrors) {
          const map: Record<string, string> = {};
          for (const [key, msgs] of Object.entries(res.error.fieldErrors)) {
            const first = msgs[0];
            if (first) map[key] = first;
          }
          setFieldErrors(map);
          setStep("details");
          focusFirstInvalidField(
            formRef.current,
            ["req-location", "req-description"],
            { requireAriaInvalid: true },
          );
        }
        const rawExistingId = res.error.metadata?.existingRequestId;
        if (typeof rawExistingId === "string" && rawExistingId.trim()) {
          setExistingActiveRequestId(rawExistingId.trim());
        }
        setGeneralError(
          resolveUserFacingErrorMessage(res.error, locale, {
            domainMessage: res.error.message,
            fallback: tReq("feedback.genericError"),
          }),
        );
        return;
      }

      setSubmittedRequest(res.data);
      onSuccess?.(res.data);
      scrollJourneyTop();
    } catch (err: unknown) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "RequestForm.submit",
      });
      setGeneralError(
        resolveUserFacingErrorMessage(err, locale, {
          fallback: tReq("feedback.genericError"),
        }),
      );
    } finally {
      submitLockRef.current = false;
      setIsSubmitting(false);
    }
  };

  if (submittedRequest) {
    return <RequestConfirmation request={submittedRequest} locale={locale} />;
  }

  const trimmedLength = description.trim().length;
  const hasMetMinDescription = trimmedLength >= MIN_REQUEST_DESC_LENGTH;
  const displayedLocationForReview = isRemoteSelected ? "" : location.trim();

  const stepperSteps: Array<{
    id: RequestWizardStep | "submitted";
    num: number;
    label: string;
  }> = [
    { id: "details", num: 1, label: tReq("journey.stepDetails") },
    { id: "review", num: 2, label: tReq("journey.stepReview") },
    { id: "submitted", num: 3, label: tReq("journey.stepSubmitted") },
  ];

  const postRequestRoadmap = [
    tReq("journey.roadmapStep1"),
    tReq("journey.roadmapStep2"),
    tReq("journey.roadmapStep3"),
    tReq("journey.roadmapStep4"),
  ];

  const activeStepIndex = step === "details" ? 0 : 1;

  return (
    <div
      ref={containerRef}
      data-request-journey="true"
      data-request-step={step}
      className="min-w-0 scroll-mt-24 space-y-4 sm:space-y-5"
    >
      {/* Clear 3-Stage Form Progress Indicator */}
      <nav
        aria-label={tReq("journey.stepperAriaLabel")}
        className="rounded-xl border border-border/80 bg-surface/75 px-2.5 py-2.5 sm:px-5 sm:py-3"
      >
        <ol className="grid grid-cols-3 gap-1.5 sm:gap-2">
          {stepperSteps.map((item, idx) => {
            const isCompleted = idx < activeStepIndex;
            const isCurrent = idx === activeStepIndex;
            const canClickBack = item.id === "details" && step === "review";

            const content = (
              <span className="flex flex-col sm:flex-row items-center justify-center gap-1 sm:gap-2 text-center">
                <span
                  className={cn(
                    "flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-bold font-mono transition-colors",
                    isCompleted
                      ? "border-success bg-success text-success-foreground"
                      : isCurrent
                        ? "border-primary bg-primary text-primary-foreground ring-4 ring-primary/15"
                        : "border-border bg-card text-muted-foreground",
                  )}
                >
                  {isCompleted ? (
                    <Check className="size-3.5" aria-hidden="true" />
                  ) : (
                    item.num
                  )}
                </span>
                <span
                  className={cn(
                    "text-[11px] sm:text-xs leading-tight",
                    isCurrent || isCompleted
                      ? "font-semibold text-foreground"
                      : "font-medium text-muted-foreground",
                  )}
                >
                  {item.label}
                </span>
              </span>
            );

            return (
              <li
                key={item.id}
                aria-current={isCurrent ? "step" : undefined}
                className="flex items-center justify-center"
              >
                {canClickBack ? (
                  <button
                    type="button"
                    onClick={handleReturnToDetails}
                    disabled={isSubmitting}
                    className="min-h-11 rounded-lg px-2 py-1 hover:bg-card/80 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {content}
                  </button>
                ) : (
                  <div className="px-1 py-1">{content}</div>
                )}
              </li>
            );
          })}
        </ol>
      </nav>

      {/* Compact 4-Step Post-Request Roadmap Strip */}
      <div
        aria-label={tReq("journey.postRequestRoadmapAria")}
        className="rounded-xl border border-brand/20 bg-brand-subtle/30 px-3 py-2.5 sm:px-4"
      >
        <ol className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {postRequestRoadmap.map((label, idx) => (
            <li
              key={label}
              className="flex min-w-0 items-center gap-1.5 text-[11px] text-foreground/90"
            >
              <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-brand/15 text-brand-text font-numeric text-[10px] font-bold">
                {idx + 1}
              </span>
              <span className="truncate font-medium">{label}</span>
            </li>
          ))}
        </ol>
      </div>

      {/* ================================================================= */}
      {/* STEP 1: Simplified, Grouped & Guided Request Details              */}
      {/* ================================================================= */}
      {step === "details" && (
        <Card className="border border-border/85 bg-surface shadow-xs">
          <CardHeader className="px-4 pt-4 pb-3 sm:px-6 sm:pt-6 sm:pb-4 space-y-1">
            <CardTitle className="text-base sm:text-lg font-bold text-foreground">
              {tReq("journey.detailsStepTitle")}
            </CardTitle>
            <CardDescription className="text-xs sm:text-sm leading-relaxed">
              {tReq("journey.detailsStepSubtitle")}
            </CardDescription>
          </CardHeader>

          <CardContent className="px-4 pb-4 sm:px-6 sm:pb-6">
            <form
              ref={formRef}
              onSubmit={handleContinueToReview}
              noValidate
              className="space-y-4 sm:space-y-5"
            >
              <RequiredFieldsLegend />

              {generalError && (
                <Alert variant="destructive">
                  <AlertCircle className="size-4" aria-hidden="true" />
                  <AlertDescription className="space-y-2.5">
                    <p>{generalError}</p>
                    {existingActiveRequestId && (
                      <div>
                        <Button
                          asChild
                          size="sm"
                          variant="outline"
                          className="h-8 gap-1.5 bg-background text-xs text-foreground"
                        >
                          <Link
                            href={`/customer/requests/${existingActiveRequestId}`}
                          >
                            <span>
                              {tReq("duplicateActive.viewActiveRequestButton")}
                            </span>
                            <ForwardIcon
                              className="size-3.5"
                              aria-hidden="true"
                            />
                          </Link>
                        </Button>
                      </div>
                    )}
                  </AlertDescription>
                </Alert>
              )}

              {/* Logical Group 1: Delivery Mode & Location */}
              <div className="rounded-xl border border-border/75 bg-card/60 p-3.5 sm:p-5 space-y-3.5">
                <div className="space-y-0.5">
                  <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                    <Globe
                      className="size-4 text-primary shrink-0"
                      aria-hidden="true"
                    />
                    <span>{tReq("journey.deliveryGroupTitle")}</span>
                  </h3>
                  {!isSingleDeliveryMode && (
                    <p className="text-xs text-muted-foreground">
                      {tReq("journey.deliveryGroupHint")}
                    </p>
                  )}
                </div>

                {/* Auto-simplified when service supports only 1 delivery mode */}
                {isSingleDeliveryMode ? (
                  <div
                    data-fixed-delivery-mode={deliveryType}
                    className="flex items-start gap-2.5 rounded-lg border border-primary/25 bg-primary/[0.04] px-3.5 py-3 text-xs"
                  >
                    <CheckCircle2
                      className="mt-0.5 size-4 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                    <div className="space-y-0.5">
                      <p className="font-semibold text-foreground">
                        {deliveryType === "remote"
                          ? tReq("journey.deliveryFixedRemote")
                          : tReq("journey.deliveryFixedInPerson")}
                      </p>
                      <p className="text-muted-foreground leading-relaxed">
                        {deliveryType === "remote"
                          ? tReq("journey.deliveryRemoteShortDesc")
                          : tReq("journey.deliveryInPersonShortDesc")}
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <Label
                      required
                      className="text-xs font-semibold text-foreground"
                    >
                      {tReq("deliveryModeLabel")}
                    </Label>

                    <RadioGroup
                      value={deliveryType}
                      onValueChange={(val) => {
                        const nextMode = val as ServiceRequestDeliveryType;
                        setDeliveryType(nextMode);
                        if (nextMode === "remote") {
                          clearFieldError("location");
                        } else if (!location.trim() && defaultLocation) {
                          setLocation(defaultLocation);
                        }
                      }}
                      className="grid gap-2.5 sm:grid-cols-2"
                      disabled={isSubmitting}
                    >
                      <label
                        htmlFor="del-in-person"
                        className={cn(
                          "flex items-start gap-3 rounded-xl border p-3.5 transition-colors cursor-pointer",
                          deliveryType === "in_person"
                            ? "border-primary bg-primary/[0.06] ring-1 ring-primary/30"
                            : "border-border bg-card hover:bg-surface/60",
                        )}
                      >
                        <RadioGroupItem
                          value="in_person"
                          id="del-in-person"
                          className="mt-0.5 shrink-0"
                        />
                        <div className="space-y-0.5 min-w-0">
                          <span className="text-sm font-semibold text-foreground block">
                            {tReq("deliveryInPerson")}
                          </span>
                          <span className="text-xs text-muted-foreground leading-relaxed block">
                            {tReq("journey.deliveryInPersonShortDesc")}
                          </span>
                        </div>
                      </label>

                      <label
                        htmlFor="del-remote"
                        className={cn(
                          "flex items-start gap-3 rounded-xl border p-3.5 transition-colors cursor-pointer",
                          deliveryType === "remote"
                            ? "border-primary bg-primary/[0.06] ring-1 ring-primary/30"
                            : "border-border bg-card hover:bg-surface/60",
                        )}
                      >
                        <RadioGroupItem
                          value="remote"
                          id="del-remote"
                          className="mt-0.5 shrink-0"
                        />
                        <div className="space-y-0.5 min-w-0">
                          <span className="text-sm font-semibold text-foreground block">
                            {tReq("deliveryRemote")}
                          </span>
                          <span className="text-xs text-muted-foreground leading-relaxed block">
                            {tReq("journey.deliveryRemoteShortDesc")}
                          </span>
                        </div>
                      </label>
                    </RadioGroup>
                  </div>
                )}

                {/* Conditional Location Control (WP03): completely hidden for remote requests; required for on-site/hybrid */}
                {isRemoteSelected ? (
                  <div
                    data-remote-location-omitted="true"
                    className="flex items-start gap-2 rounded-lg border border-dashed border-border bg-surface/60 px-3 py-2.5 text-xs text-muted-foreground leading-relaxed"
                  >
                    <Globe
                      className="mt-0.5 size-3.5 shrink-0 text-primary"
                      aria-hidden="true"
                    />
                    <span>{tReq("journey.locationNotNeededRemote")}</span>
                  </div>
                ) : (
                  <div className="space-y-2 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label
                        htmlFor="req-location"
                        required={isLocationRequired}
                        className="text-sm font-medium"
                      >
                        {tReq("locationLabel")}
                      </Label>

                      {defaultLocation && location === defaultLocation ? (
                        <Badge
                          variant="secondary"
                          className="text-[10px] font-medium"
                        >
                          {tReq("prefilledNotice")}
                        </Badge>
                      ) : null}
                    </div>

                    <div className="relative">
                      <MapPin
                        className="absolute start-3 top-3.5 size-4 text-muted-foreground/60"
                        aria-hidden="true"
                      />
                      <Input
                        id="req-location"
                        name="location"
                        value={location}
                        onChange={(e) => {
                          setLocation(e.target.value);
                          clearFieldError("location");
                        }}
                        placeholder={tReq("locationPlaceholder")}
                        disabled={isSubmitting}
                        className="min-h-11 ps-9"
                        aria-required={isLocationRequired || undefined}
                        aria-invalid={Boolean(fieldErrors.location)}
                        aria-describedby={
                          fieldErrors.location
                            ? "req-location-error"
                            : "req-location-hint"
                        }
                      />
                    </div>

                    {fieldErrors.location ? (
                      <FormFieldError
                        id="req-location-error"
                        message={fieldErrors.location}
                      />
                    ) : (
                      <p
                        id="req-location-hint"
                        className="text-xs text-muted-foreground leading-relaxed"
                      >
                        {tReq("journey.locationWhyNeeded")}
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* Logical Group 2: Project Description & Helpful Tips */}
              <div className="rounded-xl border border-border/75 bg-card/60 p-3.5 sm:p-5 space-y-3">
                <div className="space-y-1">
                  <Label
                    htmlFor="req-description"
                    required
                    className="text-sm font-semibold text-foreground inline-flex items-center gap-1.5"
                  >
                    <FileText
                      className="size-4 text-primary shrink-0"
                      aria-hidden="true"
                    />
                    <span>{tReq("descriptionLabel")}</span>
                  </Label>

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[11px] text-muted-foreground">
                    <span>{tReq("journey.descriptionHelpTitle")}</span>
                    <span className="rounded-full border border-border/80 bg-surface px-2 py-0.5">
                      {tReq("journey.descriptionTipGoal")}
                    </span>
                    <span className="rounded-full border border-border/80 bg-surface px-2 py-0.5">
                      {tReq("journey.descriptionTipTiming")}
                    </span>
                    <span className="rounded-full border border-border/80 bg-surface px-2 py-0.5">
                      {tReq("journey.descriptionTipNotes")}
                    </span>
                  </div>
                </div>

                <Textarea
                  id="req-description"
                  name="description"
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    clearFieldError("description");
                  }}
                  placeholder={tReq("descriptionPlaceholder")}
                  disabled={isSubmitting}
                  rows={4}
                  maxLength={MAX_REQUEST_DESC_LENGTH}
                  aria-required="true"
                  aria-invalid={Boolean(fieldErrors.description)}
                  aria-describedby={
                    fieldErrors.description
                      ? "req-description-error"
                      : "req-description-hint"
                  }
                />

                <div className="flex justify-between items-start gap-2 text-xs text-muted-foreground">
                  <div className="min-w-0 flex-1">
                    {fieldErrors.description ? (
                      <FormFieldError
                        id="req-description-error"
                        message={fieldErrors.description}
                      />
                    ) : (
                      <span
                        id="req-description-hint"
                        className={cn(
                          "inline-flex items-center gap-1",
                          hasMetMinDescription && "text-success-subtle-foreground",
                        )}
                      >
                        {hasMetMinDescription && (
                          <CheckCircle2
                            className="size-3.5 shrink-0"
                            aria-hidden="true"
                          />
                        )}
                        <span>
                          {tReq("minCharactersHint", {
                            min: MIN_REQUEST_DESC_LENGTH,
                          })}
                        </span>
                      </span>
                    )}
                  </div>
                  <span className="shrink-0 font-mono tabular-nums">
                    {description.length}/{MAX_REQUEST_DESC_LENGTH}
                  </span>
                </div>
              </div>

              {/* Next-Step Expectation + Touch-Friendly Action Bar */}
              <div className="space-y-3 pt-2 border-t border-border/80">
                <p className="flex items-start gap-2 text-xs text-muted-foreground leading-relaxed">
                  <Info
                    className="mt-0.5 size-3.5 shrink-0 text-primary"
                    aria-hidden="true"
                  />
                  <span>{tReq("journey.nextStepReviewHint")}</span>
                </p>

                <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5">
                  {onCancel && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={onCancel}
                      disabled={isSubmitting}
                      className="w-full sm:w-auto min-h-11"
                    >
                      {tReq("cancelButton")}
                    </Button>
                  )}

                  <Button
                    type="submit"
                    size="lg"
                    data-request-continue-review="true"
                    className="w-full sm:w-auto min-h-11 min-w-44 gap-2"
                  >
                    <span>{tReq("journey.continueToReview")}</span>
                    <ForwardIcon className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* ================================================================= */}
      {/* STEP 2: Pre-Submission Review & Final Confirmation                */}
      {/* ================================================================= */}
      {step === "review" && (
        <Card
          data-request-review-step="true"
          className="border border-brand/35 bg-surface shadow-xs"
        >
          <CardHeader className="px-4 pt-4 pb-3 sm:px-6 sm:pt-6 sm:pb-4 space-y-1">
            <div className="flex items-center gap-2 text-primary">
              <ClipboardCheck className="size-5 shrink-0" aria-hidden="true" />
              <CardTitle className="text-base sm:text-lg font-bold text-foreground">
                {tReq("journey.reviewStepTitle")}
              </CardTitle>
            </div>
            <CardDescription className="text-xs sm:text-sm leading-relaxed">
              {tReq("journey.reviewStepSubtitle")}
            </CardDescription>
          </CardHeader>

          <CardContent className="px-4 pb-4 sm:px-6 sm:pb-6 space-y-4 sm:space-y-5">
            {generalError && (
              <Alert variant="destructive">
                <AlertCircle className="size-4" aria-hidden="true" />
                <AlertDescription className="space-y-2.5">
                  <p>{generalError}</p>
                  {existingActiveRequestId && (
                    <div>
                      <Button
                        asChild
                        size="sm"
                        variant="outline"
                        className="h-8 gap-1.5 bg-background text-xs text-foreground"
                      >
                        <Link
                          href={`/customer/requests/${existingActiveRequestId}`}
                        >
                          <span>
                            {tReq("duplicateActive.viewActiveRequestButton")}
                          </span>
                          <ForwardIcon
                            className="size-3.5"
                            aria-hidden="true"
                          />
                        </Link>
                      </Button>
                    </div>
                  )}
                </AlertDescription>
              </Alert>
            )}

            {/* Structured Request Summary */}
            <div className="rounded-xl border border-border/80 bg-card/80 p-3.5 sm:p-5 space-y-3.5 sm:space-y-4">
              {serviceSummary && (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-2.5 sm:gap-3">
                    <div className="space-y-0.5 min-w-0 flex-1">
                      <span className="text-[11px] font-medium text-muted-foreground block">
                        {tReq("journey.reviewServiceLabel")}
                      </span>
                      <p className="text-sm font-bold text-foreground break-words">
                        {serviceSummary.title}
                      </p>
                      <p className="text-xs text-muted-foreground truncate">
                        {tReq("journey.reviewProviderLabel")}:{" "}
                        <span className="font-medium text-foreground">
                          {serviceSummary.providerName}
                        </span>
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-0.5">
                      <Badge
                        variant="secondary"
                        className="font-numeric font-bold text-xs shrink-0"
                      >
                        {serviceSummary.pricingDisplay}
                      </Badge>
                      {serviceSummary.pricingModelLabel && (
                        <span className="text-[10px] text-muted-foreground">
                          {serviceSummary.pricingModelLabel}
                        </span>
                      )}
                    </div>
                  </div>
                  <Separator />
                </>
              )}

              <div className="grid gap-4 sm:grid-cols-2 text-xs">
                <div className="space-y-1">
                  <span className="text-muted-foreground block">
                    {tReq("journey.reviewDeliveryLabel")}
                  </span>
                  <div className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                    <Globe
                      className="size-3.5 text-primary shrink-0"
                      aria-hidden="true"
                    />
                    <span>{deliveryLabel}</span>
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-muted-foreground block">
                    {tReq("journey.reviewLocationLabel")}
                  </span>
                  <div className="inline-flex items-center gap-1.5 font-semibold text-foreground">
                    <MapPin
                      className="size-3.5 text-primary shrink-0"
                      aria-hidden="true"
                    />
                    <span>
                      {displayedLocationForReview ||
                        (isRemoteSelected
                          ? tReq("journey.reviewLocationRemoteNone")
                          : tReq("notSpecified"))}
                    </span>
                  </div>
                </div>
              </div>

              <Separator />

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">
                    {tReq("journey.reviewDescriptionLabel")}
                  </span>
                  <button
                    type="button"
                    disabled={isSubmitting}
                    onClick={handleReturnToDetails}
                    className="inline-flex min-h-9 sm:min-h-0 items-center gap-1 px-1 text-xs font-semibold text-primary hover:underline cursor-pointer"
                  >
                    <Edit3 className="size-3" aria-hidden="true" />
                    <span>{tReq("journey.editDetailsButton")}</span>
                  </button>
                </div>
                <div className="rounded-lg border border-border/70 bg-surface/65 p-3 sm:p-3.5 text-sm leading-relaxed text-foreground whitespace-pre-line break-words">
                  {description.trim()}
                </div>
              </div>
            </div>

            {/* Honest Expectations Notice (No Payment Now, No Promised Acceptance) */}
            <div className="flex items-start gap-2.5 rounded-xl border border-success/35 bg-success-subtle/40 p-3.5 text-xs leading-relaxed text-foreground">
              <ShieldCheck
                className="mt-0.5 size-4 shrink-0 text-success-subtle-foreground"
                aria-hidden="true"
              />
              <div className="space-y-0.5">
                <p className="font-semibold text-success-subtle-foreground">
                  {tReq("journey.reviewWhatNextTitle")}
                </p>
                <p className="text-foreground/85">
                  {tReq("journey.reviewWhatNextBody")}
                </p>
              </div>
            </div>

            {/* Final Action Bar: Edit Details <-> Confirm & Send */}
            <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 pt-2 border-t border-border/80">
              <Button
                type="button"
                variant="outline"
                size="lg"
                disabled={isSubmitting}
                onClick={handleReturnToDetails}
                data-request-edit-details="true"
                className="w-full sm:w-auto min-h-11 gap-2"
              >
                <BackIcon className="size-4" aria-hidden="true" />
                <span>{tReq("journey.editDetailsButton")}</span>
              </Button>

              <Button
                type="button"
                size="lg"
                sheen
                isLoading={isSubmitting}
                disabled={isSubmitting}
                onClick={() => void handleFinalSubmit()}
                data-request-final-submit="true"
                className="w-full sm:w-auto min-h-11 min-w-48 gap-2"
              >
                {!isSubmitting && (
                  <Send
                    className="size-4 transition-transform duration-150 group-hover/btn:translate-x-0.5 rtl:rotate-180 rtl:group-hover/btn:-translate-x-0.5 motion-reduce:transform-none"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {isSubmitting ? tReq("submitting") : tReq("submitButton")}
                </span>
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
