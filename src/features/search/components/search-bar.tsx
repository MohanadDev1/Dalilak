"use client";

import * as React from "react";
import { Search, Sparkles, X } from "lucide-react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/typography";
import {
  CategoryNavigationDropdown,
  type CategoryMenuItem,
  type CategorySelection,
} from "@/features/categories/components/category-navigation-dropdown";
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
  /** Real active database categories & subcategories for the integrated category menu trigger. */
  categories?: readonly CategoryMenuItem[];
  /** Custom handler when user picks a category or subcategory from the dropdown. */
  onSelectCategory?: (selection: CategorySelection) => void;
  /** Optional compact secondary control (e.g., mobile filter drawer button) shown beside the category trigger on mobile. */
  mobileActions?: React.ReactNode;
  suggestions?: readonly SearchSuggestionChip[];
  onSelectSuggestion?: (chip: SearchSuggestionChip) => void;
  locale?: Locale;
  isLoading?: boolean;
  size?: "default" | "lg";
  placeholder?: string;
  className?: string;
}

/**
 * Modern, compact, bilingual (Arabic RTL / English LTR) Marketplace Search Bar (T-062).
 *
 * - Pairs a clearly distinguishable menu-icon Category Navigation trigger
 *   (`CategoryNavigationDropdown`) with a prominent search input inside a
 *   refined, low-profile geometric shell.
 * - Preserves all existing controlled & standalone search behaviors.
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
  categories,
  onSelectCategory,
  mobileActions,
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
  const hasCategories = Boolean(categories && categories.length > 0);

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

  const handleCategorySelect = (selection: CategorySelection) => {
    if (onSelectCategory) {
      onSelectCategory(selection);
      return;
    }

    const targetHref = buildSearchHref({
      query: sanitizeSearchQuery(currentValue),
      scope,
      categorySlug: selection.categorySlug,
      subcategorySlug: selection.subcategorySlug,
    });

    startTransition(() => {
      router.push(targetHref);
    });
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
    <div className={cn("w-full space-y-2.5", className)}>
      {/* Compact Unified Geometric Search Shell */}
      <div
        className={cn(
          "relative rounded-2xl border border-border/90 bg-card/95 shadow-sm ring-1 ring-inset ring-foreground/[0.03] transition-[border-color,box-shadow] duration-150 focus-within:border-brand/65 focus-within:shadow-[var(--glow-turquoise-sm)] dark:bg-card/92",
          size === "lg" ? "p-1.5 sm:p-2" : "p-1.5",
        )}
      >
        {/* Clipped decorative layer so dropdown panels are never clipped */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl"
        >
          <div className="absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-brand/45 to-transparent" />
          <svg
            viewBox="0 0 90 54"
            fill="none"
            className="absolute -top-2 end-2 h-11 w-20 opacity-45 dark:opacity-65"
          >
            <polygon
              points="20,4 34,12 34,28 20,36 6,28 6,12"
              stroke="var(--brand)"
              strokeOpacity="0.16"
              strokeWidth="1"
            />
            <polygon
              points="48,4 62,12 62,28 48,36 34,28 34,12"
              stroke="var(--brand)"
              strokeOpacity="0.12"
              strokeWidth="1"
            />
            <polygon
              points="34,28 48,36 48,52 34,60 20,52 20,36"
              stroke="var(--accent)"
              strokeOpacity="0.1"
              strokeWidth="1"
            />
          </svg>
        </div>

        <div className="relative z-10 flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2">
          {/* Primary Search Input + Submit Form (Top on mobile for immediate access, Main flex on desktop) */}
          <form
            role="search"
            onSubmit={handleSubmit}
            className="order-1 sm:order-3 flex flex-1 min-w-0 items-center gap-1.5"
          >
            <div className="relative flex flex-1 min-w-0 items-center">
              <Search
                className={cn(
                  "text-brand/85 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none shrink-0",
                  size === "lg" ? "size-4.5" : "size-4",
                )}
                aria-hidden="true"
              />
              <input
                type="search"
                value={currentValue}
                onChange={(e) => updateValue(e.target.value)}
                placeholder={resolvedPlaceholder}
                aria-label={tSearch("inputAriaLabel")}
                aria-invalid={Boolean(validationError)}
                maxLength={MAX_SEARCH_QUERY_LENGTH + 20}
                className={cn(
                  "w-full min-w-0 rounded-xl bg-transparent text-foreground placeholder:text-muted-foreground transition-colors focus:outline-none [&::-webkit-search-cancel-button]:hidden",
                  size === "lg"
                    ? "h-10 sm:h-11 ps-9.5 pe-9 text-sm sm:text-[15px]"
                    : "h-9.5 ps-9 pe-8 text-xs sm:text-sm",
                )}
              />
              {currentValue.length > 0 && (
                <button
                  type="button"
                  onClick={handleClear}
                  aria-label={tSearch("clearButtonLabel")}
                  className="absolute end-1.5 top-1/2 -translate-y-1/2 inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-[color,background-color,transform] duration-150 hover:bg-surface hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transform-none cursor-pointer"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <Button
              type="submit"
              variant="brand"
              size={size === "lg" ? "default" : "sm"}
              isLoading={effectiveLoading}
              className={cn(
                "shrink-0 rounded-xl",
                size === "lg"
                  ? "h-10 sm:h-11 px-3.5 sm:px-5 text-xs sm:text-sm"
                  : "h-9.5 px-3 sm:px-4 text-xs sm:text-sm",
              )}
            >
              {!effectiveLoading && (
                <Search className="size-3.5 sm:size-4" aria-hidden="true" />
              )}
              <span>
                {effectiveLoading
                  ? tSearch("searchingButton")
                  : tSearch("submitButton")}
              </span>
            </Button>
          </form>

          {/* Distinct Category Navigation Trigger (+ optional mobile filter button) */}
          {hasCategories || mobileActions ? (
            <div className="order-2 sm:order-1 flex items-center gap-1.5 border-t border-border/65 pt-1.5 sm:border-t-0 sm:pt-0 sm:contents">
              {hasCategories && categories ? (
                <>
                  <CategoryNavigationDropdown
                    categories={categories}
                    selectedCategorySlug={categorySlug}
                    selectedSubcategorySlug={subcategorySlug}
                    onSelect={handleCategorySelect}
                    locale={locale}
                    size={size}
                    mobileAnchor="parent"
                    className="flex-1 sm:flex-initial sm:order-1"
                    triggerClassName="w-full sm:w-auto"
                  />

                  {/* Subtle geometric vertical separator on sm+ */}
                  <div
                    aria-hidden="true"
                    className="hidden sm:flex sm:order-2 flex-col items-center justify-center gap-0.5 px-0.5 shrink-0"
                  >
                    <span className="h-2.5 w-px bg-border/80" />
                    <span className="size-1 rotate-45 bg-brand/45" />
                    <span className="h-2.5 w-px bg-border/80" />
                  </div>
                </>
              ) : null}

              {mobileActions ? (
                <div className="shrink-0 sm:order-4 lg:hidden">
                  {mobileActions}
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      {validationError && (
        <Text
          role="alert"
          className="text-xs font-medium text-destructive text-start px-1"
        >
          {validationError}
        </Text>
      )}

      {/* Compact Popular Suggestions Strip (single horizontal row on mobile, tidy wrap on desktop) */}
      {suggestions.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto dalilak-no-scrollbar pb-0.5 sm:flex-wrap sm:overflow-visible sm:pb-0">
          <span className="inline-flex shrink-0 items-center gap-1 text-[11px] sm:text-xs font-medium text-muted-foreground me-0.5">
            <Sparkles
              className="size-3 text-brand shrink-0"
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
                className="shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-full cursor-pointer"
              >
                <Badge
                  variant="secondary"
                  className="rounded-full border border-border/75 bg-surface/75 px-2.5 py-0.5 text-[11px] sm:text-xs font-normal text-foreground/90 transition-colors hover:border-brand/45 hover:bg-brand-subtle hover:text-brand-text"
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
