import type { NextRequest, NextResponse } from "next/server";
import createMiddleware from "next-intl/middleware";

import { routing } from "@/lib/i18n/routing";
import { updateSessionAndEnforceAuth } from "@/lib/supabase/middleware";
import { handleAdminProxy } from "@/proxy";

const handleI18nRouting = createMiddleware(routing);

function generateCspNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function parseOrigin(rawUrl: string | undefined): {
  httpOrigin: string;
  wsOrigin: string;
} | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const wsProtocol = parsed.protocol === "https:" ? "wss:" : "ws:";
    return {
      httpOrigin: parsed.origin,
      wsOrigin: `${wsProtocol}//${parsed.host}`,
    };
  } catch {
    return null;
  }
}

function buildContentSecurityPolicy(nonce: string): string {
  const isDev = process.env.NODE_ENV !== "production";
  const supabaseOrigins = parseOrigin(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const sentryOrigins = parseOrigin(process.env.NEXT_PUBLIC_SENTRY_DSN);
  const isTruthyFlag = (raw: string | undefined): boolean => {
    const normalized = (raw ?? "").trim().toLowerCase();
    return normalized === "true" || normalized === "1";
  };
  const laravelMediaEnabled =
    isTruthyFlag(process.env.DALILAK_AUTH_ADAPTER_ENABLED) ||
    isTruthyFlag(process.env.DALILAK_CATALOG_ADAPTER_ENABLED) ||
    isTruthyFlag(process.env.DALILAK_PROVIDER_ADAPTER_ENABLED) ||
    isTruthyFlag(process.env.DALILAK_REQUESTS_ADAPTER_ENABLED) ||
    isTruthyFlag(process.env.DALILAK_R06_ADAPTER_ENABLED) ||
    isTruthyFlag(process.env.DALILAK_R07_ADAPTER_ENABLED) ||
    isTruthyFlag(process.env.DALILAK_R08_ADAPTER_ENABLED);
  const laravelOrigins = laravelMediaEnabled
    ? parseOrigin(process.env.DALILAK_API_BASE_URL)
    : null;

  const readRuntimeEnv = (name: string): string => {
    const val = (process.env as Record<string, string | undefined>)[name];
    return typeof val === "string" ? val.trim() : "";
  };

  // Allow configured Laravel Reverb WebSocket origin in `connect-src` strictly when R06 Reverb is active
  const runtimeDriver = readRuntimeEnv("NEXT_PUBLIC_REALTIME_DRIVER").toLowerCase();
  const reverbKey = readRuntimeEnv("NEXT_PUBLIC_REVERB_APP_KEY");
  let reverbOrigins: { httpOrigin: string; wsOrigin: string } | null = null;
  if (
    isTruthyFlag(process.env.DALILAK_R06_ADAPTER_ENABLED) &&
    runtimeDriver === "reverb" &&
    reverbKey.length > 0
  ) {
    const reverbScheme =
      readRuntimeEnv("NEXT_PUBLIC_REVERB_SCHEME").toLowerCase() === "https"
        ? "https"
        : "http";
    const reverbHost = readRuntimeEnv("NEXT_PUBLIC_REVERB_HOST") || "127.0.0.1";
    const reverbPort =
      readRuntimeEnv("NEXT_PUBLIC_REVERB_PORT") ||
      (reverbScheme === "https" ? "443" : "8080");
    reverbOrigins = parseOrigin(`${reverbScheme}://${reverbHost}:${reverbPort}`);
  }

  const imgSources = ["'self'", "data:", "blob:", "https://images.unsplash.com"];
  if (supabaseOrigins) {
    imgSources.push(supabaseOrigins.httpOrigin);
  } else {
    imgSources.push("https://*.supabase.co");
  }
  if (laravelOrigins) {
    imgSources.push(laravelOrigins.httpOrigin);
  }

  const connectSources = ["'self'"];
  if (supabaseOrigins) {
    connectSources.push(supabaseOrigins.httpOrigin, supabaseOrigins.wsOrigin);
  } else {
    connectSources.push("https://*.supabase.co", "wss://*.supabase.co");
  }
  if (reverbOrigins) {
    connectSources.push(reverbOrigins.httpOrigin, reverbOrigins.wsOrigin);
  }
  if (sentryOrigins) {
    connectSources.push(sentryOrigins.httpOrigin);
  }
  if (isDev) {
    connectSources.push("ws:", "wss:");
  }

  const scriptSources = [
    "'self'",
    `'nonce-${nonce}'`,
    "'strict-dynamic'",
    ...(isDev ? ["'unsafe-eval'"] : []),
  ];

  const directives = [
    "default-src 'self'",
    `script-src ${scriptSources.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src ${imgSources.join(" ")}`,
    `connect-src ${connectSources.join(" ")}`,
    "font-src 'self'",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "frame-ancestors 'self'",
    "base-uri 'self'",
    "form-action 'self'",
  ];

  if (process.env.VERCEL === "1") {
    directives.push("upgrade-insecure-requests");
  }

  return directives.join("; ");
}

function applyCspHeaders(
  response: NextResponse,
  nonce: string,
  cspHeader: string,
): NextResponse {
  response.headers.set("Content-Security-Policy", cspHeader);

  if (!response.headers.has("location")) {
    const existingOverrides =
      response.headers.get("x-middleware-override-headers") ?? "";
    const overrideSet = new Set(
      existingOverrides
        .split(",")
        .map((h) => h.trim().toLowerCase())
        .filter(Boolean),
    );
    overrideSet.add("x-nonce");
    overrideSet.add("content-security-policy");

    response.headers.set(
      "x-middleware-override-headers",
      Array.from(overrideSet).join(","),
    );
    response.headers.set("x-middleware-request-x-nonce", nonce);
    response.headers.set(
      "x-middleware-request-content-security-policy",
      cspHeader,
    );
  }

  return response;
}

export async function middleware(request: NextRequest) {
  const nonce = generateCspNonce();
  const cspHeader = buildContentSecurityPolicy(nonce);

  request.headers.set("x-nonce", nonce);
  request.headers.set("content-security-policy", cspHeader);

  const i18nResponse = handleI18nRouting(request);
  if (i18nResponse.headers.has("location")) {
    return applyCspHeaders(i18nResponse, nonce, cspHeader);
  }

  const sessionResult = await updateSessionAndEnforceAuth(
    request,
    i18nResponse,
  );
  if (sessionResult.response.headers.has("location")) {
    return applyCspHeaders(sessionResult.response, nonce, cspHeader);
  }

  const finalResponse = await handleAdminProxy(
    request,
    sessionResult.response,
    sessionResult,
  );
  return applyCspHeaders(finalResponse, nonce, cspHeader);
}

export const config = {
  // Match all pathnames except for:
  // - /api routes
  // - /_next (Next.js internals)
  // - /_vercel (Vercel internals)
  // - Static files with extensions (e.g. favicon.ico, images)
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
