"use client";

import * as React from "react";
import { AlertCircle } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

export interface FormFieldErrorProps {
  id?: string;
  message?: string | null;
  className?: string;
}

/**
 * Consistent inline validation error message rendered directly below an invalid form control.
 * Uses `role="alert"` and pairs color with a clear icon for accessible visual guidance.
 */
export function FormFieldError({
  id,
  message,
  className,
}: FormFieldErrorProps) {
  if (!message) return null;

  return (
    <p
      id={id}
      role="alert"
      className={cn(
        "flex items-start gap-1.5 text-xs font-medium text-destructive leading-relaxed",
        className,
      )}
    >
      <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}

export interface RequiredFieldsLegendProps {
  className?: string;
}

/**
 * Concise, localized legend explaining the `*` required field indicator.
 * Uses the globally available `Common.forms` namespace so it works on every route.
 */
export function RequiredFieldsLegend({ className }: RequiredFieldsLegendProps) {
  const t = useTranslations("Common.forms");

  return (
    <p
      data-required-legend="true"
      className={cn(
        "flex items-center gap-1 text-xs text-muted-foreground",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className="font-bold text-destructive select-none"
      >
        *
      </span>
      <span>{t("requiredLegend")}</span>
    </p>
  );
}
