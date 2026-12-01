import "server-only";

import {
  checkRateLimit,
  extractClientIp,
  type RateLimitResult,
} from "@/lib/security/rate-limit";
import { AI_RATE_LIMIT_POLICIES } from "./config";
import type { AiFeatureName } from "./types";

export interface CheckAiRateLimitInput {
  feature: AiFeatureName;
  userId?: string | null;
  headers: Pick<Headers, "get">;
}

/**
 * Enforces per-feature AI rate limits using Dalilak's distributed-ready
 * rate limiter (Upstash Redis when configured, bounded memory fallback otherwise).
 *
 * Authenticated requests are keyed by `userId` AND guarded by a secondary IP bucket
 * to prevent both single-account abuse and multi-account IP flooding.
 */
export async function checkAiFeatureRateLimit({
  feature,
  userId,
  headers,
}: CheckAiRateLimitInput): Promise<RateLimitResult> {
  const policy = AI_RATE_LIMIT_POLICIES[feature];
  const clientIp = extractClientIp(headers);

  if (userId) {
    const userBucket = await checkRateLimit({
      key: `ai:${feature}:user:${userId}`,
      limit: policy.limit,
      windowSeconds: policy.windowSeconds,
    });

    if (!userBucket.allowed) {
      return userBucket;
    }

    // Secondary IP ceiling (2x user limit) to stop multi-account abuse from one IP
    const ipBucket = await checkRateLimit({
      key: `ai:${feature}:ip:${clientIp}`,
      limit: Math.max(policy.limit * 2, 20),
      windowSeconds: policy.windowSeconds,
    });

    return ipBucket.allowed ? userBucket : ipBucket;
  }

  // Guest request: strictly enforce guest ceiling (0 means guest is disallowed)
  if (policy.guestLimit <= 0) {
    return {
      allowed: false,
      limit: 0,
      remaining: 0,
      resetSeconds: policy.windowSeconds,
      source: "memory",
    };
  }

  return checkRateLimit({
    key: `ai:${feature}:guest:${clientIp}`,
    limit: policy.guestLimit,
    windowSeconds: policy.windowSeconds,
  });
}

export function buildAiRateLimitHeaders(
  rateLimit: RateLimitResult,
): Record<string, string> {
  return {
    "X-RateLimit-Limit": String(rateLimit.limit),
    "X-RateLimit-Remaining": String(rateLimit.remaining),
    "X-RateLimit-Reset": String(rateLimit.resetSeconds),
    ...(!rateLimit.allowed
      ? { "Retry-After": String(rateLimit.resetSeconds) }
      : {}),
  };
}
