/**
 * Cross-browser MediaQueryList subscription helper.
 *
 * Older iOS Safari (< 14) and several in-app Android/iOS WebViews expose
 * `addListener` / `removeListener` instead of `addEventListener` /
 * `removeEventListener`. Calling `mq.addEventListener` directly on those
 * browsers throws `TypeError` during root layout hydration.
 */
export function subscribeMediaQuery(
  mediaQuery: MediaQueryList,
  listener: (event: MediaQueryListEvent) => void,
): () => void {
  if (typeof mediaQuery.addEventListener === "function") {
    mediaQuery.addEventListener("change", listener);
    return () => {
      try {
        mediaQuery.removeEventListener("change", listener);
      } catch {
        // Ignore teardown failures in restricted browser environments
      }
    };
  }

  const legacyMediaQuery = mediaQuery as MediaQueryList & {
    addListener?: (cb: (event: MediaQueryListEvent) => void) => void;
    removeListener?: (cb: (event: MediaQueryListEvent) => void) => void;
  };

  if (typeof legacyMediaQuery.addListener === "function") {
    legacyMediaQuery.addListener(listener);
    return () => {
      try {
        legacyMediaQuery.removeListener?.(listener);
      } catch {
        // Ignore teardown failures
      }
    };
  }

  return () => {};
}

/**
 * Safely evaluates `window.matchMedia(query).matches` without throwing in SSR
 * or restricted WebView contexts.
 */
export function safeMatchMedia(query: string): MediaQueryList | null {
  if (
    typeof window === "undefined" ||
    typeof window.matchMedia !== "function"
  ) {
    return null;
  }
  try {
    return window.matchMedia(query);
  } catch {
    return null;
  }
}
