"use client";

import * as React from "react";
import Image from "next/image";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";
import { shouldBypassImageOptimization } from "@/lib/utils/image";

const avatarVariants = cva(
  "relative flex shrink-0 overflow-hidden rounded-full border border-border bg-surface",
  {
    variants: {
      size: {
        sm: "size-8 text-xs",
        md: "size-10 text-sm",
        lg: "size-12 text-base",
        xl: "size-16 text-lg",
      },
    },
    defaultVariants: {
      size: "md",
    },
  },
);

type AvatarImageStatus = "idle" | "loaded" | "error";

interface AvatarContextValue {
  status: AvatarImageStatus;
  setStatus: (status: AvatarImageStatus) => void;
}

const AvatarContext = React.createContext<AvatarContextValue | null>(null);

const Avatar = React.forwardRef<
  HTMLSpanElement,
  React.HTMLAttributes<HTMLSpanElement> & VariantProps<typeof avatarVariants>
>(({ className, size, ...props }, ref) => {
  const [status, setStatus] = React.useState<AvatarImageStatus>("idle");
  const value = React.useMemo(() => ({ status, setStatus }), [status]);

  return (
    <AvatarContext.Provider value={value}>
      <span
        ref={ref}
        className={cn(avatarVariants({ size }), className)}
        {...props}
      />
    </AvatarContext.Provider>
  );
});
Avatar.displayName = "Avatar";

export interface AvatarImageProps
  extends Omit<
    React.ImgHTMLAttributes<HTMLImageElement>,
    "src" | "width" | "height" | "loading"
  > {
  src?: string | Blob | null;
  sizes?: string;
}

/**
 * Optimized AvatarImage backed by `next/image` (AVIF/WebP + responsive sizing
 * + native lazy loading) instead of a raw full-resolution `<img>`.
 */
const AvatarImage = React.forwardRef<HTMLImageElement, AvatarImageProps>(
  ({ className, src, alt = "", sizes = "64px", onLoad, onError, ...props }, ref) => {
    const context = React.useContext(AvatarContext);
    const setStatus = context?.setStatus;
    const resolvedSrc = typeof src === "string" ? src.trim() : "";
    const [hasError, setHasError] = React.useState(false);

    React.useEffect(() => {
      setHasError(false);
      if (!resolvedSrc) {
        setStatus?.("error");
      } else {
        setStatus?.("idle");
      }
    }, [resolvedSrc, setStatus]);

    if (!resolvedSrc || hasError) {
      return null;
    }

    const isLoaded = context?.status === "loaded";

    return (
      <Image
        ref={ref}
        src={resolvedSrc}
        alt={alt}
        fill
        sizes={sizes}
        unoptimized={shouldBypassImageOptimization(resolvedSrc)}
        onLoad={(event) => {
          setStatus?.("loaded");
          onLoad?.(event);
        }}
        onError={(event) => {
          setHasError(true);
          setStatus?.("error");
          onError?.(event);
        }}
        className={cn(
          "aspect-square size-full object-cover transition-opacity duration-150",
          isLoaded ? "opacity-100" : "opacity-0",
          className,
        )}
        {...props}
      />
    );
  },
);
AvatarImage.displayName = "AvatarImage";

const AvatarFallback = React.forwardRef<
  HTMLSpanElement,
  React.HTMLAttributes<HTMLSpanElement>
>(({ className, ...props }, ref) => {
  const context = React.useContext(AvatarContext);
  if (context?.status === "loaded") {
    return null;
  }

  return (
    <span
      ref={ref}
      className={cn(
        "flex size-full items-center justify-center rounded-full bg-primary-subtle font-semibold text-primary",
        className,
      )}
      {...props}
    />
  );
});
AvatarFallback.displayName = "AvatarFallback";

export { Avatar, AvatarImage, AvatarFallback };
