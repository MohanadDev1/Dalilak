import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { isLaravelR07AdapterEnabled, isSupabaseConfigured } from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Database } from "@/types";
import type {
  TrustCapability,
  TrustCapabilityEvaluation,
  TrustRestrictionType,
  TrustRoleContext,
} from "@/types/trust";

function isMissingRpcError(
  error: { code?: string; message?: string } | null | undefined,
): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    Boolean(error.message?.includes("Could not find the function"))
  );
}

/**
 * Centralized server-side authorization evaluator for WP06 trust restrictions.
 *
 * Enforces restrictions across Server Actions & APIs (mirroring DB triggers)
 * without relying solely on disabled UI controls, while preserving access to
 * ongoing transaction obligations, disputes, and appeals.
 */
export async function evaluateUserTrustCapabilityServer(
  userId: string,
  capability: TrustCapability,
  supabaseClient?: SupabaseClient<Database>,
): Promise<TrustCapabilityEvaluation> {
  if (!userId) {
    return { allowed: true };
  }

  if (isLaravelR07AdapterEnabled()) {
    try {
      const token = await getLaravelSessionToken();
      if (!token) {
        return {
          allowed: false,
          reasonCode: "TRUST_CHECK_UNAVAILABLE",
        };
      }

      const res = await laravelFetch<{
        evaluation?: {
          allowed?: boolean;
          reasonCode?: string;
          restrictionId?: string;
          restrictionType?: string;
          roleScope?: string;
          reasonVisible?: string;
          expiresAt?: string | null;
        };
      }>(`/api/v1/trust/capability?capability=${encodeURIComponent(capability)}`, {
        method: "GET",
        bearerToken: token,
      });

      if (!res.ok || !res.data?.evaluation) {
        return {
          allowed: false,
          reasonCode: "TRUST_CHECK_UNAVAILABLE",
        };
      }

      const ev = res.data.evaluation;
      if (ev.allowed === false) {
        return {
          allowed: false,
          reasonCode:
            typeof ev.reasonCode === "string"
              ? ev.reasonCode
              : "TRUST_RESTRICTION_ACTIVE",
          restrictionId:
            typeof ev.restrictionId === "string" ? ev.restrictionId : undefined,
          restrictionType:
            typeof ev.restrictionType === "string"
              ? (ev.restrictionType as TrustRestrictionType)
              : undefined,
          roleScope:
            typeof ev.roleScope === "string"
              ? (ev.roleScope as TrustRoleContext)
              : undefined,
          reasonVisible:
            typeof ev.reasonVisible === "string" ? ev.reasonVisible : undefined,
          expiresAt: typeof ev.expiresAt === "string" ? ev.expiresAt : null,
        };
      }

      return { allowed: true };
    } catch {
      return {
        allowed: false,
        reasonCode: "TRUST_CHECK_UNAVAILABLE",
      };
    }
  }

  if (!isSupabaseConfigured()) {
    return { allowed: true };
  }

  try {
    const supabase = supabaseClient ?? (await createSupabaseServerClient());
    const { data, error } = await supabase.rpc(
      "evaluate_user_trust_capability",
      {
        p_user_id: userId,
        p_capability: capability,
      },
    );

    if (error) {
      if (isMissingRpcError(error)) {
        return { allowed: true };
      }
      // Fail closed on unexpected runtime DB/network errors so restrictions cannot be bypassed
      return {
        allowed: false,
        reasonCode: "TRUST_CHECK_UNAVAILABLE",
      };
    }

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return { allowed: true };
    }

    const payload = data as Record<string, unknown>;
    if (payload.allowed === false) {
      return {
        allowed: false,
        reasonCode:
          typeof payload.reason_code === "string"
            ? payload.reason_code
            : "TRUST_RESTRICTION_ACTIVE",
        restrictionId:
          typeof payload.restriction_id === "string"
            ? payload.restriction_id
            : undefined,
        restrictionType:
          typeof payload.restriction_type === "string"
            ? (payload.restriction_type as TrustRestrictionType)
            : undefined,
        roleScope:
          typeof payload.role_scope === "string"
            ? (payload.role_scope as TrustRoleContext)
            : undefined,
        reasonVisible:
          typeof payload.reason_visible === "string"
            ? payload.reason_visible
            : undefined,
        expiresAt:
          typeof payload.expires_at === "string" ? payload.expires_at : null,
      };
    }

    return { allowed: true };
  } catch {
    return {
      allowed: false,
      reasonCode: "TRUST_CHECK_UNAVAILABLE",
    };
  }
}
