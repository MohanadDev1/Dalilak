import type { Locale } from "@/types";
import type { AppErrorKind, ClassifiedClientError } from "./types";

/**
 * Custom error wrapper carrying explicit HTTP status / domain kind metadata
 * for client fetch/async boundaries.
 */
export class AppClientError extends Error {
  readonly kind: AppErrorKind;
  readonly statusCode?: number;
  readonly code?: string;

  constructor(
    message: string,
    options: {
      kind: AppErrorKind;
      statusCode?: number;
      code?: string;
      cause?: unknown;
    },
  ) {
    super(message);
    this.name = "AppClientError";
    this.kind = options.kind;
    this.statusCode = options.statusCode;
    this.code = options.code;
    if (options.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

const NETWORK_ERROR_PATTERNS = [
  /failed to fetch/i,
  /networkerror/i,
  /network request failed/i,
  /load failed/i,
  /err_network/i,
  /err_internet_disconnected/i,
  /err_connection_/i,
  /econnrefused/i,
  /econnreset/i,
  /fetch failed/i,
];

const TIMEOUT_ERROR_PATTERNS = [
  /timeout/i,
  /timed out/i,
  /etimedout/i,
  /request_timeout/i,
  /gateway timeout/i,
];

const CHUNK_LOAD_PATTERNS = [
  /chunkloaderror/i,
  /loading chunk \d+ failed/i,
  /loading css chunk/i,
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /dynamically imported module/i,
];

const SESSION_ERROR_PATTERNS = [
  /unauthorized/i,
  /session[_\s-]?expired/i,
  /jwt expired/i,
  /invalid refresh token/i,
  /auth session missing/i,
  /not authenticated/i,
];

const FORBIDDEN_ERROR_PATTERNS = [
  /forbidden/i,
  /permission denied/i,
  /row-level security/i,
  /not authorized/i,
  /insufficient[_\s-]?privilege/i,
];

const NOT_FOUND_ERROR_PATTERNS = [
  /not[_\s-]?found/i,
  /pgrst116/i,
  /no rows returned/i,
];

const VALIDATION_ERROR_PATTERNS = [
  /validation[_\s-]?error/i,
  /invalid[_\s-]?input/i,
  /invalid[_\s-]?query/i,
  /bad request/i,
];

/**
 * Patterns identifying raw technical/engine messages that MUST NEVER be
 * surfaced directly to end users.
 */
const TECHNICAL_LEAK_PATTERNS = [
  /\b(typeerror|referenceerror|syntaxerror|rangeerror|urierror|evalerror)\b/i,
  /\b(application error|client-side exception|hydration|unhandled exception|chunkloaderror)\b/i,
  /\b(react error|minified react error|cannot read propert|is not a function|is not iterable|undefined is not|null is not)\b/i,
  /\b(failed to fetch|load failed|networkerror|unexpected token|json\.parse)\b/i,
  /\b(pgrst\d+|postgres|supabase|sqlstate|column .+ does not exist|violates .+ constraint)\b/i,
  /\b(server components render|digest|next_redirect|next_not_found|webpack|__next)\b/i,
  /\n\s*at\s+/i,
];

function extractRawMessage(error: unknown): string {
  if (typeof error === "string") return error;
  if (error instanceof Error) return error.message || error.name || "";
  if (error && typeof error === "object") {
    const record = error as Record<string, unknown>;
    if (typeof record.message === "string") return record.message;
    if (typeof record.error === "string") return record.error;
  }
  return "";
}

function extractErrorMeta(error: unknown): {
  name: string;
  code?: string;
  statusCode?: number;
  digest?: string;
} {
  if (!error || typeof error !== "object") {
    return { name: "Error" };
  }
  const record = error as Record<string, unknown>;
  const name =
    typeof record.name === "string" && record.name.trim()
      ? record.name
      : error instanceof Error
        ? error.name
        : "Error";
  const code = typeof record.code === "string" ? record.code : undefined;
  const statusCandidate = record.statusCode ?? record.status;
  const statusCode =
    typeof statusCandidate === "number" && Number.isFinite(statusCandidate)
      ? statusCandidate
      : undefined;
  const digest = typeof record.digest === "string" ? record.digest : undefined;

  return { name, code, statusCode, digest };
}

function isBrowserOffline(): boolean {
  return (
    typeof navigator !== "undefined" &&
    typeof navigator.onLine === "boolean" &&
    navigator.onLine === false
  );
}

/**
 * Classifies any thrown client error, fetch failure, HTTP status, or React
 * rendering exception into a deterministic `AppErrorKind`.
 */
export function classifyClientError(
  error: unknown,
  context?: { statusCode?: number; code?: string },
): ClassifiedClientError {
  if (error instanceof AppClientError) {
    return buildClassifiedResult(error.kind, {
      statusCode: context?.statusCode ?? error.statusCode,
      code: context?.code ?? error.code,
    });
  }

  const meta = extractErrorMeta(error);
  const statusCode = context?.statusCode ?? meta.statusCode;
  const code = context?.code ?? meta.code;
  const rawMessage = extractRawMessage(error);
  const combined = `${meta.name} ${code ?? ""} ${rawMessage}`.trim();

  // 1. Dynamic import / stale deployment chunk failures
  if (
    meta.name === "ChunkLoadError" ||
    CHUNK_LOAD_PATTERNS.some((pattern) => pattern.test(combined))
  ) {
    return buildClassifiedResult("chunk_load", {
      statusCode,
      code,
      digest: meta.digest,
    });
  }

  // 2. Request timeout (explicit AbortError timeout or 408/504)
  if (
    statusCode === 408 ||
    statusCode === 504 ||
    code === "TIMEOUT" ||
    TIMEOUT_ERROR_PATTERNS.some((pattern) => pattern.test(combined))
  ) {
    return buildClassifiedResult("timeout", {
      statusCode,
      code,
      digest: meta.digest,
    });
  }

  // 3. True network / connectivity failures
  if (
    isBrowserOffline() ||
    NETWORK_ERROR_PATTERNS.some((pattern) => pattern.test(combined))
  ) {
    return buildClassifiedResult("network", {
      statusCode,
      code,
      digest: meta.digest,
    });
  }

  // 4. HTTP status & domain code classification
  if (
    statusCode === 401 ||
    SESSION_ERROR_PATTERNS.some((pattern) => pattern.test(combined))
  ) {
    return buildClassifiedResult("session_expired", {
      statusCode: statusCode ?? 401,
      code,
      digest: meta.digest,
    });
  }

  if (
    statusCode === 403 ||
    FORBIDDEN_ERROR_PATTERNS.some((pattern) => pattern.test(combined))
  ) {
    return buildClassifiedResult("forbidden", {
      statusCode: statusCode ?? 403,
      code,
      digest: meta.digest,
    });
  }

  if (
    statusCode === 404 ||
    NOT_FOUND_ERROR_PATTERNS.some((pattern) => pattern.test(combined))
  ) {
    return buildClassifiedResult("not_found", {
      statusCode: statusCode ?? 404,
      code,
      digest: meta.digest,
    });
  }

  if (
    statusCode === 400 ||
    statusCode === 422 ||
    VALIDATION_ERROR_PATTERNS.some((pattern) => pattern.test(combined))
  ) {
    return buildClassifiedResult("validation", {
      statusCode: statusCode ?? 400,
      code,
      digest: meta.digest,
    });
  }

  if (
    (statusCode !== undefined && statusCode >= 500) ||
    Boolean(meta.digest)
  ) {
    return buildClassifiedResult("server", {
      statusCode,
      code,
      digest: meta.digest,
    });
  }

  return buildClassifiedResult("unexpected", {
    statusCode,
    code,
    digest: meta.digest,
  });
}

function buildClassifiedResult(
  kind: AppErrorKind,
  meta: { statusCode?: number; code?: string; digest?: string },
): ClassifiedClientError {
  return {
    kind,
    statusCode: meta.statusCode,
    code: meta.code,
    digest: meta.digest,
    isRetryable:
      kind === "network" ||
      kind === "timeout" ||
      kind === "chunk_load" ||
      kind === "server" ||
      kind === "unexpected",
    requiresReload: kind === "chunk_load",
    requiresReauth: kind === "session_expired",
  };
}

/**
 * Returns `true` only when a message is safe to show directly to end users
 * (i.e. non-empty, bounded length, and free of raw JS/React/SQL/stack internals).
 */
export function isSafeUserMessage(message: unknown): message is string {
  if (typeof message !== "string") return false;
  const trimmed = message.trim();
  if (!trimmed || trimmed.length > 320) return false;
  return !TECHNICAL_LEAK_PATTERNS.some((pattern) => pattern.test(trimmed));
}

const DEFAULT_USER_MESSAGES: Record<Locale, Record<AppErrorKind, string>> = {
  ar: {
    network:
      "تعذر الاتصال بالخدمة حالياً، تحقق من اتصالك بالإنترنت وحاول مرة أخرى.",
    timeout: "استغرق الاتصال وقتاً أطول من المعتاد. يرجى المحاولة مرة أخرى.",
    session_expired:
      "انتهت صلاحية جلستك الحالية. يرجى تسجيل الدخول مرة أخرى للمتابعة.",
    forbidden: "ليس لديك الصلاحية لتنفيذ هذا الإجراء أو الوصول إلى هذا المحتوى.",
    not_found: "تعذر العثور على البيانات المطلوبة. ربما تم حذفها أو نقلها.",
    validation: "يرجى مراجعة البيانات المدخلة والتأكد من اكتمالها بشكل صحيح.",
    chunk_load:
      "تعذر تحميل جزء من الصفحة بسبب تحديث حديث أو انقطاع مؤقت. يمكنك إعادة المحاولة أو تحديث الصفحة.",
    server: "واجهت الخدمة مشكلة مؤقتة. يرجى المحاولة مرة أخرى بعد لحظات.",
    unexpected: "حدثت مشكلة غير متوقعة. يمكنك المحاولة مرة أخرى.",
  },
  en: {
    network:
      "Unable to connect to the service right now. Check your internet connection and try again.",
    timeout: "The request took longer than expected. Please try again.",
    session_expired:
      "Your session has expired. Please sign in again to continue.",
    forbidden:
      "You do not have permission to perform this action or view this content.",
    not_found:
      "The requested information could not be found. It may have been removed or moved.",
    validation:
      "Please review the entered details and make sure all required fields are valid.",
    chunk_load:
      "Part of the page could not be loaded due to a recent update or temporary connection drop. Try again or refresh the page.",
    server:
      "The service encountered a temporary issue. Please try again shortly.",
    unexpected: "An unexpected problem occurred. Please try again.",
  },
};

/**
 * Resolves a localized, user-safe error message for any thrown error, failed
 * API response, or Server Action failure without ever leaking technical strings.
 */
export function resolveUserFacingErrorMessage(
  error: unknown,
  locale: Locale = "ar",
  options?: {
    fallback?: string;
    statusCode?: number;
    code?: string;
    /** Explicit domain message returned by a Dalilak Server Action (`result.error.message`). */
    domainMessage?: string | null;
  },
): string {
  const safeLocale: Locale = locale === "en" ? "en" : "ar";

  if (options?.domainMessage && isSafeUserMessage(options.domainMessage)) {
    return options.domainMessage.trim();
  }

  const classified = classifyClientError(error, {
    statusCode: options?.statusCode,
    code: options?.code,
  });

  if (classified.kind === "unexpected" && options?.fallback) {
    return options.fallback;
  }

  return DEFAULT_USER_MESSAGES[safeLocale][classified.kind];
}

/**
 * Maps an `AppErrorKind` to its canonical key in the `Errors` next-intl namespace.
 */
export function getErrorTranslationKey(kind: AppErrorKind): string {
  switch (kind) {
    case "network":
      return "networkError";
    case "timeout":
      return "timeoutError";
    case "session_expired":
      return "sessionExpiredError";
    case "forbidden":
      return "forbiddenError";
    case "not_found":
      return "notFoundError";
    case "validation":
      return "validationError";
    case "chunk_load":
      return "chunkLoadDescription";
    case "server":
      return "serverError";
    case "unexpected":
    default:
      return "unexpectedError";
  }
}
