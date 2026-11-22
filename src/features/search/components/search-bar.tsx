"use client";

import * as React from "react";
import { Search, Sparkles, X } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge, Button, Input, Text } from "@/components/ui";
import { useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import { MAX_SEARCH_QUERY_LENGTH } from "../constants";
import type { SearchScope, SearchSuggestionChip } from "../types";
import { buildSearchHref, sanitizeSearchQuery } from "../utils";

export interface SearchBarProps {
  defaultValue?: string;
  value?: string;
  onValueChange?: (nextValue: string) => void;
  onSubmitSearch?: (sanitizedQuery: string) => void;
  onClear?: () => void;
  scope?: SearchScope;
  categorySlug?: string | null;
  subcategorySlug?: string | null;
  suggestions?: readonly SearchSuggestionChip[];
  onSelectSuggestion?: (chip: SearchSuggestionChip) => void;
  locale?: Locale;
  isLoading?: boolean;
  size?: "default" | "lg";
  placeholder?: string;
  className?: string;
}

/**
 * Reusable bilingual (Arabic RTL / English LTR) Marketplace Search Bar.
 * Can operate in controlled mode on `/[locale]/search` or standalone navigation
 * mode on any public page (such as the landing page hero).
 */
export function SearchBar({
  defaultValue = "",
  value,
  onValueChange,
  onSubmitSearch,
  onClear,
  scope = "all",
  categorySlug = null,
  subcategorySlug = null,
  suggestions = [],
  onSelectSuggestion,
  locale = "ar",
  isLoading = false,
  size = "default",
  placeholder,
  className,
}: SearchBarProps) {
  const tSearch = useTranslations("Search");
  const router = useRouter();
  const [internalTransitionPending, startTransition] = React.useTransition();

  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = React.useState(defaultValue);
  const [validationError, setValidationError] = React.useState<string | null>(
    null,
  );

  React.useEffect(() => {
    if (!isControlled) {
      setInternalValue(defaultValue);
    }
  }, [defaultValue, isControlled]);

  const currentValue = isControlled ? value : internalValue;
  const effectiveLoading = isLoading || internalTransitionPending;

  const updateValue = (next: string) => {
    if (validationError && next.trim().length <= MAX_SEARCH_QUERY_LENGTH) {
      setValidationError(null);
    }
    if (!isControlled) {
      setInternalValue(next);
    }
    onValueChange?.(next);
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (currentValue.trim().length > MAX_SEARCH_QUERY_LENGTH) {
      setValidationError(tSearch("states.invalidQueryError"));
      return;
    }

    setValidationError(null);
    const sanitized = sanitizeSearchQuery(currentValue);

    if (onSubmitSearch) {
      onSubmitSearch(sanitized);
      return;
    }

    const targetHref = buildSearchHref({
      query: sanitized,
      scope,
      categorySlug,
      subcategorySlug,
    });

    startTransition(() => {
      router.push(targetHref);
    });
  };

  const handleClear = () => {
    setValidationError(null);
    updateValue("");
    if (onClear) {
      onClear();
    }
  };

  const handleSuggestionClick = (chip: SearchSuggestionChip) => {
    const chipLabel = locale === "ar" ? chip.labelAr : chip.labelEn;
    updateValue(chipLabel);

    if (onSelectSuggestion) {
      onSelectSuggestion(chip);
      return;
    }

    const targetHref = buildSearchHref({
      query: chipLabel,
      scope,
      categorySlug: chip.categorySlug ?? categorySlug,
      subcategorySlug: chip.subcategorySlug ?? null,
    });

    startTransition(() => {
      router.push(targetHref);
    });
  };

  const resolvedPlaceholder = placeholder ?? tSearch("inputPlaceholder");

  return (
    <div className={cn("w-full space-y-3", className)}>
      <form
        role="search"
        onSubmit={handleSubmit}
        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
      >
        <div className="relative flex-1">
          <Search
            className={cn(
              "text-muted-foreground absolute start-3.5 top-1/2 -translate-y-1/2 pointer-events-none",
              size === "lg" ? "size-5" : "size-4",
            )}
            aria-hidden="true"
          />
          <Input
            type="search"
            value={currentValue}
            onChange={(e) => updateValue(e.target.value)}
            placeholder={resolvedPlaceholder}
            aria-label={tSearch("inputAriaLabel")}
            aria-invalid={Boolean(validationError)}
            className={cn(
              "ps-10 pe-10 bg-card transition-shadow focus-visible:border-brand/70 focus-visible:shadow-[var(--glow-turquoise-sm)]",
              size === "lg" && "h-12 text-base ps-11",
            )}
          />
          {currentValue.length > 0 && (
            <button
              type="button"
              onClick={handleClear}
              aria-label={tSearch("clearButtonLabel")}
              className="absolute end-2.5 top-1/2 -translate-y-1/2 inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-[color,background-color,transform] duration-150 hover:bg-surface hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transform-none cursor-pointer"
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <Button
          type="submit"
          size={size === "lg" ? "lg" : "default"}
          sheen={size === "lg"}
          isLoading={effectiveLoading}
          className="shrink-0"
        >
          {!effectiveLoading && (
            <Search className="size-4" aria-hidden="true" />
          )}
          <span>
            {effectiveLoading
              ? tSearch("searchingButton")
              : tSearch("submitButton")}
          </span>
        </Button>
      </form>

      {validationError && (
        <Text
          role="alert"
          className="text-xs font-medium text-destructive text-start"
        >
          {validationError}
        </Text>
      )}

      {suggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground me-1">
            <Sparkles
              className="size-3.5 text-primary shrink-0"
              aria-hidden="true"
            />
            <span>{tSearch("popularSearchesLabel")}</span>
          </span>
          {suggestions.map((chip) => {
            const label = locale === "ar" ? chip.labelAr : chip.labelEn;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => handleSuggestionClick(chip)}
                className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
              >
                <Badge
                  variant="secondary"
                  className="cursor-pointer hover:bg-primary/15 hover:text-primary transition-colors text-xs font-normal"
                >
                  {label}
                </Badge>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
