"use client";

import * as React from "react";
import { ArrowRight, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ROUTES } from "@/lib/constants";
import { useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

export interface AiSmartSearchEntryProps {
  locale: Locale;
  initialQuery?: string;
  compact?: boolean;
  className?: string;
}

/**
 * Natural-language AI Smart Search Entry bar with interactive typing suggestions.
 * Embeds seamlessly inside Homepage Hero and `/search` to launch the conversational
 * AI Customer Assistant (`/assistant?q=...`) with zero friction.
 */
export function AiSmartSearchEntry({
  initialQuery = "",
  compact = false,
  className,
}: AiSmartSearchEntryProps) {
  const tAi = useTranslations("Ai");
  const router = useRouter();
  const [query, setQuery] = React.useState(initialQuery);
  const [isFocused, setIsFocused] = React.useState(false);

  const suggestions = React.useMemo(
    () => [
      tAi("customer.examples.mathTutor"),
      tAi("customer.examples.logoDesigner"),
      tAi("customer.examples.architect"),
      tAi("customer.examples.webDeveloper"),
      tAi("customer.examples.electrician"),
      tAi("customer.examples.englishCoach"),
    ],
    [tAi],
  );

  const filteredSuggestions = React.useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return suggestions.slice(0, compact ? 3 : 4);
    const matching = suggestions.filter((s) =>
      s.toLowerCase().includes(trimmed),
    );
    return matching.length > 0 ? matching.slice(0, 4) : suggestions.slice(0, 3);
  }, [query, suggestions, compact]);

  const navigateToAssistant = (rawText: string) => {
    const trimmed = rawText.trim();
    const target = trimmed
      ? `${ROUTES.assistant}?q=${encodeURIComponent(trimmed)}`
      : ROUTES.assistant;
    router.push(target);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    navigateToAssistant(query);
  };

  return (
    <div
      className={cn(
        "w-full rounded-2xl border border-brand/30 bg-card/95 p-3 sm:p-4 shadow-sm backdrop-blur-sm",
        className,
      )}
    >
      <form
        onSubmit={handleSubmit}
        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
      >
        <div className="relative flex-1">
          <Sparkles
            className="pointer-events-none absolute top-1/2 start-3 size-4 -translate-y-1/2 text-brand"
            aria-hidden="true"
          />
          <Input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setTimeout(() => setIsFocused(false), 160)}
            maxLength={300}
            placeholder={tAi("customer.smartEntryPlaceholder")}
            aria-label={tAi("customer.smartEntryLabel")}
            className="h-11 ps-9 pe-3 text-sm bg-background/80"
          />
        </div>

        <Button
          type="submit"
          variant="brand"
          className="h-11 gap-2 px-5 shrink-0"
        >
          <span>{tAi("customer.smartEntryButton")}</span>
          <ArrowRight
            className="size-4 shrink-0 rtl:rotate-180"
            aria-hidden="true"
          />
        </Button>
      </form>

      <div
        className={cn(
          "mt-2.5 flex flex-wrap items-center gap-1.5",
          compact && !isFocused && "hidden sm:flex",
        )}
      >
        <span className="text-[11px] font-medium text-muted-foreground me-1">
          {tAi("customer.tryAskingLabel")}
        </span>
        {filteredSuggestions.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => navigateToAssistant(item)}
            className="rounded-full border border-border/80 bg-surface/80 px-2.5 py-1 text-[11px] text-muted-foreground transition-colors hover:border-brand/45 hover:bg-brand-subtle/60 hover:text-brand-text cursor-pointer"
          >
            {item}
          </button>
        ))}
      </div>
    </div>
  );
}
