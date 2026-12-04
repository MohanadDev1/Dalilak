"use client";

import * as React from "react";

import type { CategoryWithSubcategories } from "@/features/categories/types";
import { ProviderIdentityVerificationCard } from "@/features/identity-verification";
import type { CityCatalogItem } from "@/features/users/types";
import type { Locale } from "@/types";
import type { ProviderOnboardingStageId } from "../onboarding";
import type {
  ProviderCategoryOption,
  ProviderWorkspaceViewModel,
} from "../types";
import { ProviderOnboardingJourney } from "./provider-onboarding-journey";
import { ProviderProfileForm } from "./provider-profile-form";
import { ProviderReadinessChecklist } from "./provider-readiness-checklist";

export interface ProviderProfileExperienceProps {
  workspace: ProviderWorkspaceViewModel;
  categories: readonly ProviderCategoryOption[];
  categoriesWithSubcategories: readonly CategoryWithSubcategories[];
  citiesCatalog: readonly CityCatalogItem[];
  locale: Locale;
  initialStage?: ProviderOnboardingStageId;
  preferFullEditor?: boolean;
}

/**
 * Renders the guided step-by-step `ProviderOnboardingJourney` for activation
 * and unpublished drafts, while letting established providers switch seamlessly
 * between guided completion and the full classic profile editor.
 */
export function ProviderProfileExperience({
  workspace,
  categories,
  categoriesWithSubcategories,
  citiesCatalog,
  locale,
  initialStage,
  preferFullEditor = false,
}: ProviderProfileExperienceProps) {
  const [showFullEditor, setShowFullEditor] = React.useState(
    preferFullEditor ||
      (workspace.hasProviderProfile &&
        workspace.isPublished &&
        workspace.onboardingReadiness.isReadyToPublish &&
        !initialStage),
  );

  if (!showFullEditor) {
    return (
      <ProviderOnboardingJourney
        workspace={workspace}
        categories={categoriesWithSubcategories}
        citiesCatalog={citiesCatalog}
        locale={locale}
        initialStage={initialStage}
        onSwitchToFullEditor={
          workspace.hasProviderProfile
            ? () => setShowFullEditor(true)
            : undefined
        }
      />
    );
  }

  return (
    <div className="space-y-8">
      <ProviderReadinessChecklist
        readiness={workspace.readiness}
        locale={locale}
        variant="dashboard"
        context="workspace"
      />
      <ProviderIdentityVerificationCard
        locale={locale}
        hasProviderProfile={workspace.hasProviderProfile}
      />
      <ProviderProfileForm
        workspace={workspace}
        categories={categories}
        citiesCatalog={citiesCatalog}
        locale={locale}
      />
    </div>
  );
}
