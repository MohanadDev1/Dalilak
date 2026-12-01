"use client";

import * as React from "react";
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Info,
  Loader2,
  RotateCcw,
  Sparkles,
  Wand2,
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
import { Textarea } from "@/components/ui/textarea";
import { postAiEndpoint } from "@/features/ai/lib/ai-client-fetch";
import type { ServiceDraftSuggestion } from "@/features/ai/provider/schemas";
import type { Locale, ProviderDeliveryPreference } from "@/types";

export interface ServiceDraftAssistantPanelProps {
  locale: Locale;
  currentCategoryId?: string;
  providerCity?: string;
  providerArea?: string;
  providerDeliveryPreference?: ProviderDeliveryPreference;
  onApplyDraft: (draft: ServiceDraftSuggestion) => void;
  onUndoDraft?: () => void;
  canUndo?: boolean;
}

/**
 * Interactive AI Service Creation Assistant embedded cleanly at the top of `ServiceForm`.
 *
 * UX Guarantees:
 * - Never blocks or disables the rest of the service form while analyzing.
 * - Never overwrites form fields automatically; requires explicit user confirmation.
 * - Supports one-click Undo after applying suggestions.
 */
export function ServiceDraftAssistantPanel({
  locale,
  currentCategoryId,
  providerCity,
  providerArea,
  providerDeliveryPreference,
  onApplyDraft,
  onUndoDraft,
  canUndo = false,
}: ServiceDraftAssistantPanelProps) {
  const tAi = useTranslations("Ai");

  const [isExpanded, setIsExpanded] = React.useState(true);
  const [brief, setBrief] = React.useState("");
  const [isLoading, setIsLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [suggestion, setSuggestion] =
    React.useState<ServiceDraftSuggestion | null>(null);
  const [appliedOnce, setAppliedOnce] = React.useState(false);

  const quickExamples = React.useMemo(
    () => [
      tAi("provider.serviceDraft.example1"),
      tAi("provider.serviceDraft.example2"),
      tAi("provider.serviceDraft.example3"),
    ],
    [tAi],
  );

  const handleGenerate = async () => {
    const trimmed = brief.trim();
    if (trimmed.length < 5 || isLoading) {
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);
    setAppliedOnce(false);

    const res = await postAiEndpoint<ServiceDraftSuggestion>(
      "/api/ai/provider/service-draft",
      {
        prompt: trimmed,
        locale,
        currentCategoryId,
        providerCity,
        providerArea,
        providerDeliveryPreference,
      },
      locale,
    );

    setIsLoading(false);

    if (!res.success) {
      setErrorMessage(res.error.message);
      return;
    }

    setSuggestion(res.data);
  };

  const handleApply = () => {
    if (!suggestion) return;
    onApplyDraft(suggestion);
    setAppliedOnce(true);
  };

  return (
    <Card className="border-brand/30 bg-card shadow-xs">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-subtle text-brand-text">
              <Sparkles className="size-4.5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base">
                  {tAi("provider.serviceDraft.title")}
                </CardTitle>
                <Badge variant="brand" className="text-[11px]">
                  {tAi("common.aiBadge")}
                </Badge>
              </div>
              <CardDescription className="text-xs sm:text-sm">
                {tAi("provider.serviceDraft.subtitle")}
              </CardDescription>
            </div>
          </div>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="h-8 gap-1 text-xs text-muted-foreground"
            aria-expanded={isExpanded}
          >
            <span>
              {isExpanded
                ? tAi("common.collapse")
                : tAi("common.expand")}
            </span>
            {isExpanded ? (
              <ChevronUp className="size-3.5" aria-hidden="true" />
            ) : (
              <ChevronDown className="size-3.5" aria-hidden="true" />
            )}
          </Button>
        </div>
      </CardHeader>

      {isExpanded && (
        <CardContent className="space-y-4">
          <div className="space-y-2.5">
            <Textarea
              value={brief}
              onChange={(e) => setBrief(e.target.value)}
              rows={3}
              maxLength={1200}
              placeholder={tAi("provider.serviceDraft.placeholder")}
              aria-label={tAi("provider.serviceDraft.title")}
            />

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] font-medium text-muted-foreground me-1">
                {tAi("provider.serviceDraft.examplesLabel")}
              </span>
              {quickExamples.map((example) => (
                <button
                  key={example}
                  type="button"
                  onClick={() => setBrief(example)}
                  className="rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-brand/40 hover:text-foreground cursor-pointer"
                >
                  {example}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <p className="text-[11px] text-muted-foreground">
                {tAi("provider.serviceDraft.reviewNotice")}
              </p>

              <div className="flex flex-wrap items-center gap-2">
                {canUndo && onUndoDraft && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      onUndoDraft();
                      setAppliedOnce(false);
                    }}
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
                  onClick={() => void handleGenerate()}
                  disabled={isLoading || brief.trim().length < 5}
                  className="gap-1.5"
                >
                  {isLoading ? (
                    <>
                      <Loader2
                        className="size-3.5 animate-spin"
                        aria-hidden="true"
                      />
                      <span>{tAi("states.analyzing")}</span>
                    </>
                  ) : (
                    <>
                      <Wand2 className="size-3.5" aria-hidden="true" />
                      <span>{tAi("provider.serviceDraft.generateButton")}</span>
                    </>
                  )}
                </Button>
              </div>
            </div>
          </div>

          {errorMessage && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" aria-hidden="true" />
              <AlertTitle>{tAi("states.errorTitle")}</AlertTitle>
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>{errorMessage}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void handleGenerate()}
                >
                  {tAi("common.retry")}
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {suggestion && (
            <div className="rounded-xl border border-brand/25 bg-surface/70 p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Badge variant="success" className="text-[11px]">
                    {tAi("states.suggestionReady")}
                  </Badge>
                  {suggestion.categoryNameAr && (
                    <Badge variant="outline" className="text-[11px]">
                      {locale === "ar"
                        ? suggestion.categoryNameAr
                        : suggestion.categoryNameEn || suggestion.categoryNameAr}
                      {suggestion.subcategoryNameAr
                        ? ` • ${
                            locale === "ar"
                              ? suggestion.subcategoryNameAr
                              : suggestion.subcategoryNameEn ||
                                suggestion.subcategoryNameAr
                          }`
                        : ""}
                    </Badge>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setSuggestion(null)}
                    className="h-8 text-xs"
                  >
                    {tAi("common.dismiss")}
                  </Button>
                  <Button
                    type="button"
                    variant="brand"
                    size="sm"
                    onClick={handleApply}
                    className="h-8 gap-1.5 text-xs"
                  >
                    <Check className="size-3.5" aria-hidden="true" />
                    <span>
                      {appliedOnce
                        ? tAi("common.applied")
                        : tAi("provider.serviceDraft.applyButton")}
                    </span>
                  </Button>
                </div>
              </div>

              {suggestion.needsClarification && suggestion.clarificationQuestion && (
                <Alert variant="info">
                  <Info className="size-4" aria-hidden="true" />
                  <AlertDescription className="text-xs">
                    {suggestion.clarificationQuestion}
                  </AlertDescription>
                </Alert>
              )}

              <div className="grid gap-3 sm:grid-cols-2 text-xs">
                <div className="rounded-lg border border-border/70 bg-card p-3 space-y-1">
                  <span className="font-semibold text-muted-foreground block">
                    {tAi("provider.serviceDraft.suggestedTitleLabel")}
                  </span>
                  <p className="font-semibold text-foreground">
                    {suggestion.titleAr}
                  </p>
                  {suggestion.titleEn && (
                    <p className="text-muted-foreground" dir="ltr">
                      {suggestion.titleEn}
                    </p>
                  )}
                </div>

                <div className="rounded-lg border border-border/70 bg-card p-3 space-y-1">
                  <span className="font-semibold text-muted-foreground block">
                    {tAi("provider.serviceDraft.detectedDetailsLabel")}
                  </span>
                  <div className="flex flex-wrap gap-1.5 pt-0.5">
                    {suggestion.deliveryType && (
                      <Badge variant="secondary" className="text-[11px]">
                        {tAi(`delivery.${suggestion.deliveryType}`)}
                      </Badge>
                    )}
                    {suggestion.city && (
                      <Badge variant="secondary" className="text-[11px]">
                        {suggestion.city}
                        {suggestion.area ? ` — ${suggestion.area}` : ""}
                      </Badge>
                    )}
                    {suggestion.pricingUnit && (
                      <Badge variant="secondary" className="text-[11px]">
                        {suggestion.pricingUnit}
                      </Badge>
                    )}
                    {suggestion.keywords.slice(0, 4).map((kw) => (
                      <Badge key={kw} variant="outline" className="text-[10px]">
                        {kw}
                      </Badge>
                    ))}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-border/70 bg-card p-3 space-y-1 text-xs">
                <span className="font-semibold text-muted-foreground block">
                  {tAi("provider.serviceDraft.suggestedDescriptionLabel")}
                </span>
                <p className="whitespace-pre-line leading-relaxed text-foreground">
                  {suggestion.descriptionAr}
                </p>
              </div>

              {suggestion.missingInfoHints.length > 0 && (
                <div className="rounded-lg border border-warning/30 bg-warning-subtle/40 p-3 space-y-1.5 text-xs">
                  <span className="font-semibold text-foreground block">
                    {tAi("provider.serviceDraft.missingHintsLabel")}
                  </span>
                  <ul className="list-disc ps-5 space-y-1 text-muted-foreground">
                    {suggestion.missingInfoHints.map((hint) => (
                      <li key={hint}>{hint}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </CardContent>
      )}
    </Card>
  );
}
