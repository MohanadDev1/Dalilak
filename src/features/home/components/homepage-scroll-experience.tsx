"use client";

import * as React from "react";
import dynamic from "next/dynamic";

import { useTheme } from "@/components/shared/theme-provider";
import {
  ensureGsapRegistered,
  gsap,
  GSAP_ISOLATION_ATTR,
  useGSAP,
} from "@/lib/gsap";

import {
  createInitialScrollSceneState,
  HOME_CHAPTER_ORDER,
  type HomeChapterId,
  type HomePointerTarget,
  type HomeScrollSceneState,
} from "./home-3d-types";
import type { MarketplaceJourneyCanvasProps } from "./marketplace-journey-canvas";

/**
 * Single lazy-loaded client-only 3D canvas shared across all 5 homepage sections.
 * Zero SSR bundle impact and zero canvas recreation between sections or theme toggles.
 */
const DynamicMarketplaceJourneyCanvas = dynamic<MarketplaceJourneyCanvasProps>(
  () =>
    import("./marketplace-journey-canvas").then(
      (mod) => mod.MarketplaceJourneyCanvas,
    ),
  {
    ssr: false,
    loading: () => null,
  },
);

export type Homepage3DCanvasStatus = "loading" | "ready" | "fallback";

interface Homepage3DContextValue {
  status: Homepage3DCanvasStatus;
  isManaged: boolean;
}

const Homepage3DContext = React.createContext<Homepage3DContextValue>({
  status: "fallback",
  isManaged: false,
});

export function useHomepage3DStatus(): Homepage3DContextValue {
  return React.useContext(Homepage3DContext);
}

export interface HomepageScrollExperienceProps {
  isRtl: boolean;
  children: React.ReactNode;
}

const STAGE_MEDIA_CONDITIONS = {
  isDesktop:
    "(min-width: 1024px) and (prefers-reduced-motion: no-preference)",
  isCompact:
    "(max-width: 1023px) and (prefers-reduced-motion: no-preference)",
  isReduced: "(prefers-reduced-motion: reduce)",
} as const;

/**
 * Resolves the active homepage chapter from real section boundaries or fallback thresholds.
 */
function resolveActiveChapter(
  progress: number,
  boundaries: readonly number[],
): HomeChapterId {
  for (let i = boundaries.length - 1; i >= 0; i -= 1) {
    const threshold = boundaries[i] ?? 0;
    if (progress >= threshold) {
      return HOME_CHAPTER_ORDER[i] ?? "hero";
    }
  }
  return "hero";
}

/**
 * Homepage Scroll-Responsive Cinematic 3D Controller (T-045).
 *
 * Architecture & Engine Separation:
 * - Renders ONE persistent, non-blocking `<MarketplaceJourneyCanvas>` behind
 *   the 5 real homepage sections (`Hero -> Categories -> Featured Providers ->
 *   How It Works -> Call To Action`).
 * - GSAP + ScrollTrigger (synchronized automatically with Lenis via
 *   `SmoothScrollProvider`) drives a single deterministic scrubbed timeline
 *   over `scrollStateRef.current` — guaranteeing identical visual compositions
 *   at any scroll position whether scrolling downward or upward.
 * - Motion for React remains untouched on UI controls and interactive cards.
 * - Respects `prefers-reduced-motion` (static Hero Nexus, zero scroll camera
 *   sweeps), pauses WebGL when offscreen or tab-hidden, and degrades cleanly to
 *   the Hero static SVG fallback if WebGL is unavailable.
 */
export function HomepageScrollExperience({
  isRtl,
  children,
}: HomepageScrollExperienceProps) {
  const { theme } = useTheme();
  const isLightModeRef = React.useRef(theme === "light");

  const wrapperRef = React.useRef<HTMLDivElement | null>(null);
  const stageLayerRef = React.useRef<HTMLDivElement | null>(null);
  const pointerRef = React.useRef<HomePointerTarget>({ x: 0, y: 0 });
  const scrollStateRef = React.useRef<HomeScrollSceneState>(
    createInitialScrollSceneState(isRtl, false),
  );

  React.useEffect(() => {
    isLightModeRef.current = theme === "light";
    const layer = stageLayerRef.current;
    if (!layer) return;
    const s = scrollStateRef.current;
    const isHeroProgress = s.progress < 0.08;
    const themeOpacityFactor =
      theme === "light" ? (isHeroProgress ? 0.78 : 0.58) : 1;
    layer.style.opacity = Math.max(
      0.16,
      Math.min(1, s.stageOpacity * themeOpacityFactor),
    ).toFixed(3);
  }, [theme]);

  const [canvasStatus, setCanvasStatus] =
    React.useState<Homepage3DCanvasStatus>("loading");
  const [isWrapperInView, setIsWrapperInView] = React.useState(true);
  const [isTabVisible, setIsTabVisible] = React.useState(true);

  const handleCanvasReady = React.useCallback(() => {
    setCanvasStatus("ready");
  }, []);

  const handleCanvasFallback = React.useCallback(() => {
    setCanvasStatus("fallback");
  }, []);

  // 1. Pause WebGL rendering if the entire homepage wrapper leaves the viewport (e.g., deep footer)
  React.useEffect(() => {
    const node = wrapperRef.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries.some((entry) => entry.isIntersecting);
        setIsWrapperInView(visible);
      },
      { threshold: 0.005, rootMargin: "160px 0px" },
    );

    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, []);

  // 2. Pause WebGL rendering whenever the browser tab is backgrounded
  React.useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }

    const syncVisibility = () => {
      setIsTabVisible(document.visibilityState === "visible");
    };

    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);
    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
    };
  }, []);

  const isCanvasActive =
    canvasStatus !== "fallback" && isWrapperInView && isTabVisible;

  // 3. Passive desktop fine-pointer parallax (zero React re-renders, disabled on touch & reduced motion)
  React.useEffect(() => {
    if (!isCanvasActive || typeof window === "undefined") {
      pointerRef.current.x = 0;
      pointerRef.current.y = 0;
      return;
    }

    const isFinePointer =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(pointer: fine)").matches;
    const prefersReducedMotion =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!isFinePointer || prefersReducedMotion) {
      pointerRef.current.x = 0;
      pointerRef.current.y = 0;
      return;
    }

    const handlePointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" && event.pointerType !== "pen") {
        return;
      }
      const width = window.innerWidth || 1;
      const height = window.innerHeight || 1;
      pointerRef.current.x = Math.max(
        -1,
        Math.min(1, (event.clientX / width) * 2 - 1),
      );
      pointerRef.current.y = Math.max(
        -1,
        Math.min(1, -((event.clientY / height) * 2 - 1)),
      );
    };

    const handlePointerReset = () => {
      pointerRef.current.x = 0;
      pointerRef.current.y = 0;
    };

    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    window.addEventListener("blur", handlePointerReset, { passive: true });
    document.addEventListener("mouseleave", handlePointerReset, {
      passive: true,
    });

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("blur", handlePointerReset);
      document.removeEventListener("mouseleave", handlePointerReset);
    };
  }, [isCanvasActive]);

  // 4. Deterministic GSAP ScrollTrigger master 5-chapter choreography
  useGSAP(
    () => {
      if (!ensureGsapRegistered() || !wrapperRef.current) {
        return;
      }

      const wrapperEl = wrapperRef.current;
      const mm = gsap.matchMedia();

      const syncStageDomMeta = (
        state: HomeScrollSceneState,
        chapter: HomeChapterId,
      ) => {
        const layer = stageLayerRef.current;
        if (!layer) return;
        // Keep Hero crisp while softening Light Mode backdrop subtly so text remains effortless to read
        const isHeroProgress = state.progress < 0.08;
        const themeOpacityFactor = isLightModeRef.current
          ? isHeroProgress
            ? 0.78
            : 0.58
          : 1;
        const effectiveOpacity = Math.max(
          0.16,
          Math.min(1, state.stageOpacity * themeOpacityFactor),
        );
        layer.style.opacity = effectiveOpacity.toFixed(3);
        layer.dataset.activeChapter = chapter;
        layer.dataset.scrollProgress = state.progress.toFixed(3);
      };

      mm.add(STAGE_MEDIA_CONDITIONS, (context) => {
        const isDesktop = Boolean(context.conditions?.isDesktop);
        const isCompact = Boolean(context.conditions?.isCompact);
        const isReduced = Boolean(context.conditions?.isReduced);

        // Static poised Hero Nexus under reduced motion (zero scroll camera sweeps)
        if (isReduced || (!isDesktop && !isCompact)) {
          const reducedCompact =
            typeof window !== "undefined" && window.innerWidth < 1024;
          const resting = createInitialScrollSceneState(isRtl, reducedCompact);
          Object.assign(scrollStateRef.current, resting);
          syncStageDomMeta(resting, "hero");
          return;
        }

        const rtlSign = isRtl ? -1 : 1;
        const heroSide = isCompact ? 0 : rtlSign;
        const initial = createInitialScrollSceneState(isRtl, isCompact);
        Object.assign(scrollStateRef.current, initial);
        syncStageDomMeta(initial, "hero");

        // Hero composition scroll-out & Floating Showcase Card Deck settling choreography
        // (strictly on outer GSAP wrappers — zero conflict with inner Motion card interactions)
        const heroEl = wrapperEl.querySelector<HTMLElement>(
          '[data-home-chapter="hero"]',
        );
        const heroContentEl = wrapperEl.querySelector<HTMLElement>(
          "[data-gsap-hero-content]",
        );
        if (heroEl && heroContentEl) {
          gsap.fromTo(
            heroContentEl,
            { y: 0, scale: 1, opacity: 1 },
            {
              y: isDesktop ? -28 : -14,
              scale: isDesktop ? 0.975 : 0.99,
              opacity: isDesktop ? 0.48 : 0.72,
              ease: "none",
              scrollTrigger: {
                trigger: heroEl,
                start: "top top",
                end: "bottom top",
                scrub: isDesktop ? 0.35 : 0.2,
                invalidateOnRefresh: true,
              },
            },
          );
        }

        const floatingDeckEl = wrapperEl.querySelector<HTMLElement>(
          "[data-gsap-floating-deck]",
        );
        if (floatingDeckEl) {
          gsap.fromTo(
            floatingDeckEl,
            {
              y: isDesktop ? -16 : -8,
              scale: isDesktop ? 1.015 : 1,
            },
            {
              y: 0,
              scale: 1,
              ease: "none",
              scrollTrigger: {
                trigger: floatingDeckEl,
                start: "top 86%",
                end: "top 22%",
                scrub: isDesktop ? 0.4 : 0.25,
                invalidateOnRefresh: true,
              },
            },
          );
        }

        // Compute exact normalized scroll thresholds from actual DOM section positions
        const viewportH =
          typeof window !== "undefined" ? window.innerHeight : 900;
        const maxScroll = Math.max(1, wrapperEl.offsetHeight - viewportH);
        const wrapperTop = wrapperEl.getBoundingClientRect().top + window.scrollY;

        const measuredThresholds = HOME_CHAPTER_ORDER.map((chapterId, idx) => {
          if (idx === 0) return 0;
          const el = wrapperEl.querySelector<HTMLElement>(
            `[data-home-chapter="${chapterId}"]`,
          );
          if (!el) return idx / (HOME_CHAPTER_ORDER.length - 1);
          const elTopRelative =
            el.getBoundingClientRect().top + window.scrollY - wrapperTop;
          const rawRatio = (elTopRelative - viewportH * 0.28) / maxScroll;
          return Math.min(0.96, Math.max(0.06, rawRatio));
        });

        // Guarantee strictly monotonic chapter boundaries
        const chapterBoundaries: number[] = [0];
        for (let i = 1; i < measuredThresholds.length; i += 1) {
          const prev = chapterBoundaries[i - 1] ?? 0;
          const candidate = measuredThresholds[i] ?? prev + 0.2;
          chapterBoundaries.push(Math.max(prev + 0.08, Math.min(0.97, candidate)));
        }

        // Segment durations match exact scroll travel between consecutive sections
        const pCat = chapterBoundaries[1] ?? 0.22;
        const pProv = chapterBoundaries[2] ?? 0.52;
        const pWork = chapterBoundaries[3] ?? 0.76;
        const pCta = 1.0;

        const dur1 = Math.max(0.08, pCat);
        const dur2 = Math.max(0.08, pProv - pCat);
        const dur3 = Math.max(0.08, pWork - pProv);
        const dur4 = Math.max(0.08, pCta - pWork);

        const s = scrollStateRef.current;

        const timeline = gsap.timeline({
          defaults: { ease: "power1.inOut" },
          onUpdate: () => {
            const p = timeline.progress();
            s.progress = p;
            const activeChapter = resolveActiveChapter(p, chapterBoundaries);
            syncStageDomMeta(s, activeChapter);
          },
          scrollTrigger: {
            trigger: wrapperEl,
            start: "top top",
            end: "bottom bottom",
            scrub: isDesktop ? 0.35 : 0.2,
            invalidateOnRefresh: true,
          },
        });

        // ACT 1: Hero Nexus -> Categories Discipline Expansion
        // Constellation glides across the viewport & unfurls the 5 discipline emblems into a panoramic arc
        timeline.to(
          s,
          {
            camX: isCompact ? 0 : -0.4 * rtlSign,
            camY: isCompact ? 0.32 : 0.65,
            camZ: isCompact ? 7.4 : 7.35,
            lookX: 0,
            lookY: -0.05,
            lookZ: 0,
            rigXNorm: isCompact ? 0 : -heroSide * 0.86,
            rigY: isCompact ? -0.15 : 0.02,
            rigZ: -0.45,
            rigScale: isCompact ? 0.62 : 0.84,
            rigRotX: 0.22,
            rigRotY: -0.58 * rtlSign,
            rigRotZ: 0.06 * rtlSign,
            scrollOrbitAngle: Math.PI * 0.45,
            disciplineSpread: 0.94,
            networkCluster: 0,
            workflowAlign: 0,
            ringOpen: 0.65,
            coreGlow: 0.9,
            filamentStrength: 1.15,
            lightIntensity: 1.08,
            lightTint: 0.55,
            stageOpacity: isCompact ? 0.26 : 0.44,
            duration: dur1,
          },
          0,
        );

        // ACT 2: Categories -> Featured Providers Specialist Network
        // Camera sweeps into a closer dramatic low-angle view; nodes cluster into luminous specialist bridges
        timeline.to(s, {
          camX: isCompact ? 0 : 0.48 * rtlSign,
          camY: isCompact ? -0.12 : -0.45,
          camZ: isCompact ? 6.8 : 6.15,
          lookX: 0,
          lookY: 0.08,
          lookZ: 0,
          rigXNorm: isCompact ? 0 : heroSide * 0.74,
          rigY: isCompact ? 0 : 0.06,
          rigZ: 0.05,
          rigScale: isCompact ? 0.66 : 0.88,
          rigRotX: -0.14,
          rigRotY: 0.44 * rtlSign,
          rigRotZ: -0.08 * rtlSign,
          scrollOrbitAngle: Math.PI * 1.05,
          disciplineSpread: 0.15,
          networkCluster: 0.92,
          workflowAlign: 0,
          ringOpen: 0.3,
          coreGlow: 1.18,
          filamentStrength: 1.75,
          lightIntensity: 1.16,
          lightTint: 0.82,
          stageOpacity: isCompact ? 0.28 : 0.48,
          duration: dur2,
        });

        // ACT 3: Featured Providers -> How It Works 4-Step Pathway Alignment
        // Camera rises to an elevated architectural perspective as rings flatten & nodes align horizontally
        timeline.to(s, {
          camX: 0,
          camY: isCompact ? 0.76 : 1.32,
          camZ: isCompact ? 7.5 : 7.15,
          lookX: 0,
          lookY: -0.14,
          lookZ: 0,
          rigXNorm: 0,
          rigY: isCompact ? -0.05 : -0.22,
          rigZ: -0.35,
          rigScale: isCompact ? 0.64 : 0.86,
          rigRotX: 0.34,
          rigRotY: 0,
          rigRotZ: 0,
          scrollOrbitAngle: Math.PI * 1.55,
          disciplineSpread: 0,
          networkCluster: 0,
          workflowAlign: 1,
          ringOpen: 0.9,
          coreGlow: 1.02,
          filamentStrength: 1.4,
          lightIntensity: 1.1,
          lightTint: 0.95,
          stageOpacity: isCompact ? 0.24 : 0.42,
          duration: dur3,
        });

        // ACT 4: How It Works -> Closing Call-To-Action Unified Convergence
        // Camera glides smoothly back to center as all disciplines reconverge into a luminous emerald crown
        timeline.to(s, {
          camX: 0,
          camY: isCompact ? 0.1 : 0.16,
          camZ: isCompact ? 6.8 : 6.1,
          lookX: 0,
          lookY: 0,
          lookZ: 0,
          rigXNorm: 0,
          rigY: 0.04,
          rigZ: 0,
          rigScale: isCompact ? 0.68 : 0.92,
          rigRotX: 0.06,
          rigRotY: isRtl ? 0.16 : -0.16,
          rigRotZ: 0,
          scrollOrbitAngle: Math.PI * 2,
          disciplineSpread: 0.28,
          networkCluster: 0.38,
          workflowAlign: 0,
          ringOpen: 0.2,
          coreGlow: 1.24,
          filamentStrength: 1.32,
          lightIntensity: 1.2,
          lightTint: 0.72,
          stageOpacity: isCompact ? 0.3 : 0.58,
          duration: dur4,
        });
      });

      return () => {
        mm.revert();
      };
    },
    { scope: wrapperRef, dependencies: [isRtl] },
  );

  const contextValue = React.useMemo<Homepage3DContextValue>(
    () => ({
      status: canvasStatus,
      isManaged: true,
    }),
    [canvasStatus],
  );

  return (
    <Homepage3DContext.Provider value={contextValue}>
      <div
        ref={wrapperRef}
        {...GSAP_ISOLATION_ATTR}
        data-homepage-3d-experience="true"
        className="relative"
      >
        {/* Single Persistent, Non-Blocking Scroll-Responsive 3D Stage */}
        <div
          aria-hidden="true"
          data-homepage-3d-stage-shell="true"
          className={`pointer-events-none fixed inset-0 z-0 overflow-hidden select-none transition-opacity duration-500 motion-reduce:transition-none ${
            canvasStatus === "ready" ? "opacity-100" : "opacity-0"
          }`}
        >
          <div
            ref={stageLayerRef}
            data-homepage-3d-stage="true"
            data-canvas-status={canvasStatus}
            data-canvas-active={isCanvasActive ? "true" : "false"}
            data-active-chapter="hero"
            data-scroll-progress="0.000"
            className="h-full w-full"
          >
            <DynamicMarketplaceJourneyCanvas
              isActive={isCanvasActive}
              scrollStateRef={scrollStateRef}
              pointerRef={pointerRef}
              isRtl={isRtl}
              onCanvasReady={handleCanvasReady}
              onCanvasFallback={handleCanvasFallback}
              className="h-full w-full"
            />
          </div>
        </div>

        {/* All 5 Real Homepage Sections Layered Cleanly Above the 3D Stage */}
        <div className="relative z-10">{children}</div>
      </div>
    </Homepage3DContext.Provider>
  );
}
