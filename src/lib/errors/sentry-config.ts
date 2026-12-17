import {
  SENSITIVE_KEY_PATTERN,
  sanitizeSensitiveExtra,
  scrubSensitiveText,
} from "./error-logger";

const PLACEHOLDER_DSNS = new Set([
  "your-sentry-dsn-here",
  "https://examplepublickey@o0.ingest.sentry.io/0",
  "changeme",
]);

const SENSITIVE_HEADER_PATTERN =
  /^(authorization|cookie|set-cookie|x-forwarded-for|x-real-ip|cf-connecting-ip|apikey|x-api-key|x-supabase-auth|x-internal-token)$/i;

const IGNORED_NOISE_PATTERNS: readonly RegExp[] = [
  /ResizeObserver loop/i,
  /^AbortError\b/i,
];

/**
 * Validates that a candidate string is a well-formed Sentry DSN
 * (`https://<publicKey>@<host>/<projectId>`) and not a template placeholder.
 */
export function isValidSentryDsn(raw: string | undefined | null): boolean {
  const value = (raw ?? "").trim();
  if (!value || PLACEHOLDER_DSNS.has(value.toLowerCase())) {
    return false;
  }

  try {
    const parsed = new URL(value);
    const hasProtocol =
      parsed.protocol === "https:" || parsed.protocol === "http:";
    const hasPublicKey = Boolean(parsed.username && parsed.username.length >= 6);
    const hasProjectId = /\/\d+\/?$/.test(parsed.pathname);
    return hasProtocol && hasPublicKey && hasProjectId;
  } catch {
    return false;
  }
}

export function resolvePublicSentryDsn(): string | null {
  const candidate = (process.env.NEXT_PUBLIC_SENTRY_DSN ?? "").trim();
  return isValidSentryDsn(candidate) ? candidate : null;
}

export function resolveServerSentryDsn(): string | null {
  const candidate = (
    process.env.SENTRY_DSN ||
    process.env.NEXT_PUBLIC_SENTRY_DSN ||
    ""
  ).trim();
  return isValidSentryDsn(candidate) ? candidate : null;
}

export function resolveSentryEnvironment(): string {
  return (
    process.env.NEXT_PUBLIC_VERCEL_ENV ||
    process.env.VERCEL_ENV ||
    process.env.NODE_ENV ||
    "development"
  );
}

export function resolveSentryRelease(): string {
  return (
    process.env.NEXT_PUBLIC_APP_VERSION ||
    process.env.VERCEL_GIT_COMMIT_SHA ||
    "0.1.0"
  );
}

function stripUrlQueryAndHash(rawUrl: string): string {
  const clean = rawUrl.split("?")[0]?.split("#")[0] ?? rawUrl;
  return scrubSensitiveText(clean, 240);
}

function isIgnoredNoiseEvent(event: Record<string, unknown>): boolean {
  const topMessage = typeof event.message === "string" ? event.message : "";
  if (IGNORED_NOISE_PATTERNS.some((re) => re.test(topMessage))) {
    return true;
  }

  const exceptionObj = event.exception as
    | { values?: Array<{ type?: unknown; value?: unknown }> }
    | undefined;
  const values = exceptionObj?.values;
  if (Array.isArray(values)) {
    for (const item of values) {
      const combined = `${typeof item.type === "string" ? item.type : ""} ${typeof item.value === "string" ? item.value : ""}`.trim();
      if (IGNORED_NOISE_PATTERNS.some((re) => re.test(combined))) {
        return true;
      }
    }
  }

  return false;
}

/**
 * Privacy-first `beforeSend` scrubber shared across Browser, Node.js, and Edge
 * Sentry runtimes.
 *
 * Guarantees:
 * - Never transmits passwords, OTP codes, JWTs, Bearer headers, cookies,
 *   emails, phone numbers, API keys, payment receipt details, or URL query strings.
 * - Drops benign browser noise (`ResizeObserver loop`, `AbortError`).
 */
export function scrubSentryEvent<T extends Record<string, unknown>>(
  event: T,
): T | null {
  if (!event || typeof event !== "object") {
    return null;
  }

  if (isIgnoredNoiseEvent(event)) {
    return null;
  }

  const clone: Record<string, unknown> = { ...event };

  // 1. Scrub top-level message
  if (typeof clone.message === "string") {
    clone.message = scrubSensitiveText(clone.message, 500);
  }

  // 2. Scrub exception messages while preserving stack frames for source maps
  const exceptionObj = clone.exception as
    | { values?: Array<Record<string, unknown>> }
    | undefined;
  if (exceptionObj && Array.isArray(exceptionObj.values)) {
    clone.exception = {
      ...exceptionObj,
      values: exceptionObj.values.map((val) => ({
        ...val,
        ...(typeof val.value === "string"
          ? { value: scrubSensitiveText(val.value, 500) }
          : {}),
      })),
    };
  }

  // 3. Remove PII from `user` (keep only non-PII anonymous segment if ever set)
  if (clone.user && typeof clone.user === "object") {
    const userObj = { ...(clone.user as Record<string, unknown>) };
    delete userObj.email;
    delete userObj.ip_address;
    delete userObj.username;
    delete userObj.name;
    delete userObj.geo;
    if (Object.keys(userObj).length > 0) {
      clone.user = userObj;
    } else {
      delete clone.user;
    }
  }

  // 4. Scrub request URLs, headers, cookies, and body payloads
  if (clone.request && typeof clone.request === "object") {
    const reqObj = { ...(clone.request as Record<string, unknown>) };
    if (typeof reqObj.url === "string") {
      reqObj.url = stripUrlQueryAndHash(reqObj.url);
    }
    delete reqObj.cookies;
    delete reqObj.query_string;
    delete reqObj.data;

    if (reqObj.headers && typeof reqObj.headers === "object") {
      const safeHeaders: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(
        reqObj.headers as Record<string, unknown>,
      )) {
        if (SENSITIVE_HEADER_PATTERN.test(k) || SENSITIVE_KEY_PATTERN.test(k)) {
          safeHeaders[k] = "[REDACTED]";
        } else if (typeof v === "string") {
          safeHeaders[k] = scrubSensitiveText(v, 200);
        }
      }
      reqObj.headers = safeHeaders;
    }

    clone.request = reqObj;
  }

  // 5. Scrub `extra` and `tags`
  if (clone.extra && typeof clone.extra === "object") {
    clone.extra = sanitizeSensitiveExtra(
      clone.extra as Record<string, unknown>,
    );
  }

  if (clone.tags && typeof clone.tags === "object") {
    const safeTags: Record<string, string | number | boolean> = {};
    for (const [k, v] of Object.entries(
      clone.tags as Record<string, unknown>,
    )) {
      if (SENSITIVE_KEY_PATTERN.test(k)) continue;
      if (typeof v === "string") {
        safeTags[k] = scrubSensitiveText(v, 180);
      } else if (typeof v === "number" || typeof v === "boolean") {
        safeTags[k] = v;
      }
    }
    clone.tags = safeTags;
  }

  // 6. Scrub breadcrumbs (URLs, queries, and messages)
  if (Array.isArray(clone.breadcrumbs)) {
    clone.breadcrumbs = clone.breadcrumbs.map((crumb) => {
      if (!crumb || typeof crumb !== "object") return crumb;
      const c = { ...(crumb as Record<string, unknown>) };
      if (typeof c.message === "string") {
        c.message = scrubSensitiveText(c.message, 300);
      }
      if (c.data && typeof c.data === "object") {
        const safeData: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(
          c.data as Record<string, unknown>,
        )) {
          if (SENSITIVE_KEY_PATTERN.test(k)) {
            safeData[k] = "[REDACTED]";
          } else if (
            (k === "url" || k === "from" || k === "to") &&
            typeof v === "string"
          ) {
            safeData[k] = stripUrlQueryAndHash(v);
          } else if (typeof v === "string") {
            safeData[k] = scrubSensitiveText(v, 200);
          } else if (typeof v === "number" || typeof v === "boolean") {
            safeData[k] = v;
          }
        }
        c.data = safeData;
      }
      return c;
    });
  }

  return clone as T;
}
