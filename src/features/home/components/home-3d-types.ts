export type HomeChapterId =
  | "hero"
  | "categories"
  | "providers"
  | "workflow"
  | "cta";

export interface HomePointerTarget {
  x: number;
  y: number;
}

/**
 * Deterministic numeric state object driven exclusively by GSAP ScrollTrigger.
 *
 * Read directly inside React Three Fiber's `useFrame` loop with zero React
 * re-renders per scroll tick, guaranteeing:
 * - Same scroll position -> exact same 3D composition whether scrolling up or down.
 * - Zero library contention between GSAP (scroll math), Three.js/R3F (rendering),
 *   and Motion for React (ordinary UI interactions).
 */
export interface HomeScrollSceneState {
  /** Normalized overall homepage scroll progress (0..1). */
  progress: number;
  /** Deterministic camera world coordinates. */
  camX: number;
  camY: number;
  camZ: number;
  /** Deterministic camera look-at target. */
  lookX: number;
  lookY: number;
  lookZ: number;
  /**
   * Normalized horizontal rig framing (-1..1).
   * Multiplied by viewport width in the 3D scene so the Hero Nexus aligns
   * inside the open visual column across 1024px, 1280px, and 1440px viewports.
   */
  rigXNorm: number;
  /** Vertical rig framing offset in world units. */
  rigY: number;
  /** Depth rig offset in world units. */
  rigZ: number;
  /** Overall sculptural rig scale multiplier. */
  rigScale: number;
  /** Deterministic scroll-driven rig rotations (radians). */
  rigRotX: number;
  rigRotY: number;
  rigRotZ: number;
  /** Deterministic orbital phase advance driven by scroll (radians). */
  scrollOrbitAngle: number;
  /** Radial expansion of the 5 service discipline emblems (0..1). */
  disciplineSpread: number;
  /** Cluster convergence intensity for the Providers network act (0..1). */
  networkCluster: number;
  /** Horizontal pathway alignment for the How-It-Works 4-step act (0..1). */
  workflowAlign: number;
  /** Ring opening / inclination morph factor (0..1). */
  ringOpen: number;
  /** Central Masarak crystal core luminance multiplier. */
  coreGlow: number;
  /** Dynamic filament bridge visibility multiplier. */
  filamentStrength: number;
  /** Key & rim lighting intensity multiplier. */
  lightIntensity: number;
  /** Lighting color blend (0 = deep emerald, 1 = luminous turquoise accent). */
  lightTint: number;
  /** Stage container opacity for text contrast balance across sections. */
  stageOpacity: number;
}

export const HOME_CHAPTER_ORDER: readonly HomeChapterId[] = [
  "hero",
  "categories",
  "providers",
  "workflow",
  "cta",
] as const;

/**
 * Produces the deterministic resting Hero composition (scroll progress = 0).
 * Used for initial mount, reduced-motion static renders, and full upward scroll restoration.
 */
export function createInitialScrollSceneState(
  isRtl: boolean,
  isCompact: boolean,
): HomeScrollSceneState {
  return {
    progress: 0,
    camX: 0,
    camY: isCompact ? 0.1 : 0.18,
    camZ: isCompact ? 6.8 : 6.05,
    lookX: 0,
    lookY: 0.08,
    lookZ: 0,
    rigXNorm: 0,
    rigY: isCompact ? 0.18 : 0.26,
    rigZ: -0.25,
    rigScale: isCompact ? 0.72 : 1.02,
    rigRotX: 0.1,
    rigRotY: isRtl ? -0.14 : 0.14,
    rigRotZ: 0,
    scrollOrbitAngle: 0,
    disciplineSpread: 0.24,
    networkCluster: 0,
    workflowAlign: 0,
    ringOpen: 0.12,
    coreGlow: 1.06,
    filamentStrength: 1.05,
    lightIntensity: 1.04,
    lightTint: 0.42,
    stageOpacity: isCompact ? 0.42 : 0.86,
  };
}
