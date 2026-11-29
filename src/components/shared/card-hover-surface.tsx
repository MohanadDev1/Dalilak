import type * as React from "react";

import { cn } from "@/lib/utils";

export interface CardHoverSurfaceProps
  extends React.HTMLAttributes<HTMLDivElement> {
  /** Keeps API parity with InteractiveCardSurface without permanent GPU layers or JS springs. */
  maxTilt?: number;
  enableTilt?: boolean;
}

/**
 * Pure CSS, server-safe interactive card surface.
 * Replaces per-card JS `matchMedia` listeners, Motion physics springs,
 * permanent `will-change-transform` compositor layers, and pointermove layout
 * reads with a zero-JS GPU-composited hover lift and tactile press transition.
 */
export function CardHoverSurface({
  children,
  className,
  maxTilt: _maxTilt,
  enableTilt: _enableTilt,
  ...props
}: CardHoverSurfaceProps) {
  void _maxTilt;
  void _enableTilt;

  return (
    <div
      className={cn(
        "group/card relative transition-transform duration-200 ease-out hover:-translate-y-0.5 active:scale-[0.995] motion-reduce:transform-none motion-reduce:transition-none",
        className,
      )}
      {...props}
    >
      {children}
    </div>
  );
}
