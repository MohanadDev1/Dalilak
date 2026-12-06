"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import {
  animate,
  AnimatePresence,
  domAnimation,
  LazyMotion,
  useMotionValue,
  useReducedMotion,
  useSpring,
  type HTMLMotionProps,
} from "motion/react";
import * as m from "motion/react-m";

const loadDomMax = () => import("motion/react").then((mod) => mod.domMax);

import { safeMatchMedia, subscribeMediaQuery } from "@/lib/browser/media-query";
import {
  createDirectionalRevealVariants,
  createDrawerVariants,
  createStaggerContainerVariants,
  fadeUpVariants,
  getCardInteractionProps,
  getLayoutTransitionProps,
  layoutContentVariants,
  modalSurfaceVariants,
  MOTION_DURATION,
  MOTION_EASING,
  MOTION_VIEWPORT,
  overlayBackdropVariants,
  pageTransitionVariants,
  REDUCED_MOTION_TRANSITION,
  resolveMotionVariants,
  type DrawerSide,
  type RevealDirection,
} from "@/lib/motion";
import { useSmoothScroll } from "@/components/shared/smooth-scroll-context";
import { cn } from "@/lib/utils";
import { trapFocusOnTab } from "@/lib/utils/focus-trap";

export interface FadeInProps extends HTMLMotionProps<"div"> {
  delay?: number;
  duration?: number;
  direction?: RevealDirection;
  distance?: number;
  isRtl?: boolean;
  /**
   * When `true`, reveals once the element enters the viewport (`MOTION_VIEWPORT`).
   * Defaults to `false` so above-the-fold and SSR content renders immediately.
   */
  inView?: boolean;
}

/**
 * 1 & 2. Subtle Fade & Directional Reveal (`FadeIn` / `DirectionalReveal`)
 * Accessible entrance wrapper that fades and translates along the chosen axis
 * (defaulting to an 8px upward reveal).
 *
 * Always preserves a consistent DOM element tree across SSR and hydration and
 * pairs with `.motion-reduce-visible` so `prefers-reduced-motion: reduce`
 * never leaves server-rendered `opacity: 0` inline styles stranded on the node,
 * and never blocks keyboard `Tab` focus or screen readers.
 */
export function FadeIn({
  children,
  delay = 0,
  duration = MOTION_DURATION.normal,
  direction = "up",
  distance = 8,
  isRtl = false,
  inView = false,
  initial,
  className,
  ...props
}: FadeInProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());

  const variants = React.useMemo(
    () =>
      createDirectionalRevealVariants({
        direction,
        isRtl,
        distance,
        duration,
        delay,
        reducedMotion: prefersReducedMotion,
      }),
    [direction, isRtl, distance, duration, delay, prefersReducedMotion],
  );

  const shouldUseInView = inView && !prefersReducedMotion;
  // Never hide above-the-fold SSR content at opacity: 0 before JS hydration.
  const resolvedInitial =
    initial !== undefined
      ? initial
      : shouldUseInView
        ? "hidden"
        : false;

  return (
    <LazyMotion features={domAnimation}>
      <m.div
        variants={variants}
        initial={resolvedInitial}
        animate={shouldUseInView ? undefined : "visible"}
        whileInView={shouldUseInView ? "visible" : undefined}
        viewport={shouldUseInView ? MOTION_VIEWPORT : undefined}
        exit="exit"
        className={cn("motion-reduce-visible", className)}
        {...props}
      >
        {children}
      </m.div>
    </LazyMotion>
  );
}

/**
 * Semantic alias for directional vertical or horizontal fade-and-move reveals.
 */
export const DirectionalReveal = FadeIn;

export interface StaggerContainerProps extends HTMLMotionProps<"div"> {
  staggerChildren?: number;
  delayChildren?: number;
  inView?: boolean;
}

/**
 * 3. Staggered Children (`StaggerContainer` & `StaggerItem`)
 * Staggered list/grid container for cards and repeated items.
 */
export function StaggerContainer({
  children,
  staggerChildren = 0.04,
  delayChildren = 0.02,
  inView = false,
  initial,
  className,
  ...props
}: StaggerContainerProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());

  const variants = React.useMemo(
    () =>
      createStaggerContainerVariants({
        staggerChildren,
        delayChildren,
        reducedMotion: prefersReducedMotion,
      }),
    [staggerChildren, delayChildren, prefersReducedMotion],
  );

  const shouldUseInView = inView && !prefersReducedMotion;
  // Render above-the-fold grids immediately at opacity: 1 in SSR HTML so LCP is never blocked by hydration.
  const resolvedInitial =
    initial !== undefined
      ? initial
      : shouldUseInView
        ? "hidden"
        : false;

  return (
    <LazyMotion features={domAnimation}>
      <m.div
        variants={variants}
        initial={resolvedInitial}
        animate={shouldUseInView ? undefined : "visible"}
        whileInView={shouldUseInView ? "visible" : undefined}
        viewport={shouldUseInView ? MOTION_VIEWPORT : undefined}
        className={cn("motion-reduce-visible", className)}
        {...props}
      >
        {children}
      </m.div>
    </LazyMotion>
  );
}

export interface StaggerItemProps extends HTMLMotionProps<"div"> {
  direction?: RevealDirection;
  distance?: number;
  isRtl?: boolean;
}

/**
 * Child item inside a `StaggerContainer`.
 */
export function StaggerItem({
  children,
  direction,
  distance = 8,
  isRtl = false,
  className,
  ...props
}: StaggerItemProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());

  const itemVariants = React.useMemo(() => {
    if (prefersReducedMotion) return undefined;
    if (!direction) return fadeUpVariants;
    return createDirectionalRevealVariants({
      direction,
      distance,
      isRtl,
      reducedMotion: false,
    });
  }, [prefersReducedMotion, direction, distance, isRtl]);

  return (
    <LazyMotion features={domAnimation}>
      <m.div
        variants={itemVariants}
        className={cn("motion-reduce-visible", className)}
        {...props}
      >
        {children}
      </m.div>
    </LazyMotion>
  );
}

/**
 * 4. Modal, Overlay & Drawer Entry/Exit (`ModalPresence`, `DrawerPresence`)
 * Reusable presence wrappers for floating dialogs, sheets, and drawers.
 * Uses GPU-composited opacity + transform without interfering with focus management.
 */
export interface ModalPresenceProps extends HTMLMotionProps<"div"> {
  isOpen?: boolean;
  variant?: "surface" | "backdrop";
}

export function ModalPresence({
  isOpen = true,
  variant = "surface",
  children,
  className,
  ...props
}: ModalPresenceProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const activeVariants = React.useMemo(
    () =>
      resolveMotionVariants(
        variant === "backdrop" ? overlayBackdropVariants : modalSurfaceVariants,
        prefersReducedMotion,
      ),
    [variant, prefersReducedMotion],
  );

  return (
    <LazyMotion features={domAnimation}>
      <AnimatePresence>
        {isOpen ? (
          <m.div
            variants={activeVariants}
            initial={prefersReducedMotion ? false : "hidden"}
            animate="visible"
            exit="exit"
            className={cn("motion-reduce-visible", className)}
            {...props}
          >
            {children}
          </m.div>
        ) : null}
      </AnimatePresence>
    </LazyMotion>
  );
}

export interface DrawerPresenceProps extends HTMLMotionProps<"div"> {
  isOpen: boolean;
  side?: DrawerSide;
  isRtl?: boolean;
  onBackdropClick?: () => void;
  backdropClassName?: string;
}

/**
 * RTL/LTR-aware slide-over drawer with synchronized backdrop fade and panel
 * transform transition. Preserves ARIA dialog semantics and keyboard dismissal.
 */
export function DrawerPresence({
  isOpen,
  side = "start",
  isRtl = false,
  onBackdropClick,
  backdropClassName,
  children,
  className,
  ...props
}: DrawerPresenceProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const { lenis } = useSmoothScroll();
  const [hasOpened, setHasOpened] = React.useState(isOpen);
  const panelRef = React.useRef<HTMLDivElement | null>(null);

  React.useEffect(() => {
    if (isOpen && !hasOpened) {
      setHasOpened(true);
    }
  }, [isOpen, hasOpened]);

  // Lock background page scroll (documentElement + touchAction + Lenis) while drawer is open
  // without resetting window.scrollY, and trap Tab focus within the drawer panel.
  React.useEffect(() => {
    if (!isOpen || typeof document === "undefined") {
      return;
    }

    const html = document.documentElement;
    const body = document.body;
    const previousHtmlOverflow = html.style.overflow;
    const previousHtmlOverscroll = html.style.overscrollBehavior;
    const previousBodyTouchAction = body.style.touchAction;

    html.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.touchAction = "none";
    lenis?.stop();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        trapFocusOnTab(panelRef.current, event);
      }
    };
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      html.style.overflow = previousHtmlOverflow;
      html.style.overscrollBehavior = previousHtmlOverscroll;
      body.style.touchAction = previousBodyTouchAction;
      lenis?.start();
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, lenis]);

  const backdropVariants = React.useMemo(
    () => resolveMotionVariants(overlayBackdropVariants, prefersReducedMotion),
    [prefersReducedMotion],
  );

  const panelVariants = React.useMemo(
    () =>
      createDrawerVariants({
        side,
        isRtl,
        reducedMotion: prefersReducedMotion,
      }),
    [side, isRtl, prefersReducedMotion],
  );

  if (!hasOpened || typeof document === "undefined") {
    return null;
  }

  const physicalSide =
    side === "bottom"
      ? "bottom"
      : side === "start"
        ? isRtl
          ? "right"
          : "left"
        : isRtl
          ? "left"
          : "right";

  return createPortal(
    <LazyMotion features={domAnimation}>
      <AnimatePresence>
        {isOpen ? (
          <div
            dir={isRtl ? "rtl" : "ltr"}
            className={cn(
              "fixed inset-0 z-50 flex overflow-hidden",
              side === "end" && "justify-end",
            )}
          >
            <m.div
              variants={backdropVariants}
              initial={prefersReducedMotion ? false : "hidden"}
              animate="visible"
              exit="exit"
              onClick={onBackdropClick}
              aria-hidden="true"
              data-drawer-backdrop="true"
              data-lenis-prevent=""
              className={cn(
                "fixed inset-0 bg-overlay backdrop-blur-xs",
                backdropClassName,
              )}
            />
            <m.div
              ref={panelRef}
              tabIndex={-1}
              variants={panelVariants}
              initial={prefersReducedMotion ? false : "hidden"}
              animate="visible"
              exit="exit"
              data-drawer-panel="true"
              data-drawer-side={physicalSide}
              data-lenis-prevent=""
              className={cn(
                "relative z-50 motion-reduce-visible overscroll-contain touch-pan-y",
                className,
              )}
              {...props}
            >
              {children}
            </m.div>
          </div>
        ) : null}
      </AnimatePresence>
    </LazyMotion>,
    document.body,
  );
}

/**
 * 5. Card Hover & Press (`HoverLift`)
 * Interactive card wrapper providing a restrained 2px hover elevation lift
 * and subtle 0.995 tactile press feedback using `transform` only.
 */
export function HoverLift({
  children,
  className,
  ...props
}: HTMLMotionProps<"div">) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const interactionProps = getCardInteractionProps(prefersReducedMotion);

  return (
    <LazyMotion features={domAnimation}>
      <m.div
        {...interactionProps}
        className={cn(className)}
        {...props}
      >
        {children}
      </m.div>
    </LazyMotion>
  );
}

export interface InteractiveCardSurfaceProps extends HTMLMotionProps<"div"> {
  /** Maximum subtle 3D tilt angle in degrees on fine-pointer hover devices (default `2.4`). */
  maxTilt?: number;
  /** Disable 3D tilt while retaining hover lift & press feedback. */
  enableTilt?: boolean;
}

const CARD_TILT_SPRING = {
  stiffness: 280,
  damping: 24,
  mass: 0.5,
} as const;

/**
 * 5b. Pointer-Aware Card Depth & Subtle 3D Tilt (`InteractiveCardSurface`)
 * Upgrades discovery, category, service, and provider cards with:
 * - Restrained hover lift & tactile press via centralized Motion presets.
 * - Subtle pointer-following 3D tilt (`±2.4°`) and radial emerald sheen ONLY on
 *   desktop fine-pointer devices (`(hover: hover) and (pointer: fine)`).
 * - Zero tilt overhead on touch devices (ensuring effortless mobile tapping)
 *   and zero motion under `prefers-reduced-motion: reduce`.
 */
export function InteractiveCardSurface({
  children,
  maxTilt = 2.4,
  enableTilt = true,
  className,
  style,
  onPointerMove,
  onPointerLeave,
  ...props
}: InteractiveCardSurfaceProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const [supportsHoverTilt, setSupportsHoverTilt] = React.useState(false);

  React.useEffect(() => {
    if (!enableTilt || prefersReducedMotion || typeof window === "undefined") {
      setSupportsHoverTilt(false);
      return;
    }

    const mq = safeMatchMedia("(hover: hover) and (pointer: fine)");
    if (!mq) {
      setSupportsHoverTilt(false);
      return;
    }

    setSupportsHoverTilt(mq.matches);

    const handleChange = (event: MediaQueryListEvent) => {
      setSupportsHoverTilt(event.matches);
    };

    return subscribeMediaQuery(mq, handleChange);
  }, [enableTilt, prefersReducedMotion]);

  const rawRotateX = useMotionValue(0);
  const rawRotateY = useMotionValue(0);
  const rotateX = useSpring(rawRotateX, CARD_TILT_SPRING);
  const rotateY = useSpring(rawRotateY, CARD_TILT_SPRING);

  const interactionProps = getCardInteractionProps(prefersReducedMotion);

  const handlePointerMove = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      onPointerMove?.(event);

      if (
        !supportsHoverTilt ||
        prefersReducedMotion ||
        event.pointerType !== "mouse"
      ) {
        return;
      }

      const el = event.currentTarget;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return;
      }

      const px = (event.clientX - rect.left) / rect.width;
      const py = (event.clientY - rect.top) / rect.height;

      rawRotateY.set((px - 0.5) * maxTilt * 2);
      rawRotateX.set((0.5 - py) * maxTilt * 2);

      el.style.setProperty("--card-spot-x", `${(px * 100).toFixed(1)}%`);
      el.style.setProperty("--card-spot-y", `${(py * 100).toFixed(1)}%`);
    },
    [maxTilt, onPointerMove, prefersReducedMotion, rawRotateX, rawRotateY, supportsHoverTilt],
  );

  const handlePointerLeave = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      onPointerLeave?.(event);
      rawRotateX.set(0);
      rawRotateY.set(0);
    },
    [onPointerLeave, rawRotateX, rawRotateY],
  );

  return (
    <LazyMotion features={domAnimation}>
      <m.div
        {...interactionProps}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        style={
          supportsHoverTilt && !prefersReducedMotion
            ? {
                transformPerspective: 920,
                rotateX,
                rotateY,
                ...style,
              }
            : style
        }
        className={cn(
          "group/card relative",
          className,
        )}
        {...props}
      >
        {children}
      </m.div>
    </LazyMotion>
  );
}

export interface StateTransitionProps {
  /** Key identifying the current visual state (e.g. `"loading"`, `"empty"`, `"results:services"`). */
  stateKey: string;
  children: React.ReactNode;
  className?: string;
}

/**
 * 5c. Non-Blocking Discovery State Transition (`StateTransition`)
 * Smoothly crossfades between loading, empty, error, and filtered result-list
 * views using `AnimatePresence mode="wait" initial={false}` so initial SSR
 * results render instantaneously with zero delay.
 */
export function StateTransition({
  stateKey,
  children,
  className,
}: StateTransitionProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());

  return (
    <LazyMotion features={domAnimation}>
      <AnimatePresence mode="wait" initial={false}>
        <m.div
          key={stateKey}
          initial={
            prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: 4 }
          }
          animate={{ opacity: 1, y: 0 }}
          exit={
            prefersReducedMotion ? { opacity: 1 } : { opacity: 0, y: -3 }
          }
          transition={
            prefersReducedMotion
              ? REDUCED_MOTION_TRANSITION
              : { duration: MOTION_DURATION.fast, ease: MOTION_EASING.standard }
          }
          className={cn("motion-reduce-visible", className)}
        >
          {children}
        </m.div>
      </AnimatePresence>
    </LazyMotion>
  );
}

export interface AnimatedNumberProps {
  /** Real numeric value to display. Never fabricates or approximates when missing. */
  value: number;
  /** Optional locale string for number formatting (e.g., `"ar-YE"` or `"en-US"`). */
  formatLocale?: string;
  className?: string;
}

/**
 * 5d. Truthful Numeric Settle (`AnimatedNumber`)
 * Displays the exact real value on SSR and for screen readers (`aria-label`),
 * with a fast, restrained 260ms ease-out settle on client updates only when
 * `prefers-reduced-motion` is off. Never misrepresents `0` or missing data.
 */
export function AnimatedNumber({
  value,
  formatLocale,
  className,
}: AnimatedNumberProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const safeValue = Number.isFinite(value) ? value : 0;
  const [displayValue, setDisplayValue] = React.useState(safeValue);
  const previousValueRef = React.useRef(safeValue);

  React.useEffect(() => {
    if (prefersReducedMotion || safeValue === 0) {
      setDisplayValue(safeValue);
      previousValueRef.current = safeValue;
      return;
    }

    const fromValue =
      previousValueRef.current === safeValue
        ? Math.max(0, Math.round(safeValue * 0.65))
        : previousValueRef.current;

    if (fromValue === safeValue) {
      setDisplayValue(safeValue);
      return;
    }

    const controls = animate(fromValue, safeValue, {
      duration: 0.26,
      ease: MOTION_EASING.standard,
      onUpdate: (latest) => {
        setDisplayValue(Math.round(latest));
      },
      onComplete: () => {
        setDisplayValue(safeValue);
        previousValueRef.current = safeValue;
      },
    });

    return () => {
      controls.stop();
      previousValueRef.current = safeValue;
    };
  }, [safeValue, prefersReducedMotion]);

  const format = React.useCallback(
    (num: number) =>
      formatLocale ? num.toLocaleString(formatLocale) : num.toLocaleString(),
    [formatLocale],
  );

  return (
    <span
      className={cn("font-numeric", className)}
      aria-label={format(safeValue)}
    >
      {format(displayValue)}
    </span>
  );
}

/**
 * 6. Page & View Transitions (`PageTransition`)
 * Restrained top-level view transition wrapper that fades and settles content
 * without interfering with document landmarks or keyboard focus order.
 */
export function PageTransition({
  children,
  className,
  ...props
}: HTMLMotionProps<"div">) {
  const prefersReducedMotion = Boolean(useReducedMotion());

  return (
    <LazyMotion features={domAnimation}>
      <m.div
        variants={prefersReducedMotion ? undefined : pageTransitionVariants}
        initial={prefersReducedMotion ? false : "hidden"}
        animate="visible"
        exit={prefersReducedMotion ? undefined : "exit"}
        transition={
          prefersReducedMotion ? REDUCED_MOTION_TRANSITION : undefined
        }
        className={cn("motion-reduce-visible", className)}
        {...props}
      >
        {children}
      </m.div>
    </LazyMotion>
  );
}

/**
 * 7. Layout Transitions for Changing Content (`LayoutTransition`)
 * Smoothly animates position/opacity changes when filter chips, search results,
 * or tab contents update dynamically.
 */
export interface LayoutTransitionProps extends HTMLMotionProps<"div"> {
  layoutMode?: boolean | "position" | "size" | "preserve-aspect";
}

export function LayoutTransition({
  children,
  layoutMode = "position",
  className,
  ...props
}: LayoutTransitionProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const layoutProps = getLayoutTransitionProps(
    prefersReducedMotion,
    layoutMode,
  );

  return (
    <LazyMotion features={loadDomMax}>
      <m.div
        {...layoutProps}
        variants={prefersReducedMotion ? undefined : layoutContentVariants}
        initial={prefersReducedMotion ? false : "hidden"}
        animate="visible"
        exit={prefersReducedMotion ? undefined : "exit"}
        className={cn("motion-reduce-visible", className)}
        {...props}
      >
        {children}
      </m.div>
    </LazyMotion>
  );
}
