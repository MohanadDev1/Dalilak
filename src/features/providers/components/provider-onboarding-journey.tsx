"use client";

import * as React from "react";
import Image from "next/image";
import { shouldBypassImageOptimization } from "@/lib/utils/image";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  Briefcase,
  Check,
  CheckCircle2,
  Eye,
  FolderKanban,
  Globe,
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
import type { CategoryWithSubcategories } from "@/features/categories/types";
import {
  ProviderIdentityVerificationCard,
  type IdentityVerificationStatus,
} from "@/features/identity-verification";
import { PortfolioForm } from "@/features/portfolio/components/portfolio-form";
import {
  createServiceAction,
  updateServiceAction,
} from "@/features/services/actions";
import {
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
import type {
  Locale,
  ProviderDeliveryPreference,
  ServicePricingModel,
} from "@/types";
import type { PortfolioItem } from "@/types/portfolio";
import {
  publishProviderOnboardingAction,
  saveProviderOnboardingDraftAction,
} from "../actions";
import {
  MAX_SKILLS_COUNT,
  MIN_DISPLAY_NAME_LENGTH,
  MIN_HEADLINE_LENGTH,
  MIN_PROVIDER_BIO_LENGTH,
  MIN_SPECIALIZATION_LENGTH,
  PROVIDER_DELIVERY_TYPES,
} from "../constants";
import {
  evaluateProviderOnboardingReadiness,
  type ProviderOnboardingStageId,
  type ProviderRequiredFieldKey,
} from "../onboarding";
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
  onLeaveJourney?: () => void;
}

const STAGE_INDEX_MAP: Record<ProviderOnboardingStageId, number> = {
  basic: 0,
  expertise: 1,
  identity: 2,
  experience: 3,
  service: 4,
  portfolio: 5,
};

export function ProviderOnboardingJourney({
  workspace,
  categories,
  citiesCatalog,
  locale,
  initialStage,
  onSwitchToFullEditor,
  onLeaveJourney,
}: ProviderOnboardingJourneyProps) {
  const tProvider = useTranslations("ProviderProfile");
  const tOnb = useTranslations("ProviderProfile.onboarding");
  const tServices = useTranslations("Services");
  const tPortfolio = useTranslations("Portfolio");
  const tVal = useTranslations("Validation");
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
  const [headlineEn] = React.useState(workspace.headlineEn);
  const [bioAr, setBioAr] = React.useState(workspace.bioAr);
  const [bioEn] = React.useState(workspace.bioEn);
  const [skills, setSkills] = React.useState<string[]>([...workspace.skills]);
  const [skillInput, setSkillInput] = React.useState("");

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

  // Keep service category defaulted from Step 2 when user hasn't picked one yet
  React.useEffect(() => {
    if (primaryCategoryId && !serviceCategoryId) {
      setServiceCategoryId(primaryCategoryId);
    }
  }, [primaryCategoryId, serviceCategoryId]);

  // Auto-dismiss short step completion toast
  React.useEffect(() => {
    if (!stepSuccessToast) return;
    const timer = window.setTimeout(() => setStepSuccessToast(null), 3200);
    return () => window.clearTimeout(timer);
  }, [stepSuccessToast]);

  // Live, strictly field-driven completion percentage (never inflated by step count)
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
      }),
    [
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
      qualifications.length,
      services,
      portfolioItems.length,
      identityStatus,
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

  const navigateToStage = (target: ProviderOnboardingStageId) => {
    const currentIdx = STAGE_INDEX_MAP[activeStage];
    const targetIdx = STAGE_INDEX_MAP[target];
    setDirection(targetIdx >= currentIdx ? 1 : -1);
    setStepErrors({});
    setServerError(null);
    setActiveStage(target);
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

  // Step 1 submit -> validate basic fields + save draft + move to Step 2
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

  // Step 2 submit -> validate expertise required fields + save draft + move to Step 3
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

  // Step 3 submit -> save experience details + advance to Step 4
  const handleCompleteExperienceStage = async () => {
    setServerError(null);
    setStepErrors({});
    setIsSaving(true);
    try {
      const ok = await persistProfileDraft();
      if (!ok) return;
      setStepSuccessToast(tOnb("toastStepSavedExperience"));
      navigateToStage("service");
    } finally {
      setIsSaving(false);
    }
  };

  // Step 4 -> Save first service as draft (or update existing service draft)
  const handleSaveServiceStep = async (advanceAfterSave: boolean) => {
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
      // Ensure provider draft row exists before creating a service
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
      // Always save safely as `draft` inside the onboarding flow unless user already published this service
      const existingSvc = editingServiceId
        ? services.find((s) => s.id === editingServiceId)
        : null;
      const targetStatus =
        existingSvc?.status === "published" && liveReadiness.isCoreProfileReady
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

      if (advanceAfterSave) {
        navigateToStage("portfolio");
      }
    } finally {
      setIsSaving(false);
    }
  };

  // Save draft & leave the journey cleanly to resume later
  const handleSaveDraftAndLeave = async () => {
    setServerError(null);
    setIsLeaving(true);
    try {
      const savedProviderId = await persistProfileDraft();
      const targetProviderId = savedProviderId ?? providerId;
      onLeaveJourney?.();
      router.push(targetProviderId ? ROUTES.provider.root : "/customer/dashboard");
      router.refresh();
    } finally {
      setIsLeaving(false);
    }
  };

  // Final publish action (strictly guarded client + server!)
  const handlePublishNow = async () => {
    if (!liveReadiness.isReadyToPublish) {
      setServerError(tOnb("publishBlockedError"));
      return;
    }

    setServerError(null);
    setIsPublishing(true);
    try {
      // Save any pending profile edits first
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
      case "experience":
        return tOnb("stages.experience");
      case "service":
        return tOnb("stages.service");
      case "portfolio":
        return tOnb("stages.portfolio");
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
      case "firstService":
        return tOnb("fields.firstService");
    }
  };

  const getDeliveryLabel = (pref: ProviderDeliveryPreference) => {
    if (pref === "in_person") return tProvider("deliveryTypes.in_person");
    if (pref === "remote") return tProvider("deliveryTypes.remote");
    return tProvider("deliveryTypes.both");
  };

  const NextIcon = isRtl ? ArrowLeft : ArrowRight;
  const PrevIcon = isRtl ? ArrowRight : ArrowLeft;
  const slideDistance = prefersReducedMotion ? 0 : 12;
  const enterX = isRtl ? -direction * slideDistance : direction * slideDistance;
  const exitX = -enterX;

  const hasDraftServices = services.some((s) => s.status === "draft");

  return (
    <div data-provider-onboarding="true" className="mx-auto max-w-4xl space-y-6">
      {/* Top Header & Leave/Resume Action */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="outline" className="border-brand/35 bg-brand-subtle text-brand-text text-xs">
              {tOnb("journeyBadge")}
            </Badge>
            <Badge variant={isPublished ? "success" : "secondary"} className="text-xs">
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

      {/* Field-Based Progress Bar & 5-Stage Visual Stepper */}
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
                {liveReadiness.isReadyToPublish && (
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
                  liveReadiness.isReadyToPublish ? "bg-success" : "bg-brand",
                )}
              />
            </div>
          </div>

          {/* 6 Interactive Stages */}
          <nav aria-label={tOnb("stepperAriaLabel")}>
            <ol className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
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

      {/* Short Step Completion Feedback Toast (Subtle Motion, Honors Reduced Motion) */}
      <AnimatePresence>
        {stepSuccessToast && (
          <motion.div
            key="onboarding-step-toast"
            data-onboarding-toast="true"
            initial={prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -6, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, y: -4, scale: 0.99 }}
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
          {/* STAGE 1: Basic Personal Profile & Delivery (Zero Re-Entry!)       */}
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
                {/* Existing Personal Account Data Summary — Never Re-Asked! */}
                <div className="rounded-lg border border-primary/25 bg-primary/[0.04] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="size-4 text-primary" aria-hidden="true" />
                      <span className="text-xs font-semibold text-foreground">
                        {tOnb("stage1.reusedFromProfileTitle")}
                      </span>
                    </div>
                    <Button asChild variant="ghost" size="sm" className="h-7 px-2 text-xs">
                      <Link href={ROUTES.profile.edit}>
                        <Pencil className="size-3" aria-hidden="true" />
                        <span>{tOnb("stage1.editPersonalProfileLink")}</span>
                      </Link>
                    </Button>
                  </div>

                  <div className="flex flex-wrap gap-2 text-xs">
                    <Badge variant="secondary" className="gap-1.5 py-1 px-2.5">
                      <CheckCircle2 className="size-3.5 text-success" aria-hidden="true" />
                      <span>
                        {tOnb("fields.displayName")}:{" "}
                        <strong>{workspace.accountFullName}</strong>
                      </span>
                    </Badge>

                    {workspace.accountCity && workspace.accountArea && (
                      <Badge variant="secondary" className="gap-1.5 py-1 px-2.5">
                        <CheckCircle2 className="size-3.5 text-success" aria-hidden="true" />
                        <span>
                          {tOnb("fields.location")}:{" "}
                          <strong>
                            {workspace.accountCity} — {workspace.accountArea}
                          </strong>
                        </span>
                      </Badge>
                    )}

                    {workspace.accountPhone && (
                      <Badge variant="secondary" className="gap-1.5 py-1 px-2.5">
                        <CheckCircle2 className="size-3.5 text-success" aria-hidden="true" />
                        <span dir="ltr">{workspace.accountPhone}</span>
                      </Badge>
                    )}
                  </div>
                </div>

                {/* Professional Display Name (Pre-filled from Personal Profile) */}
                <RequiredFieldsLegend />

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="onb-display-name" required>
                      {tProvider("form.displayNameLabel")}
                    </Label>
                    <span className="text-[11px] text-muted-foreground">
                      {tOnb("stage1.displayNamePrefilledHint")}
                    </span>
                  </div>
                  <Input
                    id="onb-display-name"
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
                        : undefined
                    }
                  />
                  <FormFieldError
                    id="onb-display-name-error"
                    message={stepErrors.displayName}
                  />
                </div>

                {/* Location: Only Shown Automatically If Missing from Personal Profile! */}
                {!showLocationEditor && city && area ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface/60 p-4">
                    <div className="flex items-center gap-2.5 text-sm">
                      <MapPin className="size-4 text-primary" aria-hidden="true" />
                      <div>
                        <span className="font-medium text-foreground block">
                          {city} — {area}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {tOnb("stage1.locationAlreadyCompleteHint")}
                        </span>
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowLocationEditor(true)}
                    >
                      {tOnb("stage1.changeLocationButton")}
                    </Button>
                  </div>
                ) : (
                  <div className="grid gap-5 sm:grid-cols-2 rounded-lg border border-border/80 bg-surface/40 p-4">
                    <div className="space-y-2">
                      <Label htmlFor="onb-city" required>
                        {tProvider("form.cityLabel")}
                      </Label>
                      <Input
                        id="onb-city"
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
                      {stepErrors.city ? (
                        <FormFieldError
                          id="onb-city-error"
                          message={stepErrors.city}
                        />
                      ) : city.trim().length < 2 ? (
                        <p className="text-xs text-warning-subtle-foreground">
                          {tOnb("stage1.missingCityHint")}
                        </p>
                      ) : null}

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {citiesCatalog.map((c) => {
                          const label = locale === "ar" ? c.nameAr : c.nameEn;
                          const isSelected = city.trim() === label;
                          return (
                            <button
                              key={c.slug}
                              type="button"
                              onClick={() => {
                                setCity(label);
                                if (stepErrors.city) {
                                  setStepErrors((p) => {
                                    const copy = { ...p };
                                    delete copy.city;
                                    return copy;
                                  });
                                }
                              }}
                              className={cn(
                                "rounded-md border px-2 py-0.5 text-xs transition-colors cursor-pointer",
                                isSelected
                                  ? "border-primary bg-primary text-primary-foreground"
                                  : "border-border bg-card text-muted-foreground hover:text-foreground",
                              )}
                            >
                              {label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <Label htmlFor="onb-area" required>
                        {tProvider("form.areaLabel")}
                      </Label>
                      <Input
                        id="onb-area"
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
                      {stepErrors.area ? (
                        <FormFieldError
                          id="onb-area-error"
                          message={stepErrors.area}
                        />
                      ) : area.trim().length < 2 ? (
                        <p className="text-xs text-warning-subtle-foreground">
                          {tOnb("stage1.missingAreaHint")}
                        </p>
                      ) : null}

                      {selectedCityCatalog &&
                        selectedCityCatalog.areas.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {selectedCityCatalog.areas.map((a) => {
                              const label = locale === "ar" ? a.nameAr : a.nameEn;
                              const isSelected = area.trim() === label;
                              return (
                                <button
                                  key={a.slug}
                                  type="button"
                                  onClick={() => {
                                    setArea(label);
                                    if (stepErrors.area) {
                                      setStepErrors((p) => {
                                        const copy = { ...p };
                                        delete copy.area;
                                        return copy;
                                      });
                                    }
                                  }}
                                  className={cn(
                                    "rounded-md border px-2 py-0.5 text-xs transition-colors cursor-pointer",
                                    isSelected
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "border-border bg-card text-muted-foreground hover:text-foreground",
                                  )}
                                >
                                  {label}
                                </button>
                              );
                            })}
                          </div>
                        )}
                    </div>
                  </div>
                )}

                {/* Preferred Service Delivery Mode */}
                <div className="space-y-2.5">
                  <Label>{tProvider("deliveryTypes.label")}</Label>
                  <div className="grid gap-2.5 sm:grid-cols-3">
                    {PROVIDER_DELIVERY_TYPES.map((pref) => {
                      const active = deliveryPreference === pref;
                      return (
                        <button
                          key={pref}
                          type="button"
                          onClick={() => setDeliveryPreference(pref)}
                          className={cn(
                            "flex items-center gap-2 rounded-lg border p-3 text-xs font-semibold transition-colors cursor-pointer text-start",
                            active
                              ? "border-primary bg-primary/10 text-foreground"
                              : "border-border bg-surface/50 text-muted-foreground hover:text-foreground",
                          )}
                        >
                          <Globe className="size-4 shrink-0 text-primary" aria-hidden="true" />
                          <span>{getDeliveryLabel(pref)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Footer Navigation */}
                <div className="flex items-center justify-end gap-3 border-t border-border pt-4">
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
          {/* STAGE 2: Bio, Specialization & Skills                             */}
          {/* ================================================================= */}
          {activeStage === "expertise" && (
            <Card data-onboarding-panel="expertise" className="border-border/90 shadow-xs">
              <CardHeader>
                <div className="flex items-center gap-2.5">
                  <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                    <Sparkles className="size-5" aria-hidden="true" />
                  </div>
                  <div>
                    <CardTitle>{tOnb("stage2.title")}</CardTitle>
                    <CardDescription>{tOnb("stage2.subtitle")}</CardDescription>
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-5">
                <RequiredFieldsLegend />

                <div className="grid gap-5 sm:grid-cols-2">
                  <div className="space-y-2">
                    <Label htmlFor="onb-category" required>
                      {tProvider("form.primaryCategoryLabel")}
                    </Label>
                    <Select
                      value={primaryCategoryId || ""}
                      onValueChange={(value) => {
                        setPrimaryCategoryId(value);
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
                    <span className="text-[11px] text-muted-foreground font-mono">
                      {headlineAr.trim().length}/{MIN_HEADLINE_LENGTH}+
                    </span>
                  </div>
                  <Input
                    id="onb-headline"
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
                  {stepErrors.headlineAr ? (
                    <FormFieldError
                      id="onb-headline-error"
                      message={stepErrors.headlineAr}
                    />
                  ) : headlineAr.trim().length > 0 &&
                    headlineAr.trim().length < MIN_HEADLINE_LENGTH ? (
                    <p className="text-xs text-muted-foreground">
                      {tVal("headlineMinLength")}
                    </p>
                  ) : null}
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="onb-bio" required>
                      {tProvider("form.bioArLabel")}
                    </Label>
                    <span className="text-[11px] text-muted-foreground font-mono">
                      {bioAr.trim().length}/{MIN_PROVIDER_BIO_LENGTH}+
                    </span>
                  </div>
                  <Textarea
                    id="onb-bio"
                    rows={4}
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
                  {stepErrors.bioAr ? (
                    <FormFieldError
                      id="onb-bio-error"
                      message={stepErrors.bioAr}
                    />
                  ) : bioAr.trim().length < MIN_PROVIDER_BIO_LENGTH ? (
                    <p className="text-xs text-muted-foreground">
                      {tVal("providerBioMinLength")}
                    </p>
                  ) : null}
                </div>

                {/* Skills Manager */}
                <div className="space-y-2.5">
                  <Label htmlFor="onb-skill-input" required>
                    {tProvider("form.skillsLabel")}
                  </Label>
                  <div className="flex gap-2">
                    <Input
                      id="onb-skill-input"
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

                {/* Footer Navigation */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => navigateToStage("basic")}
                    disabled={isSaving}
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
          {/* STAGE: Provider Identity Verification (Required for Onboarding)   */}
          {/* ================================================================= */}
          {activeStage === "identity" && (
            <div data-onboarding-panel="identity" className="space-y-5">
              <ProviderIdentityVerificationCard
                locale={locale}
                hasProviderProfile={Boolean(providerId)}
                onStatusChanged={(nextStatus) => setIdentityStatus(nextStatus)}
              />

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-card p-4">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => navigateToStage("expertise")}
                  className="gap-1.5"
                >
                  <PrevIcon className="size-4" aria-hidden="true" />
                  <span>{tOnb("previousStep")}</span>
                </Button>

                <Button
                  type="button"
                  onClick={() => navigateToStage("experience")}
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
          {/* STAGE 3: Experience & Qualifications (Recommended / Optional)     */}
          {/* ================================================================= */}
          {activeStage === "experience" && (
            <div data-onboarding-panel="experience" className="space-y-5">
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
                    <Label htmlFor="onb-experience-summary">
                      {tProvider("form.experienceSummaryLabel")}
                    </Label>
                    <Textarea
                      id="onb-experience-summary"
                      rows={3}
                      value={experienceSummary}
                      onChange={(e) => setExperienceSummary(e.target.value)}
                      placeholder={tProvider("form.experienceSummaryPlaceholder")}
                      disabled={isSaving}
                    />
                  </div>
                </CardContent>
              </Card>

              {providerId ? (
                <ProviderQualificationsManager
                  locale={locale}
                  initialQualifications={qualifications}
                  onQualificationsChange={(nextItems) => {
                    setQualifications(nextItems);
                  }}
                />
              ) : (
                <Alert variant="info">
                  <AlertCircle className="size-4" aria-hidden="true" />
                  <AlertDescription>
                    {tOnb("stage3.saveDraftBeforeQualNotice")}
                  </AlertDescription>
                </Alert>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => navigateToStage("expertise")}
                  disabled={isSaving}
                  className="gap-1.5"
                >
                  <PrevIcon className="size-4" aria-hidden="true" />
                  <span>{tOnb("previousStep")}</span>
                </Button>

                <Button
                  type="button"
                  isLoading={isSaving}
                  disabled={isSaving}
                  onClick={handleCompleteExperienceStage}
                  data-onboarding-next="experience"
                  className="gap-2"
                >
                  <span>{tOnb("saveAndContinue")}</span>
                  <NextIcon className="size-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}

          {/* ================================================================= */}
          {/* STAGE 4: First Service Setup (Draft & Ready Support)              */}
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
                  <Badge variant="outline" className="text-xs">
                    {tOnb("stage4.draftSupportedBadge")}
                  </Badge>
                </div>
              </CardHeader>

              <CardContent className="space-y-6">
                {/* Existing Saved Service(s) List */}
                {services.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground">
                        {tOnb("stage4.savedServicesLabel", {
                          count: services.length,
                        })}
                      </span>
                      {!showServiceForm && (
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

                {/* WP02 Eligibility Gate: Block new service creation until mandatory requirements are satisfied */}
                {!providerReadiness.canCreateService && (
                  <ProviderReadinessChecklist
                    readiness={providerReadiness}
                    locale={locale}
                    variant="blocker"
                    context="create_service"
                    showOptionalEnhancements={false}
                    onReadinessUpdated={(next) => setProviderReadiness(next)}
                  />
                )}

                {/* Focused First Service Form (unlocked only when eligible to create services or editing an existing draft) */}
                {showServiceForm &&
                  (providerReadiness.canCreateService ||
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
                            aria-invalid={Boolean(stepErrors.serviceCategoryId)}
                            aria-describedby={
                              stepErrors.serviceCategoryId
                                ? "onb-svc-category-error"
                                : undefined
                            }
                            className="min-h-11 sm:min-h-10"
                          >
                            <SelectValue
                              placeholder={tServices("form.categoryPlaceholder")}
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
                        <div className="flex items-center justify-between gap-2">
                          <Label htmlFor="onb-svc-desc" required>
                            {tServices("form.descriptionArLabel")}
                          </Label>
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {serviceDescriptionAr.trim().length}/15+
                          </span>
                        </div>
                        <Textarea
                          id="onb-svc-desc"
                          rows={3}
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
                          placeholder={tServices("form.descriptionArPlaceholder")}
                          disabled={isSaving}
                          aria-required="true"
                          aria-invalid={Boolean(stepErrors.serviceDescriptionAr)}
                          aria-describedby={
                            stepErrors.serviceDescriptionAr
                              ? "onb-svc-desc-error"
                              : undefined
                          }
                        />
                        <FormFieldError
                          id="onb-svc-desc-error"
                          message={stepErrors.serviceDescriptionAr}
                        />
                      </div>

                      <div className="space-y-2 sm:col-span-2">
                        <Label required>{tServices("pricingModels.label")}</Label>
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
                              servicePricingModel !== "custom_quote" || undefined
                            }
                            aria-invalid={Boolean(stepErrors.servicePriceAmount)}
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
                          onChange={(e) => setServicePricingUnit(e.target.value)}
                          placeholder={tServices("form.pricingUnitPlaceholder")}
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
                        <span>{tOnb("stage4.saveServiceAndContinue")}</span>
                        <NextIcon className="size-3.5" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                )}

                {/* Footer Navigation */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => navigateToStage("experience")}
                    disabled={isSaving}
                    className="gap-1.5"
                  >
                    <PrevIcon className="size-4" aria-hidden="true" />
                    <span>{tOnb("previousStep")}</span>
                  </Button>

                  <Button
                    type="button"
                    variant={services.length > 0 ? "default" : "outline"}
                    onClick={() => navigateToStage("portfolio")}
                    disabled={isSaving}
                    data-onboarding-next="service"
                    className="gap-2"
                  >
                    <span>{tOnb("stage4.continueToReview")}</span>
                    <NextIcon className="size-4" aria-hidden="true" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {/* ================================================================= */}
          {/* STAGE 5: Portfolio (Optional) & Publish Readiness Confirmation    */}
          {/* ================================================================= */}
          {activeStage === "portfolio" && (
            <div data-onboarding-panel="portfolio" className="space-y-6">
              {/* Optional Portfolio Section per Current Platform Rules */}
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
                              unoptimized={shouldBypassImageOptimization(item.image_url)}
                              className="size-12 shrink-0 rounded-md object-cover border border-border"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-foreground">
                              {item.title}
                            </p>
                            <Badge
                              variant={item.is_published ? "secondary" : "outline"}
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

                  {providerId && (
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
                  )}
                </CardContent>
              </Card>

              {/* Publish Readiness Verification Card */}
              <Card
                data-onboarding-publish-card="true"
                className={cn(
                  "border shadow-xs",
                  liveReadiness.isReadyToPublish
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
                          liveReadiness.isReadyToPublish
                            ? "bg-success/15 text-success"
                            : "bg-primary/10 text-primary",
                        )}
                      >
                        <Rocket className="size-5" aria-hidden="true" />
                      </div>
                      <div>
                        <CardTitle>{tOnb("stage5.readinessTitle")}</CardTitle>
                        <CardDescription>
                          {liveReadiness.isReadyToPublish
                            ? tOnb("stage5.readyConfirmDesc")
                            : tOnb("stage5.missingItemsDesc")}
                        </CardDescription>
                      </div>
                    </div>
                  </div>
                </CardHeader>

                <CardContent className="space-y-5">
                  {/* Required Fields Checklist */}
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

                  {/* Ready Confirmation or Published Success Banner */}
                  {justPublishedResult || isPublished ? (
                    <Alert
                      variant="success"
                      data-onboarding-published-confirm="true"
                    >
                      <CheckCircle2 className="size-4" aria-hidden="true" />
                      <AlertTitle>{tOnb("stage5.publishedSuccessTitle")}</AlertTitle>
                      <AlertDescription className="space-y-3">
                        <p>{tOnb("stage5.publishedSuccessDesc")}</p>
                        <div className="flex flex-wrap gap-2 pt-1">
                          <Button asChild size="sm" className="gap-1.5">
                            <Link href={`${ROUTES.providers}/${justPublishedResult?.slug || slug}`}>
                              <Eye className="size-3.5" aria-hidden="true" />
                              <span>{tProvider("viewPublicProfileButton")}</span>
                            </Link>
                          </Button>
                          <Button asChild variant="outline" size="sm">
                            <Link href="/provider/dashboard">
                              {tOnb("stage5.goToDashboardButton")}
                            </Link>
                          </Button>
                        </div>
                      </AlertDescription>
                    </Alert>
                  ) : liveReadiness.isReadyToPublish ? (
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

                  {/* Footer Actions */}
                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => navigateToStage("service")}
                      disabled={isPublishing}
                      className="gap-1.5"
                    >
                      <PrevIcon className="size-4" aria-hidden="true" />
                      <span>{tOnb("previousStep")}</span>
                    </Button>

                    {!isPublished && (
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          disabled={isPublishing || isLeaving}
                          onClick={handleSaveDraftAndLeave}
                        >
                          {tOnb("stage5.keepAsDraftButton")}
                        </Button>
                        <Button
                          type="button"
                          isLoading={isPublishing}
                          disabled={!liveReadiness.isReadyToPublish || isPublishing}
                          onClick={handlePublishNow}
                          data-onboarding-publish-submit="true"
                          className="gap-2"
                        >
                          <Rocket className="size-4" aria-hidden="true" />
                          <span>{tOnb("stage5.publishNowButton")}</span>
                        </Button>
                      </div>
                    )}
                  </div>
                </CardContent>
              </Card>
            </div>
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
