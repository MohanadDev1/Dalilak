"use client";

import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { postAiEndpoint } from "@/features/ai/lib/ai-client-fetch";
import type { CategoryCheckResult } from "@/features/ai/provider/schemas";
import type { Locale } from "@/types";

export interface CategoryMismatchAlertProps {
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
  selectedCategoryId: string;
  selectedSubcategoryId: string;
  locale: Locale;
  onApplySuggestedCategory: (
    categoryId: string,
    subcategoryId: string | null,
  ) => void;
  onUndoCategoryChange?: () => void;
  canUndoCategory?: boolean;
}

/**
 * Automatic & on-demand Category Mismatch Detector embedded in `ServiceForm`.
 *
 * Rules enforced:
 * - Only suggests real categories & subcategories returned from Dalilak's DB.
 * - Never silently moves the service to another category without user approval.
 * - Preserves all other form values untouched on apply, and supports Undo.
 * - Requests clarification when confidence is below threshold instead of guessing.
 */
export function CategoryMismatchAlert({
  titleAr,
  titleEn,
  descriptionAr,
  descriptionEn,
  selectedCategoryId,
  selectedSubcategoryId,
  locale,
  onApplySuggestedCategory,
  onUndoCategoryChange,
  canUndoCategory = false,
}: CategoryMismatchAlertProps) {
  const tAi = useTranslations("Ai");

  const [isChecking, setIsChecking] = React.useState(false);
  const [result, setResult] = React.useState<CategoryCheckResult | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [dismissedSignature, setDismissedSignature] = React.useState<
    string | null
  >(null);

  const contentSignature = `${selectedCategoryId}|${titleAr.trim()}|${descriptionAr.trim().slice(0, 260)}`;
  const hasEnoughText =
    titleAr.trim().length +
      titleEn.trim().length +
      descriptionAr.trim().length +
      descriptionEn.trim().length >=
    18;

  const lastCheckedSignatureRef = React.useRef<string>("");

  const runCheck = React.useCallback(
    async (isManual: boolean) => {
      if (!selectedCategoryId || !hasEnoughText) {
        return;
      }

      setIsChecking(true);
      setErrorMessage(null);
      if (isManual) {
        setDismissedSignature(null);
      }

      const res = await postAiEndpoint<CategoryCheckResult>(
        "/api/ai/provider/category-check",
        {
          titleAr,
          titleEn,
          descriptionAr,
          descriptionEn,
          selectedCategoryId,
          selectedSubcategoryId:
            selectedSubcategoryId === "none" ? "" : selectedSubcategoryId,
          locale,
        },
        locale,
      );

      setIsChecking(false);

      if (!res.success) {
        if (isManual) {
          setErrorMessage(res.error.message);
        }
        return;
      }

      lastCheckedSignatureRef.current = contentSignature;
      setResult(res.data);
    },
    [
      selectedCategoryId,
      selectedSubcategoryId,
      hasEnoughText,
      titleAr,
      titleEn,
      descriptionAr,
      descriptionEn,
      locale,
      contentSignature,
    ],
  );

  // Subtle debounced auto-check when the provider has entered meaningful text & selected a category
  React.useEffect(() => {
    if (!hasEnoughText || !selectedCategoryId) {
      return;
    }
    if (contentSignature === lastCheckedSignatureRef.current) {
      return;
    }

    const timer = setTimeout(() => {
      void runCheck(false);
    }, 1200);

    return () => clearTimeout(timer);
  }, [contentSignature, hasEnoughText, selectedCategoryId, runCheck]);

  const isDismissed = dismissedSignature === contentSignature;

  return (
    <div className="space-y-3 sm:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <Sparkles className="size-3.5 text-brand" aria-hidden="true" />
          <span>{tAi("provider.categoryCheck.helperText")}</span>
        </span>

        <div className="flex flex-wrap items-center gap-2">
          {canUndoCategory && onUndoCategoryChange && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={onUndoCategoryChange}
              className="h-8 gap-1.5 text-xs"
            >
              <RotateCcw className="size-3.5" aria-hidden="true" />
              <span>{tAi("common.undo")}</span>
            </Button>
          )}

          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={isChecking || !hasEnoughText || !selectedCategoryId}
            onClick={() => void runCheck(true)}
            className="h-8 gap-1.5 text-xs"
          >
            {isChecking ? (
              <>
                <Loader2
                  className="size-3.5 animate-spin"
                  aria-hidden="true"
                />
                <span>{tAi("states.analyzing")}</span>
              </>
            ) : (
              <>
                <ShieldCheck className="size-3.5" aria-hidden="true" />
                <span>{tAi("provider.categoryCheck.checkButton")}</span>
              </>
            )}
          </Button>
        </div>
      </div>

      {errorMessage && (
        <Alert variant="destructive">
          <AlertDescription className="text-xs">{errorMessage}</AlertDescription>
        </Alert>
      )}

      {result && !isDismissed && result.isMismatch && result.suggestedCategoryId && (
        <Alert variant="warning" className="border-warning/50 bg-warning-subtle/60">
          <AlertTriangle className="size-4" aria-hidden="true" />
          <AlertTitle className="flex flex-wrap items-center gap-2 text-sm">
            <span>{tAi("provider.categoryCheck.mismatchTitle")}</span>
            <Badge variant="outline" className="text-[11px]">
              {locale === "ar"
                ? result.suggestedCategoryNameAr
                : result.suggestedCategoryNameEn || result.suggestedCategoryNameAr}
              {result.suggestedSubcategoryNameAr
                ? ` / ${
                    locale === "ar"
                      ? result.suggestedSubcategoryNameAr
                      : result.suggestedSubcategoryNameEn ||
                        result.suggestedSubcategoryNameAr
                  }`
                : ""}
            </Badge>
          </AlertTitle>
          <AlertDescription className="space-y-3 pt-1">
            <p className="text-xs sm:text-sm leading-relaxed">
              {result.reason}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="brand"
                size="sm"
                onClick={() => {
                  if (result.suggestedCategoryId) {
                    onApplySuggestedCategory(
                      result.suggestedCategoryId,
                      result.suggestedSubcategoryId,
                    );
                    setResult(null);
                  }
                }}
                className="h-8 gap-1.5 text-xs"
              >
                <CheckCircle2 className="size-3.5" aria-hidden="true" />
                <span>{tAi("provider.categoryCheck.useSuggestedButton")}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setDismissedSignature(contentSignature)}
                className="h-8 text-xs"
              >
                {tAi("provider.categoryCheck.keepMineButton")}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}

      {result &&
        !isDismissed &&
        !result.isMismatch &&
        result.needsClarification &&
        result.clarificationQuestion && (
          <Alert variant="info">
            <Info className="size-4" aria-hidden="true" />
            <AlertTitle className="text-xs font-semibold">
              {tAi("provider.categoryCheck.clarificationTitle")}
            </AlertTitle>
            <AlertDescription className="text-xs">
              {result.clarificationQuestion}
            </AlertDescription>
          </Alert>
        )}

      {result &&
        !isDismissed &&
        !result.isMismatch &&
        !result.needsClarification && (
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-success/30 bg-success-subtle/40 px-3 py-1.5 text-xs text-foreground">
            <CheckCircle2
              className="size-3.5 text-brand shrink-0"
              aria-hidden="true"
            />
            <span>{result.reason}</span>
          </div>
        )}
    </div>
  );
}
