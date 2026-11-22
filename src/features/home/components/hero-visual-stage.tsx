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
 * Hero visual framing window coordinated with the single persistent
 * `<HomepageScrollExperience>` 3D stage (T-045).
 *
 * - Reserves the dedicated non-overlapping visual zone beside the Hero headline
 *   and CTAs so the live 3D Marketplace Constellation frames cleanly on load.
 * - Renders `<HeroVisualFallback>` during SSR hydration and whenever WebGL is
 *   unavailable, cross-fading it smoothly away once the live 3D canvas is ready
 *   (avoiding any duplicate WebGL canvas or layout shift).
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
        "pointer-events-none relative mx-auto h-[250px] w-full max-w-[380px] overflow-hidden select-none sm:h-[310px] sm:max-w-[440px] lg:h-[460px] lg:max-w-none xl:h-[510px]",
        className,
      )}
    >
      {/* Restrained atmospheric emerald aura localized softly behind the Hero Nexus window */}
      <div
        className="pointer-events-none absolute inset-4 rounded-full opacity-60 blur-3xl dark:opacity-75"
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--scene-accent-light) 22%, transparent) 0%, color-mix(in srgb, var(--scene-ambient-light) 14%, transparent) 44%, transparent 74%)",
        }}
      />

      {/* Seamless SSR placeholder & non-WebGL static fallback */}
      <div
        className={cn(
          "relative z-10 h-full w-full transition-opacity duration-500 motion-reduce:transition-none",
          isLiveCanvasReady ? "opacity-0" : "opacity-100",
        )}
      >
        <HeroVisualFallback isLoading={status === "loading"} />
      </div>
    </div>
  );
}
