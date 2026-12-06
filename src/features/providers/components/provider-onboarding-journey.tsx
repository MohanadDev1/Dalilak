"use client";

import * as React from "react";
import Image from "next/image";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  Briefcase,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  ExternalLink,
  Eye,
  FileCheck2,
  FolderKanban,
  Landmark,
  LogOut,
  MapPin,
  Pencil,
  Plus,
  Rocket,
  Save,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";

import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
import { AnimatedNumber } from "@/components/shared/motion-primitives";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
import { Heading, Text } from "@/components/ui/typography";
import {
  AiWritingTriggerButton,
  DescriptionRefineToolbar,
  detectPredominantTextLanguage,
  useContextualAiField,
} from "@/features/ai/provider/components/description-refine-toolbar";
import { ProfileImproveAssistant } from "@/features/ai/provider/components/profile-improve-assistant";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import {
  ProviderIdentityVerificationCard,
  type IdentityVerificationStatus,
} from "@/features/identity-verification";
import { countValidActivePaymentMethods } from "@/features/payments/lib/payment-method-validation";
import { ProviderPaymentMethodsManager } from "@/features/payments/components/provider-payment-methods-manager";
import type { ProviderPaymentMethodItem } from "@/features/payments/types";
import { PortfolioForm } from "@/features/portfolio/components/portfolio-form";
import {
  createServiceAction,
  updateServiceAction,
} from "@/features/services/actions";
import {
  MAX_SERVICE_DESC_LENGTH,
  SERVICE_PRICING_MODELS,
  SUPPORTED_SERVICE_CURRENCIES,
} from "@/features/services/constants";
import { formatServicePrice } from "@/features/services/utils";
import type { CityCatalogItem } from "@/features/users/types";
import { ROUTES } from "@/lib/constants";
import { focusFirstInvalidField } from "@/lib/form-validation";
import { Link, useRouter } from "@/lib/i18n/navigation";
import {
  MOTION_DURATION,
  MOTION_EASING,
  REDUCED_MOTION_TRANSITION,
} from "@/lib/motion";
import { cn } from "@/lib/utils";
import { shouldBypassImageOptimization } from "@/lib/utils/image";
import type {
  Locale,
  ProviderDeliveryPreference,
  ServicePricingModel,
} from "@/types";
import type { PortfolioItem } from "@/types/portfolio";
import {
  acceptProviderTermsAction,
  publishProviderOnboardingAction,
  saveProviderOnboardingDraftAction,
} from "../actions";
import {
  MAX_EXPERIENCE_SUMMARY_LENGTH,
  MAX_PROVIDER_BIO_LENGTH,
  MAX_SKILLS_COUNT,
  MIN_DISPLAY_NAME_LENGTH,
  MIN_HEADLINE_LENGTH,
  MIN_PROVIDER_BIO_LENGTH,
  MIN_SPECIALIZATION_LENGTH,
  PROVIDER_DELIVERY_TYPES,
} from "../constants";
import {
  evaluateProviderOnboardingReadiness,
  getPreviousOnboardingStage,
  PROVIDER_ONBOARDING_STAGES,
  type ProviderOnboardingStageId,
  type ProviderRequiredFieldKey,
} from "../onboarding";
import { evaluateProviderReadiness } from "../readiness";
import type {
  ProviderQualificationItem,
  ProviderServiceSummaryItem,
  ProviderWorkspaceViewModel,
} from "../types";
import { ProviderQualificationsManager } from "./provider-qualifications-manager";
import { ProviderReadinessChecklist } from "./provider-readiness-checklist";

export interface ProviderOnboardingJourneyProps {
  workspace: ProviderWorkspaceViewModel;
  categories: readonly CategoryWithSubcategories[];
  citiesCatalog: readonly CityCatalogItem[];
  locale: Locale;
  initialStage?: ProviderOnboardingStageId;
  onSwitchToFullEditor?: () => void;
}

export function ProviderOnboardingJourney({
  workspace,
  categories,
  citiesCatalog,
  locale,
  initialStage,
  onSwitchToFullEditor,
}: ProviderOnboardingJourneyProps) {
  const tProvider = useTranslations("ProviderProfile");
  const tOnb = useTranslations("ProviderProfile.onboarding");
  const tReadiness = useTranslations("ProviderProfile.readiness");
  const tServices = useTranslations("Services");
  const tPortfolio = useTranslations("Portfolio");
  const tVal = useTranslations("Validation");
  const tFooter = useTranslations("Navigation.footer");
  const router = useRouter();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const isRtl = locale === "ar";

  // Active wizard stage (resumes automatically at first incomplete required stage!)
  const [activeStage, setActiveStage] =
    React.useState<ProviderOnboardingStageId>(
      initialStage ?? workspace.onboardingReadiness.recommendedNextStage,
    );
  const [direction, setDirection] = React.useState<1 | -1>(1);

  // Core provider draft state (pre-filled from existing personal profile / saved draft — zero re-entry)
  const [providerId, setProviderId] = React.useState<string | null>(
    workspace.providerId,
  );
  const [providerReadiness, setProviderReadiness] = React.useState(
    workspace.readiness,
  );
  const [identityStatus, setIdentityStatus] =
    React.useState<IdentityVerificationStatus>(
      workspace.identityVerificationStatus ?? "not_submitted",
    );
  const [termsAccepted, setTermsAccepted] = React.useState<boolean>(
    workspace.readiness.terms.isCurrentVersionAccepted,
  );
  const [termsAcceptedAt, setTermsAcceptedAt] = React.useState<string | null>(
    workspace.readiness.terms.acceptedAt,
  );
  const [termsConsentChecked, setTermsConsentChecked] = React.useState<boolean>(
    workspace.readiness.terms.isCurrentVersionAccepted,
  );
  const [isAcceptingTerms, setIsAcceptingTerms] = React.useState(false);

  const [paymentMethods, setPaymentMethods] = React.useState<
    readonly ProviderPaymentMethodItem[]
  >(workspace.paymentMethods);

  const [slug, setSlug] = React.useState(workspace.slug);
  const [isPublished, setIsPublished] = React.useState(workspace.isPublished);
  const [displayName, setDisplayName] = React.useState(workspace.displayName);
  const [city, setCity] = React.useState(workspace.city);
  const [area, setArea] = React.useState(workspace.area);
  const [showLocationEditor, setShowLocationEditor] = React.useState(
    !(workspace.accountCity && workspace.accountArea),
  );
  const [deliveryPreference, setDeliveryPreference] =
    React.useState<ProviderDeliveryPreference>(workspace.deliveryPreference);

  const [primaryCategoryId, setPrimaryCategoryId] = React.useState(
    workspace.primaryCategoryId,
  );
  const [primarySpecialization, setPrimarySpecialization] = React.useState(
    workspace.primarySpecialization,
  );
  const [headlineAr, setHeadlineAr] = React.useState(workspace.headlineAr);
  const [headlineEn, setHeadlineEn] = React.useState(workspace.headlineEn);
  const [bioAr, setBioAr] = React.useState(workspace.bioAr);
  const [bioEn, setBioEn] = React.useState(workspace.bioEn);
  const [skills, setSkills] = React.useState<string[]>([...workspace.skills]);
  const [skillInput, setSkillInput] = React.useState("");
  const [showAiExpertiseHelper, setShowAiExpertiseHelper] =
    React.useState(false);
  const [aiUndoSnapshot, setAiUndoSnapshot] = React.useState<{
    headlineAr: string;
    headlineEn: string;
    bioAr: string;
    bioEn: string;
    skills: string[];
  } | null>(null);

  const [yearsOfExperience, setYearsOfExperience] = React.useState<number>(
    workspace.yearsOfExperience,
  );
  const [experienceSummary, setExperienceSummary] = React.useState(
    workspace.experienceSummary,
  );
  const [qualifications, setQualifications] = React.useState<
    readonly ProviderQualificationItem[]
  >(workspace.qualifications);

  // Saved services & inline First Service form state
  const [services, setServices] = React.useState<ProviderServiceSummaryItem[]>(
    () => [...workspace.services],
  );
  const initialPrimaryService = workspace.services[0] ?? null;
  const [editingServiceId, setEditingServiceId] = React.useState<string | null>(
    initialPrimaryService?.id ?? null,
  );
  const [showServiceForm, setShowServiceForm] = React.useState<boolean>(
    workspace.services.length === 0,
  );
  const [serviceTitleAr, setServiceTitleAr] = React.useState(
    initialPrimaryService?.titleAr ?? "",
  );
  const [serviceDescriptionAr, setServiceDescriptionAr] = React.useState(
    initialPrimaryService?.descriptionAr ?? "",
  );
  const [serviceCategoryId, setServiceCategoryId] = React.useState(
    initialPrimaryService?.categoryId ||
      workspace.primaryCategoryId ||
      categories[0]?.id ||
      "",
  );
  const [serviceSubcategoryId, setServiceSubcategoryId] =
    React.useState<string>("none");
  const [servicePricingModel, setServicePricingModel] =
    React.useState<ServicePricingModel>(
      initialPrimaryService?.pricingModel ?? "fixed",
    );
  const [servicePriceAmount, setServicePriceAmount] = React.useState<string>(
    initialPrimaryService?.priceAmount !== null &&
      initialPrimaryService?.priceAmount !== undefined
      ? String(initialPrimaryService.priceAmount)
      : "",
  );
  const [serviceCurrencyCode, setServiceCurrencyCode] = React.useState<string>(
    initialPrimaryService?.currencyCode || "YER",
  );
  const [servicePricingUnit, setServicePricingUnit] = React.useState<string>(
    initialPrimaryService?.pricingUnit || "",
  );
  const [serviceDeliveryType, setServiceDeliveryType] =
    React.useState<ProviderDeliveryPreference>(
      initialPrimaryService?.deliveryType ?? workspace.deliveryPreference,
    );

  // Portfolio items state (optional per platform rules)
  const [portfolioItems, setPortfolioItems] = React.useState<PortfolioItem[]>(
    () => [...workspace.portfolioItems],
  );
  const [isPortfolioDialogOpen, setIsPortfolioDialogOpen] =
    React.useState(false);

  // Publish step state
  const [publishDraftServicesToo, setPublishDraftServicesToo] =
    React.useState(true);
  const [justPublishedResult, setJustPublishedResult] = React.useState<{
    slug: string;
    publishedServicesCount: number;
  } | null>(null);

  // Action loading, inline field errors & concise step completion toast
  const [isSaving, setIsSaving] = React.useState(false);
  const [isLeaving, setIsLeaving] = React.useState(false);
  const [isPublishing, setIsPublishing] = React.useState(false);
  const [stepErrors, setStepErrors] = React.useState<Record<string, string>>(
    {},
  );
  const [serverError, setServerError] = React.useState<string | null>(null);
  const [stepSuccessToast, setStepSuccessToast] = React.useState<string | null>(
    null,
  );

  React.useEffect(() => {
    if (primaryCategoryId && !serviceCategoryId) {
      setServiceCategoryId(primaryCategoryId);
    }
  }, [primaryCategoryId, serviceCategoryId]);

  React.useEffect(() => {
    if (!stepSuccessToast) return;
    const timer = window.setTimeout(() => setStepSuccessToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [stepSuccessToast]);

  const activePaymentMethodsCount = React.useMemo(
    () => countValidActivePaymentMethods(paymentMethods),
    [paymentMethods],
  );

  // Live authoritative WP02 readiness recomputed from current client/server state
  const liveAuthoritativeReadiness = React.useMemo(() => {
    const selectedCategoryExists = categories.some(
      (c) => c.id === primaryCategoryId,
    );
    return evaluateProviderReadiness({
      hasProviderProfile: Boolean(providerId),
      providerId,
      isAccountActive:
        workspace.readiness.mandatoryRequirements.find(
          (r) => r.key === "active_account",
        )?.status === "completed",
      accountStatus:
        workspace.readiness.mandatoryRequirements.find(
          (r) => r.key === "active_account",
        )?.status === "completed"
          ? "active"
          : "suspended",
      fullName: workspace.accountFullName,
      displayName,
      city,
      area,
      primaryCategoryId,
      isPrimaryCategoryActive: selectedCategoryExists,
      primarySpecialization,
      headlineAr,
      headlineEn,
      bioAr,
      bioEn,
      skills,
      identityVerificationStatus: identityStatus,
      identityRejectionReason:
        providerReadiness.mandatoryRequirements.find(
          (r) => r.key === "identity_verification",
        )?.detailCode === "identity_rejected"
          ? providerReadiness.mandatoryRequirements.find(
              (r) => r.key === "identity_verification",
            )?.reasonText ?? null
          : null,
      identityResubmissionInstructions:
        providerReadiness.mandatoryRequirements.find(
          (r) => r.key === "identity_verification",
        )?.detailCode === "identity_resubmission_required"
          ? providerReadiness.mandatoryRequirements.find(
              (r) => r.key === "identity_verification",
            )?.reasonText ?? null
          : null,
      providerTermsAcceptedAt: termsAccepted
        ? termsAcceptedAt ?? new Date().toISOString()
        : null,
      providerTermsVersion: termsAccepted
        ? providerReadiness.policy.currentTermsVersion
        : null,
      currentTermsVersion: providerReadiness.policy.currentTermsVersion,
      requirePaymentMethod: providerReadiness.policy.requirePaymentMethod,
      activePaymentMethodsCount,
      serviceCreationRestricted:
        providerReadiness.restrictions.serviceCreationRestricted,
      servicePublicationRestricted:
        providerReadiness.restrictions.servicePublicationRestricted,
      serviceRestrictionReason: providerReadiness.restrictions.reason,
      serviceRestrictedAt: providerReadiness.restrictions.restrictedAt,
      qualificationsCount: qualifications.length,
      portfolioCount: portfolioItems.length,
      yearsOfExperience,
      experienceSummary,
      publishedServicesCount: services.filter((s) => s.status === "published")
        .length,
      draftServicesCount: services.filter((s) => s.status === "draft").length,
      inactiveServicesCount: services.filter((s) => s.status === "inactive")
        .length,
    });
  }, [
    activePaymentMethodsCount,
    area,
    bioAr,
    bioEn,
    categories,
    city,
    displayName,
    experienceSummary,
    headlineAr,
    headlineEn,
    identityStatus,
    portfolioItems.length,
    primaryCategoryId,
    primarySpecialization,
    providerId,
    providerReadiness,
    qualifications.length,
    services,
    skills,
    termsAccepted,
    termsAcceptedAt,
    workspace.accountFullName,
    workspace.readiness.mandatoryRequirements,
    yearsOfExperience,
  ]);

  // Live, strictly field-driven onboarding progress (never circularly blocked by `firstService`)
  const liveReadiness = React.useMemo(
    () =>
      evaluateProviderOnboardingReadiness({
        displayName,
        city,
        area,
        primaryCategoryId,
        primarySpecialization,
        headlineAr,
        headlineEn,
        bioAr,
        bioEn,
        skills,
        yearsOfExperience,
        experienceSummary,
        qualificationsCount: qualifications.length,
        services,
        portfolioCount: portfolioItems.length,
        identityVerificationStatus: identityStatus,
        providerTermsAccepted: termsAccepted,
        requirePaymentMethod: providerReadiness.policy.requirePaymentMethod,
        activePaymentMethodsCount,
        isPublished,
        canCreateService: liveAuthoritativeReadiness.canCreateService,
      }),
    [
      activePaymentMethodsCount,
      area,
      bioAr,
      bioEn,
      city,
      displayName,
      experienceSummary,
      headlineAr,
      headlineEn,
      identityStatus,
      isPublished,
      liveAuthoritativeReadiness.canCreateService,
      portfolioItems.length,
      primaryCategoryId,
      primarySpecialization,
      providerReadiness.policy.requirePaymentMethod,
      qualifications.length,
      services,
      skills,
      termsAccepted,
      yearsOfExperience,
    ],
  );

  const selectedCityCatalog = React.useMemo(() => {
    const trimmedCity = city.trim().toLowerCase();
    if (!trimmedCity) return undefined;
    return citiesCatalog.find(
      (c) =>
        c.nameAr.toLowerCase() === trimmedCity ||
        c.nameEn.toLowerCase() === trimmedCity ||
        c.slug === trimmedCity,
    );
  }, [citiesCatalog, city]);

  const activeServiceCategory = React.useMemo(
    () =>
      categories.find(
        (c) => c.id === serviceCategoryId || c.slug === serviceCategoryId,
      ) ?? null,
    [categories, serviceCategoryId],
  );

  const activePrimaryCategoryObj = React.useMemo(
    () => categories.find((c) => c.id === primaryCategoryId) ?? null,
    [categories, primaryCategoryId],
  );
  const activePrimaryCategoryName = activePrimaryCategoryObj
    ? locale === "ar"
      ? activePrimaryCategoryObj.nameAr
      : activePrimaryCategoryObj.nameEn
    : undefined;
  const activeServiceCategoryName = activeServiceCategory
    ? locale === "ar"
      ? activeServiceCategory.nameAr
      : activeServiceCategory.nameEn
    : activePrimaryCategoryName;
  const activeServiceSubcategoryObj = React.useMemo(
    () =>
      (activeServiceCategory?.subcategories ?? []).find(
        (s) => s.id === serviceSubcategoryId,
      ) ?? null,
    [activeServiceCategory, serviceSubcategoryId],
  );
  const activeServiceSubcategoryName = activeServiceSubcategoryObj
    ? locale === "ar"
      ? activeServiceSubcategoryObj.nameAr
      : activeServiceSubcategoryObj.nameEn
    : undefined;

  const applyOnboardingBioAr = React.useCallback((next: string) => {
    setBioAr(next);
    setStepErrors((prev) => {
      if (!prev.bioAr) return prev;
      const copy = { ...prev };
      delete copy.bioAr;
      return copy;
    });
  }, []);
  const applyOnboardingExpSummary = React.useCallback((next: string) => {
    setExperienceSummary(next);
  }, []);
  const applyOnboardingServiceDescAr = React.useCallback((next: string) => {
    setServiceDescriptionAr(next);
    setStepErrors((prev) => {
      if (!prev.serviceDescriptionAr) return prev;
      const copy = { ...prev };
      delete copy.serviceDescriptionAr;
      return copy;
    });
  }, []);

  const onbBioAi = useContextualAiField({
    currentValue: bioAr,
    onApplyValue: applyOnboardingBioAr,
    maxChars: MAX_PROVIDER_BIO_LENGTH,
  });
  const onbExpAi = useContextualAiField({
    currentValue: experienceSummary,
    onApplyValue: applyOnboardingExpSummary,
    maxChars: MAX_EXPERIENCE_SUMMARY_LENGTH,
  });
  const onbSvcDescAi = useContextualAiField({
    currentValue: serviceDescriptionAr,
    onApplyValue: applyOnboardingServiceDescAr,
    maxChars: MAX_SERVICE_DESC_LENGTH,
  });

  const navigateToStage = (target: ProviderOnboardingStageId) => {
    const currentIdx = PROVIDER_ONBOARDING_STAGES.indexOf(activeStage);
    const targetIdx = PROVIDER_ONBOARDING_STAGES.indexOf(target);
    setDirection(targetIdx >= currentIdx ? 1 : -1);
    setStepErrors({});
    setServerError(null);
    setActiveStage(target);
  };

  const goToPreviousStage = () => {
    const prev = getPreviousOnboardingStage(activeStage);
    if (prev) {
      navigateToStage(prev);
    }
  };

  const buildDraftPayload = () => ({
    displayName: displayName.trim() || workspace.accountFullName,
    slug: slug.trim() || workspace.slug,
    primaryCategoryId: primaryCategoryId.trim(),
    primarySpecialization: primarySpecialization.trim(),
    headlineAr: headlineAr.trim(),
    headlineEn: headlineEn.trim(),
    bioAr: bioAr.trim(),
    bioEn: bioEn.trim(),
    yearsOfExperience: Number.isFinite(Number(yearsOfExperience))
      ? Math.max(0, Math.min(70, Math.trunc(Number(yearsOfExperience))))
      : 0,
    experienceSummary: experienceSummary.trim(),
    skills,
    city: city.trim(),
    area: area.trim(),
    deliveryPreference,
    isAvailable: workspace.isAvailable,
  });

  const persistProfileDraft = async (): Promise<string | null> => {
    const res = await saveProviderOnboardingDraftAction(
      buildDraftPayload(),
      locale,
    );
    if (!res.success) {
      if (res.error.fieldErrors) {
        const mapped: Record<string, string> = {};
        for (const [field, msgs] of Object.entries(res.error.fieldErrors)) {
          if (msgs?.[0]) mapped[field] = msgs[0];
        }
        setStepErrors(mapped);
      }
      setServerError(res.error.message);
      return null;
    }

    setProviderId(res.data.providerId);
    setSlug(res.data.slug);
    setIsPublished(res.data.isPublished);
    return res.data.providerId;
  };

  const handleAddSkill = () => {
    const trimmed = skillInput.trim();
    if (!trimmed) return;
    if (
      skills.length < MAX_SKILLS_COUNT &&
      !skills.some((s) => s.toLowerCase() === trimmed.toLowerCase())
    ) {
      setSkills((prev) => [...prev, trimmed]);
      setStepErrors((prev) => {
        const next = { ...prev };
        delete next.skills;
        return next;
      });
    }
    setSkillInput("");
  };

  const handleRemoveSkill = (skillToRemove: string) => {
    setSkills((prev) => prev.filter((s) => s !== skillToRemove));
  };

  // Stage 1 (`basic`) -> validate basic fields + save draft + move to `expertise`
  const handleCompleteBasicStage = async () => {
    setServerError(null);
    const errors: Record<string, string> = {};
    if (displayName.trim().length < MIN_DISPLAY_NAME_LENGTH) {
      errors.displayName = tVal("displayNameMinLength");
    }
    if (city.trim().length < 2) {
      errors.city = tVal("cityMinLength");
      setShowLocationEditor(true);
    }
    if (area.trim().length < 2) {
      errors.area = tVal("areaMinLength");
      setShowLocationEditor(true);
    }

    if (Object.keys(errors).length > 0) {
      setStepErrors(errors);
      focusFirstInvalidField(
        document,
        ["onb-display-name", "onb-city", "onb-area"],
        { requireAriaInvalid: true },
      );
      return;
    }

    setIsSaving(true);
    try {
      const ok = await persistProfileDraft();
      if (!ok) return;
      setStepSuccessToast(tOnb("toastStepSavedBasic"));
      navigateToStage("expertise");
    } finally {
      setIsSaving(false);
    }
  };

  // Stage 2 (`expertise`) -> validate expertise fields + save draft + move to `identity`
  const handleCompleteExpertiseStage = async () => {
    setServerError(null);
    const errors: Record<string, string> = {};
    if (!primaryCategoryId.trim()) {
      errors.primaryCategoryId = tOnb("errors.categoryRequired");
    }
    if (primarySpecialization.trim().length < MIN_SPECIALIZATION_LENGTH) {
      errors.primarySpecialization = tVal("specializationMinLength");
    }
    if (
      headlineAr.trim().length < MIN_HEADLINE_LENGTH &&
      headlineEn.trim().length < MIN_HEADLINE_LENGTH
    ) {
      errors.headlineAr = tVal("headlineMinLength");
    }
    if (
      bioAr.trim().length < MIN_PROVIDER_BIO_LENGTH &&
      bioEn.trim().length < MIN_PROVIDER_BIO_LENGTH
    ) {
      errors.bioAr = tVal("providerBioMinLength");
    }
    if (skills.length === 0) {
      errors.skills = tOnb("errors.skillRequired");
    }

    if (Object.keys(errors).length > 0) {
      setStepErrors(errors);
      focusFirstInvalidField(
        document,
        [
          "onb-category",
          "onb-specialization",
          "onb-headline",
          "onb-bio",
          "onb-skill-input",
        ],
        { requireAriaInvalid: true },
      );
      return;
    }

    setIsSaving(true);
    try {
      const ok = await persistProfileDraft();
      if (!ok) return;
      setServiceCategoryId((prev) => prev || primaryCategoryId);
      setServiceDeliveryType(deliveryPreference);
      setStepSuccessToast(tOnb("toastStepSavedExpertise"));
      navigateToStage("identity");
    } finally {
      setIsSaving(false);
    }
  };

  // Stage 4 (`terms`) -> accept mandatory provider terms server-side + move to `payment`
  const handleAcceptTermsAndContinue = async () => {
    setServerError(null);
    if (termsAccepted) {
      navigateToStage("payment");
      return;
    }

    if (!termsConsentChecked) {
      setStepErrors({ termsConsent: tReadiness("termsCheckboxLabel") });
      return;
    }

    setIsAcceptingTerms(true);
    try {
      if (!providerId) {
        const draftOk = await persistProfileDraft();
        if (!draftOk) return;
      }

      const res = await acceptProviderTermsAction(
        providerReadiness.policy.currentTermsVersion,
        locale,
      );
      if (!res.success) {
        setServerError(res.error.message);
        return;
      }

      setTermsAccepted(true);
      setTermsAcceptedAt(res.data.acceptedAt);
      setProviderReadiness(res.data.readiness);
      setStepSuccessToast(tReadiness("termsAcceptedSuccess"));
      navigateToStage("payment");
    } finally {
      setIsAcceptingTerms(false);
    }
  };

  // Stage 6 (`optional`) -> save optional experience details + advance to `readiness`
  const handleCompleteOptionalStage = async () => {
    setServerError(null);
    setStepErrors({});
    setIsSaving(true);
    try {
      if (providerId) {
        const ok = await persistProfileDraft();
        if (!ok) return;
      }
      setStepSuccessToast(tOnb("toastStepSavedExperience"));
      navigateToStage("readiness");
    } finally {
      setIsSaving(false);
    }
  };

  // Stage 8 (`service`) -> Save first service (unlocked once WP02 `canCreateService` is true)
  const handleSaveServiceStep = async (goToDashboardAfterSave: boolean) => {
    setServerError(null);
    const errors: Record<string, string> = {};

    const trimmedTitle = serviceTitleAr.trim();
    const trimmedDesc = serviceDescriptionAr.trim();
    const isCustomQuote = servicePricingModel === "custom_quote";
    const trimmedPrice = servicePriceAmount.trim();
    const parsedPrice = trimmedPrice === "" ? null : Number(trimmedPrice);

    if (trimmedTitle.length < 3) {
      errors.serviceTitleAr = tVal("serviceTitleMinLength");
    }
    if (trimmedDesc.length < 15) {
      errors.serviceDescriptionAr = tVal("serviceDescMinLength");
    }
    if (!serviceCategoryId.trim()) {
      errors.serviceCategoryId = tVal("serviceCategoryRequired");
    }
    if (parsedPrice === null) {
      if (!isCustomQuote) {
        errors.servicePriceAmount = tVal("servicePriceInvalid");
      }
    } else if (!Number.isFinite(parsedPrice) || parsedPrice < 0) {
      errors.servicePriceAmount = tVal("servicePriceInvalid");
    }

    if (Object.keys(errors).length > 0) {
      setStepErrors(errors);
      focusFirstInvalidField(
        document,
        [
          "onb-svc-title",
          "onb-svc-category",
          "onb-svc-desc",
          "onb-svc-price",
        ],
        { requireAriaInvalid: true },
      );
      return;
    }

    setIsSaving(true);
    try {
      if (!providerId) {
        const draftOk = await persistProfileDraft();
        if (!draftOk) return;
      }

      const formData = new FormData();
      formData.set("titleAr", trimmedTitle);
      formData.set("titleEn", "");
      formData.set("descriptionAr", trimmedDesc);
      formData.set("descriptionEn", "");
      formData.set("categoryId", serviceCategoryId.trim());
      formData.set("subcategoryId", serviceSubcategoryId || "none");
      formData.set("pricingModel", servicePricingModel);
      formData.set(
        "priceAmount",
        parsedPrice === null ? "" : String(parsedPrice),
      );
      formData.set("currencyCode", serviceCurrencyCode || "YER");
      formData.set("pricingUnit", servicePricingUnit.trim());
      formData.set("deliveryType", serviceDeliveryType);
      formData.set("city", city.trim());
      formData.set("area", area.trim());

      const existingSvc = editingServiceId
        ? services.find((s) => s.id === editingServiceId)
        : null;
      const targetStatus =
        isPublished && liveAuthoritativeReadiness.canPublishService
          ? "published"
          : existingSvc?.status === "published" &&
              liveAuthoritativeReadiness.canPublishService
            ? "published"
            : "draft";
      formData.set("status", targetStatus);

      const res = editingServiceId
        ? await updateServiceAction(editingServiceId, formData, locale)
        : await createServiceAction(formData, locale);

      if (!res.success) {
        if (res.error.fieldErrors) {
          const mapped: Record<string, string> = {};
          for (const [k, msgs] of Object.entries(res.error.fieldErrors)) {
            if (msgs?.[0]) {
              if (k === "titleAr") mapped.serviceTitleAr = msgs[0];
              else if (k === "descriptionAr")
                mapped.serviceDescriptionAr = msgs[0];
              else if (k === "categoryId") mapped.serviceCategoryId = msgs[0];
              else if (k === "priceAmount") mapped.servicePriceAmount = msgs[0];
              else mapped[k] = msgs[0];
            }
          }
          setStepErrors(mapped);
        }
        setServerError(res.error.message);
        return;
      }

      const savedId = res.data.serviceId;
      const updatedItem: ProviderServiceSummaryItem = {
        id: savedId,
        slug: existingSvc?.slug ?? savedId,
        categoryId: serviceCategoryId.trim(),
        titleAr: trimmedTitle,
        titleEn: null,
        descriptionAr: trimmedDesc,
        descriptionEn: null,
        pricingModel: servicePricingModel,
        priceAmount: parsedPrice,
        currencyCode: serviceCurrencyCode || "YER",
        pricingUnit: servicePricingUnit.trim() || null,
        deliveryMode:
          serviceDeliveryType === "remote"
            ? "remote"
            : serviceDeliveryType === "in_person"
              ? "onsite"
              : "hybrid",
        deliveryType: serviceDeliveryType,
        city: city.trim() || null,
        area: area.trim() || null,
        status: targetStatus,
      };

      setServices((prev) => {
        const exists = prev.some((s) => s.id === savedId);
        return exists
          ? prev.map((s) => (s.id === savedId ? updatedItem : s))
          : [updatedItem, ...prev];
      });
      setEditingServiceId(savedId);
      setShowServiceForm(false);
      setStepErrors({});
      setStepSuccessToast(
        targetStatus === "draft"
          ? tOnb("toastServiceDraftSaved")
          : tOnb("toastServiceUpdated"),
      );

      if (goToDashboardAfterSave) {
        router.push(ROUTES.provider.dashboard);
        router.refresh();
      }
    } finally {
      setIsSaving(false);
    }
  };

  // Save draft & leave directly to `/provider/dashboard` (if profile exists) or `/customer/dashboard` — NEVER to legacy `/workspace`!
  const handleSaveDraftAndLeave = async () => {
    setServerError(null);
    setIsLeaving(true);
    try {
      const canPersistBasic =
        displayName.trim().length >= MIN_DISPLAY_NAME_LENGTH;
      const savedProviderId = canPersistBasic
        ? await persistProfileDraft()
        : null;
      const targetProviderId = savedProviderId ?? providerId;
      router.push(
        targetProviderId ? ROUTES.provider.dashboard : ROUTES.customer.dashboard,
      );
      router.refresh();
    } finally {
      setIsLeaving(false);
    }
  };

  // Stage 7 (`readiness`) -> Publish provider profile (never circularly blocked by `firstService`!)
  const handlePublishNow = async () => {
    if (!liveAuthoritativeReadiness.canPublishService) {
      setServerError(tReadiness("publishServiceBlockedMessage"));
      return;
    }

    setServerError(null);
    setIsPublishing(true);
    try {
      const draftOk = await persistProfileDraft();
      if (!draftOk) return;

      const res = await publishProviderOnboardingAction(
        { publishDraftServices: publishDraftServicesToo },
        locale,
      );

      if (!res.success) {
        setServerError(res.error.message);
        return;
      }

      setIsPublished(true);
      setJustPublishedResult(res.data);
      if (publishDraftServicesToo) {
        setServices((prev) =>
          prev.map((s) =>
            s.status === "draft" ? { ...s, status: "published" } : s,
          ),
        );
      }
      setStepSuccessToast(tOnb("toastPublishedSuccess"));
      router.refresh();
    } finally {
      setIsPublishing(false);
    }
  };

  const getStageLabel = (stageId: ProviderOnboardingStageId): string => {
    switch (stageId) {
      case "basic":
        return tOnb("stages.basic");
      case "expertise":
        return tOnb("stages.expertise");
      case "identity":
        return tOnb("stages.identity");
      case "terms":
        return tOnb("stages.terms");
      case "payment":
        return tOnb("stages.payment");
      case "optional":
        return tOnb("stages.optional");
      case "readiness":
        return tOnb("stages.readiness");
      case "service":
        return tOnb("stages.service");
    }
  };

  const getRequiredFieldLabel = (key: ProviderRequiredFieldKey): string => {
    switch (key) {
      case "displayName":
        return tOnb("fields.displayName");
      case "location":
        return tOnb("fields.location");
      case "primaryCategory":
        return tOnb("fields.primaryCategory");
      case "primarySpecialization":
        return tOnb("fields.primarySpecialization");
      case "headline":
        return tOnb("fields.headline");
      case "bio":
        return tOnb("fields.bio");
      case "skills":
        return tOnb("fields.skills");
      case "identityDocument":
        return tOnb("fields.identityDocument");
      case "providerTerms":
        return tOnb("fields.providerTerms");
      case "paymentMethod":
        return tOnb("fields.paymentMethod");
    }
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

  const NextIcon = isRtl ? ArrowLeft : ArrowRight;
  const PrevIcon = isRtl ? ArrowRight : ArrowLeft;
  const slideDistance = prefersReducedMotion ? 0 : 12;
  const enterX = isRtl ? -direction * slideDistance : direction * slideDistance;
  const exitX = -enterX;

  const hasDraftServices = services.some((s) => s.status === "draft");
  const isIdentityPendingAdmin =
    liveAuthoritativeReadiness.pendingAdminRequirements.includes(
      "identity_verification",
    );

  return (
    <div data-provider-onboarding="true" className="mx-auto max-w-4xl space-y-6">
      {/* Top Header & Save/Resume Action */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className="border-brand/35 bg-brand-subtle text-brand-text text-xs"
            >
              {tOnb("journeyBadge")}
            </Badge>
            <Badge
              variant={isPublished ? "success" : "secondary"}
              className="text-xs"
            >
              {isPublished
                ? tProvider("status.published")
                : tProvider("status.draft")}
            </Badge>
          </div>
          <Heading variant="page" as="h1">
            {tOnb("title")}
          </Heading>
          <Text variant="muted" className="max-w-2xl text-sm">
            {tOnb("subtitle")}
          </Text>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            isLoading={isLeaving}
            disabled={isSaving || isPublishing || isLeaving}
            onClick={handleSaveDraftAndLeave}
            data-onboarding-leave="true"
            className="gap-1.5"
          >
            {!isLeaving && <LogOut className="size-3.5" aria-hidden="true" />}
            <span>{tOnb("saveAndLeaveButton")}</span>
          </Button>

          {onSwitchToFullEditor && providerId && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onSwitchToFullEditor}
              className="text-xs text-muted-foreground hover:text-foreground"
            >
              {tOnb("switchToFullForm")}
            </Button>
          )}
        </div>
      </div>

      {/* Field-Based Progress Bar & 8-Stage Dependency-Ordered Stepper */}
      <Card className="border-border/90 bg-emerald-card-gradient shadow-xs">
        <CardContent className="space-y-5 p-5 sm:p-6">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <span className="text-sm font-semibold text-foreground block">
                  {tOnb("progressHeading")}
                </span>
                <span
                  data-onboarding-required-count="true"
                  className="text-xs text-muted-foreground"
                >
                  {tOnb("progressFieldsCount", {
                    completed: liveReadiness.completedRequiredCount,
                    total: liveReadiness.totalRequiredCount,
                  })}
                </span>
              </div>

              <div className="flex items-center gap-2">
                <span
                  data-onboarding-percentage="true"
                  className="font-mono text-lg font-bold text-primary"
                >
                  <AnimatedNumber value={liveReadiness.percentage} />%
                </span>
                {liveAuthoritativeReadiness.canPublishService && (
                  <Badge variant="success" className="gap-1 text-xs">
                    <CheckCircle2 className="size-3.5" aria-hidden="true" />
                    <span>{tOnb("readyBadge")}</span>
                  </Badge>
                )}
              </div>
            </div>

            <div
              role="progressbar"
              aria-valuenow={liveReadiness.percentage}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={tOnb("progressHeading")}
              className="h-2.5 w-full overflow-hidden rounded-full border border-border/80 bg-surface-subtle"
            >
              <motion.div
                initial={false}
                animate={{ width: `${liveReadiness.percentage}%` }}
                transition={
                  prefersReducedMotion
                    ? REDUCED_MOTION_TRANSITION
                    : {
                        duration: MOTION_DURATION.normal,
                        ease: MOTION_EASING.standard,
                      }
                }
                className={cn(
                  "h-full rounded-full",
                  liveAuthoritativeReadiness.canPublishService
                    ? "bg-success"
                    : "bg-brand",
                )}
              />
            </div>
          </div>

          {/* 8 Interactive Dependency-Ordered Stages */}
          <nav aria-label={tOnb("stepperAriaLabel")}>
            <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {liveReadiness.stages.map((stage, index) => {
                const isActive = activeStage === stage.id;
                return (
                  <li key={stage.id}>
                    <button
                      type="button"
                      data-onboarding-step-tab={stage.id}
                      aria-current={isActive ? "step" : undefined}
                      onClick={() => navigateToStage(stage.id)}
                      className={cn(
                        "flex w-full flex-col items-start gap-1.5 rounded-lg border p-2.5 text-start transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        isActive
                          ? "border-primary bg-primary/10 text-foreground shadow-2xs"
                          : stage.isComplete
                            ? "border-success/35 bg-success-subtle/50 text-foreground hover:border-success/60"
                            : "border-border/80 bg-surface/60 text-muted-foreground hover:border-border hover:text-foreground",
                      )}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span
                          className={cn(
                            "flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold font-mono",
                            stage.isComplete
                              ? "bg-success text-success-foreground"
                              : isActive
                                ? "bg-primary text-primary-foreground"
                                : "bg-muted text-muted-foreground",
                          )}
                        >
                          {stage.isComplete ? (
                            <Check className="size-3.5" aria-hidden="true" />
                          ) : (
                            index + 1
                          )}
                        </span>

                        {stage.isOptional ? (
                          <span className="text-[10px] font-medium text-muted-foreground">
                            {tOnb("optionalTag")}
                          </span>
                        ) : (
                          <span className="font-mono text-[10px] font-semibold text-muted-foreground">
                            {stage.requiredCompleted}/{stage.requiredTotal}
                          </span>
                        )}
                      </div>

                      <span className="line-clamp-2 text-xs font-semibold leading-snug">
                        {getStageLabel(stage.id)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        </CardContent>
      </Card>

      {/* Step Completion Feedback Toast */}
      <AnimatePresence>
        {stepSuccessToast && (
          <motion.div
            key="onboarding-step-toast"
            data-onboarding-toast="true"
            initial={
              prefersReducedMotion
                ? { opacity: 1 }
                : { opacity: 0, y: -6, scale: 0.99 }
            }
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={
              prefersReducedMotion
                ? { opacity: 0 }
                : { opacity: 0, y: -4, scale: 0.99 }
            }
            transition={
              prefersReducedMotion
                ? REDUCED_MOTION_TRANSITION
                : { duration: MOTION_DURATION.fast, ease: MOTION_EASING.standard }
            }
          >
            <Alert variant="success" className="border-success/40">
              <CheckCircle2 className="size-4" aria-hidden="true" />
              <AlertDescription className="font-medium">
                {stepSuccessToast}
              </AlertDescription>
            </Alert>
          </motion.div>
        )}
      </AnimatePresence>

      {serverError && (
        <Alert variant="destructive" data-onboarding-error="true">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription>{serverError}</AlertDescription>
        </Alert>
      )}

      {/* Animated Stage Container */}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={activeStage}
          initial={
            prefersReducedMotion ? { opacity: 1 } : { opacity: 0, x: enterX }
          }
          animate={{ opacity: 1, x: 0 }}
          exit={
            prefersReducedMotion ? { opacity: 1 } : { opacity: 0, x: exitX }
          }
          transition={
            prefersReducedMotion
              ? REDUCED_MOTION_TRANSITION
              : {
                  duration: MOTION_DURATION.fast,
                  ease: MOTION_EASING.standard,
                }
          }
        >
          {/* ================================================================= */}
          {/* STAGE 1 (`basic`): Basic Information                              */}
          {/* ================================================================= */}
          {activeStage === "basic" && (
            <Card data-onboarding-panel="basic" className="border-border/90 shadow-xs">
              <CardHeader>
                <div className="flex items-center gap-2.5">
                  <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <UserCheck className="size-5" aria-hidden="true" />
                  </div>
                  <div>
                    <CardTitle>{tOnb("stage1.title")}</CardTitle>
                    <CardDescription>{tOnb("stage1.subtitle")}</CardDescription>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-6">
                <div className="rounded-lg border border-primary/25 bg-primary/[0.04] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck
                        className="size-4 text-primary"
                        aria-hidden="true"
                      />
                      <span className="text-xs font-semibold text-foreground">
                        {tOnb("stage1.reusedFromProfileTitle")}
                      </span>
                    </div>
                    <Button
                      asChild
                      variant="ghost"
                      size="sm"
                      className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground"
                    >
                      <Link href={ROUTES.profile.edit}>
                        {tOnb("stage1.editAccountLink")}
                      </Link>
                    </Button>
                  </div>

                  <div className="grid gap-2 text-xs sm:grid-cols-2">
                    <div className="flex items-center justify-between rounded-md border border-border/70 bg-card/80 px-3 py-2">
                      <span className="text-muted-foreground">
                        {tOnb("stage1.accountNameLabel")}
                      </span>
                      <span className="font-semibold text-foreground">
                        {workspace.accountFullName || "—"}
                      </span>
                    </div>
                    {workspace.accountPhone ? (
                      <div className="flex items-center justify-between rounded-md border border-border/70 bg-card/80 px-3 py-2">
                        <span className="text-muted-foreground">
                          {tOnb("stage1.accountPhoneLabel")}
                        </span>
                        <span
                          dir="ltr"
                          className="font-mono font-semibold text-foreground"
                        >
                          {workspace.accountPhone}
                        </span>
                      </div>
                    ) : null}
                  </div>
                </div>

                <RequiredFieldsLegend />

                <div className="space-y-2">
                  <Label htmlFor="onb-display-name" required>
                    {tProvider("form.displayNameLabel")}
                  </Label>
                  <Input
                    id="onb-display-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => {
                      setDisplayName(e.target.value);
                      if (stepErrors.displayName) {
                        setStepErrors((p) => {
                          const c = { ...p };
                          delete c.displayName;
                          return c;
                        });
                      }
                    }}
                    placeholder={tProvider("form.displayNamePlaceholder")}
                    disabled={isSaving}
                    aria-required="true"
                    aria-invalid={Boolean(stepErrors.displayName)}
                    aria-describedby={
                      stepErrors.displayName
                        ? "onb-display-name-error"
                        : "onb-display-name-hint"
                    }
                  />
                  {stepErrors.displayName ? (
                    <FormFieldError
                      id="onb-display-name-error"
                      message={stepErrors.displayName}
                    />
                  ) : (
                    <p
                      id="onb-display-name-hint"
                      className="text-xs text-muted-foreground"
                    >
                      {tOnb("stage1.displayNameHint")}
                    </p>
                  )}
                </div>

                {!showLocationEditor && city.trim() && area.trim() ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface/60 p-3.5">
                    <div className="flex items-center gap-2.5 text-sm">
                      <MapPin
                        className="size-4 shrink-0 text-primary"
                        aria-hidden="true"
                      />
                      <div>
                        <span className="font-semibold text-foreground">
                          {city} — {area}
                        </span>
                        <p className="text-xs text-muted-foreground">
                          {tOnb("stage1.locationReusedNote")}
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowLocationEditor(true)}
                      className="gap-1.5 text-xs"
                    >
                      <Pencil className="size-3.5" aria-hidden="true" />
                      <span>{tOnb("stage1.changeLocationButton")}</span>
                    </Button>
                  </div>
                ) : (
                  <div className="grid gap-5 sm:grid-cols-2">
                    <div className="space-y-2.5">
                      <Label htmlFor="onb-city" required>
                        {tProvider("form.cityLabel")}
                      </Label>
                      <Input
                        id="onb-city"
                        type="text"
                        value={city}
                        onChange={(e) => {
                          setCity(e.target.value);
                          if (stepErrors.city) {
                            setStepErrors((p) => {
                              const c = { ...p };
                              delete c.city;
                              return c;
                            });
                          }
                        }}
                        placeholder={tProvider("form.cityPlaceholder")}
                        disabled={isSaving}
                        aria-required="true"
                        aria-invalid={Boolean(stepErrors.city)}
                        aria-describedby={
                          stepErrors.city ? "onb-city-error" : undefined
                        }
                      />
                      <FormFieldError
                        id="onb-city-error"
                        message={stepErrors.city}
                      />

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {citiesCatalog.map((c) => {
                          const label = locale === "ar" ? c.nameAr : c.nameEn;
                          const isSelected = city.trim() === label;
                          return (
                            <button
                              key={c.slug}
                              type="button"
                              disabled={isSaving}
                              onClick={() => {
                                setCity(label);
                                setStepErrors((p) => {
                                  const next = { ...p };
                                  delete next.city;
                                  return next;
                                });
                              }}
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
                      <Label htmlFor="onb-area" required>
                        {tProvider("form.areaLabel")}
                      </Label>
                      <Input
                        id="onb-area"
                        type="text"
                        value={area}
                        onChange={(e) => {
                          setArea(e.target.value);
                          if (stepErrors.area) {
                            setStepErrors((p) => {
                              const c = { ...p };
                              delete c.area;
                              return c;
                            });
                          }
                        }}
                        placeholder={tProvider("form.areaPlaceholder")}
                        disabled={isSaving}
                        aria-required="true"
                        aria-invalid={Boolean(stepErrors.area)}
                        aria-describedby={
                          stepErrors.area ? "onb-area-error" : undefined
                        }
                      />
                      <FormFieldError
                        id="onb-area-error"
                        message={stepErrors.area}
                      />

                      {selectedCityCatalog &&
                        selectedCityCatalog.areas.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {selectedCityCatalog.areas.map((a) => {
                              const areaLabel =
                                locale === "ar" ? a.nameAr : a.nameEn;
                              const isSelected = area.trim() === areaLabel;
                              return (
                                <button
                                  key={a.slug}
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => {
                                    setArea(areaLabel);
                                    setStepErrors((p) => {
                                      const next = { ...p };
                                      delete next.area;
                                      return next;
                                    });
                                  }}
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
                )}

                <div className="space-y-2.5">
                  <Label>{tProvider("deliveryTypes.label")}</Label>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {PROVIDER_DELIVERY_TYPES.map((pref) => {
                      const isSelected = deliveryPreference === pref;
                      return (
                        <button
                          key={pref}
                          type="button"
                          disabled={isSaving}
                          onClick={() => setDeliveryPreference(pref)}
                          aria-pressed={isSelected}
                          className={cn(
                            "flex flex-col items-start gap-1 rounded-lg border p-3.5 text-start transition-colors cursor-pointer",
                            isSelected
                              ? "border-primary bg-primary/5 ring-2 ring-primary/20"
                              : "border-border bg-surface/50 hover:bg-surface",
                          )}
                        >
                          <span className="text-xs font-semibold text-foreground">
                            {getDeliveryLabel(pref)}
                          </span>
                          <span className="text-[11px] text-muted-foreground leading-relaxed">
                            {getDeliveryDesc(pref)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-end border-t border-border pt-4">
                  <Button
                    type="button"
                    isLoading={isSaving}
                    disabled={isSaving}
                    onClick={handleCompleteBasicStage}
                    data-onboarding-next="basic"
                    className="gap-2"
                  >
                    <span>{tOnb("saveAndContinue")}</span>
                    <NextIcon className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {/* ================================================================= */}
          {/* STAGE 2 (`expertise`): Expertise & Skills                         */}
          {/* ================================================================= */}
          {activeStage === "expertise" && (
            <Card
              data-onboarding-panel="expertise"
              className="border-border/90 shadow-xs"
            >
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                      <Sparkles className="size-5" aria-hidden="true" />
                    </div>
                    <div>
                      <CardTitle>{tOnb("stage2.title")}</CardTitle>
                      <CardDescription>{tOnb("stage2.subtitle")}</CardDescription>
                    </div>
                  </div>

                  {providerId && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowAiExpertiseHelper((v) => !v)}
                      aria-expanded={showAiExpertiseHelper}
                      className="gap-1.5 text-xs"
                    >
                      <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                      <span>{tProvider("aiToolsToggleLabel")}</span>
                      <ChevronDown
                        className={cn(
                          "size-3.5 transition-transform",
                          showAiExpertiseHelper && "rotate-180",
                        )}
                        aria-hidden="true"
                      />
                    </Button>
                  )}
                </div>
              </CardHeader>

              <CardContent className="space-y-6">
                {showAiExpertiseHelper && providerId && (
                  <ProfileImproveAssistant
                    locale={locale}
                    profileSnapshot={{
                      displayName,
                      primaryCategoryName: activePrimaryCategoryObj
                        ? locale === "ar"
                          ? activePrimaryCategoryObj.nameAr
                          : activePrimaryCategoryObj.nameEn
                        : "",
                      primarySpecialization,
                      headlineAr,
                      headlineEn,
                      bioAr,
                      bioEn,
                      experienceSummary,
                      yearsOfExperience,
                      skills: [...skills],
                      city,
                      area,
                      qualificationsCount: qualifications.length,
                    }}
                    onApplyProfileSuggestion={(suggestion) => {
                      setAiUndoSnapshot({
                        headlineAr,
                        headlineEn,
                        bioAr,
                        bioEn,
                        skills: [...skills],
                      });
                      if (suggestion.headlineAr) {
                        setHeadlineAr(suggestion.headlineAr);
                      }
                      if (suggestion.headlineEn) {
                        setHeadlineEn(suggestion.headlineEn);
                      }
                      if (suggestion.bioAr) {
                        setBioAr(suggestion.bioAr);
                      }
                      if (suggestion.bioEn) {
                        setBioEn(suggestion.bioEn);
                      }
                      if (
                        suggestion.organizedSkills &&
                        suggestion.organizedSkills.length > 0
                      ) {
                        setSkills(
                          suggestion.organizedSkills.slice(0, MAX_SKILLS_COUNT),
                        );
                      }
                    }}
                    onUndo={() => {
                      if (!aiUndoSnapshot) return;
                      setHeadlineAr(aiUndoSnapshot.headlineAr);
                      setHeadlineEn(aiUndoSnapshot.headlineEn);
                      setBioAr(aiUndoSnapshot.bioAr);
                      setBioEn(aiUndoSnapshot.bioEn);
                      setSkills(aiUndoSnapshot.skills);
                      setAiUndoSnapshot(null);
                    }}
                    canUndo={Boolean(aiUndoSnapshot)}
                  />
                )}

                <RequiredFieldsLegend />

                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="onb-category" required>
                      {tProvider("form.primaryCategoryLabel")}
                    </Label>
                    <Select
                      value={primaryCategoryId ? primaryCategoryId : "__none__"}
                      onValueChange={(value) => {
                        const val = value === "__none__" ? "" : value;
                        setPrimaryCategoryId(val);
                        if (stepErrors.primaryCategoryId) {
                          setStepErrors((p) => {
                            const c = { ...p };
                            delete c.primaryCategoryId;
                            return c;
                          });
                        }
                      }}
                      disabled={isSaving}
                    >
                      <SelectTrigger
                        id="onb-category"
                        aria-required="true"
                        aria-invalid={Boolean(stepErrors.primaryCategoryId)}
                        aria-describedby={
                          stepErrors.primaryCategoryId
                            ? "onb-category-error"
                            : undefined
                        }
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
                    <FormFieldError
                      id="onb-category-error"
                      message={stepErrors.primaryCategoryId}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="onb-specialization" required>
                      {tProvider("form.primarySpecializationLabel")}
                    </Label>
                    <Input
                      id="onb-specialization"
                      type="text"
                      value={primarySpecialization}
                      onChange={(e) => {
                        setPrimarySpecialization(e.target.value);
                        if (stepErrors.primarySpecialization) {
                          setStepErrors((p) => {
                            const c = { ...p };
                            delete c.primarySpecialization;
                            return c;
                          });
                        }
                      }}
                      placeholder={tProvider(
                        "form.primarySpecializationPlaceholder",
                      )}
                      disabled={isSaving}
                      aria-required="true"
                      aria-invalid={Boolean(stepErrors.primarySpecialization)}
                      aria-describedby={
                        stepErrors.primarySpecialization
                          ? "onb-specialization-error"
                          : undefined
                      }
                    />
                    <FormFieldError
                      id="onb-specialization-error"
                      message={stepErrors.primarySpecialization}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="onb-headline" required>
                      {tProvider("form.headlineArLabel")}
                    </Label>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {headlineAr.trim().length}/{MIN_HEADLINE_LENGTH}+
                    </span>
                  </div>
                  <Input
                    id="onb-headline"
                    type="text"
                    value={headlineAr}
                    onChange={(e) => {
                      setHeadlineAr(e.target.value);
                      if (stepErrors.headlineAr) {
                        setStepErrors((p) => {
                          const c = { ...p };
                          delete c.headlineAr;
                          return c;
                        });
                      }
                    }}
                    placeholder={tProvider("form.headlineArPlaceholder")}
                    disabled={isSaving}
                    aria-required="true"
                    aria-invalid={Boolean(stepErrors.headlineAr)}
                    aria-describedby={
                      stepErrors.headlineAr ? "onb-headline-error" : undefined
                    }
                  />
                  <FormFieldError
                    id="onb-headline-error"
                    message={stepErrors.headlineAr}
                  />
                </div>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label htmlFor="onb-bio" required>
                      {tProvider("form.bioArLabel")}
                    </Label>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] text-muted-foreground">
                        {bioAr.trim().length}/{MIN_PROVIDER_BIO_LENGTH}+
                      </span>
                      <AiWritingTriggerButton
                        fieldId="onb-bio-ar"
                        isOpen={onbBioAi.isOpen}
                        onToggle={onbBioAi.toggleOpen}
                        canUndo={onbBioAi.canUndo}
                        onUndo={onbBioAi.undoLastApply}
                        disabled={isSaving}
                      />
                    </div>
                  </div>
                  <Textarea
                    id="onb-bio"
                    rows={4}
                    maxLength={MAX_PROVIDER_BIO_LENGTH}
                    value={bioAr}
                    onChange={(e) => {
                      setBioAr(e.target.value);
                      if (stepErrors.bioAr) {
                        setStepErrors((p) => {
                          const c = { ...p };
                          delete c.bioAr;
                          return c;
                        });
                      }
                    }}
                    placeholder={tProvider("form.bioArPlaceholder")}
                    disabled={isSaving}
                    aria-required="true"
                    aria-invalid={Boolean(stepErrors.bioAr)}
                    aria-describedby={
                      stepErrors.bioAr ? "onb-bio-error" : undefined
                    }
                  />
                  {onbBioAi.isOpen && (
                    <DescriptionRefineToolbar
                      fieldType="profile_bio"
                      targetLanguage="ar"
                      locale={locale}
                      currentTitle={headlineAr || headlineEn || ""}
                      currentDescription={bioAr}
                      counterpartText={bioEn}
                      categoryName={activePrimaryCategoryName}
                      specialization={primarySpecialization || undefined}
                      skills={skills}
                      yearsOfExperience={yearsOfExperience || undefined}
                      deliveryType={deliveryPreference}
                      city={city || undefined}
                      maxChars={MAX_PROVIDER_BIO_LENGTH}
                      disabled={isSaving}
                      canExternalUndo={onbBioAi.canUndo}
                      onExternalUndo={onbBioAi.undoLastApply}
                      onApplyDescription={onbBioAi.applyGeneratedText}
                      onClose={() => onbBioAi.setIsOpen(false)}
                    />
                  )}
                  <FormFieldError
                    id="onb-bio-error"
                    message={stepErrors.bioAr}
                  />
                </div>

                <div className="space-y-3">
                  <Label htmlFor="onb-skill-input" required>
                    {tProvider("form.skillsLabel")}
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="onb-skill-input"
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
                      disabled={isSaving}
                      aria-required="true"
                      aria-invalid={Boolean(stepErrors.skills)}
                      aria-describedby={
                        stepErrors.skills ? "onb-skills-error" : undefined
                      }
                    />
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={handleAddSkill}
                      disabled={isSaving || !skillInput.trim()}
                    >
                      <Plus className="size-4" aria-hidden="true" />
                      <span>{tProvider("form.addSkillButton")}</span>
                    </Button>
                  </div>

                  {skills.length > 0 ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {skills.map((skill) => (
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
                  ) : null}

                  <FormFieldError
                    id="onb-skills-error"
                    message={stepErrors.skills}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={goToPreviousStage}
                    disabled={isSaving}
                    data-onboarding-prev="expertise"
                    className="gap-1.5"
                  >
                    <PrevIcon className="size-4" aria-hidden="true" />
                    <span>{tOnb("previousStep")}</span>
                  </Button>

                  <Button
                    type="button"
                    isLoading={isSaving}
                    disabled={isSaving}
                    onClick={handleCompleteExpertiseStage}
                    data-onboarding-next="expertise"
                    className="gap-2"
                  >
                    <span>{tOnb("saveAndContinue")}</span>
                    <NextIcon className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {/* ================================================================= */}
          {/* STAGE 3 (`identity`): Identity Verification                       */}
          {/* ================================================================= */}
          {activeStage === "identity" && (
            <div data-onboarding-panel="identity" className="space-y-5">
              {!providerId ? (
                <Alert variant="info">
                  <AlertCircle className="size-4" aria-hidden="true" />
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                    <span>{tOnb("saveBasicBeforeStepNotice")}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => navigateToStage("basic")}
                    >
                      {tOnb("stages.basic")}
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : null}

              <ProviderIdentityVerificationCard
                locale={locale}
                initialStatus={workspace.ownIdentityStatus ?? null}
                hasProviderProfile={Boolean(providerId)}
                onStatusChanged={(nextStatus) => setIdentityStatus(nextStatus)}
              />

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={goToPreviousStage}
                  data-onboarding-prev="identity"
                  className="gap-1.5"
                >
                  <PrevIcon className="size-4" aria-hidden="true" />
                  <span>{tOnb("previousStep")}</span>
                </Button>

                <Button
                  type="button"
                  onClick={() => navigateToStage("terms")}
                  data-onboarding-next="identity"
                  className="gap-2"
                >
                  <span>{tOnb("saveAndContinue")}</span>
                  <NextIcon className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* STAGE 4 (`terms`): Provider Terms Acceptance                      */}
          {/* ================================================================= */}
          {activeStage === "terms" && (
            <Card data-onboarding-panel="terms" className="border-border/90 shadow-xs">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                      <FileCheck2 className="size-5" aria-hidden="true" />
                    </div>
                    <div>
                      <CardTitle>{tOnb("termsStage.title")}</CardTitle>
                      <CardDescription>
                        {tOnb("termsStage.subtitle")}
                      </CardDescription>
                    </div>
                  </div>
                  {termsAccepted ? (
                    <Badge variant="success" className="gap-1 text-xs">
                      <CheckCircle2 className="size-3.5" aria-hidden="true" />
                      <span>{tReadiness("status.completed")}</span>
                    </Badge>
                  ) : null}
                </div>
              </CardHeader>

              <CardContent className="space-y-5">
                <div className="rounded-lg border border-border/80 bg-surface/60 p-4 space-y-3">
                  <p className="text-xs leading-relaxed text-foreground">
                    {tReadiness("termsBoxBody")}
                  </p>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {[
                      { href: ROUTES.terms, label: tFooter("termsLink") },
                      {
                        href: ROUTES.servicePolicy,
                        label: tFooter("servicePolicyLink"),
                      },
                      {
                        href: ROUTES.paymentCancellationPolicy,
                        label: tFooter("paymentCancellationLink"),
                      },
                      { href: ROUTES.privacy, label: tFooter("privacyLink") },
                    ].map((policy) => (
                      <Link
                        key={policy.href}
                        href={policy.href}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2.5 py-1 text-xs font-medium text-primary hover:border-primary/40"
                      >
                        <span>{policy.label}</span>
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </Link>
                    ))}
                  </div>
                </div>

                {termsAccepted ? (
                  <Alert variant="success">
                    <CheckCircle2 className="size-4" aria-hidden="true" />
                    <AlertDescription className="text-xs font-medium">
                      {tReadiness("termsAcceptedSuccess")} (
                      {providerReadiness.policy.currentTermsVersion})
                    </AlertDescription>
                  </Alert>
                ) : (
                  <div className="space-y-3 rounded-lg border border-primary/25 bg-primary/[0.04] p-4">
                    <div className="flex items-start gap-2.5">
                      <input
                        id="onb-provider-terms-consent"
                        type="checkbox"
                        checked={termsConsentChecked}
                        onChange={(e) => {
                          setTermsConsentChecked(e.target.checked);
                          if (stepErrors.termsConsent) {
                            setStepErrors((p) => {
                              const next = { ...p };
                              delete next.termsConsent;
                              return next;
                            });
                          }
                        }}
                        disabled={isAcceptingTerms}
                        className="mt-0.5 size-4 rounded border-border accent-primary cursor-pointer"
                      />
                      <Label
                        htmlFor="onb-provider-terms-consent"
                        className="cursor-pointer text-xs leading-relaxed font-medium text-foreground"
                      >
                        {tReadiness("termsCheckboxLabel")}
                      </Label>
                    </div>
                    <FormFieldError
                      id="onb-provider-terms-error"
                      message={stepErrors.termsConsent}
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={goToPreviousStage}
                    disabled={isAcceptingTerms}
                    data-onboarding-prev="terms"
                    className="gap-1.5"
                  >
                    <PrevIcon className="size-4" aria-hidden="true" />
                    <span>{tOnb("previousStep")}</span>
                  </Button>

                  <Button
                    type="button"
                    isLoading={isAcceptingTerms}
                    disabled={isAcceptingTerms}
                    onClick={handleAcceptTermsAndContinue}
                    data-onboarding-next="terms"
                    className="gap-2"
                  >
                    <span>
                      {termsAccepted
                        ? tOnb("saveAndContinue")
                        : tReadiness("acceptTermsButton")}
                    </span>
                    <NextIcon className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {/* ================================================================= */}
          {/* STAGE 5 (`payment`): Required Payment-Receiving Methods           */}
          {/* ================================================================= */}
          {activeStage === "payment" && (
            <div data-onboarding-panel="payment" className="space-y-5">
              {!providerId ? (
                <Alert variant="info">
                  <AlertCircle className="size-4" aria-hidden="true" />
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
                    <span>{tOnb("saveBasicBeforeStepNotice")}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => navigateToStage("basic")}
                    >
                      {tOnb("stages.basic")}
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : (
                <>
                  <Card className="border-border/90 shadow-xs">
                    <CardHeader className="pb-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                            <Landmark className="size-5" aria-hidden="true" />
                          </div>
                          <div>
                            <CardTitle>{tOnb("paymentStage.title")}</CardTitle>
                            <CardDescription>
                              {tOnb("paymentStage.subtitle")}
                            </CardDescription>
                          </div>
                        </div>
                        {activePaymentMethodsCount > 0 ? (
                          <Badge variant="success" className="gap-1 text-xs">
                            <CheckCircle2 className="size-3.5" aria-hidden="true" />
                            <span>
                              {tOnb("paymentStage.activeCountBadge", {
                                count: activePaymentMethodsCount,
                              })}
                            </span>
                          </Badge>
                        ) : null}
                      </div>
                    </CardHeader>
                  </Card>

                  <ProviderPaymentMethodsManager
                    locale={locale}
                    initialMethods={paymentMethods}
                    onMethodsChange={(nextMethods) =>
                      setPaymentMethods(nextMethods)
                    }
                  />
                </>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={goToPreviousStage}
                  data-onboarding-prev="payment"
                  className="gap-1.5"
                >
                  <PrevIcon className="size-4" aria-hidden="true" />
                  <span>{tOnb("previousStep")}</span>
                </Button>

                <Button
                  type="button"
                  onClick={() => navigateToStage("optional")}
                  data-onboarding-next="payment"
                  className="gap-2"
                >
                  <span>{tOnb("saveAndContinue")}</span>
                  <NextIcon className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* STAGE 6 (`optional`): Optional Qualifications & Portfolio         */}
          {/* ================================================================= */}
          {activeStage === "optional" && (
            <div data-onboarding-panel="optional" className="space-y-5">
              <Card className="border-border/90 shadow-xs">
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                        <Award className="size-5" aria-hidden="true" />
                      </div>
                      <div>
                        <CardTitle>{tOnb("stage3.title")}</CardTitle>
                        <CardDescription>{tOnb("stage3.subtitle")}</CardDescription>
                      </div>
                    </div>
                    <Badge variant="outline" className="text-xs">
                      {tOnb("optionalRecommendedBadge")}
                    </Badge>
                  </div>
                </CardHeader>

                <CardContent className="space-y-5">
                  <div className="max-w-xs space-y-2">
                    <Label htmlFor="onb-years-experience">
                      {tProvider("form.yearsExperienceLabel")}
                    </Label>
                    <Input
                      id="onb-years-experience"
                      type="number"
                      min={0}
                      max={70}
                      dir="ltr"
                      value={yearsOfExperience}
                      onChange={(e) =>
                        setYearsOfExperience(
                          Math.max(0, Math.min(70, Number(e.target.value) || 0)),
                        )
                      }
                      disabled={isSaving}
                    />
                  </div>

                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <Label htmlFor="onb-experience-summary">
                        {tProvider("form.experienceSummaryLabel")}
                      </Label>
                      <AiWritingTriggerButton
                        fieldId="onb-experience-summary"
                        isOpen={onbExpAi.isOpen}
                        onToggle={onbExpAi.toggleOpen}
                        canUndo={onbExpAi.canUndo}
                        onUndo={onbExpAi.undoLastApply}
                        disabled={isSaving}
                      />
                    </div>
                    <Textarea
                      id="onb-experience-summary"
                      rows={3}
                      maxLength={MAX_EXPERIENCE_SUMMARY_LENGTH}
                      value={experienceSummary}
                      onChange={(e) => setExperienceSummary(e.target.value)}
                      placeholder={tProvider("form.experienceSummaryPlaceholder")}
                      disabled={isSaving}
                    />
                    {onbExpAi.isOpen && (
                      <DescriptionRefineToolbar
                        fieldType="experience_summary"
                        targetLanguage={detectPredominantTextLanguage(
                          experienceSummary,
                          locale,
                        )}
                        locale={locale}
                        currentTitle={headlineAr || headlineEn || ""}
                        currentDescription={experienceSummary}
                        categoryName={activePrimaryCategoryName}
                        specialization={primarySpecialization || undefined}
                        skills={skills}
                        yearsOfExperience={yearsOfExperience || undefined}
                        city={city || undefined}
                        maxChars={MAX_EXPERIENCE_SUMMARY_LENGTH}
                        disabled={isSaving}
                        canExternalUndo={onbExpAi.canUndo}
                        onExternalUndo={onbExpAi.undoLastApply}
                        onApplyDescription={onbExpAi.applyGeneratedText}
                        onClose={() => onbExpAi.setIsOpen(false)}
                      />
                    )}
                  </div>
                </CardContent>
              </Card>

              {providerId ? (
                <>
                  <ProviderQualificationsManager
                    locale={locale}
                    initialQualifications={qualifications}
                    onQualificationsChange={(nextItems) => {
                      setQualifications(nextItems);
                    }}
                  />

                  <Card className="border-border/90 shadow-xs">
                    <CardHeader>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                            <FolderKanban className="size-5" aria-hidden="true" />
                          </div>
                          <div>
                            <CardTitle>{tOnb("stage5.portfolioTitle")}</CardTitle>
                            <CardDescription>
                              {tOnb("stage5.portfolioSubtitle")}
                            </CardDescription>
                          </div>
                        </div>
                        <Badge variant="outline" className="text-xs">
                          {tOnb("optionalRecommendedBadge")}
                        </Badge>
                      </div>
                    </CardHeader>

                    <CardContent className="space-y-4">
                      {portfolioItems.length > 0 ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                          {portfolioItems.map((item) => (
                            <div
                              key={item.id}
                              className="flex items-center gap-3 rounded-lg border border-border bg-surface/60 p-3"
                            >
                              {item.image_url && (
                                <Image
                                  src={item.image_url}
                                  alt={item.title}
                                  width={48}
                                  height={48}
                                  sizes="48px"
                                  unoptimized={shouldBypassImageOptimization(
                                    item.image_url,
                                  )}
                                  className="size-12 shrink-0 rounded-md object-cover border border-border"
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold text-foreground">
                                  {item.title}
                                </p>
                                <Badge
                                  variant={
                                    item.is_published ? "secondary" : "outline"
                                  }
                                  className="mt-1 text-[10px]"
                                >
                                  {item.is_published
                                    ? tProvider("status.published")
                                    : tProvider("status.draft")}
                                </Badge>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground leading-relaxed">
                          {tOnb("stage5.portfolioEmptyNote")}
                        </p>
                      )}

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => setIsPortfolioDialogOpen(true)}
                        className="gap-1.5"
                      >
                        <Plus className="size-4" aria-hidden="true" />
                        <span>{tPortfolio("addItemButton")}</span>
                      </Button>
                    </CardContent>
                  </Card>
                </>
              ) : (
                <Alert variant="info">
                  <AlertCircle className="size-4" aria-hidden="true" />
                  <AlertDescription>
                    {tOnb("stage3.saveDraftBeforeQualNotice")}
                  </AlertDescription>
                </Alert>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={goToPreviousStage}
                  disabled={isSaving}
                  data-onboarding-prev="optional"
                  className="gap-1.5"
                >
                  <PrevIcon className="size-4" aria-hidden="true" />
                  <span>{tOnb("previousStep")}</span>
                </Button>

                <Button
                  type="button"
                  isLoading={isSaving}
                  disabled={isSaving}
                  onClick={handleCompleteOptionalStage}
                  data-onboarding-next="optional"
                  className="gap-2"
                >
                  <span>{tOnb("saveAndContinue")}</span>
                  <NextIcon className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* STAGE 7 (`readiness`): Profile Readiness & Publication            */}
          {/* ================================================================= */}
          {activeStage === "readiness" && (
            <div data-onboarding-panel="readiness" className="space-y-6">
              <Card
                data-onboarding-publish-card="true"
                className={cn(
                  "border shadow-xs",
                  liveAuthoritativeReadiness.canPublishService
                    ? "border-success/45 bg-success-subtle/20"
                    : "border-border/90",
                )}
              >
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div
                        className={cn(
                          "flex size-9 items-center justify-center rounded-md",
                          liveAuthoritativeReadiness.canPublishService
                            ? "bg-success/15 text-success"
                            : "bg-primary/10 text-primary",
                        )}
                      >
                        <Rocket className="size-5" aria-hidden="true" />
                      </div>
                      <div>
                        <CardTitle>{tOnb("stage5.readinessTitle")}</CardTitle>
                        <CardDescription>
                          {liveAuthoritativeReadiness.canPublishService
                            ? tOnb("stage5.readyConfirmDesc")
                            : isIdentityPendingAdmin &&
                                liveReadiness.isReadyToPublish
                              ? tReadiness("pendingAdminNotice")
                              : tOnb("stage5.missingItemsDesc")}
                        </CardDescription>
                      </div>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-5">
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {liveReadiness.fieldChecks.map((check) => (
                      <li
                        key={check.key}
                        className={cn(
                          "flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-xs",
                          check.isComplete
                            ? "border-success/35 bg-success-subtle/40 text-foreground"
                            : "border-warning/40 bg-warning-subtle/30 text-foreground",
                        )}
                      >
                        <span className="inline-flex items-center gap-2 font-medium">
                          {check.isComplete ? (
                            <CheckCircle2
                              className="size-4 shrink-0 text-success"
                              aria-hidden="true"
                            />
                          ) : (
                            <AlertCircle
                              className="size-4 shrink-0 text-warning-subtle-foreground"
                              aria-hidden="true"
                            />
                          )}
                          <span>{getRequiredFieldLabel(check.key)}</span>
                        </span>

                        {!check.isComplete && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => navigateToStage(check.stage)}
                            className="h-6 px-2 text-[11px] text-primary hover:text-primary"
                          >
                            {tOnb("stage5.completeFieldAction")}
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>

                  {justPublishedResult || isPublished ? (
                    <Alert
                      variant="success"
                      data-onboarding-published-confirm="true"
                    >
                      <CheckCircle2 className="size-4" aria-hidden="true" />
                      <AlertTitle>
                        {tOnb("stage5.publishedSuccessTitle")}
                      </AlertTitle>
                      <AlertDescription className="space-y-3">
                        <p>{tOnb("stage5.publishedSuccessDesc")}</p>
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => navigateToStage("service")}
                            className="gap-1.5"
                          >
                            <Briefcase className="size-3.5" aria-hidden="true" />
                            <span>{tOnb("stages.service")}</span>
                          </Button>
                          <Button asChild variant="outline" size="sm" className="gap-1.5">
                            <Link
                              href={`${ROUTES.providers}/${justPublishedResult?.slug || slug}`}
                            >
                              <Eye className="size-3.5" aria-hidden="true" />
                              <span>{tProvider("viewPublicProfileButton")}</span>
                            </Link>
                          </Button>
                          <Button asChild variant="ghost" size="sm">
                            <Link href={ROUTES.provider.dashboard}>
                              {tOnb("stage5.goToDashboardButton")}
                            </Link>
                          </Button>
                        </div>
                      </AlertDescription>
                    </Alert>
                  ) : liveAuthoritativeReadiness.canPublishService ? (
                    <div className="space-y-4">
                      <Alert
                        variant="success"
                        data-onboarding-ready-confirm="true"
                      >
                        <CheckCircle2 className="size-4" aria-hidden="true" />
                        <AlertTitle>{tOnb("stage5.readyConfirmTitle")}</AlertTitle>
                        <AlertDescription>
                          {tOnb("stage5.readyConfirmBody")}
                        </AlertDescription>
                      </Alert>

                      {hasDraftServices && (
                        <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface/60 p-3.5">
                          <div className="space-y-0.5">
                            <Label
                              htmlFor="onb-publish-draft-services"
                              className="text-xs font-semibold cursor-pointer"
                            >
                              {tOnb("stage5.publishDraftServicesLabel")}
                            </Label>
                            <p className="text-[11px] text-muted-foreground">
                              {tOnb("stage5.publishDraftServicesHint")}
                            </p>
                          </div>
                          <Switch
                            id="onb-publish-draft-services"
                            checked={publishDraftServicesToo}
                            onCheckedChange={setPublishDraftServicesToo}
                            disabled={isPublishing}
                          />
                        </div>
                      )}
                    </div>
                  ) : isIdentityPendingAdmin && liveReadiness.isReadyToPublish ? (
                    <Alert
                      variant="info"
                      data-onboarding-pending-admin="true"
                    >
                      <Clock className="size-4" aria-hidden="true" />
                      <AlertTitle>
                        {tReadiness("status.pending_admin")}
                      </AlertTitle>
                      <AlertDescription>
                        {tReadiness("pendingAdminNotice")}
                      </AlertDescription>
                    </Alert>
                  ) : (
                    <Alert
                      variant="info"
                      data-onboarding-publish-blocked="true"
                    >
                      <AlertCircle className="size-4" aria-hidden="true" />
                      <AlertTitle>{tOnb("stage5.notReadyTitle")}</AlertTitle>
                      <AlertDescription>
                        {tOnb("stage5.notReadyDesc")}
                      </AlertDescription>
                    </Alert>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={goToPreviousStage}
                      disabled={isPublishing}
                      data-onboarding-prev="readiness"
                      className="gap-1.5"
                    >
                      <PrevIcon className="size-4" aria-hidden="true" />
                      <span>{tOnb("previousStep")}</span>
                    </Button>

                    <div className="flex flex-wrap items-center gap-2">
                      {!isPublished && (
                        <>
                          <Button
                            type="button"
                            variant="outline"
                            disabled={isPublishing || isLeaving}
                            onClick={handleSaveDraftAndLeave}
                          >
                            {tOnb("stage5.keepAsDraftButton")}
                          </Button>
                          {liveAuthoritativeReadiness.canPublishService ? (
                            <Button
                              type="button"
                              isLoading={isPublishing}
                              disabled={isPublishing}
                              onClick={handlePublishNow}
                              data-onboarding-publish-submit="true"
                              className="gap-2"
                            >
                              <Rocket className="size-4" aria-hidden="true" />
                              <span>{tOnb("stage5.publishNowButton")}</span>
                            </Button>
                          ) : null}
                        </>
                      )}

                      <Button
                        type="button"
                        variant={isPublished ? "default" : "secondary"}
                        onClick={() => navigateToStage("service")}
                        data-onboarding-next="readiness"
                        className="gap-2"
                      >
                        <span>{tOnb("stages.service")}</span>
                        <NextIcon className="size-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                </CardContent>
              </Card>
            </div>
          )}

          {/* ================================================================= */}
          {/* STAGE 8 (`service`): First Service Creation                       */}
          {/* ================================================================= */}
          {activeStage === "service" && (
            <Card data-onboarding-panel="service" className="border-border/90 shadow-xs">
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                      <Briefcase className="size-5" aria-hidden="true" />
                    </div>
                    <div>
                      <CardTitle>{tOnb("stage4.title")}</CardTitle>
                      <CardDescription>{tOnb("stage4.subtitle")}</CardDescription>
                    </div>
                  </div>
                  {liveAuthoritativeReadiness.canCreateService ? (
                    <Button asChild variant="outline" size="sm" className="gap-1.5 text-xs">
                      <Link href={ROUTES.provider.serviceNew}>
                        <Plus className="size-3.5" aria-hidden="true" />
                        <span>{tServices("addNewServiceButton")}</span>
                      </Link>
                    </Button>
                  ) : null}
                </div>
              </CardHeader>

              <CardContent className="space-y-6">
                {services.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {tOnb("stage4.savedServicesLabel", {
                          count: services.length,
                        })}
                      </span>
                      {!showServiceForm &&
                        liveAuthoritativeReadiness.canCreateService && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setEditingServiceId(null);
                              setServiceTitleAr("");
                              setServiceDescriptionAr("");
                              setServicePricingModel("fixed");
                              setServicePriceAmount("");
                              setShowServiceForm(true);
                            }}
                            className="h-7 gap-1 text-xs"
                          >
                            <Plus className="size-3.5" aria-hidden="true" />
                            <span>{tOnb("stage4.addAnotherServiceButton")}</span>
                          </Button>
                        )}
                    </div>

                    <div className="space-y-2.5">
                      {services.map((svc) => (
                        <div
                          key={svc.id}
                          data-onboarding-service-item={svc.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface/60 p-3.5"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-foreground">
                                {svc.titleAr}
                              </span>
                              <Badge
                                variant={
                                  svc.status === "published"
                                    ? "success"
                                    : "secondary"
                                }
                                className="text-[11px]"
                              >
                                {svc.status === "published"
                                  ? tServices("status.published")
                                  : tServices("status.draft")}
                              </Badge>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              <span className="font-mono font-semibold text-foreground">
                                {formatServicePrice(
                                  svc.priceAmount,
                                  svc.currencyCode,
                                  svc.pricingUnit ?? null,
                                  locale,
                                  svc.pricingModel,
                                )}
                              </span>
                              <span>•</span>
                              <span>
                                {getDeliveryLabel(svc.deliveryType ?? "both")}
                              </span>
                            </div>
                          </div>

                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setEditingServiceId(svc.id);
                              setServiceTitleAr(svc.titleAr);
                              setServiceDescriptionAr(svc.descriptionAr);
                              setServiceCategoryId(
                                svc.categoryId || primaryCategoryId || "",
                              );
                              setServicePricingModel(
                                svc.pricingModel ?? "fixed",
                              );
                              setServicePriceAmount(
                                svc.priceAmount !== null &&
                                  svc.priceAmount !== undefined
                                  ? String(svc.priceAmount)
                                  : "",
                              );
                              setServiceCurrencyCode(svc.currencyCode || "YER");
                              setServicePricingUnit(svc.pricingUnit || "");
                              setServiceDeliveryType(
                                svc.deliveryType ?? deliveryPreference,
                              );
                              setShowServiceForm(true);
                            }}
                            className="gap-1 text-xs"
                          >
                            <Pencil className="size-3.5" aria-hidden="true" />
                            <span>{tOnb("stage4.editServiceButton")}</span>
                          </Button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {!liveAuthoritativeReadiness.canCreateService && (
                  <ProviderReadinessChecklist
                    readiness={liveAuthoritativeReadiness}
                    locale={locale}
                    variant="blocker"
                    context="create_service"
                    showOptionalEnhancements={false}
                    onReadinessUpdated={(next) => {
                      setProviderReadiness(next);
                      setTermsAccepted(next.terms.isCurrentVersionAccepted);
                    }}
                  />
                )}

                {showServiceForm &&
                  (liveAuthoritativeReadiness.canCreateService ||
                    Boolean(editingServiceId)) && (
                    <div className="space-y-4 rounded-lg border border-border/80 bg-surface/35 p-4 sm:p-5">
                      <RequiredFieldsLegend />
                      <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2 sm:col-span-2">
                          <Label htmlFor="onb-svc-title" required>
                            {tServices("form.titleArLabel")}
                          </Label>
                          <Input
                            id="onb-svc-title"
                            value={serviceTitleAr}
                            onChange={(e) => {
                              setServiceTitleAr(e.target.value);
                              if (stepErrors.serviceTitleAr) {
                                setStepErrors((p) => {
                                  const c = { ...p };
                                  delete c.serviceTitleAr;
                                  return c;
                                });
                              }
                            }}
                            placeholder={tServices("form.titleArPlaceholder")}
                            disabled={isSaving}
                            aria-required="true"
                            aria-invalid={Boolean(stepErrors.serviceTitleAr)}
                            aria-describedby={
                              stepErrors.serviceTitleAr
                                ? "onb-svc-title-error"
                                : undefined
                            }
                          />
                          <FormFieldError
                            id="onb-svc-title-error"
                            message={stepErrors.serviceTitleAr}
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="onb-svc-category" required>
                            {tServices("form.categoryLabel")}
                          </Label>
                          <Select
                            value={serviceCategoryId || ""}
                            onValueChange={(value) => {
                              setServiceCategoryId(value);
                              setServiceSubcategoryId("none");
                              if (stepErrors.serviceCategoryId) {
                                setStepErrors((p) => {
                                  const c = { ...p };
                                  delete c.serviceCategoryId;
                                  return c;
                                });
                              }
                            }}
                            disabled={isSaving}
                          >
                            <SelectTrigger
                              id="onb-svc-category"
                              aria-required="true"
                              aria-invalid={Boolean(
                                stepErrors.serviceCategoryId,
                              )}
                              aria-describedby={
                                stepErrors.serviceCategoryId
                                  ? "onb-svc-category-error"
                                  : undefined
                              }
                              className="min-h-11 sm:min-h-10"
                            >
                              <SelectValue
                                placeholder={tServices(
                                  "form.categoryPlaceholder",
                                )}
                              />
                            </SelectTrigger>
                            <SelectContent>
                              {categories.map((cat) => (
                                <SelectItem key={cat.slug} value={cat.id}>
                                  {locale === "ar" ? cat.nameAr : cat.nameEn}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                          <FormFieldError
                            id="onb-svc-category-error"
                            message={stepErrors.serviceCategoryId}
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="onb-svc-subcategory">
                            {tServices("form.subcategoryLabel")}
                          </Label>
                          <Select
                            value={serviceSubcategoryId || "none"}
                            onValueChange={setServiceSubcategoryId}
                            disabled={
                              isSaving ||
                              !activeServiceCategory ||
                              activeServiceCategory.subcategories.length === 0
                            }
                          >
                            <SelectTrigger
                              id="onb-svc-subcategory"
                              className="min-h-11 sm:min-h-10"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">
                                {tServices("form.subcategoryNoneOption")}
                              </SelectItem>
                              {(activeServiceCategory?.subcategories ?? []).map(
                                (sub) => (
                                  <SelectItem key={sub.id} value={sub.id}>
                                    {locale === "ar" ? sub.nameAr : sub.nameEn}
                                  </SelectItem>
                                ),
                              )}
                            </SelectContent>
                          </Select>
                        </div>

                        <div className="space-y-2 sm:col-span-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <Label htmlFor="onb-svc-desc" required>
                              {tServices("form.descriptionArLabel")}
                            </Label>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {serviceDescriptionAr.trim().length}/15+
                              </span>
                              <AiWritingTriggerButton
                                fieldId="onb-svc-desc"
                                isOpen={onbSvcDescAi.isOpen}
                                onToggle={onbSvcDescAi.toggleOpen}
                                canUndo={onbSvcDescAi.canUndo}
                                onUndo={onbSvcDescAi.undoLastApply}
                                disabled={isSaving}
                              />
                            </div>
                          </div>
                          <Textarea
                            id="onb-svc-desc"
                            rows={3}
                            maxLength={MAX_SERVICE_DESC_LENGTH}
                            value={serviceDescriptionAr}
                            onChange={(e) => {
                              setServiceDescriptionAr(e.target.value);
                              if (stepErrors.serviceDescriptionAr) {
                                setStepErrors((p) => {
                                  const c = { ...p };
                                  delete c.serviceDescriptionAr;
                                  return c;
                                });
                              }
                            }}
                            placeholder={tServices(
                              "form.descriptionArPlaceholder",
                            )}
                            disabled={isSaving}
                            aria-required="true"
                            aria-invalid={Boolean(
                              stepErrors.serviceDescriptionAr,
                            )}
                            aria-describedby={
                              stepErrors.serviceDescriptionAr
                                ? "onb-svc-desc-error"
                                : undefined
                            }
                          />
                          {onbSvcDescAi.isOpen && (
                            <DescriptionRefineToolbar
                              fieldType="service_description"
                              targetLanguage="ar"
                              locale={locale}
                              currentTitle={serviceTitleAr}
                              currentDescription={serviceDescriptionAr}
                              categoryName={activeServiceCategoryName}
                              subcategoryName={activeServiceSubcategoryName}
                              specialization={primarySpecialization || undefined}
                              skills={skills}
                              deliveryType={serviceDeliveryType}
                              city={city || undefined}
                              maxChars={MAX_SERVICE_DESC_LENGTH}
                              disabled={isSaving}
                              canExternalUndo={onbSvcDescAi.canUndo}
                              onExternalUndo={onbSvcDescAi.undoLastApply}
                              onApplyDescription={onbSvcDescAi.applyGeneratedText}
                              onApplySuggestedTitle={(nextTitle) =>
                                setServiceTitleAr(nextTitle)
                              }
                              onClose={() => onbSvcDescAi.setIsOpen(false)}
                            />
                          )}
                          <FormFieldError
                            id="onb-svc-desc-error"
                            message={stepErrors.serviceDescriptionAr}
                          />
                        </div>

                        <div className="space-y-2 sm:col-span-2">
                          <Label required>
                            {tServices("pricingModels.label")}
                          </Label>
                          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                            {SERVICE_PRICING_MODELS.map((pm) => {
                              const active = servicePricingModel === pm;
                              return (
                                <button
                                  key={pm}
                                  type="button"
                                  onClick={() => {
                                    setServicePricingModel(pm);
                                    if (
                                      pm === "custom_quote" &&
                                      stepErrors.servicePriceAmount
                                    ) {
                                      setStepErrors((p) => {
                                        const c = { ...p };
                                        delete c.servicePriceAmount;
                                        return c;
                                      });
                                    }
                                  }}
                                  disabled={isSaving}
                                  className={cn(
                                    "rounded-md border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer text-start",
                                    active
                                      ? "border-primary bg-primary/10 text-foreground"
                                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                                  )}
                                >
                                  {tServices(`pricingModels.${pm}`)}
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        <div className="space-y-2">
                          <Label
                            htmlFor="onb-svc-price"
                            required={servicePricingModel !== "custom_quote"}
                          >
                            {servicePricingModel === "custom_quote"
                              ? tServices("pricingModels.optionalPriceLabel")
                              : tServices("form.priceAmountLabel")}
                          </Label>
                          <div className="flex gap-2">
                            <Input
                              id="onb-svc-price"
                              type="number"
                              min={0}
                              dir="ltr"
                              value={servicePriceAmount}
                              onChange={(e) => {
                                setServicePriceAmount(e.target.value);
                                if (stepErrors.servicePriceAmount) {
                                  setStepErrors((p) => {
                                    const c = { ...p };
                                    delete c.servicePriceAmount;
                                    return c;
                                  });
                                }
                              }}
                              placeholder={
                                servicePricingModel === "custom_quote"
                                  ? ""
                                  : "15000"
                              }
                              disabled={isSaving}
                              aria-required={
                                servicePricingModel !== "custom_quote" ||
                                undefined
                              }
                              aria-invalid={Boolean(
                                stepErrors.servicePriceAmount,
                              )}
                              aria-describedby={
                                stepErrors.servicePriceAmount
                                  ? "onb-svc-price-error"
                                  : undefined
                              }
                            />
                            <Select
                              value={serviceCurrencyCode}
                              onValueChange={setServiceCurrencyCode}
                              disabled={isSaving}
                            >
                              <SelectTrigger
                                aria-label={tServices("form.currencyLabel")}
                                className="min-h-11 w-24 shrink-0 font-mono sm:min-h-10"
                              >
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {SUPPORTED_SERVICE_CURRENCIES.map((cur) => (
                                  <SelectItem
                                    key={cur}
                                    value={cur}
                                    className="font-mono"
                                  >
                                    {cur}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                          {servicePricingModel === "custom_quote" &&
                            !stepErrors.servicePriceAmount && (
                              <p className="text-xs text-muted-foreground">
                                {tServices("pricingModels.customQuotePriceHint")}
                              </p>
                            )}
                          <FormFieldError
                            id="onb-svc-price-error"
                            message={stepErrors.servicePriceAmount}
                          />
                        </div>

                        <div className="space-y-2">
                          <Label htmlFor="onb-svc-unit">
                            {tServices("form.pricingUnitLabel")}
                          </Label>
                          <Input
                            id="onb-svc-unit"
                            value={servicePricingUnit}
                            onChange={(e) =>
                              setServicePricingUnit(e.target.value)
                            }
                            placeholder={tServices(
                              "form.pricingUnitPlaceholder",
                            )}
                            disabled={isSaving}
                          />
                        </div>

                        <div className="space-y-2 sm:col-span-2">
                          <Label>{tServices("deliveryTypes.label")}</Label>
                          <div className="grid gap-2 sm:grid-cols-3">
                            {PROVIDER_DELIVERY_TYPES.map((dt) => {
                              const active = serviceDeliveryType === dt;
                              return (
                                <button
                                  key={dt}
                                  type="button"
                                  onClick={() => setServiceDeliveryType(dt)}
                                  className={cn(
                                    "rounded-md border px-3 py-2 text-xs font-semibold transition-colors cursor-pointer",
                                    active
                                      ? "border-primary bg-primary/10 text-foreground"
                                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                                  )}
                                >
                                  {getDeliveryLabel(dt)}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
                        {services.length > 0 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setShowServiceForm(false)}
                            disabled={isSaving}
                          >
                            {tOnb("cancelButton")}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          isLoading={isSaving}
                          disabled={isSaving}
                          onClick={() => void handleSaveServiceStep(false)}
                          data-onboarding-save-service-draft="true"
                          className="gap-1.5"
                        >
                          <Save className="size-3.5" aria-hidden="true" />
                          <span>{tOnb("stage4.saveServiceDraftButton")}</span>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          isLoading={isSaving}
                          disabled={isSaving}
                          onClick={() => void handleSaveServiceStep(true)}
                          data-onboarding-save-service-continue="true"
                          className="gap-1.5"
                        >
                          <span>{tOnb("stage5.goToDashboardButton")}</span>
                          <NextIcon className="size-3.5" aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  )}

                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={goToPreviousStage}
                    disabled={isSaving}
                    data-onboarding-prev="service"
                    className="gap-1.5"
                  >
                    <PrevIcon className="size-4" aria-hidden="true" />
                    <span>{tOnb("previousStep")}</span>
                  </Button>

                  {providerId ? (
                    <Button asChild variant="default" className="gap-2">
                      <Link href={ROUTES.provider.dashboard}>
                        <span>{tOnb("stage5.goToDashboardButton")}</span>
                        <NextIcon className="size-4" aria-hidden="true" />
                      </Link>
                    </Button>
                  ) : null}
                </div>
              </CardContent>
            </Card>
          )}
        </motion.div>
      </AnimatePresence>

      {/* Embedded Portfolio Creation Dialog */}
      <Dialog
        open={isPortfolioDialogOpen}
        onOpenChange={setIsPortfolioDialogOpen}
      >
        <DialogContent className="max-w-lg sm:max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{tPortfolio("createItemTitle")}</DialogTitle>
            <DialogDescription>
              {tPortfolio("createItemSubtitle")}
            </DialogDescription>
          </DialogHeader>
          <PortfolioForm
            locale={locale}
            providerContext={{
              categoryName: activePrimaryCategoryName,
              specialization: primarySpecialization || undefined,
              skills,
            }}
            onSuccess={(createdItem) => {
              setPortfolioItems((prev) => [createdItem, ...prev]);
              setIsPortfolioDialogOpen(false);
              setStepSuccessToast(tPortfolio("feedback.itemCreated"));
            }}
            onCancel={() => setIsPortfolioDialogOpen(false)}
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}
