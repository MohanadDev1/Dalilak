import { AppClientError, classifyClientError } from "./classify-error";
import { logFrontendError } from "./error-logger";

export interface SafeFetchJsonOptions extends Omit<RequestInit, "signal"> {
  /** External AbortSignal for cancellation (e.g. debounce / unmount). */
  signal?: AbortSignal;
  /** Maximum wait before aborting with a classified `"timeout"` error. Defaults to 10s. */
  timeoutMs?: number;
  /** Logical component/feature name for structured error logs. */
  component?: string;
  /** Allow returning parsed JSON body on non-2xx statuses when the API uses structured error payloads. */
  allowErrorPayload?: boolean;
}

/**
 * Unified timeout-safe JSON fetch helper for client API calls.
 *
 * - Distinguishes external cancellation (rethrows `AbortError` silently) from
 *   request timeouts (`AppClientError("timeout")`).
 * - Guards against unexpected HTML error pages or malformed JSON payloads.
 * - Classifies network failures, HTTP status codes (401/403/404/429/5xx), and
 *   logs unexpected failures cleanly without leaking sensitive params.
 */
export async function safeFetchJson<T>(
  input: string,
  options: SafeFetchJsonOptions = {},
): Promise<{ ok: boolean; status: number; data: T }> {
  const {
    signal: externalSignal,
    timeoutMs = 10_000,
    component = "safeFetchJson",
    allowErrorPayload = false,
    ...fetchInit
  } = options;

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason);
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }
    externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }

  const timeoutId =
    timeoutMs > 0
      ? window.setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  try {
    const response = await fetch(input, {
      ...fetchInit,
      signal: controller.signal,
    });

    const contentType = response.headers.get("content-type") ?? "";
    let parsed: unknown = null;

    if (contentType.includes("application/json")) {
      try {
        parsed = await response.json();
      } catch (parseErr) {
        const err = new AppClientError("Invalid JSON response from server", {
          kind: "server",
          statusCode: response.status,
          cause: parseErr,
        });
        logFrontendError(err, {
          boundaryLevel: "async",
          component,
          statusCode: response.status,
        });
        throw err;
      }
    } else if (!response.ok) {
      const classified = classifyClientError(new Error(`HTTP ${response.status}`), {
        statusCode: response.status,
      });
      const err = new AppClientError(`HTTP ${response.status}`, {
        kind: classified.kind,
        statusCode: response.status,
      });
      logFrontendError(err, {
        boundaryLevel: "async",
        component,
        statusCode: response.status,
      });
      throw err;
    }

    if (!response.ok && !allowErrorPayload) {
      const classified = classifyClientError(new Error(`HTTP ${response.status}`), {
        statusCode: response.status,
      });
      const err = new AppClientError(`HTTP ${response.status}`, {
        kind: classified.kind,
        statusCode: response.status,
      });
      logFrontendError(err, {
        boundaryLevel: "async",
        component,
        statusCode: response.status,
      });
      throw err;
    }

    return {
      ok: response.ok,
      status: response.status,
      data: parsed as T,
    };
  } catch (err: unknown) {
    if (timedOut) {
      const timeoutError = new AppClientError("Request timed out", {
        kind: "timeout",
        statusCode: 408,
        cause: err,
      });
      logFrontendError(timeoutError, {
        boundaryLevel: "async",
        component,
        statusCode: 408,
      });
      throw timeoutError;
    }

    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }

    if (err instanceof AppClientError) {
      throw err;
    }

    const classified = classifyClientError(err);
    const wrapped = new AppClientError("Client fetch failed", {
      kind: classified.kind,
      statusCode: classified.statusCode,
      code: classified.code,
      cause: err,
    });
    logFrontendError(err, {
      boundaryLevel: "async",
      component,
      statusCode: classified.statusCode,
    });
    throw wrapped;
  } finally {
    if (timeoutId !== null) {
      window.clearTimeout(timeoutId);
    }
    if (externalSignal) {
      externalSignal.removeEventListener("abort", onExternalAbort);
    }
  }
}
