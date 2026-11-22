"use client";

import * as React from "react";
import dynamic, { type Loader } from "next/dynamic";

import { cn } from "@/lib/utils";

import type { SceneCanvasProps } from "./scene-canvas";
import { SceneFallback } from "./scene-fallback";

export interface CreateLazySceneOptions {
  /** Custom placeholder rendered during SSR and async bundle loading. */
  fallback?: React.ReactNode;
  /** Optional className applied to the default `<SceneFallback>` loader. */
  fallbackClassName?: string;
}

/**
 * Factory helper for code-splitting future 3D scene components with `ssr: false`.
 * Ensures Three.js, React Three Fiber, and Drei stay completely out of SSR
 * bundles and main initial JS chunks until the scene is actually needed.
 *
 * @example
 * ```tsx
 * const HeroScene = createLazyScene(() => import("./hero-scene"));
 * ```
 */
export function createLazyScene<TProps extends object = Record<string, never>>(
  importer: Loader<TProps>,
  options?: CreateLazySceneOptions,
): React.ComponentType<TProps> {
  return dynamic<TProps>(importer, {
    ssr: false,
    loading: () =>
      options?.fallback ?? (
        <SceneFallback className={options?.fallbackClassName} />
      ),
  });
}

const DynamicSceneCanvas = dynamic<SceneCanvasProps>(
  () => import("./scene-canvas").then((mod) => mod.SceneCanvas),
  {
    ssr: false,
    loading: () => <SceneFallback />,
  },
);

export interface LazySceneCanvasProps extends SceneCanvasProps {
  /**
   * When `true` (default), waits until the bounded scene container approaches
   * the viewport (`IntersectionObserver`) before downloading and mounting the
   * Three.js/R3F chunk. Set to `false` for above-the-fold hero slots.
   */
  deferUntilInView?: boolean;
  /** Viewport margin used by `IntersectionObserver` (default `"200px 0px"`). */
  rootMargin?: string;
}

/**
 * Dynamically loaded, SSR-safe wrapper around `<SceneCanvas>`.
 * Safe to import from Server Components or Client Components without pulling
 * Three.js into server bundles or blocking initial page paint.
 */
export function LazySceneCanvas({
  deferUntilInView = true,
  rootMargin = "200px 0px",
  className,
  fallback,
  interactive = false,
  ...sceneProps
}: LazySceneCanvasProps) {
  const containerRef = React.useRef<HTMLDivElement | null>(null);
  const [shouldMount, setShouldMount] = React.useState(!deferUntilInView);

  React.useEffect(() => {
    if (!deferUntilInView || shouldMount) {
      return;
    }

    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setShouldMount(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldMount(true);
          observer.disconnect();
        }
      },
      { rootMargin },
    );

    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [deferUntilInView, rootMargin, shouldMount]);

  return (
    <div
      ref={containerRef}
      data-lazy-scene="true"
      className={cn(
        "relative h-full w-full overflow-hidden",
        !interactive && "pointer-events-none select-none",
        className,
      )}
    >
      {shouldMount ? (
        <DynamicSceneCanvas
          className="h-full w-full"
          fallback={fallback}
          interactive={interactive}
          {...sceneProps}
        />
      ) : (
        (fallback ?? <SceneFallback />)
      )}
    </div>
  );
}
