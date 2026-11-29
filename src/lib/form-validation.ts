import type * as React from "react";
import type { FieldErrors, FieldValues } from "react-hook-form";

const FOCUSABLE_DESCENDANT_SELECTOR =
  'input:not([type="hidden"]):not([disabled]), textarea:not([disabled]), select:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])';

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function isElementVisible(el: HTMLElement): boolean {
  if (el.hasAttribute("hidden")) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden") return false;
  return el.getClientRects().length > 0;
}

/**
 * Smoothly scrolls an invalid field into view (centered in the viewport so it
 * is never hidden behind the sticky navbar) and moves keyboard focus to it.
 */
export function focusInvalidElement(element: HTMLElement | null): boolean {
  if (!element || typeof window === "undefined") return false;

  const target: HTMLElement = isElementVisible(element)
    ? element
    : (element.closest("[data-field-container]") as HTMLElement | null) ?? element;

  target.scrollIntoView({
    behavior: prefersReducedMotion() ? "auto" : "smooth",
    block: "center",
    inline: "nearest",
  });

  // Determine the actual focusable control (e.g., an input, button, SelectTrigger,
  // or first focusable descendant for composite controls like star rating / radio groups).
  const isNativelyFocusable =
    target.matches(FOCUSABLE_DESCENDANT_SELECTOR) && !target.hasAttribute("disabled");

  const focusTarget = isNativelyFocusable
    ? target
    : (target.querySelector<HTMLElement>(FOCUSABLE_DESCENDANT_SELECTOR) ?? target);

  if (!focusTarget.matches(FOCUSABLE_DESCENDANT_SELECTOR) && !focusTarget.hasAttribute("tabindex")) {
    focusTarget.setAttribute("tabindex", "-1");
  }

  try {
    focusTarget.focus({ preventScroll: true });
  } catch {
    focusTarget.focus();
  }

  return true;
}

/**
 * Finds and focuses the first invalid field inside a form or container.
 *
 * When `orderedFieldIds` is provided, checks those element IDs in visual order
 * (preferring ones marked `aria-invalid="true"`, or the first existing ID when
 * `requireAriaInvalid` is false). Otherwise locates the first visible element
 * with `[aria-invalid="true"]` inside `container`.
 */
export function focusFirstInvalidField(
  container?: ParentNode | null,
  orderedFieldIds?: readonly string[],
  options?: { requireAriaInvalid?: boolean },
): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const requireAriaInvalid = options?.requireAriaInvalid ?? false;

  window.requestAnimationFrame(() => {
    const root: ParentNode = container ?? document;

    if (orderedFieldIds && orderedFieldIds.length > 0) {
      for (const id of orderedFieldIds) {
        const el = document.getElementById(id);
        if (!el) continue;
        if (requireAriaInvalid && el.getAttribute("aria-invalid") !== "true") {
          continue;
        }
        if (focusInvalidElement(el)) return;
      }
    }

    const candidates = root.querySelectorAll<HTMLElement>(
      '[aria-invalid="true"]',
    );
    for (const candidate of candidates) {
      if (isElementVisible(candidate)) {
        focusInvalidElement(candidate);
        return;
      }
    }

    if (candidates[0]) {
      focusInvalidElement(candidates[0]);
    }
  });
}

/**
 * Creates a React Hook Form `onInvalid` callback for `handleSubmit(onValid, onInvalid)`.
 * Ensures the first invalid control (including custom Radix Select triggers or
 * composite controls) is both focused and scrolled smoothly below the sticky header.
 */
export function createRhfInvalidHandler<TFieldValues extends FieldValues>(
  formRef: React.RefObject<HTMLFormElement | null>,
  orderedFieldIds?: readonly string[],
): (errors: FieldErrors<TFieldValues>) => void {
  return (errors) => {
    if (!errors || Object.keys(errors).length === 0) return;
    focusFirstInvalidField(formRef.current, orderedFieldIds, {
      requireAriaInvalid: true,
    });
  };
}
