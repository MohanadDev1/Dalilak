/**
 * Lightweight browser event bridge for global route navigation and action
 * redirect progress feedback (`<NavigationProgress />`).
 *
 * Uses native `CustomEvent` so any client component (auth forms, Server Action
 * handlers, sign-out actions, or custom routers) can trigger immediate visual
 * progress without subscribing the entire React tree to context re-renders.
 */

export const NAV_PROGRESS_EVENT = "dalilak:nav-progress";

export interface NavigationProgressEventDetail {
  type: "start" | "stop";
  label?: string;
}

/**
 * Starts the global top Petrol progress rail (and optionally displays a
 * localized status label inside the subtle non-blocking status pill).
 */
export function startNavigationProgress(label?: string): void {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(
    new CustomEvent<NavigationProgressEventDetail>(NAV_PROGRESS_EVENT, {
      detail: { type: "start", label },
    }),
  );
}

/**
 * Completes and dismisses the global navigation progress indicator.
 */
export function stopNavigationProgress(): void {
  if (typeof window === "undefined") {
    return;
  }
  window.dispatchEvent(
    new CustomEvent<NavigationProgressEventDetail>(NAV_PROGRESS_EVENT, {
      detail: { type: "stop" },
    }),
  );
}
