import type * as React from "react";

import { cn } from "@/lib/utils";

export interface HeroVisualBackdropProps {
  className?: string;
}

/**
 * Lightweight 2D geometric hero backdrop representing Dalilak's
 * "Skill & Pathway Nexus".
 *
 * Pure Server Component (zero client JS, zero WebGL, zero raster images,
 * zero loading placeholder): renders instantaneously in SSR HTML and adapts
 * cleanly to both Light Mode and Dark Mode brand tokens.
 */
export function HeroVisualBackdrop({ className }: HeroVisualBackdropProps) {
  return (
    <div
      aria-hidden="true"
      data-hero-visual-backdrop="true"
      className={cn(
        "pointer-events-none relative mx-auto flex h-[340px] w-full max-w-[520px] items-center justify-center overflow-hidden select-none sm:h-[420px] sm:max-w-[640px] lg:h-[520px] lg:max-w-[760px]",
        className,
      )}
    >
      {/* Soft Petrol Blue & Silver-Turquoise atmospheric halo */}
      <div
        className="absolute inset-0"
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--scene-accent-light) 22%, transparent) 0%, color-mix(in srgb, var(--scene-ambient-light) 14%, transparent) 38%, transparent 72%)",
        }}
      />

      {/* Crisp lightweight 2D vector emblem aligned with Dalilak's identity */}
      <svg
        viewBox="0 0 560 440"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="relative z-10 h-[92%] w-[92%] max-h-[440px] max-w-[560px] opacity-40 dark:opacity-50"
      >
        <defs>
          <radialGradient id="dalilakHero2DGlow" cx="50%" cy="50%" r="50%">
            <stop
              offset="0%"
              stopColor="var(--scene-accent-light)"
              stopOpacity="0.34"
            />
            <stop
              offset="55%"
              stopColor="var(--scene-ambient-light)"
              stopOpacity="0.14"
            />
            <stop
              offset="100%"
              stopColor="var(--scene-bg)"
              stopOpacity="0"
            />
          </radialGradient>
          <linearGradient
            id="dalilakHero2DCore"
            x1="0%"
            y1="0%"
            x2="100%"
            y2="100%"
          >
            <stop
              offset="0%"
              stopColor="var(--scene-accent-light)"
              stopOpacity="0.72"
            />
            <stop
              offset="55%"
              stopColor="var(--scene-ambient-light)"
              stopOpacity="0.65"
            />
            <stop
              offset="100%"
              stopColor="var(--scene-bg)"
              stopOpacity="0.55"
            />
          </linearGradient>
        </defs>

        {/* Soft luminous center aura */}
        <circle cx="280" cy="220" r="185" fill="url(#dalilakHero2DGlow)" />

        {/* Architectural orbital pathways (المسارات) */}
        <ellipse
          cx="280"
          cy="220"
          rx="236"
          ry="88"
          transform="rotate(-18 280 220)"
          stroke="var(--scene-accent-light)"
          strokeOpacity="0.38"
          strokeWidth="1.25"
        />
        <ellipse
          cx="280"
          cy="220"
          rx="208"
          ry="78"
          transform="rotate(24 280 220)"
          stroke="var(--scene-ambient-light)"
          strokeOpacity="0.48"
          strokeWidth="1.15"
        />
        <circle
          cx="280"
          cy="220"
          r="138"
          stroke="var(--scene-accent-light)"
          strokeOpacity="0.22"
          strokeWidth="1"
          strokeDasharray="5 8"
        />
        <circle
          cx="280"
          cy="220"
          r="196"
          stroke="var(--scene-ambient-light)"
          strokeOpacity="0.14"
          strokeWidth="1"
        />

        {/* Delicate connection filaments */}
        <g
          stroke="var(--scene-accent-light)"
          strokeOpacity="0.26"
          strokeWidth="1"
        >
          <line x1="280" y1="220" x2="104" y2="150" />
          <line x1="280" y1="220" x2="452" y2="132" />
          <line x1="280" y1="220" x2="466" y2="278" />
          <line x1="280" y1="220" x2="118" y2="306" />
          <line x1="280" y1="220" x2="280" y2="62" />
          <line x1="104" y1="150" x2="280" y2="62" strokeOpacity="0.16" />
          <line x1="452" y1="132" x2="466" y2="278" strokeOpacity="0.16" />
        </g>

        {/* Central geometric Dalilak hexagon hub */}
        <polygon
          points="280,154 338,187 338,253 280,286 222,253 222,187"
          fill="url(#dalilakHero2DCore)"
          stroke="var(--scene-accent-light)"
          strokeOpacity="0.58"
          strokeWidth="1.4"
        />
        <polygon
          points="280,154 338,187 280,220 222,187"
          fill="var(--scene-accent-light)"
          fillOpacity="0.14"
        />
        <polygon
          points="280,192 304,220 280,248 256,220"
          fill="var(--scene-accent-light)"
          fillOpacity="0.52"
        />

        {/* Constellation nodes marking specialist pathways */}
        <g>
          <circle
            cx="104"
            cy="150"
            r="5.5"
            fill="var(--scene-accent-light)"
            fillOpacity="0.82"
          />
          <circle
            cx="104"
            cy="150"
            r="12"
            stroke="var(--scene-accent-light)"
            strokeOpacity="0.26"
            strokeWidth="1"
          />

          <circle
            cx="452"
            cy="132"
            r="5"
            fill="var(--scene-accent-light)"
            fillOpacity="0.78"
          />
          <circle
            cx="452"
            cy="132"
            r="11"
            stroke="var(--scene-accent-light)"
            strokeOpacity="0.22"
            strokeWidth="1"
          />

          <circle
            cx="466"
            cy="278"
            r="4.5"
            fill="var(--scene-ambient-light)"
            stroke="var(--scene-accent-light)"
            strokeWidth="1.2"
          />
          <circle
            cx="118"
            cy="306"
            r="5"
            fill="var(--scene-ambient-light)"
            stroke="var(--scene-accent-light)"
            strokeWidth="1.2"
          />
          <circle
            cx="280"
            cy="62"
            r="4.5"
            fill="var(--scene-accent-light)"
            fillOpacity="0.75"
          />
        </g>

        {/* Subtle outer coordinate points */}
        <g fill="var(--scene-accent-light)">
          <circle cx="72" cy="96" r="1.6" opacity="0.48" />
          <circle cx="492" cy="86" r="1.8" opacity="0.42" />
          <circle cx="508" cy="340" r="1.5" opacity="0.46" />
          <circle cx="66" cy="346" r="1.6" opacity="0.38" />
          <circle cx="368" cy="48" r="1.4" opacity="0.44" />
          <circle cx="192" cy="378" r="1.5" opacity="0.4" />
        </g>
      </svg>
    </div>
  );
}
