"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

export interface HeroVisualFallbackProps {
  /**
   * When `true`, adds a subtle breathing pulse indicating the 3D scene chunk
   * is still hydrating. When `false`, renders as a calm static fallback for
   * devices without WebGL or when WebGL context is unavailable.
   */
  isLoading?: boolean;
  className?: string;
}

/**
 * Lightweight, theme-aware static geometric visual representing Masarak's
 * "Skill & Pathway Nexus".
 *
 * Serves two roles with zero layout shift:
 * 1. Immediate SSR / lazy-loading placeholder while Three.js downloads.
 * 2. Graceful static centerpiece on devices without WebGL support.
 */
export function HeroVisualFallback({
  isLoading = false,
  className,
}: HeroVisualFallbackProps) {
  return (
    <div
      aria-hidden="true"
      data-hero-visual-fallback="true"
      data-loading={isLoading ? "true" : "false"}
      className={cn(
        "pointer-events-none relative flex h-full w-full items-center justify-center overflow-hidden select-none",
        className,
      )}
    >
      {/* Atmospheric emerald & turquoise halo matching active theme tokens */}
      <div
        className={cn(
          "absolute inset-0 transition-opacity duration-500",
          isLoading && "animate-pulse motion-reduce:animate-none",
        )}
        style={{
          backgroundImage:
            "radial-gradient(circle at 50% 50%, color-mix(in srgb, var(--scene-accent-light) 22%, transparent) 0%, color-mix(in srgb, var(--scene-ambient-light) 14%, transparent) 34%, transparent 68%)",
        }}
      />

      {/* Sculpted geometric SVG emblem mirroring the 3D Masarak Skill Nexus */}
      <svg
        viewBox="0 0 420 420"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className={cn(
          "relative z-10 h-[86%] w-[86%] max-h-[380px] max-w-[380px] drop-shadow-[0_12px_32px_rgba(4,10,12,0.38)]",
          isLoading && "opacity-90",
        )}
      >
        <defs>
          <radialGradient id="masarakNexusGlow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="var(--scene-accent-light)" stopOpacity="0.45" />
            <stop offset="55%" stopColor="var(--scene-ambient-light)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--scene-bg)" stopOpacity="0" />
          </radialGradient>
          <linearGradient id="masarakCrystalFace" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="var(--scene-accent-light)" stopOpacity="0.88" />
            <stop offset="50%" stopColor="var(--scene-ambient-light)" stopOpacity="0.92" />
            <stop offset="100%" stopColor="var(--scene-bg)" stopOpacity="0.96" />
          </linearGradient>
        </defs>

        {/* Soft core glow backdrop */}
        <circle cx="210" cy="210" r="158" fill="url(#masarakNexusGlow)" />

        {/* Intersecting emerald orbital pathways (المسارات) */}
        <ellipse
          cx="210"
          cy="210"
          rx="164"
          ry="66"
          transform="rotate(-24 210 210)"
          stroke="var(--scene-accent-light)"
          strokeOpacity="0.42"
          strokeWidth="1.4"
        />
        <ellipse
          cx="210"
          cy="210"
          rx="142"
          ry="58"
          transform="rotate(32 210 210)"
          stroke="var(--scene-ambient-light)"
          strokeOpacity="0.58"
          strokeWidth="1.2"
        />
        <ellipse
          cx="210"
          cy="210"
          rx="112"
          ry="112"
          stroke="var(--scene-accent-light)"
          strokeOpacity="0.2"
          strokeWidth="1"
          strokeDasharray="4 7"
        />

        {/* Luminous skill-to-hub connection filaments */}
        <g stroke="var(--scene-accent-light)" strokeOpacity="0.32" strokeWidth="1">
          <line x1="210" y1="210" x2="88" y2="146" />
          <line x1="210" y1="210" x2="332" y2="132" />
          <line x1="210" y1="210" x2="346" y2="254" />
          <line x1="210" y1="210" x2="102" y2="294" />
          <line x1="210" y1="210" x2="210" y2="74" />
          <line x1="88" y1="146" x2="210" y2="74" strokeOpacity="0.18" />
          <line x1="332" y1="132" x2="346" y2="254" strokeOpacity="0.18" />
        </g>

        {/* Central faceted emerald crystal hub */}
        <polygon
          points="210,136 274,174 274,246 210,284 146,246 146,174"
          fill="url(#masarakCrystalFace)"
          stroke="var(--scene-accent-light)"
          strokeOpacity="0.72"
          strokeWidth="1.5"
        />
        <polygon
          points="210,136 274,174 210,210 146,174"
          fill="var(--scene-accent-light)"
          fillOpacity="0.16"
        />
        <polygon
          points="210,210 274,174 274,246 210,284"
          fill="var(--scene-bg)"
          fillOpacity="0.28"
        />
        {/* Inner glowing turquoise core */}
        <polygon
          points="210,180 236,210 210,240 184,210"
          fill="var(--scene-accent-light)"
          fillOpacity="0.88"
        />

        {/* Orbiting skill & specialist constellation nodes */}
        <g>
          <circle cx="88" cy="146" r="6" fill="var(--scene-accent-light)" fillOpacity="0.9" />
          <circle cx="88" cy="146" r="12" stroke="var(--scene-accent-light)" strokeOpacity="0.28" strokeWidth="1" />

          <circle cx="332" cy="132" r="5.5" fill="var(--scene-accent-light)" fillOpacity="0.85" />
          <circle cx="332" cy="132" r="11" stroke="var(--scene-accent-light)" strokeOpacity="0.24" strokeWidth="1" />

          <circle cx="346" cy="254" r="5" fill="var(--scene-ambient-light)" stroke="var(--scene-accent-light)" strokeWidth="1.2" />
          <circle cx="102" cy="294" r="5.5" fill="var(--scene-ambient-light)" stroke="var(--scene-accent-light)" strokeWidth="1.2" />
          <circle cx="210" cy="74" r="4.5" fill="var(--scene-accent-light)" fillOpacity="0.8" />
        </g>

        {/* Distant subtle ambient star points */}
        <g fill="var(--scene-accent-light)">
          <circle cx="66" cy="96" r="1.5" opacity="0.55" />
          <circle cx="356" cy="88" r="1.8" opacity="0.45" />
          <circle cx="372" cy="316" r="1.5" opacity="0.5" />
          <circle cx="58" cy="322" r="1.6" opacity="0.4" />
          <circle cx="282" cy="56" r="1.3" opacity="0.5" />
          <circle cx="142" cy="356" r="1.5" opacity="0.45" />
        </g>
      </svg>
    </div>
  );
}
