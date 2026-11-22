"use client";

import * as React from "react";

import {
  resolveSceneLighting,
  type SceneLightingPresetId,
} from "@/lib/three";

import { useSceneContext } from "./scene-context";

export interface SceneLightingProps {
  /**
   * Lighting rig preset:
   * - `"auto"` (default): automatically selects `emeraldDark` in Dark Mode and `emeraldLight` in Light Mode.
   * - `"emeraldDark"`: deep emerald & glowing turquoise key/rim rig.
   * - `"emeraldLight"`: bright daylight emerald-mist rig.
   * - `"studio"`: neutral balanced rig for product/badge showcases.
   */
  preset?: SceneLightingPresetId;
  /**
   * When `true`, attaches matching atmospheric distance fog (`<fog>`).
   * Defaults to `false` so transparent canvases blend naturally over page gradients.
   */
  withFog?: boolean;
  /** Multiplier applied uniformly to all light intensities (default `1`). */
  intensityScale?: number;
  /** Optional explicit shadow toggle overriding the active quality profile. */
  enableShadows?: boolean;
}

/**
 * Theme-aware 3D lighting rig synchronized reactively with Masarak's Light Mode
 * and Dark Mode palette. Updates Three.js light colors/intensities live without
 * remounting `<Canvas>`, and respects the active quality tier's shadow budget.
 */
export function SceneLighting({
  preset = "auto",
  withFog = false,
  intensityScale = 1,
  enableShadows,
}: SceneLightingProps) {
  const { theme, profile } = useSceneContext();
  const shadowsEnabled = enableShadows ?? profile.enableShadows;
  const config = React.useMemo(
    () => resolveSceneLighting(preset, theme),
    [preset, theme],
  );

  const keyPosition: [number, number, number] = [
    config.keyPosition[0],
    config.keyPosition[1],
    config.keyPosition[2],
  ];
  const rimPosition: [number, number, number] = [
    config.rimPosition[0],
    config.rimPosition[1],
    config.rimPosition[2],
  ];

  return (
    <>
      <ambientLight
        color={config.ambientColor}
        intensity={config.ambientIntensity * intensityScale}
      />
      <hemisphereLight
        args={[
          config.hemisphereSky,
          config.hemisphereGround,
          config.hemisphereIntensity * intensityScale,
        ]}
      />
      <directionalLight
        position={keyPosition}
        color={config.keyColor}
        intensity={config.keyIntensity * intensityScale}
        castShadow={shadowsEnabled}
        shadow-mapSize-width={shadowsEnabled ? 1024 : 512}
        shadow-mapSize-height={shadowsEnabled ? 1024 : 512}
      />
      <pointLight
        position={rimPosition}
        color={config.rimColor}
        intensity={config.rimIntensity * intensityScale}
        decay={2}
      />
      {withFog ? (
        <fog
          attach="fog"
          args={[config.fogColor, config.fogNear, config.fogFar]}
        />
      ) : null}
    </>
  );
}
