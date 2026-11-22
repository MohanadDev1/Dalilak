/**
 * Masarak 3D Scene Foundation (T-034).
 *
 * Performance tip: in Server Components or initial route entrypoints, prefer
 * importing `LazySceneCanvas` and `createLazyScene` directly from
 * `@/components/three/lazy-scene` so `three` and `@react-three/fiber` stay
 * completely split into lazy client-only chunks.
 */
export {
  createLazyScene,
  LazySceneCanvas,
  type CreateLazySceneOptions,
  type LazySceneCanvasProps,
} from "./lazy-scene";
export {
  SceneCanvas,
  type SceneCameraOverride,
  type SceneCanvasProps,
} from "./scene-canvas";
export {
  SceneContext,
  SceneProvider,
  useSceneCapabilities,
  useSceneContext,
  type SceneCapabilities,
  type SceneContextValue,
  type SceneProviderProps,
} from "./scene-context";
export {
  SceneErrorBoundary,
  SceneFallback,
  type SceneErrorBoundaryProps,
  type SceneFallbackProps,
} from "./scene-fallback";
export { SceneLighting, type SceneLightingProps } from "./scene-lighting";
