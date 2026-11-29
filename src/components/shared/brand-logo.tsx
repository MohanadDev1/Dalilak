import type * as React from "react";
import Image from "next/image";

import { cn } from "@/lib/utils";

export type BrandLogoVariant = "full" | "mark";
export type BrandLogoSize = "xs" | "sm" | "md" | "lg" | "xl";

export interface BrandLogoProps {
  /** `"full"` renders the horizontal lockup (emblem + wordmark); `"mark"` renders the square D emblem. */
  variant?: BrandLogoVariant;
  /** Responsive height/size preset calibrated for headers, footers, drawers, and auth screens. */
  size?: BrandLogoSize;
  /** Accessible alt text for the brand image. */
  alt?: string;
  /** Marks above-the-fold header/hero logos as high fetch priority. */
  priority?: boolean;
  /** Decorative mode sets empty alt text when adjacent text already names the brand. */
  decorative?: boolean;
  className?: string;
}

const FULL_SIZE_CLASSES: Record<BrandLogoSize, string> = {
  xs: "h-6 w-auto",
  sm: "h-7 sm:h-8 w-auto",
  md: "h-7 sm:h-9 w-auto",
  lg: "h-10 sm:h-11 w-auto",
  xl: "h-12 sm:h-14 w-auto",
};

const MARK_SIZE_CLASSES: Record<BrandLogoSize, string> = {
  xs: "size-5",
  sm: "size-7",
  md: "size-8 sm:size-9",
  lg: "size-10",
  xl: "size-12",
};

const FULL_SIZES_ATTR: Record<BrandLogoSize, string> = {
  xs: "80px",
  sm: "(max-width: 640px) 96px, 112px",
  md: "(max-width: 640px) 96px, 128px",
  lg: "(max-width: 640px) 140px, 160px",
  xl: "(max-width: 640px) 168px, 196px",
};

const MARK_SIZES_ATTR: Record<BrandLogoSize, string> = {
  xs: "24px",
  sm: "32px",
  md: "40px",
  lg: "44px",
  xl: "52px",
};

/**
 * Unified Theme-Aware Brand Logo (`src/components/shared/brand-logo.tsx`).
 *
 * Uses pure CSS light/dark image switching (`block dark:hidden` / `hidden dark:block`)
 * so both Server Components and Client Components render the crisp transparent
 * Light Mode or Dark Mode logo instantaneously with zero hydration flash.
 */
export function BrandLogo({
  variant = "full",
  size = "md",
  alt = "دليلك — Dalilak",
  priority = false,
  decorative = false,
  className,
}: BrandLogoProps) {
  const isMark = variant === "mark";
  const lightSrc = isMark ? "/brand/dalilak-mark.png" : "/brand/dalilak-logo.png";
  const darkSrc = isMark
    ? "/brand/dalilak-mark-dark.png"
    : "/brand/dalilak-logo-dark.png";
  const width = isMark ? 512 : 967;
  const height = isMark ? 512 : 309;
  const sizeClass = isMark ? MARK_SIZE_CLASSES[size] : FULL_SIZE_CLASSES[size];
  const sizesAttr = isMark ? MARK_SIZES_ATTR[size] : FULL_SIZES_ATTR[size];
  const resolvedAlt = decorative ? "" : alt;

  // Note: Never pass `priority` onto both CSS-toggled light/dark `<Image>` tags,
  // because Next.js injects `<link rel="preload">` for both variants even though
  // one is `display: none`. Native `loading="lazy"` fetches the visible above-the-fold
  // logo immediately while skipping the hidden theme's image until theme toggle.
  void priority;

  return (
    <span
      data-brand-logo={variant}
      className={cn("inline-flex shrink-0 items-center select-none", className)}
    >
      <Image
        src={lightSrc}
        alt={resolvedAlt}
        width={width}
        height={height}
        sizes={sizesAttr}
        loading="lazy"
        draggable={false}
        aria-hidden={decorative || undefined}
        className={cn(sizeClass, "block object-contain dark:hidden")}
      />
      <Image
        src={darkSrc}
        alt={resolvedAlt}
        width={width}
        height={height}
        sizes={sizesAttr}
        loading="lazy"
        draggable={false}
        aria-hidden={decorative || undefined}
        className={cn(sizeClass, "hidden object-contain dark:block")}
      />
    </span>
  );
}
