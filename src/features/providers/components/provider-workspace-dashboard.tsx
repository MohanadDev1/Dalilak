"use client";

import * as React from "react";

import type { CategoryWithSubcategories } from "@/features/categories/types";
import type { CityCatalogItem } from "@/features/users/types";
import type { Locale } from "@/types";
import type { ProviderOnboardingStageId } from "../onboarding";
import type {
  ProviderCategoryOption,
  ProviderWorkspaceViewModel,
} from "../types";
import { ProviderProfileExperience } from "./provider-profile-experience";

export interface ProviderWorkspaceDashboardProps {
  workspace: ProviderWorkspaceViewModel;
  categories: readonly ProviderCategoryOption[];
  categoriesWithSubcategories?: readonly CategoryWithSubcategories[];
  citiesCatalog: readonly CityCatalogItem[];
  locale: Locale;
  initialStage?: ProviderOnboardingStageId;
}

/**
 * Thin compatibility wrapper around `ProviderProfileExperience` so legacy imports
 * never render a competing duplicate workspace separate from `/provider/dashboard`
 * and `/workspace/profile`.
 */
export function ProviderWorkspaceDashboard({
  workspace,
  categories,
  categoriesWithSubcategories,
  citiesCatalog,
  locale,
  initialStage,
}: ProviderWorkspaceDashboardProps) {
  const normalizedCategories: readonly CategoryWithSubcategories[] =
    React.useMemo(
      () =>
        categoriesWithSubcategories ??
        categories.map((cat, idx) => ({
          id: cat.id,
          slug: cat.slug,
          nameAr: cat.nameAr,
          nameEn: cat.nameEn,
          descriptionAr: null,
          descriptionEn: null,
          iconName: null,
          sortOrder: idx,
          isActive: true,
          subcategories: [],
        })),
      [categories, categoriesWithSubcategories],
    );

  return (
    <ProviderProfileExperience
      workspace={workspace}
      categories={categories}
      categoriesWithSubcategories={normalizedCategories}
      citiesCatalog={citiesCatalog}
      locale={locale}
      initialStage={initialStage}
    />
  );
}
