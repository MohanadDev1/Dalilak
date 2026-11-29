import type * as React from "react";

import { cn } from "@/lib/utils";

export interface HeroVisualBackdropProps {
  className?: string;
}

/**
 * Lightweight 2D geometric honeycomb backdrop representing Dalilak's
 * connected marketplace architecture (T-067).
 *
 * Pure Server Component (zero client JS, zero WebGL, zero continuous animation):
 * renders an architectural connected honeycomb cluster radiating from Dalilak's
 * central hexagon hub using semantic Light/Dark brand tokens.
 */
export function HeroVisualBackdrop({ className }: HeroVisualBackdropProps) {
  return (
    <div
      aria-hidden="true"
      data-hero-visual-backdrop="true"
      className={cn(
        "pointer-events-none relative mx-auto flex h-[300px] w-full max-w-[480px] items-center justify-center overflow-hidden select-none sm:h-[400px] sm:max-w-[640px] lg:h-[500px] lg:max-w-[780px]",
        className,
      )}
    >
      {/* Restrained Petrol Blue atmospheric crown */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 48%, color-mix(in srgb, var(--scene-accent-light) 18%, transparent) 0%, color-mix(in srgb, var(--scene-ambient-light) 12%, transparent) 40%, transparent 72%)",
        }}
      />

      {/* Connected Honeycomb Architectural Emblem */}
      <svg
        viewBox="0 0 600 440"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="relative z-10 h-[92%] w-[94%] max-h-[440px] max-w-[600px] opacity-38 dark:opacity-48"
      >
        <defs>
          <linearGradient
            id="dalilakHeroHexCore"
            x1="0%"
            y1="0%"
            x2="100%"
            y2="100%"
          >
            <stop
              offset="0%"
              stopColor="var(--scene-accent-light)"
              stopOpacity="0.45"
            />
            <stop
              offset="100%"
              stopColor="var(--scene-ambient-light)"
              stopOpacity="0.16"
            />
          </linearGradient>
        </defs>

        {/* Outer connected honeycomb ring (6 architectural satellite cells) */}
        <g
          stroke="var(--scene-accent-light)"
          strokeOpacity="0.32"
          strokeWidth="1.2"
          strokeLinejoin="round"
        >
          {/* Left satellite cell */}
          <polygon
            points="178,154 232,185 232,247 178,278 124,247 124,185"
            fill="var(--scene-accent-light)"
            fillOpacity="0.045"
          />
          {/* Right satellite cell */}
          <polygon
            points="422,154 476,185 476,247 422,278 368,247 368,185"
            fill="var(--scene-accent-light)"
            fillOpacity="0.045"
          />
          {/* Top-left cell */}
          <polygon points="239,58 293,89 293,151 239,182 185,151 185,89" />
          {/* Top-right cell */}
          <polygon points="361,58 415,89 415,151 361,182 307,151 307,89" />
          {/* Bottom-left cell */}
          <polygon points="239,250 293,281 293,343 239,374 185,343 185,281" />
          {/* Bottom-right cell */}
          <polygon points="361,250 415,281 415,343 361,374 307,343 307,281" />
        </g>

        {/* Subtle far-outer wing cells conveying platform breadth */}
        <g
          stroke="var(--scene-accent-light)"
          strokeOpacity="0.16"
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <polygon points="117,58 171,89 171,151 117,182 63,151 63,89" />
          <polygon points="483,58 537,89 537,151 483,182 429,151 429,89" />
          <polygon points="117,250 171,281 171,343 117,374 63,343 63,281" />
          <polygon points="483,250 537,281 537,343 483,374 429,343 429,281" />
        </g>

        {/* Central Dalilak Hexagon Hub */}
        <polygon
          points="300,148 358,182 358,250 300,284 242,250 242,182"
          fill="url(#dalilakHeroHexCore)"
          stroke="var(--scene-accent-light)"
          strokeOpacity="0.6"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <polygon
          points="300,174 335,194 335,238 300,258 265,238 265,194"
          stroke="var(--scene-accent-light)"
          strokeOpacity="0.35"
          strokeWidth="1.1"
          strokeDasharray="4 5"
          strokeLinejoin="round"
        />

        {/* Delicate connection nodes at honeycomb vertices */}
        <g fill="var(--scene-accent-light)">
          <circle cx="178" cy="216" r="3.5" opacity="0.55" />
          <circle cx="422" cy="216" r="3.5" opacity="0.55" />
          <circle cx="239" cy="120" r="3" opacity="0.48" />
          <circle cx="361" cy="120" r="3" opacity="0.48" />
          <circle cx="239" cy="312" r="2.8" opacity="0.42" />
          <circle cx="361" cy="312" r="2.8" opacity="0.42" />
          <circle cx="300" cy="148" r="3" opacity="0.7" />
          <circle cx="300" cy="284" r="3" opacity="0.7" />
        </g>
      </svg>
    </div>
  );
}
