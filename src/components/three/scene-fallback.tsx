"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

export interface SceneFallbackProps extends React.HTMLAttributes<HTMLDivElement> {
  /**
   * Optional custom visual content (e.g., static SVG/emerald emblem) rendered
   * inside the graceful fallback container.
   */
  children?: React.ReactNode;
  /**
   * Visual treatment for the non-WebGL fallback surface.
   * - `"ambient"` (default): layered emerald gradient with subtle radial glow matching `--scene-bg`.
   * - `"subtle"`: transparent container with soft emerald tint for inline sections.
   */
  variant?: "ambient" | "subtle";
}

/**
 * Graceful, theme-aware non-WebGL fallback surface used during:
 * - Server-side rendering (SSR)
 * - Lazy-chunk loading (`next/dynamic`)
 * - Browsers or devices without WebGL support
 * - GPU context loss (`webglcontextlost`) or runtime WebGL errors
 *
 * Uses the centralized CSS variables (`--scene-bg`, `--scene-ambient-light`,
 * `--scene-accent-light`) so Light Mode and Dark Mode stay visually cohesive
 * without ever blocking pointer or keyboard interaction.
 */
export function SceneFallback({
  children,
  variant = "ambient",
  className,
  style,
  ...props
}: SceneFallbackProps) {
  return (
    <div
      aria-hidden="true"
      data-scene-fallback="true"
      className={cn(
        "pointer-events-none relative h-full w-full overflow-hidden select-none",
        variant === "ambient" && "bg-emerald-surface-gradient",
        variant === "subtle" && "bg-surface/40",
        className,
      )}
      style={{
        backgroundColor: variant === "ambient" ? "var(--scene-bg)" : undefined,
        ...style,
      }}
      {...props}
    >
      {/* Subtle theme-aware emerald radial glow (pure CSS, zero JS/GPU cost) */}
      <div
        className="absolute inset-0 opacity-60 dark:opacity-75"
        style={{
          backgroundImage:
            "radial-gradient(ellipse 65% 55% at 50% 45%, color-mix(in srgb, var(--scene-accent-light) 22%, transparent), transparent 72%), radial-gradient(ellipse 50% 45% at 75% 25%, color-mix(in srgb, var(--scene-ambient-light) 18%, transparent), transparent 70%)",
        }}
      />
      {children ? (
        <div className="relative z-10 flex h-full w-full items-center justify-center">
          {children}
        </div>
      ) : null}
    </div>
  );
}

export interface SceneErrorBoundaryProps {
  children: React.ReactNode;
  /** Custom fallback rendered if a Three.js / WebGL runtime error occurs. */
  fallback?: React.ReactNode;
  /** Optional className applied to the default `<SceneFallback>` on error. */
  fallbackClassName?: string;
  /** Optional error callback for observability without crashing the host page. */
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
}

interface SceneErrorBoundaryState {
  hasError: boolean;
}

/**
 * Reusable React error boundary isolating 3D scenes from the rest of the page.
 * If shader compilation, WebGL context creation, or a 3D component throws,
 * only the bounded scene box degrades to `<SceneFallback>` while navigation,
 * forms, and page content remain completely unaffected.
 */
export class SceneErrorBoundary extends React.Component<
  SceneErrorBoundaryProps,
  SceneErrorBoundaryState
> {
  public override state: SceneErrorBoundaryState = {
    hasError: false,
  };

  public static getDerivedStateFromError(): SceneErrorBoundaryState {
    return { hasError: true };
  }

  public override componentDidCatch(
    error: Error,
    errorInfo: React.ErrorInfo,
  ): void {
    this.props.onError?.(error, errorInfo);
  }

  public override render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        this.props.fallback ?? (
          <SceneFallback className={this.props.fallbackClassName} />
        )
      );
    }

    return this.props.children;
  }
}
