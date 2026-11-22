import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

/**
 * Semantic Typography Scale for Arabic & Latin scripts.
 * Covers Display headings, Page headings, Section headings, Body text,
 * Labels, Captions, and Tabular Numeric values.
 */
const headingVariants = cva("text-foreground font-bold", {
  variants: {
    variant: {
      display:
        "text-3xl sm:text-4xl lg:text-5xl font-bold leading-[1.35] sm:leading-[1.3]",
      page: "text-2xl sm:text-3xl font-bold leading-[1.4]",
      section:
        "text-xl sm:text-2xl font-semibold leading-[1.45]",
      subsection: "text-lg font-semibold leading-[1.5]",
    },
  },
  defaultVariants: {
    variant: "section",
  },
});

export interface HeadingProps
  extends React.HTMLAttributes<HTMLHeadingElement>,
    VariantProps<typeof headingVariants> {
  as?: "h1" | "h2" | "h3" | "h4";
}

export function Heading({
  as,
  variant = "section",
  className,
  ...props
}: HeadingProps) {
  const defaultTag =
    variant === "display" || variant === "page"
      ? "h1"
      : variant === "section"
        ? "h2"
        : "h3";
  const Comp = as ?? defaultTag;

  return (
    <Comp
      className={cn(headingVariants({ variant }), className)}
      {...props}
    />
  );
}

const textVariants = cva("", {
  variants: {
    variant: {
      lead: "text-base sm:text-lg font-normal text-muted-foreground leading-[1.9]",
      body: "text-base font-normal text-foreground leading-[1.85]",
      bodySm: "text-sm font-normal text-foreground leading-[1.8]",
      muted: "text-sm font-normal text-muted-foreground leading-[1.75]",
      label: "text-sm font-medium leading-normal text-foreground",
      caption: "text-xs font-normal text-muted-foreground leading-relaxed",
      numeric:
        "font-numeric text-foreground font-semibold",
    },
  },
  defaultVariants: {
    variant: "body",
  },
});

export interface TextProps
  extends React.HTMLAttributes<HTMLElement>,
    VariantProps<typeof textVariants> {
  as?: "p" | "span" | "div" | "small";
}

export function Text({
  as = "p",
  variant = "body",
  className,
  ...props
}: TextProps) {
  const Comp = as;
  return (
    <Comp className={cn(textVariants({ variant }), className)} {...props} />
  );
}
