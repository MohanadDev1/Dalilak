"use client";

import * as React from "react";
import { Check, Globe } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LOCALE_DIRECTIONS, SUPPORTED_LOCALES } from "@/lib/constants";
import { usePathname, useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

export interface LanguageSwitcherProps {
  className?: string;
  variant?: "outline" | "ghost" | "default";
  size?: "sm" | "default" | "lg";
}

/**
 * Accessible Language Switcher that preserves the active route path and search parameters
 * when switching between Arabic (`/ar`, RTL) and English (`/en`, LTR).
 */
export function LanguageSwitcher({
  className,
  variant = "outline",
  size = "sm",
}: LanguageSwitcherProps) {
  const locale = useLocale() as Locale;
  const pathname = usePathname();
  const router = useRouter();
  const [isPending, startTransition] = React.useTransition();
  const tLocale = useTranslations("Common.locale");
  const tNav = useTranslations("Navigation");

  const handleSelectLocale = (nextLocale: Locale) => {
    if (nextLocale === locale) return;
    const search =
      typeof window !== "undefined" ? window.location.search : "";
    const targetHref = search ? `${pathname}${search}` : pathname;
    startTransition(() => {
      router.replace(targetHref, { locale: nextLocale });
    });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={variant}
          size={size}
          disabled={isPending}
          aria-label={tLocale("switchLabel")}
          className={cn("gap-1.5 font-medium", className)}
        >
          <Globe className="size-4 text-primary shrink-0" aria-hidden="true" />
          <span>{tLocale(locale)}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[11rem]">
        <DropdownMenuLabel>{tNav("languageMenuLabel")}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {SUPPORTED_LOCALES.map((itemLocale) => {
          const isActive = itemLocale === locale;
          const itemDir = LOCALE_DIRECTIONS[itemLocale];
          return (
            <DropdownMenuItem
              key={itemLocale}
              lang={itemLocale}
              dir={itemDir}
              aria-current={isActive ? "true" : undefined}
              onClick={() => handleSelectLocale(itemLocale)}
              className="flex items-center justify-between gap-3 cursor-pointer"
            >
              <span className="font-medium">{tLocale(itemLocale)}</span>
              <span className="flex items-center gap-1.5">
                <span className="rounded-xs bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {itemDir === "rtl" ? tLocale("rtlBadge") : tLocale("ltrBadge")}
                </span>
                {isActive && <Check className="size-4 text-primary shrink-0" />}
              </span>
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
