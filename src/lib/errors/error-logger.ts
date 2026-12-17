import { classifyClientError } from "./classify-error";
import type { ErrorLogContext, SanitizedErrorRecord } from "./types";

export type ErrorReporterSink = (
  record: SanitizedErrorRecord,
  rawError?: unknown,
) => void;

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || "0.1.0";
const DEDUP_WINDOW_MS = 5_000;
const MAX_RECENT_SIGNATURES = 40;
const MAX_MESSAGE_LENGTH = 500;
const MAX_STACK_LENGTH = 1_500;

export const SENSITIVE_KEY_PATTERN =
  /(pass(word|phrase)?|otp|pin|token|secret|key|auth(orization)?|cookie|session|receipt|iban|account[_-]?num|card|cvv|email|phone|mobile|whatsapp|supabase|signed[_-]?url|storage[_-]?path|delivery[_-]?file|message[_-]?body|chat[_-]?body|chat[_-]?message|p_body|identity[_-]?doc|national[_-]?id|passport[_-]?num|document[_-]?num|id[_-]?number|screening[_-]?report|image[_-]?base64|data[_-]?url)/i;

const SENSITIVE_VALUE_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  replacement: string;
}> = [
  // JWT tokens
  {
    pattern: /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g,
    replacement: "[REDACTED_JWT]",
  },
  // Bearer headers / tokens
  {
    pattern: /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
    replacement: "Bearer [REDACTED]",
  },
  // Inline Cookie / Set-Cookie values
  {
    pattern: /\b((?:set-)?cookie\s*[:=]\s*)[^;\r\n]+/gi,
    replacement: "$1[REDACTED]",
  },
  // Inline OTP / verification codes
  {
    pattern:
      /\b((?:otp|verification[_-]?code|reset[_-]?code)\s*[:=]\s*["']?)\d{4,8}(["']?)/gi,
    replacement: "$1[REDACTED_OTP]$2",
  },
  // Private Supabase signed Storage URLs for receipts, delivery files, identity documents, and dispute evidence
  {
    pattern:
      /\/storage\/v1\/object\/sign\/(?:payment-receipts|request-deliveries|provider-identity-documents|provider-documents|dispute-evidence)\/[^\s"'&]+/gi,
    replacement: "/storage/v1/object/sign/[REDACTED_PRIVATE_OBJECT]",
  },
  // Private vault object paths and Laravel admin identity preview paths
  {
    pattern:
      /\b(?:provider-identity-documents|payment-receipts|request-deliveries|provider-documents|dispute-evidence)\/[^\s"'&?]+/gi,
    replacement: "[REDACTED_PRIVATE_STORAGE_PATH]",
  },
  {
    pattern:
      /\/api\/v1\/admin\/identity\/submissions\/[^/\s]+\/documents\/[^\s"'&?]+/gi,
    replacement: "/api/v1/admin/identity/submissions/[REDACTED]/documents/[REDACTED]",
  },
  // Embedded base64 image data URLs (never log identity images)
  {
    pattern: /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{16,}/gi,
    replacement: "[REDACTED_IMAGE_DATA_URL]",
  },
  // Email addresses
  {
    pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    replacement: "[REDACTED_EMAIL]",
  },
  // Long Supabase / OpenAI / OpenRouter API keys (`sb_...`, `sbp_...`, `sk_...`, `sk-...`, `sk-or-v1-...`)
  {
    pattern: /\b(sb[a-z]?|sk|pk)[_-][A-Za-z0-9_-]{16,}\b/g,
    replacement: "[REDACTED_KEY]",
  },
  // Query parameter values containing token/code/key/signature
  {
    pattern:
      /([?&](?:token|code|otp|access_token|refresh_token|apikey|key|secret|signature|expires)=)[^&#\s]+/gi,
    replacement: "$1[REDACTED]",
  },
];

const recentSignatures = new Map<string, number>();
let externalReporterSink: ErrorReporterSink | null = null;

/**
 * Registers an optional external telemetry sink (e.g. Sentry or a future
 * first-party ingestion endpoint) once privacy & environment checks are approved.
 * By default, no errors are ever transmitted to third-party services.
 */
export function registerErrorReporter(sink: ErrorReporterSink | null): void {
  externalReporterSink = sink;
}

export function scrubSensitiveText(input: string, maxLength = MAX_MESSAGE_LENGTH): string {
  let clean = input;
  for (const { pattern, replacement } of SENSITIVE_VALUE_PATTERNS) {
    clean = clean.replace(pattern, replacement);
  }
  if (clean.length > maxLength) {
    return `${clean.slice(0, maxLength)}…`;
  }
  return clean;
}

export function sanitizeSensitiveExtra(
  extra?: Record<string, unknown>,
  depth = 0,
): Record<string, unknown> | undefined {
  if (!extra || depth > 2) return undefined;
  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(extra)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      sanitized[key] = "[REDACTED]";
      continue;
    }

    if (typeof value === "string") {
      sanitized[key] = scrubSensitiveText(value, 200);
    } else if (
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      sanitized[key] = value;
    } else if (Array.isArray(value)) {
      sanitized[key] = `[Array(${value.length})]`;
    } else if (value && typeof value === "object") {
      sanitized[key] = sanitizeSensitiveExtra(
        value as Record<string, unknown>,
        depth + 1,
      );
    }
  }

  return Object.keys(sanitized).length > 0 ? sanitized : undefined;
}

function resolveSafeRoute(explicitRoute?: string): string {
  const candidate =
    explicitRoute ??
    (typeof window !== "undefined" ? window.location.pathname : "/");
  // Strip query parameters and hash fragments so tokens/emails/codes in URLs are never logged
  const withoutQuery = candidate.split("?")[0]?.split("#")[0] || "/";
  return scrubSensitiveText(withoutQuery, 180);
}

function generateTraceId(): string {
  const randomPart = Math.random().toString(36).slice(2, 8).toUpperCase();
  const timePart = Date.now().toString(36).slice(-4).toUpperCase();
  return `DLK-${timePart}${randomPart}`;
}

function shouldSuppressDuplicate(signature: string): boolean {
  const now = Date.now();

  if (recentSignatures.size > MAX_RECENT_SIGNATURES) {
    for (const [sig, ts] of recentSignatures) {
      if (now - ts > DEDUP_WINDOW_MS) {
        recentSignatures.delete(sig);
      }
    }
  }

  const previous = recentSignatures.get(signature);
  if (previous !== undefined && now - previous < DEDUP_WINDOW_MS) {
    return true;
  }

  recentSignatures.set(signature, now);
  return false;
}

/**
 * Privacy-safe centralized frontend error logger.
 *
 * - Keeps technical diagnostics visible to developers in structured console logs.
 * - Scrubs credentials, OTPs, JWTs, emails, keys, payment receipts, and query strings.
 * - Deduplicates rapid repeated failures so error storms cannot flood consoles.
 * - Returns a safe trace ID (`DLK-XXXX`) and sanitized record for callers.
 */
export function logFrontendError(
  error: unknown,
  context: ErrorLogContext,
): SanitizedErrorRecord {
  const classified = classifyClientError(error, {
    statusCode: context.statusCode,
  });

  const name =
    error instanceof Error && error.name
      ? error.name
      : typeof error === "object" &&
          error !== null &&
          "name" in error &&
          typeof (error as { name?: unknown }).name === "string"
        ? ((error as { name: string }).name || "Error")
        : "Error";

  const rawMessage =
    error instanceof Error
      ? error.message || error.name
      : typeof error === "string"
        ? error
        : "Unknown frontend error";

  const rawStack =
    error instanceof Error && typeof error.stack === "string"
      ? error.stack
      : undefined;

  const route = resolveSafeRoute(context.route);
  const record: SanitizedErrorRecord = {
    errorId: generateTraceId(),
    kind: classified.kind,
    boundaryLevel: context.boundaryLevel,
    name: scrubSensitiveText(name, 80),
    message: scrubSensitiveText(rawMessage, MAX_MESSAGE_LENGTH),
    digest: classified.digest,
    statusCode: classified.statusCode,
    route,
    component: context.component,
    action: context.action,
    timestamp: new Date().toISOString(),
    environment: process.env.NODE_ENV || "development",
    appVersion: APP_VERSION,
    ...(process.env.NODE_ENV !== "production" && rawStack
      ? { stack: scrubSensitiveText(rawStack, MAX_STACK_LENGTH) }
      : {}),
    extra: sanitizeSensitiveExtra(context.extra),
  };

  const signature = `${record.boundaryLevel}|${record.component ?? ""}|${record.route}|${record.kind}|${record.message.slice(0, 120)}`;
  if (!shouldSuppressDuplicate(signature)) {
    // Preserve clear developer visibility without ever rendering internals to end users
    console.error("[DalilakError]", record);

    if (externalReporterSink) {
      try {
        externalReporterSink(record, error);
      } catch {
        // Never allow telemetry failure to trigger a secondary UI crash
      }
    }
  }

  return record;
}
