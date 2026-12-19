"use client";

import * as React from "react";
import {
  AlertCircle,
  Check,
  Languages,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { postAiEndpoint } from "@/features/ai/lib/ai-client-fetch";
import {
  clampWritingTextToLimit,
  CONTEXTUAL_WRITING_CORE_ACTIONS,
  hasSufficientWritingContext,
  WRITING_FIELD_MAX_CHARS,
  type DescriptionRefineAction,
  type DescriptionRefineRequestInput,
  type DescriptionRefineResult,
  type WritingAssistantFieldType,
} from "@/features/ai/provider/schemas";
import { cn } from "@/lib/utils";
import type { Locale, ProviderDeliveryPreference } from "@/types";

const ARABIC_CHAR_REGEX = /[\u0600-\u06FF]/;
const LATIN_CHAR_REGEX = /[A-Za-z]/;

export function detectPredominantTextLanguage(
  text: string,
  fallback: "ar" | "en",
): "ar" | "en" {
  const trimmed = text.trim();
  if (!trimmed) return fallback;
  const arMatches = trimmed.match(/[\u0600-\u06FF]/g)?.length ?? 0;
  const enMatches = trimmed.match(/[A-Za-z]/g)?.length ?? 0;
  if (arMatches === 0 && enMatches === 0) return fallback;
  return arMatches >= enMatches ? "ar" : "en";
}

export interface UseContextualAiFieldOptions {
  currentValue: string;
  onApplyValue: (nextValue: string) => void;
  maxChars?: number;
  initialOpen?: boolean;
}

/**
 * Shared state hook for attaching a compact "Generate with AI" trigger + Undo
 * beside any long-text field without automatically overwriting or saving data.
 */
export function useContextualAiField({
  currentValue,
  onApplyValue,
  maxChars = 3000,
  initialOpen = false,
}: UseContextualAiFieldOptions) {
  const [isOpen, setIsOpen] = React.useState(initialOpen);
  const [undoSnapshot, setUndoSnapshot] = React.useState<string | null>(null);

  const applyGeneratedText = React.useCallback(
    (nextText: string) => {
      const clamped = clampWritingTextToLimit(nextText, maxChars);
      setUndoSnapshot(currentValue);
      onApplyValue(clamped);
    },
    [currentValue, maxChars, onApplyValue],
  );

  const undoLastApply = React.useCallback(() => {
    if (undoSnapshot === null) return;
    onApplyValue(undoSnapshot);
    setUndoSnapshot(null);
  }, [onApplyValue, undoSnapshot]);

  return {
    isOpen,
    setIsOpen,
    toggleOpen: () => setIsOpen((prev) => !prev),
    canUndo: undoSnapshot !== null,
    applyGeneratedText,
    undoLastApply,
  };
}

export interface AiWritingTriggerButtonProps {
  isOpen: boolean;
  onToggle: () => void;
  canUndo?: boolean;
  onUndo?: () => void;
  disabled?: boolean;
  fieldId?: string;
  className?: string;
}

/**
 * Compact trigger button placed beside relevant provider description labels:
 * - Arabic: "إنشاء بالذكاء الاصطناعي"
 * - English: "Generate with AI"
 */
export function AiWritingTriggerButton({
  isOpen,
  onToggle,
  canUndo = false,
  onUndo,
  disabled = false,
  fieldId,
  className,
}: AiWritingTriggerButtonProps) {
  const tAi = useTranslations("Ai");

  return (
    <div className={cn("inline-flex flex-wrap items-center gap-1.5", className)}>
      {canUndo && onUndo && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={onUndo}
          data-ai-writing-undo={fieldId || "true"}
          className="h-7 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
        >
          <RotateCcw className="size-3 shrink-0" aria-hidden="true" />
          <span>{tAi("common.undo")}</span>
        </Button>
      )}

      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={disabled}
        aria-expanded={isOpen}
        data-ai-writing-trigger={fieldId || "true"}
        onClick={onToggle}
        className={cn(
          "h-7 gap-1.5 px-2.5 text-[11px] font-medium transition-colors",
          isOpen
            ? "border-brand/50 bg-brand-subtle text-brand-text"
            : "border-brand/30 bg-brand-subtle/35 text-brand-text hover:border-brand/50 hover:bg-brand-subtle/70",
        )}
      >
        <Sparkles className="size-3 shrink-0" aria-hidden="true" />
        <span>{tAi("provider.refine.triggerButton")}</span>
      </Button>
    </div>
  );
}

export interface DescriptionRefineToolbarProps {
  fieldType?: WritingAssistantFieldType;
  targetLanguage: "ar" | "en";
  /** Allows switching output language (AR/EN) independently of the UI locale. Defaults to true. */
  allowLanguageSwitch?: boolean;
  locale: Locale;
  currentTitle?: string;
  currentDescription: string;
  /** Optional text from a paired AR/EN field (used for 1-click cross-field translation or context). */
  counterpartText?: string;
  categoryName?: string;
  subcategoryName?: string;
  specialization?: string;
  skills?: readonly string[];
  yearsOfExperience?: number;
  deliveryType?: ProviderDeliveryPreference;
  city?: string;
  pricingSummary?: string;
  maxChars?: number;
  disabled?: boolean;
  onApplyDescription: (nextDescription: string) => void;
  onApplySuggestedTitle?: (nextTitle: string) => void;
  /** Optional external undo state when paired with `useContextualAiField`. */
  canExternalUndo?: boolean;
  onExternalUndo?: () => void;
  onClose?: () => void;
}

/**
 * Reusable Contextual AI Writing Assistant panel placed beside/under provider long-text fields.
 * Supports:
 * - Generate professional content, Improve, Shorten, Expand, Correct grammar, Translate (AR <-> EN)
 * - Optional service-specific helpers (Extract highlights, Suggest title)
 * - Independent field target language (Arabic / English regardless of UI locale)
 * - Grounded in non-sensitive form context; requests a short brief if context is insufficient
 * - Preview with Apply, Regenerate, Cancel, and Undo — NEVER overwrites or saves automatically
 */
export function DescriptionRefineToolbar({
  fieldType = "service_description",
  targetLanguage,
  allowLanguageSwitch = true,
  locale,
  currentTitle = "",
  currentDescription,
  counterpartText = "",
  categoryName,
  subcategoryName,
  specialization,
  skills = [],
  yearsOfExperience,
  deliveryType,
  city,
  pricingSummary,
  maxChars,
  disabled = false,
  onApplyDescription,
  onApplySuggestedTitle,
  canExternalUndo = false,
  onExternalUndo,
  onClose,
}: DescriptionRefineToolbarProps) {
  const tAi = useTranslations("Ai");

  const effectiveMaxChars = Math.min(
    maxChars ?? WRITING_FIELD_MAX_CHARS[fieldType],
    WRITING_FIELD_MAX_CHARS[fieldType],
  );

  const [selectedLanguage, setSelectedLanguage] = React.useState<"ar" | "en">(
    targetLanguage,
  );
  const [hasManualLanguageChoice, setHasManualLanguageChoice] =
    React.useState(false);
  React.useEffect(() => {
    setSelectedLanguage(targetLanguage);
    setHasManualLanguageChoice(false);
  }, [targetLanguage]);

  const [userPrompt, setUserPrompt] = React.useState("");
  const [showBriefInput, setShowBriefInput] = React.useState(false);
  const [needsBriefNotice, setNeedsBriefNotice] = React.useState(false);
  const briefInputRef = React.useRef<HTMLInputElement | null>(null);

  const [activeAction, setActiveAction] =
    React.useState<DescriptionRefineAction | null>(null);
  const [lastRequest, setLastRequest] =
    React.useState<DescriptionRefineRequestInput | null>(null);
  const [result, setResult] = React.useState<DescriptionRefineResult | null>(
    null,
  );
  const [editableRefinedText, setEditableRefinedText] = React.useState("");
  const [internalPreviousValue, setInternalPreviousValue] = React.useState<
    string | null
  >(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const trimmedDesc = currentDescription.trim();
  const trimmedCounterpart = counterpartText.trim();
  const hasExistingText = trimmedDesc.length >= 5;
  const canTranslate = trimmedDesc.length >= 3 || trimmedCounterpart.length >= 3;

  const contextLabels = React.useMemo(() => {
    const items: string[] = [];
    if (currentTitle.trim()) items.push(currentTitle.trim().slice(0, 42));
    if (categoryName?.trim()) items.push(categoryName.trim());
    if (subcategoryName?.trim()) items.push(subcategoryName.trim());
    if (specialization?.trim()) items.push(specialization.trim());
    if (skills.length > 0) items.push(skills.slice(0, 3).join("، "));
    return items;
  }, [categoryName, currentTitle, skills, specialization, subcategoryName]);

  const resolveTranslateTargetLanguage = (): "ar" | "en" => {
    // If current field is empty and counterpart has text, translate INTO this field's selectedLanguage!
    if (trimmedDesc.length < 3 && trimmedCounterpart.length >= 3) {
      return selectedLanguage;
    }
    if (hasManualLanguageChoice) {
      return selectedLanguage;
    }
    const hasAr = ARABIC_CHAR_REGEX.test(trimmedDesc);
    const hasEn = LATIN_CHAR_REGEX.test(trimmedDesc);
    if (hasAr && !hasEn) return "en";
    if (hasEn && !hasAr) return "ar";
    const detected = detectPredominantTextLanguage(trimmedDesc, selectedLanguage);
    return detected === "ar" ? "en" : "ar";
  };

  const executeRequest = async (payload: DescriptionRefineRequestInput) => {
    if (activeAction || disabled) return;

    setActiveAction(payload.action);
    setErrorMessage(null);
    setNeedsBriefNotice(false);
    setLastRequest(payload);

    const res = await postAiEndpoint<DescriptionRefineResult>(
      "/api/ai/provider/refine-description",
      payload,
      locale,
    );

    setActiveAction(null);

    if (!res.success) {
      setErrorMessage(res.error.message);
      return;
    }

    const clampedRefined = res.data.refinedText
      ? clampWritingTextToLimit(res.data.refinedText, effectiveMaxChars)
      : "";
    setEditableRefinedText(clampedRefined);
    setResult({
      ...res.data,
      refinedText: clampedRefined,
    });
  };

  const handleAction = async (action: DescriptionRefineAction) => {
    if (activeAction || disabled) return;

    const resolvedTargetLang =
      action === "translate" ? resolveTranslateTargetLanguage() : selectedLanguage;

    if (action === "generate") {
      const sufficient = hasSufficientWritingContext({
        action: "generate",
        currentDescription,
        counterpartText,
        userPrompt,
        currentTitle,
        categoryName,
        subcategoryName,
        specialization,
        skills,
      });

      if (!sufficient) {
        setShowBriefInput(true);
        setNeedsBriefNotice(true);
        setErrorMessage(null);
        window.requestAnimationFrame(() => {
          briefInputRef.current?.focus();
        });
        return;
      }
    } else if (action === "translate") {
      if (!canTranslate) {
        setErrorMessage(tAi("provider.refine.emptyTextForRefineHint"));
        return;
      }
      if (resolvedTargetLang !== selectedLanguage) {
        setSelectedLanguage(resolvedTargetLang);
      }
    } else if (!hasExistingText) {
      setErrorMessage(tAi("provider.refine.emptyTextForRefineHint"));
      return;
    }

    const payload: DescriptionRefineRequestInput = {
      action,
      fieldType,
      targetLanguage: resolvedTargetLang,
      locale,
      currentTitle,
      currentDescription,
      counterpartText,
      userPrompt: userPrompt.trim(),
      categoryName,
      subcategoryName,
      specialization,
      skills: [...skills],
      yearsOfExperience:
        typeof yearsOfExperience === "number" && yearsOfExperience > 0
          ? yearsOfExperience
          : undefined,
      deliveryType,
      city,
      pricingSummary,
      maxChars: effectiveMaxChars,
    };

    await executeRequest(payload);
  };

  const handleRegenerate = async () => {
    if (!lastRequest || activeAction || disabled) return;
    await executeRequest({
      ...lastRequest,
      currentTitle,
      currentDescription,
      counterpartText,
      userPrompt: userPrompt.trim() || lastRequest.userPrompt,
      targetLanguage:
        lastRequest.action === "translate"
          ? lastRequest.targetLanguage
          : selectedLanguage,
      maxChars: effectiveMaxChars,
    });
  };

  const handleApplyRefined = () => {
    const candidateText = editableRefinedText.trim() || result?.refinedText || "";
    if (!candidateText) return;
    const clamped = clampWritingTextToLimit(candidateText, effectiveMaxChars);
    setInternalPreviousValue(currentDescription);
    onApplyDescription(clamped);
    setEditableRefinedText("");
    setResult(null);
  };

  const handleAppendHighlights = () => {
    if (!result || result.highlights.length === 0) return;
    const bulletBlock = result.highlights.map((item) => `• ${item}`).join("\n");
    const header =
      result.targetLanguage === "ar" ? "أبرز المميزات:" : "Key highlights:";
    const merged = clampWritingTextToLimit(
      trimmedDesc ? `${trimmedDesc}\n\n${header}\n${bulletBlock}` : `${header}\n${bulletBlock}`,
      effectiveMaxChars,
    );
    setInternalPreviousValue(currentDescription);
    onApplyDescription(merged);
    setResult(null);
  };

  const handleUndo = () => {
    if (onExternalUndo && canExternalUndo) {
      onExternalUndo();
      setInternalPreviousValue(null);
      return;
    }
    if (internalPreviousValue === null) return;
    onApplyDescription(internalPreviousValue);
    setInternalPreviousValue(null);
  };

  const showUndo = canExternalUndo || internalPreviousValue !== null;
  const showServiceExtras =
    fieldType === "service_description" && Boolean(onApplySuggestedTitle);

  return (
    <div
      data-ai-writing-panel={fieldType}
      className="rounded-xl border border-brand/25 bg-surface/60 p-3 space-y-2.5"
    >
      {/* Header row: Label + Independent Target Language Switcher + Close */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-text">
          <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{tAi("provider.refine.toolbarLabel")}</span>
        </span>

        <div className="flex flex-wrap items-center gap-1.5">
          {allowLanguageSwitch && (
            <div
              role="group"
              aria-label={tAi("provider.refine.targetLanguageLabel")}
              className="inline-flex items-center rounded-lg border border-border bg-background p-0.5 text-[11px]"
            >
              <Languages
                className="ms-1.5 me-1 size-3 text-muted-foreground shrink-0"
                aria-hidden="true"
              />
              <button
                type="button"
                disabled={Boolean(activeAction) || disabled}
                aria-pressed={selectedLanguage === "ar"}
                onClick={() => {
                  setSelectedLanguage("ar");
                  setHasManualLanguageChoice(true);
                }}
                className={cn(
                  "rounded-md px-2 py-0.5 font-medium transition-colors cursor-pointer",
                  selectedLanguage === "ar"
                    ? "bg-brand-subtle text-brand-text"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {tAi("provider.refine.langAr")}
              </button>
              <button
                type="button"
                disabled={Boolean(activeAction) || disabled}
                aria-pressed={selectedLanguage === "en"}
                onClick={() => {
                  setSelectedLanguage("en");
                  setHasManualLanguageChoice(true);
                }}
                className={cn(
                  "rounded-md px-2 py-0.5 font-medium transition-colors cursor-pointer",
                  selectedLanguage === "en"
                    ? "bg-brand-subtle text-brand-text"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {tAi("provider.refine.langEn")}
              </button>
            </div>
          )}

          {showUndo && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled || Boolean(activeAction)}
              onClick={handleUndo}
              className="h-6 gap-1 px-2 text-[11px] text-muted-foreground hover:text-foreground"
            >
              <RotateCcw className="size-3" aria-hidden="true" />
              <span>{tAi("common.undo")}</span>
            </Button>
          )}

          {onClose && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={onClose}
              aria-label={tAi("common.dismiss")}
              className="size-6 text-muted-foreground"
            >
              <X className="size-3.5" aria-hidden="true" />
            </Button>
          )}
        </div>
      </div>

      {/* Context chips + optional/requested short brief */}
      {contextLabels.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
          <span>{tAi("provider.refine.contextUsedLabel")}</span>
          {contextLabels.map((item) => (
            <Badge
              key={item}
              variant="outline"
              className="max-w-[200px] truncate px-1.5 py-0 text-[10px] font-normal"
            >
              {item}
            </Badge>
          ))}
        </div>
      )}

      {showBriefInput ? (
        <div className="space-y-1.5">
          {needsBriefNotice && (
            <p className="text-[11px] font-medium text-warning-text">
              {tAi("provider.refine.insufficientContextPrompt")}
            </p>
          )}
          <div className="flex flex-col gap-1.5 sm:flex-row">
            <Input
              ref={briefInputRef}
              type="text"
              value={userPrompt}
              maxLength={600}
              disabled={Boolean(activeAction) || disabled}
              dir={selectedLanguage === "ar" ? "rtl" : "ltr"}
              aria-label={tAi("provider.refine.briefLabel")}
              placeholder={tAi("provider.refine.briefPlaceholder")}
              onChange={(e) => {
                setUserPrompt(e.target.value);
                if (needsBriefNotice && e.target.value.trim().length >= 5) {
                  setNeedsBriefNotice(false);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleAction("generate");
                }
              }}
              className="h-8 text-xs bg-background"
            />
          </div>
        </div>
      ) : (
        <div>
          <button
            type="button"
            disabled={Boolean(activeAction) || disabled}
            onClick={() => setShowBriefInput(true)}
            className="text-[11px] font-medium text-muted-foreground underline-offset-4 hover:text-brand-text hover:underline cursor-pointer"
          >
            + {tAi("provider.refine.briefOptionalToggle")}
          </button>
        </div>
      )}

      {/* Action Buttons: Generate, Improve, Shorten, Expand, Correct Grammar, Translate (+ Service extras) */}
      <div className="flex flex-wrap items-center gap-1.5">
        {CONTEXTUAL_WRITING_CORE_ACTIONS.map((action) => {
          const isRunning = activeAction === action;
          const isDisabledByContent =
            action === "generate"
              ? false
              : action === "translate"
                ? !canTranslate
                : !hasExistingText;

          return (
            <button
              key={action}
              type="button"
              data-ai-writing-action={action}
              disabled={disabled || Boolean(activeAction) || isDisabledByContent}
              onClick={() => void handleAction(action)}
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed",
                action === "generate"
                  ? "border-brand/40 bg-brand-subtle/50 text-brand-text hover:bg-brand-subtle"
                  : "border-border bg-background/90 text-foreground hover:border-brand/45 hover:bg-brand-subtle/50 hover:text-brand-text",
              )}
            >
              {isRunning ? (
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              ) : action === "generate" ? (
                <Sparkles className="size-3" aria-hidden="true" />
              ) : null}
              <span>{tAi(`provider.refine.actions.${action}`)}</span>
            </button>
          );
        })}

        {showServiceExtras &&
          (["extract_highlights", "suggest_title"] as const).map((action) => {
            const isRunning = activeAction === action;
            return (
              <button
                key={action}
                type="button"
                data-ai-writing-action={action}
                disabled={disabled || Boolean(activeAction) || !hasExistingText}
                onClick={() => void handleAction(action)}
                className="inline-flex items-center gap-1 rounded-md border border-border bg-background/90 px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-brand/45 hover:bg-brand-subtle/50 hover:text-brand-text disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
              >
                {isRunning && (
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" />
                )}
                <span>{tAi(`provider.refine.actions.${action}`)}</span>
              </button>
            );
          })}
      </div>

      {errorMessage && (
        <Alert variant="destructive" className="py-2.5">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription className="text-xs">{errorMessage}</AlertDescription>
        </Alert>
      )}

      {/* Preview Card with Apply, Regenerate, Cancel (never overwrites automatically) */}
      {result && (
        <div
          data-ai-writing-preview="true"
          className="rounded-xl border border-brand/35 bg-background p-3.5 space-y-3 text-xs shadow-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="brand" className="text-[10px]">
                {tAi(`provider.refine.actions.${result.action}`)}
              </Badge>
              <Badge variant="outline" className="text-[10px]">
                {result.targetLanguage === "ar"
                  ? tAi("provider.refine.langAr")
                  : tAi("provider.refine.langEn")}
              </Badge>
              {result.summaryOfChanges && (
                <span className="text-muted-foreground">
                  {result.summaryOfChanges}
                </span>
              )}
            </div>
            {result.refinedText && (
              <span className="text-[11px] font-mono text-muted-foreground">
                {tAi("provider.refine.charCountLabel", {
                  count: result.refinedText.length,
                  max: effectiveMaxChars,
                })}
              </span>
            )}
          </div>

          {result.refinedText && (
            <div
              className={cn(
                "grid gap-2.5",
                result.originalText.trim() ? "sm:grid-cols-2" : "grid-cols-1",
              )}
            >
              {result.originalText.trim() && (
                <div className="rounded-lg border border-border/80 bg-surface/60 p-2.5 space-y-1">
                  <span className="text-[11px] font-semibold text-muted-foreground block">
                    {tAi("provider.refine.beforeLabel")}
                  </span>
                  <p
                    dir={
                      detectPredominantTextLanguage(
                        result.originalText,
                        targetLanguage,
                      ) === "ar"
                        ? "rtl"
                        : "ltr"
                    }
                    className="whitespace-pre-line text-muted-foreground leading-relaxed max-h-48 overflow-y-auto"
                  >
                    {result.originalText}
                  </p>
                </div>
              )}

              <div className="rounded-lg border border-brand/35 bg-card p-2.5 space-y-1">
                <span className="text-[11px] font-semibold text-brand-text block">
                  {tAi("provider.refine.afterLabel")}
                </span>
                <textarea
                  value={editableRefinedText}
                  onChange={(e) => setEditableRefinedText(e.target.value)}
                  maxLength={effectiveMaxChars}
                  rows={5}
                  disabled={Boolean(activeAction) || disabled}
                  dir={result.targetLanguage === "ar" ? "rtl" : "ltr"}
                  aria-label={tAi("provider.refine.afterLabel")}
                  data-ai-writing-editable-preview="true"
                  className="w-full resize-y rounded-md border border-border/70 bg-background/80 p-2 text-xs text-foreground leading-relaxed focus:outline-none focus:ring-2 focus:ring-brand/40"
                />
              </div>
            </div>
          )}

          {result.highlights.length > 0 && (
            <div className="rounded-lg border border-border/80 bg-card p-2.5 space-y-1.5">
              <span className="text-[11px] font-semibold text-foreground block">
                {tAi("provider.refine.highlightsLabel")}
              </span>
              <ul
                dir={result.targetLanguage === "ar" ? "rtl" : "ltr"}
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

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={Boolean(activeAction)}
              onClick={() => setResult(null)}
              data-ai-writing-cancel="true"
              className="h-7 text-xs"
            >
              {tAi("provider.refine.cancelButton")}
            </Button>

            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={Boolean(activeAction) || !lastRequest}
              onClick={() => void handleRegenerate()}
              data-ai-writing-regenerate="true"
              className="h-7 gap-1 text-xs"
            >
              {activeAction ? (
                <Loader2 className="size-3 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="size-3" aria-hidden="true" />
              )}
              <span>{tAi("provider.refine.regenerateButton")}</span>
            </Button>

            {result.refinedText && (
              <Button
                type="button"
                variant="brand"
                size="sm"
                disabled={Boolean(activeAction)}
                onClick={handleApplyRefined}
                data-ai-writing-apply="true"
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
                disabled={Boolean(activeAction)}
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
