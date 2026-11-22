"use client";

import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { Loader2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";

import {
  buttonSpinnerVariants,
  getButtonInteractionProps,
  type ButtonMotionTier,
} from "@/lib/motion";
import { cn } from "@/lib/utils";
import { buttonVariants, type ButtonVariantProps } from "./button-variants";

const MotionSlot = motion.create(Slot);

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

function resolveMotionTier(
  variant: ButtonVariantProps["variant"],
  size: ButtonVariantProps["size"],
): ButtonMotionTier {
  if (variant === "link") {
    return "none";
  }
  if (size === "icon" || size === "icon-sm") {
    return "icon";
  }
  if (variant === "ghost") {
    return "subtle";
  }
  return "elevated";
}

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
      onDrag: _onDrag,
      onDragStart: _onDragStart,
      onDragEnd: _onDragEnd,
      onAnimationStart: _onAnimationStart,
      ...props
    },
    ref,
  ) => {
    void _onDrag;
    void _onDragStart;
    void _onDragEnd;
    void _onAnimationStart;

    const prefersReducedMotion = Boolean(useReducedMotion());
    const isDisabled = Boolean(disabled || isLoading);
    const motionTier = resolveMotionTier(variant, size);
    const interactionProps = getButtonInteractionProps(motionTier, {
      disabled: isDisabled,
      prefersReducedMotion,
    });

    const computedClassName = cn(
      buttonVariants({ variant, size }),
      sheen && "btn-sheen",
      isLoading && "cursor-wait",
      className,
    );

    if (asChild) {
      return (
        <MotionSlot
          ref={ref}
          className={computedClassName}
          aria-busy={isLoading || undefined}
          aria-disabled={isDisabled || undefined}
          whileHover={interactionProps.whileHover}
          whileTap={interactionProps.whileTap}
          transition={interactionProps.transition}
          {...props}
        >
          {children}
        </MotionSlot>
      );
    }

    return (
      <motion.button
        ref={ref}
        className={computedClassName}
        disabled={isDisabled}
        aria-busy={isLoading || undefined}
        whileHover={interactionProps.whileHover}
        whileTap={interactionProps.whileTap}
        transition={interactionProps.transition}
        {...props}
      >
        <AnimatePresence initial={false}>
          {isLoading ? (
            <motion.span
              key="btn-loading-spinner"
              variants={prefersReducedMotion ? undefined : buttonSpinnerVariants}
              initial={prefersReducedMotion ? false : "hidden"}
              animate="visible"
              exit={prefersReducedMotion ? undefined : "exit"}
              className="inline-flex shrink-0 items-center justify-center overflow-hidden"
              aria-hidden="true"
            >
              <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
            </motion.span>
          ) : null}
        </AnimatePresence>
        {children}
      </motion.button>
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
