"use client";

import * as React from "react";

import { useTheme } from "@/components/shared/theme-provider";
import type { ThemeMode } from "@/config/theme";
import {
  detectWebGLSupport,
  resolveSceneQualityTier,
  SCENE_PERFORMANCE_PROFILES,
  type ScenePerformanceProfile,
  type SceneQualityTier,
} from "@/lib/three";

/**
 * Runtime client capabilities detected for Three.js / React Three Fiber scenes.
 */
export interface SceneCapabilities {
  /** `true` once client-side capability checks have completed after hydration. */
  isReady: boolean;
  /** Whether the client browser supports WebGL2 or WebGL1 rendering. */
  webglSupported: boolean;
  /** Whether the user has enabled `prefers-reduced-motion: reduce`. */
  prefersReducedMotion: boolean;
  /** Automatically detected device tier (`high` desktop, `medium` tablet, `low` mobile/constrained). */
  detectedQualityTier: SceneQualityTier;
}

const QUALITY_DOWNGRADE_MAP: Readonly<Record<SceneQualityTier, SceneQualityTier>> = {
  high: "medium",
  medium: "low",
  low: "low",
};

/**
 * Client-only hook that detects WebGL support, responsive quality tier,
 * and `prefers-reduced-motion` preference without breaking SSR hydration.
 */
export function useSceneCapabilities(): SceneCapabilities {
  const [capabilities, setCapabilities] = React.useState<SceneCapabilities>({
    isReady: false,
    webglSupported: false,
    prefersReducedMotion: false,
    detectedQualityTier: "medium",
  });

  React.useEffect(() => {
    const webglSupported = detectWebGLSupport();
    const detectedQualityTier = resolveSceneQualityTier();

    const motionQuery =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)")
        : null;

    const prefersReducedMotion = Boolean(motionQuery?.matches);

    setCapabilities({
      isReady: true,
      webglSupported,
      prefersReducedMotion,
      detectedQualityTier,
    });

    const handleMotionChange = (event: MediaQueryListEvent) => {
      setCapabilities((prev) => ({
        ...prev,
        prefersReducedMotion: event.matches,
      }));
    };

    let resizeTimeout: number | undefined;
    const handleResize = () => {
      window.clearTimeout(resizeTimeout);
      resizeTimeout = window.setTimeout(() => {
        const nextTier = resolveSceneQualityTier();
        setCapabilities((prev) =>
          prev.detectedQualityTier === nextTier
            ? prev
            : { ...prev, detectedQualityTier: nextTier },
        );
      }, 200);
    };

    motionQuery?.addEventListener("change", handleMotionChange);
    window.addEventListener("resize", handleResize, { passive: true });

    return () => {
      motionQuery?.removeEventListener("change", handleMotionChange);
      window.removeEventListener("resize", handleResize);
      window.clearTimeout(resizeTimeout);
    };
  }, []);

  return capabilities;
}

export interface SceneContextValue {
  /** Active application theme (`"light"` | `"dark"`) synchronized reactively without reloading `<Canvas>`. */
  theme: ThemeMode;
  /** `true` once client-side WebGL and device checks have run. */
  isReady: boolean;
  /** Whether WebGL is available on this device/browser. */
  webglSupported: boolean;
  /** Whether the active WebGL context was temporarily lost by the GPU/browser. */
  isContextLost: boolean;
  /** Whether `prefers-reduced-motion: reduce` is active. */
  prefersReducedMotion: boolean;
  /** Effective quality tier (`high` | `medium` | `low`), accounting for mobile scaling and runtime declines. */
  qualityTier: SceneQualityTier;
  /** Active rendering parameters (DPR ceiling, particle budget, geometry segments, shadows, antialias). */
  profile: ScenePerformanceProfile;
  /** Downgrades quality tier by one step (wired to Drei `<PerformanceMonitor onDecline>`). */
  degradeQuality: () => void;
  /** Internal setter used by `<SceneCanvas>` when handling `webglcontextlost` / `webglcontextrestored`. */
  setContextLost: (lost: boolean) => void;
}

export const SceneContext = React.createContext<SceneContextValue | undefined>(
  undefined,
);

export interface SceneProviderProps {
  children: React.ReactNode;
  /** Optional explicit quality override (useful for lightweight ambient badges or testing). */
  qualityOverride?: SceneQualityTier;
  /** Optional explicit theme override; defaults to active app `ThemeProvider` mode. */
  themeOverride?: ThemeMode;
}

/**
 * Provides reactive theme, WebGL capability, reduced-motion, and adaptive quality
 * context to `<SceneCanvas>` and its 3D scene children.
 *
 * Note: `<SceneCanvas>` bridges this same `SceneContextValue` inside the R3F
 * reconciler root so Three.js components can call `useSceneContext()` seamlessly.
 */
export function SceneProvider({
  children,
  qualityOverride,
  themeOverride,
}: SceneProviderProps) {
  const { theme: appTheme } = useTheme();
  const capabilities = useSceneCapabilities();
  const [degradedTier, setDegradedTier] = React.useState<SceneQualityTier | null>(
    null,
  );
  const [isContextLost, setContextLost] = React.useState(false);

  const effectiveTier = React.useMemo<SceneQualityTier>(() => {
    if (qualityOverride) {
      return qualityOverride;
    }
    if (degradedTier) {
      return degradedTier;
    }
    return capabilities.detectedQualityTier;
  }, [qualityOverride, degradedTier, capabilities.detectedQualityTier]);

  const degradeQuality = React.useCallback(() => {
    setDegradedTier((current) => {
      const base = current ?? capabilities.detectedQualityTier;
      return QUALITY_DOWNGRADE_MAP[base];
    });
  }, [capabilities.detectedQualityTier]);

  const activeTheme = themeOverride ?? appTheme;
  const profile = SCENE_PERFORMANCE_PROFILES[effectiveTier];

  const value = React.useMemo<SceneContextValue>(
    () => ({
      theme: activeTheme,
      isReady: capabilities.isReady,
      webglSupported: capabilities.webglSupported,
      isContextLost,
      prefersReducedMotion: capabilities.prefersReducedMotion,
      qualityTier: effectiveTier,
      profile,
      degradeQuality,
      setContextLost,
    }),
    [
      activeTheme,
      capabilities.isReady,
      capabilities.webglSupported,
      capabilities.prefersReducedMotion,
      isContextLost,
      effectiveTier,
      profile,
      degradeQuality,
    ],
  );

  return (
    <SceneContext.Provider value={value}>{children}</SceneContext.Provider>
  );
}

/**
 * Accesses active 3D scene capabilities, theme, reduced-motion state,
 * and mobile/desktop performance budgets inside or around `<SceneCanvas>`.
 */
export function useSceneContext(): SceneContextValue {
  const context = React.useContext(SceneContext);
  if (!context) {
    throw new Error("useSceneContext must be used within a SceneProvider or SceneCanvas");
  }
  return context;
}
