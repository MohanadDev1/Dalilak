"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import type Lenis from "lenis";
import type { LenisOptions } from "lenis";

export interface SmoothScrollContextValue {
  /** Active Lenis instance, or `null` when native scrolling is active (touch-only or reduced motion). */
  lenis: Lenis | null;
  /** Whether Lenis smooth wheel interpolation is currently active. */
  isEnabled: boolean;
  /** Accessible scroll helper honoring Lenis when active and native scroll otherwise. */
  scrollTo: (
    target: number | string | HTMLElement,
    options?: { offset?: number; immediate?: boolean },
  ) => void;
}

const SmoothScrollContext = React.createContext<SmoothScrollContextValue>({
  lenis: null,
  isEnabled: false,
  scrollTo: () => {},
});

/**
 * Restrained Lenis configuration calibrated for responsive, non-sluggish
 * desktop scrolling while preserving native touch, keyboard, and nested panels.
 */
export const DALILAK_LENIS_OPTIONS: LenisOptions = {
  autoRaf: false,
  lerp: 0.14,
  smoothWheel: true,
  syncTouch: false,
  wheelMultiplier: 1,
  touchMultiplier: 1,
  autoResize: true,
  allowNestedScroll: true,
  anchors: true,
  stopInertiaOnNavigate: true,
  respectReducedMotion: true,
  prevent: (node) =>
    Boolean(
      node.closest(
        "[data-lenis-prevent], [role='dialog'], [role='listbox'], [role='menu'], [data-radix-popper-content-wrapper]",
      ),
    ),
};

function shouldEnableLenis(): boolean {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return false;
  }

  const prefersReducedMotion = window.matchMedia(
    "(prefers-reduced-motion: reduce)",
  ).matches;
  if (prefersReducedMotion) {
    return false;
  }

  // Only enable wheel smoothing when a fine pointer (mouse/trackpad) is available;
  // pure touch devices retain 100% untouched native momentum scrolling.
  const hasFinePointer = window.matchMedia("(any-pointer: fine)").matches;
  return hasFinePointer;
}

export interface SmoothScrollProviderProps {
  children: React.ReactNode;
}

/**
 * Single root-level Lenis smooth-scrolling controller synchronized with
 * GSAP ScrollTrigger via `gsap.ticker` (zero duplicate RAF loops).
 *
 * Lazily loads `lenis` and `@/lib/gsap` ONLY on desktop fine-pointer devices
 * when reduced motion is off, keeping mobile/touch and non-GSAP route bundles lean.
 */
export function SmoothScrollProvider({ children }: SmoothScrollProviderProps) {
  const pathname = usePathname();
  const [lenisInstance, setLenisInstance] = React.useState<Lenis | null>(null);
  const lenisRef = React.useRef<Lenis | null>(null);
  const refreshScrollTriggerRef = React.useRef<(() => void) | null>(null);
  const previousPathnameRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    let disposed = false;
    let setupVersion = 0;
    let activeCleanup: (() => void) | null = null;

    const teardown = () => {
      if (activeCleanup) {
        activeCleanup();
        activeCleanup = null;
      }
    };

    const setup = async () => {
      setupVersion += 1;
      const currentVersion = setupVersion;
      teardown();

      if (!shouldEnableLenis()) {
        lenisRef.current = null;
        setLenisInstance(null);
        return;
      }

      const [{ default: LenisCtor }, { ensureGsapRegistered, gsap, ScrollTrigger }] =
        await Promise.all([import("lenis"), import("@/lib/gsap")]);

      if (disposed || currentVersion !== setupVersion || !shouldEnableLenis()) {
        return;
      }

      ensureGsapRegistered();
      refreshScrollTriggerRef.current = () => {
        ScrollTrigger.refresh();
      };

      const lenis = new LenisCtor(DALILAK_LENIS_OPTIONS);
      lenisRef.current = lenis;
      setLenisInstance(lenis);

      // Official Lenis + GSAP ScrollTrigger synchronization:
      // 1. Forward Lenis scroll updates to ScrollTrigger.
      const handleLenisScroll = () => {
        ScrollTrigger.update();
      };
      lenis.on("scroll", handleLenisScroll);

      // 2. Drive Lenis exclusively through gsap.ticker (single animation loop).
      const updateLenis = (time: number) => {
        lenis.raf(time * 1000);
      };
      gsap.ticker.add(updateLenis);
      gsap.ticker.lagSmoothing(0);

      activeCleanup = () => {
        lenis.off("scroll", handleLenisScroll);
        gsap.ticker.remove(updateLenis);
        gsap.ticker.lagSmoothing(500, 33);
        lenis.destroy();
        lenisRef.current = null;
        setLenisInstance(null);
      };
    };

    void setup();

    if (typeof window.matchMedia !== "function") {
      return () => {
        disposed = true;
        teardown();
      };
    }

    const reducedMotionQuery = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    );
    const finePointerQuery = window.matchMedia("(any-pointer: fine)");

    const handleEnvironmentChange = () => {
      void setup().then(() => {
        refreshScrollTriggerRef.current?.();
      });
    };

    reducedMotionQuery.addEventListener("change", handleEnvironmentChange);
    finePointerQuery.addEventListener("change", handleEnvironmentChange);

    return () => {
      disposed = true;
      reducedMotionQuery.removeEventListener("change", handleEnvironmentChange);
      finePointerQuery.removeEventListener("change", handleEnvironmentChange);
      teardown();
    };
  }, []);

  // Synchronize scroll position and ScrollTrigger measurements across Next.js route transitions
  React.useEffect(() => {
    if (previousPathnameRef.current === null) {
      previousPathnameRef.current = pathname;
      return;
    }

    if (previousPathnameRef.current === pathname) {
      return;
    }
    previousPathnameRef.current = pathname;

    if (typeof window === "undefined") {
      return;
    }

    const hasHashTarget = Boolean(window.location.hash);

    if (!hasHashTarget && lenisRef.current) {
      lenisRef.current.scrollTo(0, { immediate: true, force: true });
    }

    const rafId = window.requestAnimationFrame(() => {
      refreshScrollTriggerRef.current?.();
    });

    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [pathname]);

  const scrollTo = React.useCallback(
    (
      target: number | string | HTMLElement,
      options?: { offset?: number; immediate?: boolean },
    ) => {
      const activeLenis = lenisRef.current;
      if (activeLenis) {
        activeLenis.scrollTo(target, {
          offset: options?.offset ?? 0,
          immediate: options?.immediate ?? false,
        });
        return;
      }

      if (typeof window === "undefined") {
        return;
      }

      if (typeof target === "number") {
        window.scrollTo({
          top: target + (options?.offset ?? 0),
          behavior: "auto",
        });
        return;
      }

      const element =
        typeof target === "string"
          ? document.querySelector<HTMLElement>(target)
          : target;
      if (element) {
        element.scrollIntoView({ behavior: "auto" });
      }
    },
    [],
  );

  const value = React.useMemo<SmoothScrollContextValue>(
    () => ({
      lenis: lenisInstance,
      isEnabled: lenisInstance !== null,
      scrollTo,
    }),
    [lenisInstance, scrollTo],
  );

  return (
    <SmoothScrollContext.Provider value={value}>
      {children}
    </SmoothScrollContext.Provider>
  );
}

export function useSmoothScroll(): SmoothScrollContextValue {
  return React.useContext(SmoothScrollContext);
}
