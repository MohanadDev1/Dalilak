import "server-only";

import { getAuthenticatedAccountContext } from "@/features/authentication/queries";
import { AiServiceError } from "@/lib/ai";
import type { ProviderProfileRow } from "@/types";

export interface AuthenticatedAiActor {
  userId: string;
  isAdmin: boolean;
  providerProfile: ProviderProfileRow | null;
}

/**
 * Resolves the optional authenticated & active Dalilak user for public AI endpoints
 * (such as the Customer Assistant, which supports both guests and signed-in users).
 * Suspended users are treated fail-closed as unauthorized if authenticated.
 */
export async function resolveOptionalAiUser(): Promise<AuthenticatedAiActor | null> {
  const ctx = await getAuthenticatedAccountContext();
  if (!ctx) {
    return null;
  }

  if (!ctx.isAccountActive) {
    throw new AiServiceError({
      code: "AI_FORBIDDEN",
      message: "Suspended accounts cannot access AI assistants.",
      statusCode: 403,
    });
  }

  return {
    userId: ctx.userId,
    isAdmin: ctx.isAdmin,
    providerProfile: ctx.providerProfile,
  };
}

/**
 * Strictly requires an authenticated, active user (and optionally an activated
 * provider profile) for Provider Assistant endpoints.
 */
export async function requireAuthenticatedProviderAiActor(options?: {
  requireProviderProfile?: boolean;
}): Promise<AuthenticatedAiActor> {
  const ctx = await getAuthenticatedAccountContext();
  if (!ctx) {
    throw new AiServiceError({
      code: "AI_UNAUTHORIZED",
      message: "Authentication is required to use the AI Provider Assistant.",
      statusCode: 401,
    });
  }

  if (!ctx.isAccountActive) {
    throw new AiServiceError({
      code: "AI_FORBIDDEN",
      message: "Account is suspended and cannot access provider AI tools.",
      statusCode: 403,
    });
  }

  if (options?.requireProviderProfile && !ctx.providerProfile) {
    throw new AiServiceError({
      code: "AI_FORBIDDEN",
      message: "An active provider profile is required for this AI action.",
      statusCode: 403,
    });
  }

  return {
    userId: ctx.userId,
    isAdmin: ctx.isAdmin,
    providerProfile: ctx.providerProfile,
  };
}
