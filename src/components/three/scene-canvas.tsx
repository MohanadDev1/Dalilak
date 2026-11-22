"use client";

import * as React from "react";
import { AdaptiveDpr, PerformanceMonitor } from "@react-three/drei";
import { Canvas, useThree, type RootState } from "@react-three/fiber";
import * as THREE from "three";

import type { ThemeMode } from "@/config/theme";
import {
  SCENE_CAMERA_PRESETS,
  SCENE_CANVAS_DEFAULTS,
  type SceneCameraPresetId,
  type SceneLightingPresetId,
  type SceneQualityTier,
} from "@/lib/three";
import { cn } from "@/lib/utils";

import {
  SceneContext,
  SceneProvider,
  useSceneContext,
} from "./scene-context";
import { SceneErrorBoundary, SceneFallback } from "./scene-fallback";
import { SceneLighting } from "./scene-lighting";

export interface SceneCameraOverride {
  fov?: number;
  position?: [number, number, number];
  near?: number;
  far?: number;
}

export interface SceneCanvasProps {
  /** 3D scene elements rendered inside React Three Fiber's `<Canvas>`. */
  children?: React.ReactNode;
  /** Bounded container classes (width/height/rounding). Defaults to filling its parent slot. */
  className?: string;
  /** Camera preset from `SCENE_CAMERA_PRESETS` (`"hero"` | `"showcase"` | `"ambient"`). */
  cameraPreset?: SceneCameraPresetId;
  /** Optional partial overrides merged onto the chosen camera preset. */
  camera?: SceneCameraOverride;
  /**
   * Lighting rig preset. Pass `"none"` if the child scene supplies its own custom rig.
   * Defaults to `"auto"` (automatically switches between `emeraldDark` and `emeraldLight`).
   */
  lightingPreset?: SceneLightingPresetId | "none";
  /** Attaches matching atmospheric distance fog when `lightingPreset !== "none"`. */
  withFog?: boolean;
  /** Optional explicit shadow override; set `false` for floating scenes without shadow receivers. */
  shadows?: boolean;
  /** Optional explicit quality tier override (`"high"` | `"medium"` | `"low"`). */
  qualityOverride?: SceneQualityTier;
  /** Optional explicit theme override; defaults to active app `ThemeProvider` mode. */
  themeOverride?: ThemeMode;
  /**
   * Controls whether the bounded canvas receives pointer events.
   * Defaults to `false` (`pointer-events-none`) so decorative scenes never block
   * buttons, links, forms, or scrolling.
   */
  interactive?: boolean;
  /**
   * Rendering loop strategy. Automatically clamped to `"demand"` when
   * `prefers-reduced-motion: reduce` is enabled.
   */
  frameloop?: "always" | "demand" | "never";
  /** Custom fallback rendered during SSR, missing WebGL, context loss, or runtime errors. */
  fallback?: React.ReactNode;
  /** Optional accessible label when `interactive` is `true` and the 3D scene conveys meaning. */
  ariaLabel?: string;
  /** Optional callback fired after Three.js WebGLRenderer initializes. */
  onCreated?: (state: RootState) => void;
  /** Optional callback fired if the error boundary catches a WebGL/Three runtime failure. */
  onError?: (error: Error, errorInfo: React.ErrorInfo) => void;
}

/**
 * Synchronizes WebGLRenderer exposure with Light/Dark theme changes and triggers
 * a single invalidation frame in `"demand"` (reduced-motion) mode without remounting `<Canvas>`.
 */
function RendererThemeSync() {
  const { theme } = useSceneContext();
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);

  React.useEffect(() => {
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = theme === "dark" ? 1.05 : 1.0;
    invalidate();
  }, [gl, invalidate, theme]);

  return null;
}

function SceneCanvasInner({
  children,
  className,
  cameraPreset = "hero",
  camera,
  lightingPreset = "auto",
  withFog = false,
  shadows,
  interactive = false,
  frameloop = "always",
  fallback,
  ariaLabel,
  onCreated,
  onError,
}: Omit<SceneCanvasProps, "qualityOverride" | "themeOverride">) {
  const sceneContext = useSceneContext();
  const {
    isReady,
    webglSupported,
    isContextLost,
    prefersReducedMotion,
    profile,
    degradeQuality,
    setContextLost,
  } = sceneContext;

  const cleanupContextListenersRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => {
    return () => {
      cleanupContextListenersRef.current?.();
      cleanupContextListenersRef.current = null;
    };
  }, []);

  const baseCamera = SCENE_CAMERA_PRESETS[cameraPreset];
  const resolvedCamera = React.useMemo(
    () => ({
      fov: camera?.fov ?? baseCamera.fov,
      near: camera?.near ?? baseCamera.near,
      far: camera?.far ?? baseCamera.far,
      position: (camera?.position ?? [
        baseCamera.position[0],
        baseCamera.position[1],
        baseCamera.position[2],
      ]) as [number, number, number],
    }),
    [baseCamera, camera],
  );

  // Respect offscreen pause ("never") first, then clamp continuous loops to "demand" under reduced motion
  const effectiveFrameloop: "always" | "demand" | "never" =
    frameloop === "never"
      ? "never"
      : prefersReducedMotion
        ? "demand"
        : frameloop;
  const effectiveShadows = shadows ?? profile.enableShadows;

  const handleCreated = React.useCallback(
    (state: RootState) => {
      cleanupContextListenersRef.current?.();

      const canvasEl = state.gl.domElement;
      const handleContextLost = (event: Event) => {
        event.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
        state.invalidate();
      };

      canvasEl.addEventListener("webglcontextlost", handleContextLost, false);
      canvasEl.addEventListener(
        "webglcontextrestored",
        handleContextRestored,
        false,
      );

      cleanupContextListenersRef.current = () => {
        canvasEl.removeEventListener(
          "webglcontextlost",
          handleContextLost,
          false,
        );
        canvasEl.removeEventListener(
          "webglcontextrestored",
          handleContextRestored,
          false,
        );
      };

      onCreated?.(state);
    },
    [onCreated, setContextLost],
  );

  const fallbackNode = fallback ?? <SceneFallback />;

  const containerAriaProps =
    interactive && ariaLabel
      ? { role: "img" as const, "aria-label": ariaLabel }
      : { "aria-hidden": true as const };

  return (
    <div
      data-scene-canvas="true"
      data-scene-tier={profile.tier}
      data-scene-reduced-motion={prefersReducedMotion ? "true" : "false"}
      className={cn(
        "relative h-full w-full overflow-hidden",
        !interactive && "pointer-events-none select-none",
        className,
      )}
      {...containerAriaProps}
    >
      {!isReady || !webglSupported ? (
        fallbackNode
      ) : (
        <SceneErrorBoundary fallback={fallbackNode} onError={onError}>
          <Canvas
            dpr={profile.dpr}
            shadows={effectiveShadows}
            frameloop={effectiveFrameloop}
            camera={resolvedCamera}
            gl={{
              ...SCENE_CANVAS_DEFAULTS,
              antialias: profile.antialias,
              powerPreference: profile.powerPreference,
              toneMapping: THREE.ACESFilmicToneMapping,
            }}
            fallback={fallbackNode}
            onCreated={handleCreated}
            tabIndex={-1}
            className="h-full w-full"
            style={{
              pointerEvents: interactive ? "auto" : "none",
              opacity: isContextLost ? 0 : 1,
            }}
          >
            {/* Bridge SceneContext inside R3F's separate reconciler root */}
            <SceneContext.Provider value={sceneContext}>
              <RendererThemeSync />
              <AdaptiveDpr pixelated />
              {effectiveFrameloop === "always" ? (
                <PerformanceMonitor onDecline={degradeQuality} />
              ) : null}
              <React.Suspense fallback={null}>
                {lightingPreset !== "none" ? (
                  <SceneLighting
                    preset={lightingPreset}
                    withFog={withFog}
                    enableShadows={effectiveShadows}
                  />
                ) : null}
                {children}
              </React.Suspense>
            </SceneContext.Provider>
          </Canvas>

          {/* Non-destructive overlay if GPU loses context, allowing clean automatic restoration */}
          {isContextLost ? (
            <div className="pointer-events-none absolute inset-0 z-10">
              {fallbackNode}
            </div>
          ) : null}
        </SceneErrorBoundary>
      )}
    </div>
  );
}

/**
 * Production-ready, bounded 3D `<SceneCanvas>` foundation for Masarak.
 *
 * Features:
 * - Client-only WebGL probe with immediate context cleanup (never breaks SSR).
 * - Graceful `<SceneFallback>` on SSR, unavailable WebGL, context loss, or errors.
 * - Mobile-first adaptive quality tiers (`high` / `medium` / `low`) + Drei `<AdaptiveDpr>` & `<PerformanceMonitor>`.
 * - Live Light/Dark emerald lighting synchronization without remounting `<Canvas>`.
 * - `prefers-reduced-motion` compliance (switches to static `"demand"` frameloop).
 * - Bounded, non-blocking layout (`pointer-events-none` by default, `tabIndex={-1}`).
 */
export function SceneCanvas({
  qualityOverride,
  themeOverride,
  ...props
}: SceneCanvasProps) {
  return (
    <SceneProvider
      qualityOverride={qualityOverride}
      themeOverride={themeOverride}
    >
      <SceneCanvasInner {...props} />
    </SceneProvider>
  );
}
