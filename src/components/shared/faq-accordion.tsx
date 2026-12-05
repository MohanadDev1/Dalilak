"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";

import { cn } from "@/lib/utils";

export interface FaqAccordionItem {
  id: string;
  question: string;
  answer: string;
}

export interface FaqAccordionProps {
  items: readonly FaqAccordionItem[];
  defaultOpenId?: string | null;
  className?: string;
}

/**
 * Accessible, zero-dependency interactive FAQ accordion matching Dalilak's
 * Petrol/Surface design tokens and RTL/LTR layout rules.
 */
export function FaqAccordion({
  items,
  defaultOpenId = null,
  className,
}: FaqAccordionProps) {
  const [openId, setOpenId] = React.useState<string | null>(
    defaultOpenId ?? items[0]?.id ?? null,
  );

  return (
    <div className={cn("space-y-2.5", className)} data-faq-accordion="true">
      {items.map((item) => {
        const isOpen = openId === item.id;
        const panelId = `faq-panel-${item.id}`;
        const buttonId = `faq-trigger-${item.id}`;

        return (
          <div
            key={item.id}
            data-faq-item={item.id}
            className={cn(
              "overflow-hidden rounded-xl border bg-card transition-colors",
              isOpen ? "border-brand/35 shadow-2xs" : "border-border/80",
            )}
          >
            <h3>
              <button
                id={buttonId}
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpenId((prev) => (prev === item.id ? null : item.id))}
                className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-start text-sm font-semibold text-foreground transition-colors hover:bg-surface/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-5 sm:py-4 cursor-pointer"
              >
                <span className="leading-snug">{item.question}</span>
                <ChevronDown
                  className={cn(
                    "size-4 shrink-0 text-muted-foreground transition-transform duration-200",
                    isOpen && "rotate-180 text-brand",
                  )}
                  aria-hidden="true"
                />
              </button>
            </h3>
            {isOpen && (
              <div
                id={panelId}
                role="region"
                aria-labelledby={buttonId}
                className="border-t border-border/65 bg-surface/40 px-4 py-3.5 text-xs leading-relaxed text-muted-foreground sm:px-5 sm:py-4 sm:text-sm"
              >
                {item.answer}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
