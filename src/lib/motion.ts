import type {
  TargetAndTransition,
  Transition,
  Variants,
  ViewportOptions,
} from "motion/react";

/**
 * ============================================================================
 * MASARAK CENTRALIZED MOTION SYSTEM & ANIMATION STANDARDS (T-031)
 * ============================================================================
 * Single source of truth for timing durations, easing curves, spring physics,
 * reusable variants, and reduced-motion helpers across Masarak.
 *
 * Core Engineering & Accessibility Rules:
 * 1. GPU-Composited Only: Animate `opacity` and `transform` (`x`, `y`, `scale`,
 *    `rotate`) rather than expensive layout properties (`width`, `height`,
 *    `top`, `left`, `margin`, `padding`).
 * 2. OS Reduced-Motion Respect: All helpers and primitives honor
 *    `prefers-reduced-motion: reduce` (via `useReducedMotion()`, root
 *    `<MotionConfig reducedMotion="user">`, and `.motion-reduce-visible`).
 * 3. A11y & Keyboard Safe: Entrance states never set `visibility: hidden`,
 *    `pointer-events: none`, or alter `tabIndex`, ensuring keyboard `Tab`
 *    traversal, focus rings, and screen readers are never disrupted.
 * 4. Single Centralized Config: Components consume presets/helpers from here
 *    or `@/components/shared/motion-primitives` instead of duplicating inline
 *    animation objects.
 * 5. Engine Isolation (T-032): Motion owns UI micro-interactions, modals,
 *    hover/press, and layout transitions. For scroll-driven cinematic timelines,
 *    scrubbed transforms, or pinned storytelling, use `src/lib/gsap.ts` and
 *    `@/components/shared/scroll-choreography` on separate DOM nodes (never both
 *    engines on the same element).
 */

/* ----------------------------------------------------------------------------
 * 1. TIMING & EASING STANDARDS
 * -------------------------------------------------------------------------- */

/**
 * Standardized duration scale (in seconds), mirrored by CSS `--motion-duration-*`
 * custom properties in `src/styles/globals.css`:
 * - `instant`:   0s    — reduced-motion bypass
 * - `fast`:      0.15s — fast micro-interactions (hover, press, chips, icons, tooltips)
 * - `normal`:    0.24s — standard UI transitions (cards, dropdowns, modals, alerts)
 * - `standard`:  0.24s — semantic alias for standard UI transitions
 * - `slow`:      0.36s — larger section reveals, drawers & page transitions
 * - `cinematic`: 0.52s — slow cinematic transitions (hero & major feature reveals)
 */
export const MOTION_DURATION = {
  instant: 0,
  fast: 0.15,
  normal: 0.24,
  standard: 0.24,
  slow: 0.36,
  cinematic: 0.52,
} as const;

export type MotionDurationKey = keyof typeof MOTION_DURATION;

/**
 * Cubic-bezier easing curves, mirrored by CSS `--motion-ease-*` in `globals.css`:
 * - `EASE_OUT_QUART`:    crisp, responsive deceleration for micro & standard UI
 * - `EASE_OUT_EXPO`:     smooth cinematic deceleration for larger entrances
 * - `EASE_IN_OUT_CUBIC`: symmetric curve for state & layout transitions
 */
export const EASE_OUT_QUART: [number, number, number, number] = [
  0.25, 1, 0.5, 1,
];

export const EASE_OUT_EXPO: [number, number, number, number] = [
  0.16, 1, 0.3, 1,
];

export const EASE_IN_OUT_CUBIC: [number, number, number, number] = [
  0.65, 0, 0.35, 1,
];

export const MOTION_EASING = {
  micro: EASE_OUT_QUART,
  standard: EASE_OUT_QUART,
  cinematic: EASE_OUT_EXPO,
  inOut: EASE_IN_OUT_CUBIC,
} as const;

/**
 * Reusable spring and tween transition presets.
 */
export const SPRING_SUBTLE: Transition = {
  type: "spring",
  stiffness: 360,
  damping: 30,
  mass: 0.8,
};

export const SPRING_LAYOUT: Transition = {
  type: "spring",
  stiffness: 320,
  damping: 32,
  mass: 0.9,
};

export const REDUCED_MOTION_TRANSITION: Transition = {
  duration: 0,
};

export const MOTION_TRANSITION = {
  instant: REDUCED_MOTION_TRANSITION,
  fast: {
    duration: MOTION_DURATION.fast,
    ease: MOTION_EASING.micro,
  },
  standard: {
    duration: MOTION_DURATION.standard,
    ease: MOTION_EASING.standard,
  },
  slow: {
    duration: MOTION_DURATION.slow,
    ease: MOTION_EASING.standard,
  },
  cinematic: {
    duration: MOTION_DURATION.cinematic,
    ease: MOTION_EASING.cinematic,
  },
  springSubtle: SPRING_SUBTLE,
  springLayout: SPRING_LAYOUT,
} as const satisfies Record<string, Transition>;

/**
 * Safe default viewport options for opt-in scroll-triggered reveals.
 * Uses `amount: "some"` and `once: true` so tall sections on mobile never stall
 * invisible and content only animates once.
 */
export const MOTION_VIEWPORT: ViewportOptions = {
  once: true,
  amount: "some",
};

/* ----------------------------------------------------------------------------
 * 2. REDUCED-MOTION RESOLUTION HELPERS
 * -------------------------------------------------------------------------- */

/**
 * Resolves any Motion transition to an instant zero-duration transition when
 * reduced motion is enabled.
 */
export function resolveMotionTransition(
  transition: Transition = MOTION_TRANSITION.standard,
  prefersReducedMotion = false,
): Transition {
  return prefersReducedMotion ? REDUCED_MOTION_TRANSITION : transition;
}

/**
 * Resolves a `Variants` preset to static full-opacity states when reduced
 * motion is active.
 */
export function resolveMotionVariants(
  variants: Variants,
  prefersReducedMotion = false,
): Variants {
  if (!prefersReducedMotion) {
    return variants;
  }

  return {
    hidden: { opacity: 1, x: 0, y: 0, scale: 1, rotate: 0 },
    visible: {
      opacity: 1,
      x: 0,
      y: 0,
      scale: 1,
      rotate: 0,
      transition: REDUCED_MOTION_TRANSITION,
    },
    exit: {
      opacity: 0,
      transition: REDUCED_MOTION_TRANSITION,
    },
  };
}

/* ----------------------------------------------------------------------------
 * 3. REUSABLE ANIMATION PRESETS (VARIANTS & FACTORIES)
 * -------------------------------------------------------------------------- */

/**
 * 3.1 Subtle Fade & Reveal
 * Pure opacity reveal for panels, alerts, and inline status blocks.
 */
export const fadeInVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: MOTION_TRANSITION.standard,
  },
  exit: {
    opacity: 0,
    transition: MOTION_TRANSITION.fast,
  },
};

/**
 * 3.2 Fade with Vertical or Horizontal Movement
 * Restrained offset reveals using GPU-accelerated `transform` + `opacity`.
 */
export const fadeUpVariants: Variants = {
  hidden: { opacity: 0, y: 8 },
  visible: {
    opacity: 1,
    y: 0,
    transition: MOTION_TRANSITION.standard,
  },
  exit: {
    opacity: 0,
    y: 4,
    transition: MOTION_TRANSITION.fast,
  },
};

export const fadeDownVariants: Variants = {
  hidden: { opacity: 0, y: -8 },
  visible: {
    opacity: 1,
    y: 0,
    transition: MOTION_TRANSITION.standard,
  },
  exit: {
    opacity: 0,
    y: -4,
    transition: MOTION_TRANSITION.fast,
  },
};

export const fadeLeftVariants: Variants = {
  hidden: { opacity: 0, x: 12 },
  visible: {
    opacity: 1,
    x: 0,
    transition: MOTION_TRANSITION.standard,
  },
  exit: {
    opacity: 0,
    x: 6,
    transition: MOTION_TRANSITION.fast,
  },
};

export const fadeRightVariants: Variants = {
  hidden: { opacity: 0, x: -12 },
  visible: {
    opacity: 1,
    x: 0,
    transition: MOTION_TRANSITION.standard,
  },
  exit: {
    opacity: 0,
    x: -6,
    transition: MOTION_TRANSITION.fast,
  },
};

export type RevealDirection =
  | "none"
  | "up"
  | "down"
  | "left"
  | "right"
  | "start"
  | "end";

export interface DirectionalRevealOptions {
  direction?: RevealDirection;
  isRtl?: boolean;
  distance?: number;
  duration?: number;
  delay?: number;
  reducedMotion?: boolean;
}

/**
 * Factory helper building direction-aware (RTL/LTR safe) fade + translate variants.
 */
export function createDirectionalRevealVariants({
  direction = "up",
  isRtl = false,
  distance = 8,
  duration = MOTION_DURATION.standard,
  delay = 0,
  reducedMotion = false,
}: DirectionalRevealOptions = {}): Variants {
  if (reducedMotion) {
    return {
      hidden: { opacity: 1, x: 0, y: 0 },
      visible: {
        opacity: 1,
        x: 0,
        y: 0,
        transition: REDUCED_MOTION_TRANSITION,
      },
      exit: {
        opacity: 1,
        x: 0,
        y: 0,
        transition: REDUCED_MOTION_TRANSITION,
      },
    };
  }

  let offsetX = 0;
  let offsetY = 0;

  switch (direction) {
    case "up":
      offsetY = distance;
      break;
    case "down":
      offsetY = -distance;
      break;
    case "left":
      offsetX = distance;
      break;
    case "right":
      offsetX = -distance;
      break;
    case "start":
      offsetX = isRtl ? distance : -distance;
      break;
    case "end":
      offsetX = isRtl ? -distance : distance;
      break;
    case "none":
    default:
      break;
  }

  const ease =
    duration >= MOTION_DURATION.cinematic
      ? MOTION_EASING.cinematic
      : MOTION_EASING.standard;

  return {
    hidden: { opacity: 0, x: offsetX, y: offsetY },
    visible: {
      opacity: 1,
      x: 0,
      y: 0,
      transition: {
        duration,
        ease,
        delay,
      },
    },
    exit: {
      opacity: 0,
      x: offsetX * 0.5,
      y: offsetY * 0.5,
      transition: MOTION_TRANSITION.fast,
    },
  };
}

/**
 * 3.3 Staggered Children
 * Controlled stagger container and item variants for card grids and lists.
 */
export const staggerContainerVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.04,
      delayChildren: 0.02,
    },
  },
};

export const staggerItemVariants: Variants = fadeUpVariants;

export interface StaggerOptions {
  staggerChildren?: number;
  delayChildren?: number;
  reducedMotion?: boolean;
}

export function createStaggerContainerVariants({
  staggerChildren = 0.04,
  delayChildren = 0.02,
  reducedMotion = false,
}: StaggerOptions = {}): Variants {
  if (reducedMotion) {
    return {
      hidden: { opacity: 1 },
      visible: { opacity: 1, transition: REDUCED_MOTION_TRANSITION },
    };
  }

  return {
    hidden: { opacity: 0 },
    visible: {
      opacity: 1,
      transition: {
        staggerChildren,
        delayChildren,
      },
    },
  };
}

/**
 * 3.4 Modal, Overlay & Drawer Entry/Exit
 * Backdrop fade, dialog scale+fade, and RTL/LTR-aware drawer slide variants.
 */
export const overlayBackdropVariants: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: MOTION_TRANSITION.fast,
  },
  exit: {
    opacity: 0,
    transition: MOTION_TRANSITION.fast,
  },
};

export const modalSurfaceVariants: Variants = {
  hidden: { opacity: 0, scale: 0.97, y: 6 },
  visible: {
    opacity: 1,
    scale: 1,
    y: 0,
    transition: MOTION_TRANSITION.standard,
  },
  exit: {
    opacity: 0,
    scale: 0.98,
    y: 4,
    transition: MOTION_TRANSITION.fast,
  },
};

/**
 * Backward-compatible alias for floating surfaces and modals.
 */
export const scaleInVariants: Variants = {
  hidden: { opacity: 0, scale: 0.98 },
  visible: {
    opacity: 1,
    scale: 1,
    transition: MOTION_TRANSITION.fast,
  },
  exit: {
    opacity: 0,
    scale: 0.98,
    transition: MOTION_TRANSITION.fast,
  },
};

export type DrawerSide = "start" | "end" | "bottom";

export interface DrawerVariantsOptions {
  side?: DrawerSide;
  isRtl?: boolean;
  reducedMotion?: boolean;
}

/**
 * RTL/LTR-safe slide-over drawer variants animating only `transform` + `opacity`.
 */
export function createDrawerVariants({
  side = "start",
  isRtl = false,
  reducedMotion = false,
}: DrawerVariantsOptions = {}): Variants {
  if (reducedMotion) {
    return {
      hidden: { opacity: 1, x: 0, y: 0 },
      visible: {
        opacity: 1,
        x: 0,
        y: 0,
        transition: REDUCED_MOTION_TRANSITION,
      },
      exit: {
        opacity: 0,
        transition: REDUCED_MOTION_TRANSITION,
      },
    };
  }

  const hiddenPos =
    side === "bottom"
      ? { x: 0, y: "100%" }
      : side === "start"
        ? { x: isRtl ? "100%" : "-100%", y: 0 }
        : { x: isRtl ? "-100%" : "100%", y: 0 };

  return {
    hidden: { opacity: 0.6, ...hiddenPos },
    visible: {
      opacity: 1,
      x: 0,
      y: 0,
      transition: MOTION_TRANSITION.slow,
    },
    exit: {
      opacity: 0.4,
      ...hiddenPos,
      transition: MOTION_TRANSITION.standard,
    },
  };
}

/**
 * 3.5 Micro-Interaction Icon Swap (e.g. ThemeToggle, copy/check confirmation)
 */
export interface IconSwapOptions {
  direction?: "cw" | "ccw";
  reducedMotion?: boolean;
}

export function createIconSwapVariants({
  direction = "cw",
  reducedMotion = false,
}: IconSwapOptions = {}): Variants {
  if (reducedMotion) {
    return {
      hidden: { opacity: 1, rotate: 0, scale: 1 },
      visible: {
        opacity: 1,
        rotate: 0,
        scale: 1,
        transition: REDUCED_MOTION_TRANSITION,
      },
      exit: {
        opacity: 0,
        transition: REDUCED_MOTION_TRANSITION,
      },
    };
  }

  const enterRotate = direction === "cw" ? -45 : 45;
  const exitRotate = direction === "cw" ? 45 : -45;

  return {
    hidden: { opacity: 0, rotate: enterRotate, scale: 0.75 },
    visible: {
      opacity: 1,
      rotate: 0,
      scale: 1,
      transition: MOTION_TRANSITION.fast,
    },
    exit: {
      opacity: 0,
      rotate: exitRotate,
      scale: 0.75,
      transition: MOTION_TRANSITION.fast,
    },
  };
}

/**
 * 3.6 Card Hover & Press
 * Restrained 2px hover lift and tactile 0.995 press scale using transform only.
 */
export const CARD_HOVER_TARGET: TargetAndTransition = { y: -2 };
export const CARD_PRESS_TARGET: TargetAndTransition = { scale: 0.995 };

export interface CardInteractionProps {
  whileHover?: TargetAndTransition;
  whileTap?: TargetAndTransition;
  transition: Transition;
}

export function getCardInteractionProps(
  prefersReducedMotion = false,
): CardInteractionProps {
  if (prefersReducedMotion) {
    return {
      whileHover: undefined,
      whileTap: undefined,
      transition: REDUCED_MOTION_TRANSITION,
    };
  }

  return {
    whileHover: CARD_HOVER_TARGET,
    whileTap: CARD_PRESS_TARGET,
    transition: SPRING_SUBTLE,
  };
}

/**
 * 3.6b Button Hover, Press & Loading Micro-Interactions (T-043)
 * Immediate, non-blocking Motion presets calibrated per button hierarchy so
 * primary/surface buttons feel crisp and tactile while ghost/link actions stay subtle.
 */
export type ButtonMotionTier = "elevated" | "subtle" | "icon" | "none";

export interface ButtonInteractionProps {
  whileHover?: TargetAndTransition;
  whileTap?: TargetAndTransition;
  transition: Transition;
}

export function getButtonInteractionProps(
  tier: ButtonMotionTier = "elevated",
  {
    disabled = false,
    prefersReducedMotion = false,
  }: { disabled?: boolean; prefersReducedMotion?: boolean } = {},
): ButtonInteractionProps {
  if (disabled || prefersReducedMotion || tier === "none") {
    return {
      whileHover: undefined,
      whileTap: undefined,
      transition: REDUCED_MOTION_TRANSITION,
    };
  }

  if (tier === "icon") {
    return {
      whileHover: { scale: 1.04 },
      whileTap: { scale: 0.94 },
      transition: { duration: MOTION_DURATION.instant, ease: MOTION_EASING.micro },
    };
  }

  if (tier === "subtle") {
    return {
      whileHover: undefined,
      whileTap: { scale: 0.975 },
      transition: { duration: MOTION_DURATION.instant, ease: MOTION_EASING.micro },
    };
  }

  return {
    whileHover: { y: -1 },
    whileTap: { scale: 0.978, y: 0 },
    transition: { duration: MOTION_DURATION.instant, ease: MOTION_EASING.micro },
  };
}

export const buttonSpinnerVariants: Variants = {
  hidden: { opacity: 0, scale: 0.6, width: 0 },
  visible: {
    opacity: 1,
    scale: 1,
    width: "auto",
    transition: { duration: MOTION_DURATION.fast, ease: MOTION_EASING.standard },
  },
  exit: {
    opacity: 0,
    scale: 0.6,
    width: 0,
    transition: { duration: MOTION_DURATION.instant, ease: MOTION_EASING.micro },
  },
};

/**
 * 3.7 Page & View Transitions
 * Smooth, non-blocking entrance/exit preset for top-level views and hero sections.
 */
export const pageTransitionVariants: Variants = {
  hidden: { opacity: 0, y: 10 },
  visible: {
    opacity: 1,
    y: 0,
    transition: MOTION_TRANSITION.slow,
  },
  exit: {
    opacity: 0,
    y: -6,
    transition: MOTION_TRANSITION.fast,
  },
};

/**
 * 3.8 Layout Transitions for Changing Content
 * Spring-based layout transition helper for filter results, tabs, and dynamic lists.
 */
export const layoutContentVariants: Variants = {
  hidden: { opacity: 0, scale: 0.99 },
  visible: {
    opacity: 1,
    scale: 1,
    transition: MOTION_TRANSITION.standard,
  },
  exit: {
    opacity: 0,
    scale: 0.99,
    transition: MOTION_TRANSITION.fast,
  },
};

export function getLayoutTransitionProps(
  prefersReducedMotion = false,
  layout: boolean | "position" | "size" | "preserve-aspect" = "position",
): {
  layout: boolean | "position" | "size" | "preserve-aspect";
  transition: Transition;
} {
  if (prefersReducedMotion) {
    return {
      layout: false,
      transition: REDUCED_MOTION_TRANSITION,
    };
  }

  return {
    layout,
    transition: SPRING_LAYOUT,
  };
}

/**
 * Centralized catalog of all named motion presets for direct consumption.
 */
export const MOTION_PRESETS = {
  fadeIn: fadeInVariants,
  fadeUp: fadeUpVariants,
  fadeDown: fadeDownVariants,
  fadeLeft: fadeLeftVariants,
  fadeRight: fadeRightVariants,
  staggerContainer: staggerContainerVariants,
  staggerItem: staggerItemVariants,
  overlayBackdrop: overlayBackdropVariants,
  modalSurface: modalSurfaceVariants,
  scaleIn: scaleInVariants,
  pageTransition: pageTransitionVariants,
  layoutContent: layoutContentVariants,
} as const satisfies Record<string, Variants>;
