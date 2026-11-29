"use client";

import * as React from "react";
import { Eye, EyeOff } from "lucide-react";

import { Input, type InputProps } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export interface PasswordInputProps extends Omit<InputProps, "type"> {
  showPasswordLabel: string;
  hidePasswordLabel: string;
}

/**
 * Accessible password input with a direction-aware visibility toggle button.
 * Uses logical CSS properties (`pe-10`, `end-1`) for seamless RTL (Arabic) and LTR (English) layout.
 */
export const PasswordInput = React.forwardRef<
  HTMLInputElement,
  PasswordInputProps
>(
  (
    { className, showPasswordLabel, hidePasswordLabel, disabled, ...props },
    ref,
  ) => {
    const [isVisible, setIsVisible] = React.useState(false);

    const toggleLabel = isVisible ? hidePasswordLabel : showPasswordLabel;

    return (
      <div className="relative w-full">
        <Input
          ref={ref}
          type={isVisible ? "text" : "password"}
          disabled={disabled}
          className={cn("pe-10", className)}
          {...props}
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => setIsVisible((prev) => !prev)}
          aria-label={toggleLabel}
          aria-pressed={isVisible}
          title={toggleLabel}
          className="absolute inset-y-0 end-0 flex w-10 items-center justify-center rounded-e-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50 cursor-pointer"
        >
          {isVisible ? (
            <EyeOff className="size-4" aria-hidden="true" />
          ) : (
            <Eye className="size-4" aria-hidden="true" />
          )}
        </button>
      </div>
    );
  },
);

PasswordInput.displayName = "PasswordInput";
