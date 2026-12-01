"use client";

import * as React from "react";
import {
  AlertCircle,
  Check,
  Lightbulb,
  Loader2,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { useTranslations } from "next-intl";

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
import { postAiEndpoint } from "@/features/ai/lib/ai-client-fetch";
import type { ProfileImproveResult } from "@/features/ai/provider/schemas";
import type { Locale } from "@/types";

export interface ProfileImproveAssistantProps {
  locale: Locale;
  profileSnapshot: {
    displayName: string;
    primaryCategoryName: string;
    primarySpecialization: string;
    headlineAr: string;
    headlineEn: string;
    bioAr: string;
    bioEn: string;
    experienceSummary: string;
    yearsOfExperience: number;
    skills: string[];
    city: string;
    area: string;
    qualificationsCount: number;
  };
  onApplyProfileSuggestion: (suggestion: Partial<ProfileImproveResult>) => void;
  onUndo?: () => void;
  canUndo?: boolean;
}

/**
 * AI Provider Profile Improvement Panel embedded inside `ProviderProfileForm`.
 * Reviews real entered data, spots missing fields, suggests clearer wording
 * without fabricating credentials/years, and applies changes only on confirmation.
 */
export function ProfileImproveAssistant({
  locale,
  profileSnapshot,
  onApplyProfileSuggestion,
  onUndo,
  canUndo = false,
}: ProfileImproveAssistantProps) {
  const tAi = useTranslations("Ai");

  const [isLoading, setIsLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<ProfileImproveResult | null>(null);

  const handleAnalyze = async () => {
    if (isLoading) return;
    setIsLoading(true);
    setErrorMessage(null);

    const res = await postAiEndpoint<ProfileImproveResult>(
      "/api/ai/provider/profile-improve",
      {
        locale,
        ...profileSnapshot,
      },
      locale,
    );

    setIsLoading(false);

    if (!res.success) {
      setErrorMessage(res.error.message);
      return;
    }

    setResult(res.data);
  };

  return (
    <Card className="border-brand/30 bg-card shadow-xs">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-subtle text-brand-text">
              <Sparkles className="size-4.5" aria-hidden="true" />
            </div>
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base">
                  {tAi("provider.profileImprove.title")}
                </CardTitle>
                <Badge variant="brand" className="text-[11px]">
                  {tAi("common.aiBadge")}
                </Badge>
              </div>
              <CardDescription className="text-xs sm:text-sm">
                {tAi("provider.profileImprove.subtitle")}
              </CardDescription>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {canUndo && onUndo && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onUndo}
                className="gap-1.5 text-xs"
              >
                <RotateCcw className="size-3.5" aria-hidden="true" />
                <span>{tAi("common.undo")}</span>
              </Button>
            )}

            <Button
              type="button"
              variant="brand"
              size="sm"
              disabled={isLoading}
              onClick={() => void handleAnalyze()}
              className="gap-1.5"
            >
              {isLoading ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                  <span>{tAi("states.analyzing")}</span>
                </>
              ) : (
                <>
                  <Sparkles className="size-3.5" aria-hidden="true" />
                  <span>{tAi("provider.profileImprove.analyzeButton")}</span>
                </>
              )}
            </Button>
          </div>
        </div>
      </CardHeader>

      {(errorMessage || result) && (
        <CardContent className="space-y-4">
          {errorMessage && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertTitle>{tAi("states.errorTitle")}</AlertTitle>
              <AlertDescription className="text-xs">
                {errorMessage}
              </AlertDescription>
            </Alert>
          )}

          {result && (
            <div className="space-y-4 rounded-xl border border-brand/25 bg-surface/70 p-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Badge variant="success" className="text-[11px]">
                  {tAi("states.suggestionReady")}
                </Badge>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setResult(null)}
                    className="h-7 text-xs"
                  >
                    {tAi("common.dismiss")}
                  </Button>
                  <Button
                    type="button"
                    variant="brand"
                    size="sm"
                    onClick={() => {
                      onApplyProfileSuggestion(result);
                      setResult(null);
                    }}
                    className="h-7 gap-1 text-xs"
                  >
                    <Check className="size-3" aria-hidden="true" />
                    <span>{tAi("provider.profileImprove.applyAllButton")}</span>
                  </Button>
                </div>
              </div>

              {result.headlineAr && (
                <div className="rounded-lg border border-border/75 bg-card p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-muted-foreground">
                      {tAi("provider.profileImprove.headlineLabel")}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        onApplyProfileSuggestion({
                          headlineAr: result.headlineAr,
                          headlineEn: result.headlineEn,
                        })
                      }
                      className="h-6 px-2 text-[11px]"
                    >
                      {tAi("common.apply")}
                    </Button>
                  </div>
                  <p className="font-medium text-foreground">{result.headlineAr}</p>
                </div>
              )}

              {result.bioAr && (
                <div className="rounded-lg border border-border/75 bg-card p-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-muted-foreground">
                      {tAi("provider.profileImprove.bioLabel")}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        onApplyProfileSuggestion({
                          bioAr: result.bioAr,
                          bioEn: result.bioEn,
                        })
                      }
                      className="h-6 px-2 text-[11px]"
                    >
                      {tAi("common.apply")}
                    </Button>
                  </div>
                  <p className="whitespace-pre-line leading-relaxed text-foreground">
                    {result.bioAr}
                  </p>
                </div>
              )}

              {result.organizedSkills.length > 0 && (
                <div className="rounded-lg border border-border/75 bg-card p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-muted-foreground">
                      {tAi("provider.profileImprove.skillsLabel")}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() =>
                        onApplyProfileSuggestion({
                          organizedSkills: result.organizedSkills,
                        })
                      }
                      className="h-6 px-2 text-[11px]"
                    >
                      {tAi("common.apply")}
                    </Button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {result.organizedSkills.map((skill) => (
                      <Badge key={skill} variant="secondary" className="text-[11px]">
                        {skill}
                      </Badge>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                {result.missingFields.length > 0 && (
                  <div className="rounded-lg border border-warning/30 bg-warning-subtle/40 p-3 space-y-1.5">
                    <span className="font-semibold text-foreground block">
                      {tAi("provider.profileImprove.missingFieldsLabel")}
                    </span>
                    <ul className="list-disc ps-4 space-y-1 text-muted-foreground">
                      {result.missingFields.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {result.clarityTips.length > 0 && (
                  <div className="rounded-lg border border-info/30 bg-info-subtle/40 p-3 space-y-1.5">
                    <span className="inline-flex items-center gap-1 font-semibold text-foreground">
                      <Lightbulb className="size-3.5 text-brand" aria-hidden="true" />
                      <span>{tAi("provider.profileImprove.clarityTipsLabel")}</span>
                    </span>
                    <ul className="list-disc ps-4 space-y-1 text-muted-foreground">
                      {result.clarityTips.map((tip) => (
                        <li key={tip}>{tip}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
