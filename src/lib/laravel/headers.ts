import "server-only";

import { verifySameOriginJsonApiRequest } from "@/lib/security/same-origin";
import type { LaravelLocale } from "./types";

const SAFE_REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,64}$/;
const DEFAULT_MAX_MUTATION_BYTES = 1_048_576;

/**
 * Validates an incoming correlation ID or generates a safe UUID-based one.
 * Rejects control characters, CRLF, whitespace, and oversized strings.
 */
export function resolveSafeRequestId(incoming?: string | null): string {
  if (incoming) {
    const trimmed = incoming.trim();
    if (SAFE_REQUEST_ID_PATTERN.test(trimmed)) {
      return trimmed;
    }
  }
  return `dlk-${crypto.randomUUID()}`;
}

/**
 * Normalizes an Accept-Language header or explicit locale into `ar` (default) or `en`.
 */
export function resolvePreferredLocale(
  rawLocale?: string | null,
): LaravelLocale {
  const normalized = (rawLocale ?? "").trim().toLowerCase();
  if (!normalized) return "ar";
  if (normalized === "en" || normalized.startsWith("en-") || normalized.startsWith("en,")) {
    return "en";
  }
  if (normalized === "ar" || normalized.startsWith("ar-") || normalized.startsWith("ar,")) {
    return "ar";
  }
  // Inspect ordered Accept-Language tokens
  const firstToken = normalized.split(",")[0]?.split(";")[0]?.trim() ?? "";
  return firstToken.startsWith("en") ? "en" : "ar";
}

/**
 * Builds mandatory private no-store + correlation + baseline security headers
 * for Next.js BFF API responses.
 */
export function buildPrivateNoStoreHeaders(
  requestId: string,
  extra?: Record<string, string>,
): Record<string, string> {
  return {
    "Cache-Control": "no-store, max-age=0",
    Pragma: "no-cache",
    "X-Request-Id": requestId,
    "X-Content-Type-Options": "nosniff",
    ...extra,
  };
}

export interface BffMutationGuardResult {
  allowed: boolean;
  status?: 403 | 413 | 415;
  code?: "CROSS_ORIGIN_FORBIDDEN" | "UNSUPPORTED_MEDIA_TYPE" | "PAYLOAD_TOO_LARGE";
}

/**
 * Composes Same-Origin / CSRF verification and request payload size caps
 * for mutating Next.js BFF route handlers.
 */
export function enforceBffMutationGuard(
  request: Pick<Request, "headers" | "url">,
  options?: {
    requireJsonContentType?: boolean;
    maxBytes?: number;
  },
): BffMutationGuardResult {
  const originCheck = verifySameOriginJsonApiRequest(request, {
    requireJsonContentType: options?.requireJsonContentType,
  });

  if (!originCheck.allowed) {
    if (originCheck.reason === "invalid_content_type") {
      return {
        allowed: false,
        status: 415,
        code: "UNSUPPORTED_MEDIA_TYPE",
      };
    }
    return {
      allowed: false,
      status: 403,
      code: "CROSS_ORIGIN_FORBIDDEN",
    };
  }

  const maxBytes = options?.maxBytes ?? DEFAULT_MAX_MUTATION_BYTES;
  const rawLength = request.headers.get("content-length");
  if (rawLength) {
    const parsed = Number(rawLength);
    if (Number.isFinite(parsed) && parsed > maxBytes) {
      return {
        allowed: false,
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
      };
    }
  }

  return { allowed: true };
}
