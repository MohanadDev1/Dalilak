import * as React from "react";
import { Loader2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { buttonVariants, type ButtonVariantProps } from "./button-variants";

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    ButtonVariantProps {
  asChild?: boolean;
  isLoading?: boolean;
  /**
   * Adds the subtle diagonal specular light reflection sweep on hover.
   * Automatically enabled on `variant="brand"` and opt-in for key primary CTAs.
   */
  sheen?: boolean;
}

function assignRef<T>(ref: React.Ref<T> | undefined, value: T | null): void {
  if (!ref) return;
  if (typeof ref === "function") {
    ref(value);
  } else if (typeof ref === "object" && "current" in ref) {
    (ref as React.MutableRefObject<T | null>).current = value;
  }
}

function mergeSlotProps(
  slotProps: Record<string, unknown>,
  childProps: Record<string, unknown>,
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...slotProps, ...childProps };

  for (const propName of Object.keys(childProps)) {
    const slotValue = slotProps[propName];
    const childValue = childProps[propName];

    if (/^on[A-Z]/.test(propName)) {
      if (typeof slotValue === "function" && typeof childValue === "function") {
        merged[propName] = (...args: unknown[]) => {
          const result = (childValue as (...a: unknown[]) => unknown)(...args);
          (slotValue as (...a: unknown[]) => unknown)(...args);
          return result;
        };
      } else if (slotValue !== undefined) {
        merged[propName] = slotValue;
      }
    } else if (propName === "style") {
      merged.style = {
        ...(slotValue as React.CSSProperties | undefined),
        ...(childValue as React.CSSProperties | undefined),
      };
    } else if (propName === "className") {
      merged.className = cn(
        slotValue as string | undefined,
        childValue as string | undefined,
      );
    }
  }

  return merged;
}

/**
 * Pure, server-and-client universal Button primitive.
 * Uses GPU-composited Tailwind CSS transitions (`button-variants.ts`) with zero
 * `motion/react` or hook overhead, allowing `<Button>` and `<Button asChild><Link>`
 * inside Server Components to ship 0 KB of client JavaScript.
 */
const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  (
    {
      className,
      variant,
      size,
      asChild = false,
      isLoading = false,
      sheen = false,
      disabled,
      children,
      ...props
    },
    ref,
  ) => {
    const isDisabled = Boolean(disabled || isLoading);

    const computedClassName = cn(
      buttonVariants({ variant, size }),
      sheen && "btn-sheen",
      isLoading && "cursor-wait",
      isDisabled && asChild && "pointer-events-none opacity-50 shadow-none",
      className,
    );

    if (asChild && React.isValidElement<Record<string, unknown>>(children)) {
      const childProps = children.props ?? {};
      const childRef = childProps.ref as React.Ref<HTMLButtonElement> | undefined;
      const mergedProps = mergeSlotProps(
        {
          ...props,
          className: computedClassName,
          "aria-busy": isLoading || undefined,
          "aria-disabled": isDisabled || undefined,
        },
        childProps,
      );

      if (ref || childRef) {
        mergedProps.ref =
          ref && childRef
            ? (node: HTMLButtonElement | null) => {
                assignRef(ref, node);
                assignRef(childRef, node);
              }
            : (ref ?? childRef);
      }

      return React.cloneElement(children, mergedProps);
    }

    return (
      <button
        ref={ref}
        className={computedClassName}
        disabled={isDisabled}
        aria-busy={isLoading || undefined}
        {...props}
      >
        {isLoading ? (
          <span
            className="inline-flex shrink-0 items-center justify-center overflow-hidden"
            aria-hidden="true"
          >
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          </span>
        ) : null}
        {children}
      </button>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
