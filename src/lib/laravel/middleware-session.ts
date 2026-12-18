import type { User } from "@supabase/supabase-js";
import type { NextRequest, NextResponse } from "next/server";

import type { PlatformRole, UserAccountStatus } from "@/types";

export const DALILAK_SESSION_COOKIE = "dalilak_session";
export const DALILAK_RECOVERY_COOKIE = "dalilak_recovery_session";

export interface EdgeMiddlewareProfile {
  role: PlatformRole;
  is_active: boolean;
  account_status: UserAccountStatus;
}

export interface EdgeMiddlewareAdminRole {
  id: string;
  is_active: boolean;
}

export interface LaravelMiddlewareSessionOutcome {
  user: User | null;
  profile: EdgeMiddlewareProfile | null;
  adminRoles: EdgeMiddlewareAdminRole[] | null;
  deactivated: boolean;
  sessionChecked: boolean;
}

export function isLaravelAuthMiddlewareEnabled(): boolean {
  const raw = (process.env.DALILAK_AUTH_ADAPTER_ENABLED ?? "")
    .trim()
    .toLowerCase();
  return raw === "true" || raw === "1";
}

export function resolveLaravelMiddlewareBaseUrl(): string | null {
  const raw = (process.env.DALILAK_API_BASE_URL ?? "").trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return raw.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function clearSessionCookieOnResponse(
  request: NextRequest,
  response: NextResponse,
): void {
  request.cookies.delete(DALILAK_SESSION_COOKIE);
  response.cookies.set(DALILAK_SESSION_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
}

/**
 * Edge-safe session validator for Next.js Middleware when
 * `DALILAK_AUTH_ADAPTER_ENABLED=true`.
 *
 * Guarantees:
 * - Zero backend call for cookie-less guests on any route.
 * - Fails closed (`deactivated: true` + clears `dalilak_session` cookie)
 *   whenever Laravel reports `403 ACCOUNT_DEACTIVATED` or an inactive/missing profile.
 * - Never falls back to Supabase.
 */
export async function validateLaravelMiddlewareSession(
  request: NextRequest,
  response: NextResponse,
  locale: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LaravelMiddlewareSessionOutcome> {
  const token = request.cookies.get(DALILAK_SESSION_COOKIE)?.value?.trim();
  if (!token) {
    return {
      user: null,
      profile: null,
      adminRoles: null,
      deactivated: false,
      sessionChecked: true,
    };
  }

  const baseUrl = resolveLaravelMiddlewareBaseUrl();
  if (!baseUrl) {
    return {
      user: null,
      profile: null,
      adminRoles: null,
      deactivated: false,
      sessionChecked: true,
    };
  }

  try {
    const res = await fetchImpl(`${baseUrl}/api/v1/auth/session`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "Accept-Language": locale === "en" ? "en" : "ar",
        Authorization: `Bearer ${token}`,
      },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });

    const body = (await res.json().catch(() => null)) as {
      success?: boolean;
      error?: { code?: string };
      data?: {
        userId?: string;
        email?: string;
        emailConfirmedAt?: string | null;
        createdAt?: string | null;
        isAccountActive?: boolean;
        profile?: {
          role?: PlatformRole;
          is_active?: boolean;
          account_status?: string;
          full_name?: string;
          preferred_locale?: string;
        } | null;
        adminRoles?: Array<{ id?: string; is_active?: boolean }>;
      };
    } | null;

    if (res.status === 403 && body?.error?.code === "ACCOUNT_DEACTIVATED") {
      clearSessionCookieOnResponse(request, response);
      return {
        user: null,
        profile: null,
        adminRoles: null,
        deactivated: true,
        sessionChecked: true,
      };
    }

    if (!res.ok || body?.success !== true || !body.data?.userId) {
      if (res.status === 401 || res.status === 403) {
        clearSessionCookieOnResponse(request, response);
      }
      return {
        user: null,
        profile: null,
        adminRoles: null,
        deactivated: false,
        sessionChecked: true,
      };
    }

    const profileData = body.data.profile;
    const isActive = Boolean(
      body.data.isAccountActive === true &&
        profileData &&
        profileData.is_active === true &&
        profileData.account_status !== "suspended",
    );

    if (!isActive || !profileData) {
      clearSessionCookieOnResponse(request, response);
      return {
        user: null,
        profile: null,
        adminRoles: null,
        deactivated: true,
        sessionChecked: true,
      };
    }

    const user = {
      id: body.data.userId,
      email: body.data.email ?? "",
      email_confirmed_at: body.data.emailConfirmedAt ?? undefined,
      created_at: body.data.createdAt ?? new Date().toISOString(),
      app_metadata: { provider: "laravel-sanctum" },
      user_metadata: {
        full_name: profileData.full_name,
        preferred_locale: profileData.preferred_locale ?? "ar",
      },
      aud: "authenticated",
      role: "authenticated",
    } as User;

    const adminRoles: EdgeMiddlewareAdminRole[] = Array.isArray(
      body.data.adminRoles,
    )
      ? body.data.adminRoles
          .filter(
            (r): r is { id: string; is_active: boolean } =>
              typeof r?.id === "string",
          )
          .map((r) => ({ id: r.id, is_active: Boolean(r.is_active) }))
      : [];

    const rawStatus = profileData.account_status;
    const normalizedAccountStatus: UserAccountStatus =
      rawStatus === "suspended" ? "suspended" : "active";

    return {
      user,
      profile: {
        role: profileData.role ?? "user",
        is_active: profileData.is_active === true,
        account_status: normalizedAccountStatus,
      },
      adminRoles,
      deactivated: false,
      sessionChecked: true,
    };
  } catch {
    return {
      user: null,
      profile: null,
      adminRoles: null,
      deactivated: false,
      sessionChecked: true,
    };
  }
}
