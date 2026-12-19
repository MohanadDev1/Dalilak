import "server-only";

import type { User } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import type { Locale, PlatformRole, ProfileRow, ProviderProfileRow } from "@/types";
import { laravelFetch } from "./client";

export const DALILAK_SESSION_COOKIE = "dalilak_session";
export const DALILAK_RECOVERY_COOKIE = "dalilak_recovery_session";

const DEFAULT_SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60; // 7 days
const DEFAULT_RECOVERY_MAX_AGE_SECONDS = 15 * 60; // 15 minutes

export interface LaravelSessionAdminRoleRow {
  id: string;
  role: string;
  permissions?: string[];
  is_active: boolean;
}

export interface LaravelSessionPayload {
  userId: string;
  email: string;
  emailConfirmedAt: string | null;
  createdAt: string | null;
  profile: ProfileRow | null;
  providerProfile: ProviderProfileRow | null;
  hasProviderProfile: boolean;
  canActivateProviderProfile: boolean;
  isAccountActive: boolean;
  isAdmin: boolean;
  effectiveRole: PlatformRole;
  adminRoles: LaravelSessionAdminRoleRow[];
  adminRoleSummary: {
    role: string | null;
    permissions: string[];
    isActive: boolean;
    isSuperAdmin?: boolean;
    isLegacyProfileAdmin?: boolean;
  } | null;
  token?: {
    id: number;
    name: string;
    abilities: string[];
    expiresAt: string | null;
  };
}

function computeCookieMaxAge(
  expiresAtIso: string | null | undefined,
  fallbackSeconds: number,
): number {
  if (!expiresAtIso) {
    return fallbackSeconds;
  }
  const expiresMs = Date.parse(expiresAtIso);
  if (!Number.isFinite(expiresMs)) {
    return fallbackSeconds;
  }
  const diffSeconds = Math.floor((expiresMs - Date.now()) / 1000);
  return diffSeconds > 0 ? diffSeconds : fallbackSeconds;
}

export function buildAuthCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

export async function getLaravelSessionToken(): Promise<string | null> {
  const cookieStore = await cookies();
  const value = cookieStore.get(DALILAK_SESSION_COOKIE)?.value?.trim();
  return value || null;
}

export async function setLaravelSessionCookie(
  token: string,
  expiresAtIso?: string | null,
): Promise<void> {
  const cookieStore = await cookies();
  const maxAge = computeCookieMaxAge(
    expiresAtIso,
    DEFAULT_SESSION_MAX_AGE_SECONDS,
  );
  cookieStore.set(DALILAK_SESSION_COOKIE, token, buildAuthCookieOptions(maxAge));
}

export async function clearLaravelSessionCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(DALILAK_SESSION_COOKIE, "", buildAuthCookieOptions(0));
}

export async function getLaravelRecoveryToken(): Promise<string | null> {
  const cookieStore = await cookies();
  const value = cookieStore.get(DALILAK_RECOVERY_COOKIE)?.value?.trim();
  return value || null;
}

export async function setLaravelRecoveryCookie(
  recoveryToken: string,
  expiresAtIso?: string | null,
): Promise<void> {
  const cookieStore = await cookies();
  const maxAge = computeCookieMaxAge(
    expiresAtIso,
    DEFAULT_RECOVERY_MAX_AGE_SECONDS,
  );
  cookieStore.set(
    DALILAK_RECOVERY_COOKIE,
    recoveryToken,
    buildAuthCookieOptions(maxAge),
  );
}

export async function clearLaravelRecoveryCookie(): Promise<void> {
  const cookieStore = await cookies();
  cookieStore.set(DALILAK_RECOVERY_COOKIE, "", buildAuthCookieOptions(0));
}

export async function clearAllLaravelAuthCookies(): Promise<void> {
  await Promise.all([
    clearLaravelSessionCookie(),
    clearLaravelRecoveryCookie(),
  ]);
}

export async function fetchLaravelSession(
  token: string,
  locale: Locale = "ar",
) {
  return laravelFetch<LaravelSessionPayload>("/api/v1/auth/session", {
    method: "GET",
    bearerToken: token,
    locale,
  });
}

/**
 * Projects a verified Laravel session summary into the minimal `User` shape
 * consumed by existing Next.js server queries and action guards without
 * requiring any Supabase client call.
 */
export function toCompatAuthUser(session: LaravelSessionPayload): User {
  return {
    id: session.userId,
    email: session.email,
    email_confirmed_at: session.emailConfirmedAt ?? undefined,
    created_at: session.createdAt ?? new Date().toISOString(),
    app_metadata: {
      provider: "laravel-sanctum",
    },
    user_metadata: {
      full_name: session.profile?.full_name ?? undefined,
      preferred_locale: session.profile?.preferred_locale ?? "ar",
    },
    aud: "authenticated",
    role: "authenticated",
  } as User;
}
