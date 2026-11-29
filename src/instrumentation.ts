import type { Instrumentation } from "next";

import { resolveServerSentryDsn } from "@/lib/errors/sentry-config";

/**
 * Next.js 15 Server & Edge Instrumentation Hook (`src/instrumentation.ts`).
 *
 * Activates Sentry server/edge error monitoring automatically once
 * `SENTRY_DSN` or `NEXT_PUBLIC_SENTRY_DSN` is configured in the environment.
 * Remains a zero-overhead no-op when no valid DSN is configured.
 */
export async function register(): Promise<void> {
  if (!resolveServerSentryDsn()) {
    return;
  }

  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("../sentry.server.config");
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await import("../sentry.edge.config");
  }
}

export const onRequestError: Instrumentation.onRequestError = async (
  err,
  request,
  context,
) => {
  if (!resolveServerSentryDsn()) {
    return;
  }

  try {
    const Sentry = await import("@sentry/nextjs");
    Sentry.captureRequestError(err, request, context);
  } catch {
    // Never let error telemetry failure interrupt Next.js error handling
  }
};
