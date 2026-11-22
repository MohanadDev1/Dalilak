import type { ThemeMode } from "@/config/theme";

/**
 * ============================================================================
 * MASARAK 3D FOUNDATION — CONFIGURATION, PRESETS & PERFORMANCE STRATEGY (T-034)
 * ============================================================================
 * Pure, SSR-safe configuration and capability helpers for Three.js, React Three
 * Fiber (`@react-three/fiber@9`), and Drei (`@react-three/drei@10`).
 *
 * Strictly independent of business logic, feature modules, and Supabase.
 */

/* ----------------------------------------------------------------------------
 * 1. CAMERA PRESETS
 * -------------------------------------------------------------------------- */

export type SceneCameraPresetId = "hero" | "showcase" | "ambient";

export interface SceneCameraPreset {
  fov: number;
  position: readonly [number, number, number];
  near: number;
  far: number;
}

export const SCENE_CAMERA_PRESETS: Readonly<
  Record<SceneCameraPresetId, SceneCameraPreset>
> = {
  hero: {
    fov: 42,
    position: [0, 0.35, 6.5],
    near: 0.1,
    far: 100,
  },
  showcase: {
    fov: 38,
    position: [0, 0.6, 5.2],
    near: 0.1,
    far: 80,
  },
  ambient: {
    fov: 50,
    position: [0, 0, 8],
    near: 0.1,
    far: 120,
  },
} as const;

/* ----------------------------------------------------------------------------
 * 2. THEME-AWARE LIGHTING PRESETS (Light Mode & Dark Mode Emerald Harmony)
 * -------------------------------------------------------------------------- */

export type SceneLightingPresetId = "auto" | "emeraldDark" | "emeraldLight" | "studio";

export interface SceneLightingConfig {
  ambientColor: string;
  ambientIntensity: number;
  hemisphereSky: string;
  hemisphereGround: string;
  hemisphereIntensity: number;
  keyColor: string;
  keyIntensity: number;
  keyPosition: readonly [number, number, number];
  rimColor: string;
  rimIntensity: number;
  rimPosition: readonly [number, number, number];
  fogColor: string;
  fogNear: number;
  fogFar: number;
}

export const SCENE_LIGHTING_PRESETS: Readonly<
  Record<Exclude<SceneLightingPresetId, "auto">, SceneLightingConfig>
> = {
  /** Deep Petrol & Luminous Silver atmosphere (#0A151B / #142B35 / #34798A / #78B2BE) */
  emeraldDark: {
    ambientColor: "#142B35",
    ambientIntensity: 0.72,
    hemisphereSky: "#78B2BE",
    hemisphereGround: "#0A151B",
    hemisphereIntensity: 0.58,
    keyColor: "#F4F7F8",
    keyIntensity: 1.3,
    keyPosition: [4, 6, 5],
    rimColor: "#4B91A1",
    rimIntensity: 1.65,
    rimPosition: [-5, 2, -4],
    fogColor: "#0A151B",
    fogNear: 7,
    fogFar: 22,
  },
  /** Petrol Daylight & Silver atmosphere (#F4F7F8 / #EAF0F2 / #17485A / #34798A) */
  emeraldLight: {
    ambientColor: "#EAF0F2",
    ambientIntensity: 1.08,
    hemisphereSky: "#FFFFFF",
    hemisphereGround: "#D5E0E4",
    hemisphereIntensity: 0.86,
    keyColor: "#FFFFFF",
    keyIntensity: 1.36,
    keyPosition: [5, 7, 6],
    rimColor: "#34798A",
    rimIntensity: 0.95,
    rimPosition: [-4, 3, -3],
    fogColor: "#F4F7F8",
    fogNear: 9,
    fogFar: 26,
  },
  /** Balanced Petrol & Silver studio rig for geometric product showcases */
  studio: {
    ambientColor: "#E2ECEF",
    ambientIntensity: 0.82,
    hemisphereSky: "#F4F7F8",
    hemisphereGround: "#102A36",
    hemisphereIntensity: 0.66,
    keyColor: "#FFFFFF",
    keyIntensity: 1.4,
    keyPosition: [4, 5, 6],
    rimColor: "#34798A",
    rimIntensity: 1.15,
    rimPosition: [-4, 3, -4],
    fogColor: "#10232C",
    fogNear: 8,
    fogFar: 24,
  },
} as const;

export function resolveSceneLighting(
  preset: SceneLightingPresetId,
  theme: ThemeMode,
): SceneLightingConfig {
  if (preset === "auto") {
    return theme === "dark"
      ? SCENE_LIGHTING_PRESETS.emeraldDark
      : SCENE_LIGHTING_PRESETS.emeraldLight;
  }
  return SCENE_LIGHTING_PRESETS[preset];
}

/* ----------------------------------------------------------------------------
 * 3. PERFORMANCE-AWARE RENDERING & MOBILE SCALING STRATEGY
 * -------------------------------------------------------------------------- */

export type SceneQualityTier = "high" | "medium" | "low";
export type GeometryDetailLevel = "high" | "medium" | "low";

export interface ScenePerformanceProfile {
  tier: SceneQualityTier;
  dpr: [number, number];
  maxParticles: number;
  geometryDetail: GeometryDetailLevel;
  geometrySegments: number;
  antialias: boolean;
  enableShadows: boolean;
  powerPreference: WebGLPowerPreference;
}

/**
 * Calibrated desktop, tablet, and mobile performance tiers.
 * Mobile (`low`) reduces DPR ceiling, particle budget, geometry tessellation,
 * antialiasing cost, and shadow passes to keep scrolling and frame pacing smooth.
 */
export const SCENE_PERFORMANCE_PROFILES: Readonly<
  Record<SceneQualityTier, ScenePerformanceProfile>
> = {
  high: {
    tier: "high",
    dpr: [1, 2],
    maxParticles: 160,
    geometryDetail: "high",
    geometrySegments: 48,
    antialias: true,
    enableShadows: true,
    powerPreference: "high-performance",
  },
  medium: {
    tier: "medium",
    dpr: [1, 1.5],
    maxParticles: 80,
    geometryDetail: "medium",
    geometrySegments: 32,
    antialias: true,
    enableShadows: false,
    powerPreference: "default",
  },
  low: {
    tier: "low",
    dpr: [1, 1.25],
    maxParticles: 36,
    geometryDetail: "low",
    geometrySegments: 16,
    antialias: false,
    enableShadows: false,
    powerPreference: "low-power",
  },
} as const;

/**
 * Base WebGL renderer configuration shared across all `<SceneCanvas>` instances.
 */
export const SCENE_CANVAS_DEFAULTS = {
  alpha: true,
  stencil: false,
  depth: true,
  preserveDrawingBuffer: false,
  failIfMajorPerformanceCaveat: false,
} as const;

/* ----------------------------------------------------------------------------
 * 4. CLIENT-SIDE WEBGL & DEVICE CAPABILITY DETECTION
 * -------------------------------------------------------------------------- */

interface NavigatorWithDeviceHints extends Navigator {
  deviceMemory?: number;
  connection?: {
    saveData?: boolean;
    effectiveType?: string;
  };
}

/**
 * Safely probes WebGL2 / WebGL1 availability on the client and immediately
 * releases the temporary context so browser GPU context slots are never leaked.
 */
export function detectWebGLSupport(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false;
  }

  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false }) ??
      canvas.getContext("webgl", { failIfMajorPerformanceCaveat: false }) ??
      canvas.getContext("experimental-webgl");

    if (!gl) {
      return false;
    }

    // Release the probe context immediately to stay well below browser WebGL limits
    const loseContextExt = (
      gl as WebGLRenderingContext | WebGL2RenderingContext
    ).getExtension("WEBGL_lose_context");
    loseContextExt?.loseContext();

    return true;
  } catch {
    return false;
  }
}

/**
 * Classifies the client device into `high` (desktop), `medium` (tablet / standard),
 * or `low` (mobile / constrained hardware / data-saver) for 3D scene complexity.
 */
export function resolveSceneQualityTier(): SceneQualityTier {
  if (typeof window === "undefined") {
    return "medium";
  }

  const nav = navigator as NavigatorWithDeviceHints;
  const saveData = Boolean(nav.connection?.saveData);
  const cores = typeof nav.hardwareConcurrency === "number" ? nav.hardwareConcurrency : 4;
  const memoryGb = typeof nav.deviceMemory === "number" ? nav.deviceMemory : 4;
  const isCoarsePointer =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches;
  const viewportWidth = window.innerWidth;

  if (
    saveData ||
    viewportWidth < 640 ||
    memoryGb <= 2 ||
    cores <= 2 ||
    (isCoarsePointer && viewportWidth < 900)
  ) {
    return "low";
  }

  if (isCoarsePointer || viewportWidth < 1024 || cores <= 4 || memoryGb <= 4) {
    return "medium";
  }

  return "high";
}

/**
 * Helper for particle/instanced meshes to scale count safely to the active tier.
 */
export function resolveParticleCount(
  desktopCount: number,
  profile: ScenePerformanceProfile,
): number {
  const ratio =
    profile.tier === "high" ? 1 : profile.tier === "medium" ? 0.5 : 0.25;
  return Math.min(profile.maxParticles, Math.max(8, Math.round(desktopCount * ratio)));
}
