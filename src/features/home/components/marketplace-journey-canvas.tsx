"use client";

import * as React from "react";

import { SceneCanvas } from "@/components/three/scene-canvas";

import type { HomePointerTarget, HomeScrollSceneState } from "./home-3d-types";
import { MarketplaceJourneyScene } from "./marketplace-journey-scene";

const JOURNEY_CAMERA = {
  fov: 40,
  position: [0, 0.14, 6.15] as [number, number, number],
  near: 0.1,
  far: 80,
};

function FallbackStatusNotifier({
  onFallback,
}: {
  onFallback?: () => void;
}) {
  React.useEffect(() => {
    onFallback?.();
  }, [onFallback]);

  return null;
}

export interface MarketplaceJourneyCanvasProps {
  /** Whether the homepage canvas should actively render frames (false pauses GPU completely). */
  isActive: boolean;
  /** Deterministic scroll choreography target driven by GSAP ScrollTrigger. */
  scrollStateRef: React.RefObject<HomeScrollSceneState>;
  /** Passive desktop fine-pointer parallax target (-1..1). */
  pointerRef: React.RefObject<HomePointerTarget>;
  /** Arabic RTL vs English LTR layout symmetry. */
  isRtl?: boolean;
  /** Fired once WebGL initializes cleanly so the Hero SVG placeholder can cross-fade out. */
  onCanvasReady?: () => void;
  /** Fired if WebGL is unavailable or fails so the Hero keeps the static SVG fallback. */
  onCanvasFallback?: () => void;
  className?: string;
}

/**
 * Single reusable client-only R3F `<SceneCanvas>` powering the entire
 * homepage scroll-responsive 3D experience (T-045).
 *
 * Dynamically imported (`ssr: false`) by `<HomepageScrollExperience>` so Three.js,
 * React Three Fiber, and Drei never block initial SSR HTML or critical route paint.
 */
export function MarketplaceJourneyCanvas({
  isActive,
  scrollStateRef,
  pointerRef,
  isRtl = false,
  onCanvasReady,
  onCanvasFallback,
  className,
}: MarketplaceJourneyCanvasProps) {
  const handleCreated = React.useCallback(() => {
    onCanvasReady?.();
  }, [onCanvasReady]);

  const handleError = React.useCallback(() => {
    onCanvasFallback?.();
  }, [onCanvasFallback]);

  return (
    <SceneCanvas
      cameraPreset="hero"
      camera={JOURNEY_CAMERA}
      lightingPreset="none"
      shadows={false}
      interactive={false}
      frameloop={isActive ? "always" : "never"}
      onCreated={handleCreated}
      onError={handleError}
      fallback={<FallbackStatusNotifier onFallback={onCanvasFallback} />}
      className={className}
    >
      <MarketplaceJourneyScene
        scrollStateRef={scrollStateRef}
        pointerRef={pointerRef}
        isRtl={isRtl}
      />
    </SceneCanvas>
  );
}
