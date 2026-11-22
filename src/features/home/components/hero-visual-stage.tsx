"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

import { HeroVisualFallback } from "./hero-visual-fallback";
import { useHomepage3DStatus } from "./homepage-scroll-experience";

export interface HeroVisualStageProps {
  isRtl?: boolean;
  className?: string;
}

/**
 * Centered Hero visual backdrop coordinated with `<HomepageScrollExperience>`.
 *
 * - Renders `<HeroVisualFallback>` gracefully during SSR hydration or whenever
 *   WebGL is unavailable, cross-fading cleanly once the live 3D canvas is ready
 *   (zero duplicate WebGL context and zero layout shift).
 */
export function HeroVisualStage({ className }: HeroVisualStageProps) {
  const { status } = useHomepage3DStatus();
  const isLiveCanvasReady = status === "ready";

  return (
    <div
      aria-hidden="true"
      data-hero-visual-stage="true"
      data-canvas-status={status}
      className={cn(
        "pointer-events-none relative mx-auto h-[340px] w-full max-w-[520px] overflow-hidden select-none sm:h-[420px] sm:max-w-[640px] lg:h-[520px] lg:max-w-[760px]",
        className,
      )}
    >
      {/* Seamless SSR placeholder & non-WebGL static fallback */}
      <div
        className={cn(
          "relative z-10 h-full w-full transition-opacity duration-500 motion-reduce:transition-none",
          isLiveCanvasReady ? "opacity-0" : "opacity-35 dark:opacity-45",
        )}
      >
        <HeroVisualFallback isLoading={status === "loading"} />
      </div>
    </div>
  );
}
