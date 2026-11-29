import { cva, type VariantProps } from "class-variance-authority";

/**
 * Pure, server-safe button variant definitions (T-043).
 *
 * Kept separate from the client `"use client"` `<Button>` component so both
 * Server Components (e.g. `Pagination`) and Client Components can consume
 * `buttonVariants` without crossing RSC boundaries.
 */
export const buttonVariants = cva(
  "group/btn relative inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-xl text-sm font-medium leading-normal select-none transition-[transform,color,background-color,border-color,box-shadow,opacity,filter] duration-150 focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50 disabled:shadow-none active:brightness-[0.97] motion-reduce:transform-none [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 cursor-pointer",
  {
    variants: {
      variant: {
        /* Primary Action: Emerald/Turquoise gradient surface + inner rim + controlled glow */
        default:
          "border border-primary/40 bg-primary bg-[image:var(--btn-primary-gradient)] text-primary-foreground shadow-[var(--btn-primary-inner),var(--glow-turquoise-sm)] hover:-translate-y-px hover:bg-primary-hover hover:bg-[image:var(--btn-primary-gradient-hover)] hover:shadow-[var(--btn-primary-inner),var(--glow-turquoise-md)] active:scale-[0.978] dark:border-brand/50",
        /* Signature Brand CTA: Flagship primary with subtle hover specular sheen */
        brand:
          "btn-sheen border border-brand/45 bg-brand bg-[image:var(--btn-primary-gradient)] text-brand-foreground shadow-[var(--btn-primary-inner),var(--glow-turquoise-sm)] hover:-translate-y-px hover:bg-brand-hover hover:bg-[image:var(--btn-primary-gradient-hover)] hover:shadow-[var(--btn-primary-inner),var(--glow-turquoise-md)] active:scale-[0.978] dark:border-brand/60",
        /* Secondary Action: Layered emerald surface with refined border & soft inner rim */
        secondary:
          "border border-border/95 bg-secondary bg-[image:var(--btn-secondary-gradient)] text-secondary-foreground shadow-[var(--btn-secondary-inner),var(--shadow-xs)] hover:-translate-y-px hover:border-brand/40 hover:bg-secondary-hover hover:bg-[image:var(--btn-secondary-gradient-hover)] hover:shadow-[var(--btn-secondary-inner),var(--shadow-sm)] active:scale-[0.978]",
        /* Accent Action: Deep emerald fill with crisp rim */
        accent:
          "border border-brand/25 bg-accent text-accent-foreground shadow-[var(--btn-secondary-inner),var(--shadow-xs)] hover:-translate-y-px hover:border-brand/45 hover:bg-accent-hover hover:shadow-sm active:scale-[0.978]",
        /* Outline Action: Clean translucent frame illuminating emerald on hover */
        outline:
          "border border-input/90 bg-card/60 text-foreground shadow-2xs backdrop-blur-xs hover:-translate-y-px hover:border-brand/45 hover:bg-surface/90 hover:text-foreground hover:shadow-xs active:scale-[0.978]",
        /* Ghost Action: Quiet text/icon control with soft emerald surface hover */
        ghost:
          "border border-transparent bg-transparent text-foreground hover:bg-surface/85 hover:text-brand-text active:scale-[0.98]",
        /* Destructive Action: High-contrast crimson depth gradient */
        destructive:
          "border border-destructive/40 bg-destructive bg-[image:var(--btn-destructive-gradient)] text-destructive-foreground shadow-[var(--btn-primary-inner),var(--shadow-xs)] hover:-translate-y-px hover:bg-[image:var(--btn-destructive-gradient-hover)] hover:shadow-sm active:scale-[0.978]",
        /* Success Action: Verified confirmation surface */
        success:
          "border border-success/40 bg-success text-success-foreground shadow-[var(--btn-primary-inner),var(--shadow-xs)] hover:-translate-y-px hover:brightness-105 hover:shadow-sm active:scale-[0.978]",
        /* Link Action: Inline brand link */
        link: "h-auto rounded-sm px-0 py-0 text-brand-text underline-offset-4 hover:underline active:brightness-100",
      },
      size: {
        sm: "h-9 rounded-lg px-3.5 text-xs",
        default: "h-10 rounded-xl px-4 py-2",
        lg: "h-12 rounded-xl px-6 text-base font-semibold",
        icon: "size-10 rounded-xl p-0 active:scale-[0.95]",
        "icon-sm": "size-9 rounded-lg p-0 active:scale-[0.95]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export type ButtonVariantProps = VariantProps<typeof buttonVariants>;
