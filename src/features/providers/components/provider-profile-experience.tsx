"use client";

import * as React from "react";
import { CheckCircle2, ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { CategoryWithSubcategories } from "@/features/categories/types";
import type { CityCatalogItem } from "@/features/users/types";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type { ProviderOnboardingStageId } from "../onboarding";
import type {
  ProviderCategoryOption,
  ProviderWorkspaceViewModel,
} from "../types";
import { ProviderOnboardingJourney } from "./provider-onboarding-journey";
import { ProviderProfileForm } from "./provider-profile-form";
import { ProviderReadinessChecklist } from "./provider-readiness-checklist";

export type ProviderProfileEditorTab =
  | "info"
  | "qualifications"
  | "identity"
  | "payments"
  | "portfolio"
  | "settings";

export interface ProviderProfileExperienceProps {
  workspace: ProviderWorkspaceViewModel;
  categories: readonly ProviderCategoryOption[];
  categoriesWithSubcategories: readonly CategoryWithSubcategories[];
  citiesCatalog: readonly CityCatalogItem[];
  locale: Locale;
  initialStage?: ProviderOnboardingStageId;
  initialTab?: ProviderProfileEditorTab;
  preferFullEditor?: boolean;
}

/**
 * Renders the guided 8-stage `ProviderOnboardingJourney` for activation
 * and unpublished drafts, or the 6-tab `ProviderProfileForm` with ONE
 * consistent readiness summary at the top.
 */
export function ProviderProfileExperience({
  workspace,
  categories,
  categoriesWithSubcategories,
  citiesCatalog,
  locale,
  initialStage,
  initialTab,
  preferFullEditor = false,
}: ProviderProfileExperienceProps) {
  const tReadiness = useTranslations("ProviderProfile.readiness");
  const tDash = useTranslations("ProviderDashboard");

  const [showFullEditor, setShowFullEditor] = React.useState(
    preferFullEditor ||
      (workspace.hasProviderProfile &&
        workspace.isPublished &&
        !initialStage),
  );
  const [readiness, setReadiness] = React.useState(workspace.readiness);
  const [showReadinessDetails, setShowReadinessDetails] = React.useState(false);

  React.useEffect(() => {
    setReadiness(workspace.readiness);
  }, [workspace.readiness]);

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

  const isFullyReady =
    readiness.completionPercentage === 100 &&
    readiness.canCreateService &&
    readiness.canPublishService;

  return (
    <div data-provider-profile-editor="true" className="space-y-6">
      {/* Single Consistent Readiness Summary */}
      {isFullyReady && !showReadinessDetails ? (
        <Card
          data-provider-unified-readiness="compact"
          className="border border-success/35 bg-success-subtle/20 shadow-xs"
        >
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge variant="success" className="gap-1.5 text-xs">
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                <span>
                  {tReadiness("mandatoryCounter", {
                    completed: readiness.completedMandatoryCount,
                    total: readiness.totalMandatoryCount,
                  })}{" "}
                  ({readiness.completionPercentage}%)
                </span>
              </Badge>
              <span className="text-xs font-medium text-foreground">
                {tReadiness("readySubtitle")}
              </span>
            </div>

            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setShowReadinessDetails(true)}
              className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
            >
              <span>{tDash("readinessSummaryToggle")}</span>
              <ChevronDown className="size-3.5" aria-hidden="true" />
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div data-provider-unified-readiness="expanded" className="space-y-2">
          {isFullyReady && (
            <div className="flex justify-end">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowReadinessDetails(false)}
                className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
              >
                <span>{tDash("readinessSummaryToggle")}</span>
                <ChevronDown
                  className={cn("size-3.5 rotate-180 transition-transform")}
                  aria-hidden="true"
                />
              </Button>
            </div>
          )}
          <ProviderReadinessChecklist
            readiness={readiness}
            locale={locale}
            variant="dashboard"
            context="workspace"
            onReadinessUpdated={(next) => setReadiness(next)}
          />
        </div>
      )}

      <ProviderProfileForm
        workspace={workspace}
        categories={categories}
        citiesCatalog={citiesCatalog}
        locale={locale}
        initialTab={initialTab}
        onSwitchToOnboarding={
          !workspace.isPublished
            ? () => setShowFullEditor(false)
            : undefined
        }
      />
    </div>
  );
}
