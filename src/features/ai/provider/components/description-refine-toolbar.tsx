"use client";

import * as React from "react";
import {
  AlertCircle,
  Check,
  Loader2,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { postAiEndpoint } from "@/features/ai/lib/ai-client-fetch";
import {
  DESCRIPTION_REFINE_ACTIONS,
  type DescriptionRefineAction,
  type DescriptionRefineResult,
} from "@/features/ai/provider/schemas";
import type { Locale } from "@/types";

export interface DescriptionRefineToolbarProps {
  targetLanguage: "ar" | "en";
  locale: Locale;
  currentTitle: string;
  currentDescription: string;
  categoryName?: string;
  onApplyDescription: (nextDescription: string) => void;
  onApplySuggestedTitle?: (nextTitle: string) => void;
}

/**
 * Inline AI writing assistant toolbar placed beside the service description field.
 * Displays an explicit Before/After comparison and never overwrites user text without approval.
 */
export function DescriptionRefineToolbar({
  targetLanguage,
  locale,
  currentTitle,
  currentDescription,
  categoryName,
  onApplyDescription,
  onApplySuggestedTitle,
}: DescriptionRefineToolbarProps) {
  const tAi = useTranslations("Ai");

  const [activeAction, setActiveAction] =
    React.useState<DescriptionRefineAction | null>(null);
  const [result, setResult] = React.useState<DescriptionRefineResult | null>(
    null,
  );
  const [previousValue, setPreviousValue] = React.useState<string | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const canRun = currentDescription.trim().length >= 5;

  const handleAction = async (action: DescriptionRefineAction) => {
    if (!canRun || activeAction) return;

    setActiveAction(action);
    setErrorMessage(null);

    const res = await postAiEndpoint<DescriptionRefineResult>(
      "/api/ai/provider/refine-description",
      {
        action,
        targetLanguage,
        locale,
        currentTitle,
        currentDescription,
        categoryName,
      },
      locale,
    );

    setActiveAction(null);

    if (!res.success) {
      setErrorMessage(res.error.message);
      return;
    }

    setResult(res.data);
  };

  const handleApplyRefined = () => {
    if (!result?.refinedText) return;
    setPreviousValue(currentDescription);
    onApplyDescription(result.refinedText);
    setResult(null);
  };

  const handleAppendHighlights = () => {
    if (!result || result.highlights.length === 0) return;
    setPreviousValue(currentDescription);
    const bulletBlock = result.highlights.map((item) => `• ${item}`).join("\n");
    const header = targetLanguage === "ar" ? "أبرز المميزات:" : "Key highlights:";
    const merged = `${currentDescription.trim()}\n\n${header}\n${bulletBlock}`;
    onApplyDescription(merged);
    setResult(null);
  };

  const handleUndo = () => {
    if (previousValue === null) return;
    onApplyDescription(previousValue);
    setPreviousValue(null);
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-brand-text me-1">
          <Sparkles className="size-3" aria-hidden="true" />
          <span>{tAi("provider.refine.toolbarLabel")}</span>
        </span>

        {DESCRIPTION_REFINE_ACTIONS.map((action) => {
          const isRunning = activeAction === action;
          return (
            <button
              key={action}
              type="button"
              disabled={!canRun || Boolean(activeAction)}
              onClick={() => void handleAction(action)}
              className="inline-flex items-center gap-1 rounded-md border border-border bg-surface/80 px-2 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-brand/45 hover:bg-brand-subtle/60 hover:text-brand-text disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
            >
              {isRunning && (
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              )}
              <span>{tAi(`provider.refine.actions.${action}`)}</span>
            </button>
          );
        })}

        {previousValue !== null && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={handleUndo}
            className="h-6 gap-1 px-2 text-[11px] text-muted-foreground"
          >
            <RotateCcw className="size-3" aria-hidden="true" />
            <span>{tAi("common.undo")}</span>
          </Button>
        )}
      </div>

      {errorMessage && (
        <Alert variant="destructive" className="py-2.5">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription className="text-xs">{errorMessage}</AlertDescription>
        </Alert>
      )}

      {result && (
        <div className="rounded-xl border border-brand/30 bg-surface/80 p-3.5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Badge variant="brand" className="text-[10px]">
                {tAi(`provider.refine.actions.${result.action}`)}
              </Badge>
              {result.summaryOfChanges && (
                <span className="text-muted-foreground">
                  {result.summaryOfChanges}
                </span>
              )}
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => setResult(null)}
              aria-label={tAi("common.dismiss")}
              className="size-6"
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          </div>

          {result.refinedText && (
            <div className="grid gap-2.5 sm:grid-cols-2">
              <div className="rounded-lg border border-border/80 bg-background/70 p-2.5 space-y-1">
                <span className="text-[11px] font-semibold text-muted-foreground block">
                  {tAi("provider.refine.beforeLabel")}
                </span>
                <p
                  dir={targetLanguage === "ar" ? "rtl" : "ltr"}
                  className="whitespace-pre-line text-muted-foreground leading-relaxed"
                >
                  {result.originalText}
                </p>
              </div>
              <div className="rounded-lg border border-brand/35 bg-card p-2.5 space-y-1">
                <span className="text-[11px] font-semibold text-brand-text block">
                  {tAi("provider.refine.afterLabel")}
                </span>
                <p
                  dir={targetLanguage === "ar" ? "rtl" : "ltr"}
                  className="whitespace-pre-line text-foreground leading-relaxed"
                >
                  {result.refinedText}
                </p>
              </div>
            </div>
          )}

          {result.highlights.length > 0 && (
            <div className="rounded-lg border border-border/80 bg-card p-2.5 space-y-1.5">
              <span className="text-[11px] font-semibold text-foreground block">
                {tAi("provider.refine.highlightsLabel")}
              </span>
              <ul
                dir={targetLanguage === "ar" ? "rtl" : "ltr"}
                className="list-disc ps-4 space-y-1 text-foreground"
              >
                {result.highlights.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {result.suggestedTitles.length > 0 && (
            <div className="rounded-lg border border-border/80 bg-card p-2.5 space-y-2">
              <span className="text-[11px] font-semibold text-foreground block">
                {tAi("provider.refine.suggestedTitlesLabel")}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {result.suggestedTitles.map((title) => (
                  <button
                    key={title}
                    type="button"
                    onClick={() => {
                      onApplySuggestedTitle?.(title);
                      setResult(null);
                    }}
                    className="rounded-lg border border-brand/30 bg-brand-subtle/60 px-2.5 py-1 text-xs font-medium text-brand-text hover:bg-brand-subtle transition-colors cursor-pointer"
                  >
                    {title}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setResult(null)}
              className="h-7 text-xs"
            >
              {tAi("common.dismiss")}
            </Button>

            {result.refinedText && (
              <Button
                type="button"
                variant="brand"
                size="sm"
                onClick={handleApplyRefined}
                className="h-7 gap-1 text-xs"
              >
                <Check className="size-3" aria-hidden="true" />
                <span>{tAi("provider.refine.applyChangesButton")}</span>
              </Button>
            )}

            {result.highlights.length > 0 && (
              <Button
                type="button"
                variant="brand"
                size="sm"
                onClick={handleAppendHighlights}
                className="h-7 gap-1 text-xs"
              >
                <Check className="size-3" aria-hidden="true" />
                <span>{tAi("provider.refine.appendHighlightsButton")}</span>
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
