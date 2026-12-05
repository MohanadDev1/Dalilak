import "server-only";

import { env } from "@/lib/env";

export interface SameOriginCheckResult {
  allowed: boolean;
  reason?: "invalid_content_type" | "cross_origin_forbidden";
}

function normalizeOrigin(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    return new URL(value).origin.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Defense-in-depth CSRF & cross-origin quota-drain guard for JSON API POST/DELETE endpoints.
 *
 * 1. Requires `Content-Type: application/json` (blocking CORS-safelisted `text/plain`
 *    or `application/x-www-form-urlencoded` cross-origin simple requests).
 * 2. Rejects cross-site browser requests (`Sec-Fetch-Site: cross-site`) and rejects
 *    any explicit `Origin` header that does not match the request host or configured
 *    `NEXT_PUBLIC_SITE_URL`.
 */
export function verifySameOriginJsonApiRequest(
  request: Pick<Request, "headers" | "url">,
  options?: { requireJsonContentType?: boolean },
): SameOriginCheckResult {
  const requireJson = options?.requireJsonContentType !== false;

  if (requireJson) {
    const contentType = (request.headers.get("content-type") ?? "")
      .trim()
      .toLowerCase();
    if (!contentType.startsWith("application/json")) {
      return { allowed: false, reason: "invalid_content_type" };
    }
  }

  const secFetchSite = (request.headers.get("sec-fetch-site") ?? "")
    .trim()
    .toLowerCase();
  if (secFetchSite === "cross-site") {
    return { allowed: false, reason: "cross_origin_forbidden" };
  }

  const originHeader = request.headers.get("origin");
  if (originHeader) {
    const incomingOrigin = normalizeOrigin(originHeader);
    if (!incomingOrigin) {
      return { allowed: false, reason: "cross_origin_forbidden" };
    }

    const allowedOrigins = new Set<string>();
    const requestOrigin = normalizeOrigin(request.url);
    if (requestOrigin) allowedOrigins.add(requestOrigin);

    const configuredOrigin = normalizeOrigin(env.NEXT_PUBLIC_SITE_URL);
    if (configuredOrigin) allowedOrigins.add(configuredOrigin);

    const hostHeader =
      request.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
      request.headers.get("host")?.trim();
    const protoHeader =
      request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || "https";
    if (hostHeader) {
      const hostOrigin = normalizeOrigin(`${protoHeader}://${hostHeader}`);
      if (hostOrigin) allowedOrigins.add(hostOrigin);
      const httpHostOrigin = normalizeOrigin(`http://${hostHeader}`);
      if (httpHostOrigin) allowedOrigins.add(httpHostOrigin);
    }

    if (!allowedOrigins.has(incomingOrigin)) {
      return { allowed: false, reason: "cross_origin_forbidden" };
    }
  }

  return { allowed: true };
}
