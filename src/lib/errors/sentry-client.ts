"use client";

import { registerErrorReporter } from "./error-logger";
import {
  resolvePublicSentryDsn,
  resolveSentryEnvironment,
  resolveSentryRelease,
  scrubSentryEvent,
} from "./sentry-config";
import type { SanitizedErrorRecord } from "./types";

type SentryModule = typeof import("@sentry/nextjs");

interface QueuedSentryReport {
  record: SanitizedErrorRecord;
  rawError?: unknown;
}

const MAX_PENDING_REPORTS = 10;

let isMonitoringRegistered = false;
let sentryLoadPromise: Promise<SentryModule | null> | null = null;
let sentryInitialized = false;
const pendingQueue: QueuedSentryReport[] = [];

async function loadAndInitSentry(dsn: string): Promise<SentryModule | null> {
  if (sentryLoadPromise) {
    return sentryLoadPromise;
  }

  sentryLoadPromise = import("@sentry/nextjs")
    .then((Sentry) => {
      if (!sentryInitialized) {
        Sentry.init({
          dsn,
          environment: resolveSentryEnvironment(),
          release: resolveSentryRelease(),
          // Keep free-tier error monitoring fast with zero performance/replay overhead
          tracesSampleRate: 0,
          replaysSessionSampleRate: 0,
          replaysOnErrorSampleRate: 0,
          beforeSend(event) {
            return scrubSentryEvent(
              event as unknown as Record<string, unknown>,
            ) as typeof event | null;
          },
        });
        sentryInitialized = true;
      }
      return Sentry;
    })
    .catch(() => {
      // Never allow monitoring loader failure to cause a secondary crash
      sentryLoadPromise = null;
      return null;
    });

  return sentryLoadPromise;
}

function sendRecordToSentry(
  Sentry: SentryModule,
  record: SanitizedErrorRecord,
  rawError?: unknown,
): void {
  try {
    const level =
      record.kind === "network" ||
      record.kind === "timeout" ||
      record.kind === "validation"
        ? "warning"
        : "error";

    Sentry.withScope((scope) => {
      scope.setLevel(level);
      scope.setTag("dalilak.error_id", record.errorId);
      scope.setTag("dalilak.error_kind", record.kind);
      scope.setTag("dalilak.boundary_level", record.boundaryLevel);
      scope.setTag("dalilak.route", record.route);

      if (record.component) {
        scope.setTag("dalilak.component", record.component);
      }
      if (record.action) {
        scope.setTag("dalilak.action", record.action);
      }
      if (record.statusCode !== undefined) {
        scope.setTag("dalilak.status_code", String(record.statusCode));
      }
      if (record.digest) {
        scope.setTag("dalilak.digest", record.digest);
      }

      scope.setContext("dalilak_error", {
        errorId: record.errorId,
        kind: record.kind,
        boundaryLevel: record.boundaryLevel,
        route: record.route,
        component: record.component ?? null,
        action: record.action ?? null,
        timestamp: record.timestamp,
        appVersion: record.appVersion,
      });

      if (record.extra) {
        scope.setExtras(record.extra);
      }

      if (rawError instanceof Error) {
        Sentry.captureException(rawError);
      } else {
        const synthetic = new Error(record.message);
        synthetic.name = record.name || "DalilakFrontendError";
        Sentry.captureException(synthetic);
      }
    });
  } catch {
    // Isolate telemetry errors completely from application runtime
  }
}

/**
 * Registers Dalilak's lazy, privacy-safe Sentry browser reporter via
 * `registerErrorReporter(...)` ONLY when `NEXT_PUBLIC_SENTRY_DSN` is configured.
 *
 * Performance & Security Properties:
 * - Zero network requests and zero `@sentry/nextjs` bundle download on initial
 *   page load; the SDK chunk is loaded dynamically only if an error actually
 *   occurs while a valid DSN is configured.
 * - Scrubs all credentials, OTPs, tokens, emails, and receipt metadata both
 *   before queuing and inside Sentry's `beforeSend` hook.
 */
export function initClientErrorMonitoring(): void {
  if (typeof window === "undefined" || isMonitoringRegistered) {
    return;
  }

  const dsn = resolvePublicSentryDsn();
  if (!dsn) {
    return;
  }

  isMonitoringRegistered = true;

  registerErrorReporter((record, rawError) => {
    if (pendingQueue.length < MAX_PENDING_REPORTS) {
      pendingQueue.push({ record, rawError });
    }

    void loadAndInitSentry(dsn).then((Sentry) => {
      if (!Sentry) {
        pendingQueue.length = 0;
        return;
      }

      while (pendingQueue.length > 0) {
        const item = pendingQueue.shift();
        if (item) {
          sendRecordToSentry(Sentry, item.record, item.rawError);
        }
      }
    });
  });
}
