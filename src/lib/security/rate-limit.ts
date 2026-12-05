import "server-only";

import { getUpstashRedisConfig } from "@/lib/env";

export interface RateLimitInput {
  key: string;
  limit: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
  source: "upstash" | "memory";
}

interface MemoryRateLimitBucket {
  count: number;
  resetAt: number;
}

const MAX_MEMORY_KEYS = 5_000;
const UPSTASH_TIMEOUT_MS = 3_000;

/**
 * Atomic fixed-window counter Lua script executed in a single Upstash REST call
 * so `INCR` and `EXPIRE` can never drift or leave immortal keys on crash.
 */
const UPSTASH_RATE_LIMIT_LUA =
  "local c = redis.call('INCR', KEYS[1]); " +
  "if c == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end; " +
  "local t = redis.call('TTL', KEYS[1]); " +
  "if t < 0 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])); t = tonumber(ARGV[1]) end; " +
  "return {c, t}";

const memoryStore = new Map<string, MemoryRateLimitBucket>();
let warnedMemoryFallbackInProd = false;
let warnedUpstashError = false;

/**
 * Safely extracts the client's IP address prioritizing platform-controlled
 * non-spoofable headers (`x-vercel-forwarded-for`, `cf-connecting-ip`, `x-real-ip`).
 * When falling back to `x-forwarded-for`, selects the rightmost non-empty hop
 * appended by the trusted reverse proxy rather than the client-spoofable leftmost hop.
 */
export function extractClientIp(headerStore: Pick<Headers, "get">): string {
  const vercelIp = headerStore.get("x-vercel-forwarded-for")?.split(",").at(-1)?.trim();
  if (vercelIp) {
    return vercelIp.slice(0, 64);
  }

  const cfIp = headerStore.get("cf-connecting-ip")?.trim();
  if (cfIp) {
    return cfIp.slice(0, 64);
  }

  const realIp = headerStore.get("x-real-ip")?.trim();
  if (realIp) {
    return realIp.slice(0, 64);
  }

  const forwardedFor = headerStore.get("x-forwarded-for");
  if (forwardedFor) {
    const hops = forwardedFor
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const rightmostIp = hops.at(-1);
    if (rightmostIp) {
      return rightmostIp.slice(0, 64);
    }
  }

  return "unknown";
}

function checkMemoryRateLimit(
  normalizedKey: string,
  limit: number,
  windowSeconds: number,
): RateLimitResult {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;

  if (memoryStore.size >= MAX_MEMORY_KEYS) {
    for (const [entryKey, bucket] of memoryStore) {
      if (bucket.resetAt <= now) {
        memoryStore.delete(entryKey);
      }
    }
    if (memoryStore.size >= MAX_MEMORY_KEYS) {
      // Evict oldest 20% entries (FIFO/LRU order) rather than clearing all active buckets
      const evictTarget = Math.max(1, Math.floor(MAX_MEMORY_KEYS * 0.2));
      let evicted = 0;
      for (const entryKey of memoryStore.keys()) {
        memoryStore.delete(entryKey);
        evicted += 1;
        if (evicted >= evictTarget) break;
      }
    }
  }

  const existing = memoryStore.get(normalizedKey);
  if (!existing || existing.resetAt <= now) {
    memoryStore.set(normalizedKey, { count: 1, resetAt: now + windowMs });
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - 1),
      resetSeconds: windowSeconds,
      source: "memory",
    };
  }

  existing.count += 1;
  const resetSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
  const allowed = existing.count <= limit;

  return {
    allowed,
    limit,
    remaining: Math.max(0, limit - existing.count),
    resetSeconds,
    source: "memory",
  };
}

async function checkUpstashRateLimit(
  config: { url: string; token: string },
  normalizedKey: string,
  limit: number,
  windowSeconds: number,
): Promise<RateLimitResult | null> {
  try {
    const response = await fetch(config.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        "EVAL",
        UPSTASH_RATE_LIMIT_LUA,
        "1",
        `dalilak:rl:${normalizedKey}`,
        String(windowSeconds),
      ]),
      cache: "no-store",
      signal: AbortSignal.timeout(UPSTASH_TIMEOUT_MS),
    });

    if (!response.ok) {
      if (!warnedUpstashError) {
        warnedUpstashError = true;
        console.warn(
          "[Dalilak RateLimit] Upstash Redis REST returned HTTP",
          response.status,
          "— falling back to bounded in-memory limiter.",
        );
      }
      return null;
    }

    const payload = (await response.json()) as {
      result?: [number | string, number | string];
      error?: string;
    };

    if (payload.error || !Array.isArray(payload.result) || payload.result.length < 2) {
      return null;
    }

    const currentCount = Number(payload.result[0]);
    const ttlSeconds = Number(payload.result[1]);
    if (!Number.isFinite(currentCount) || currentCount < 1) {
      return null;
    }

    const resetSeconds =
      Number.isFinite(ttlSeconds) && ttlSeconds > 0
        ? Math.ceil(ttlSeconds)
        : windowSeconds;

    return {
      allowed: currentCount <= limit,
      limit,
      remaining: Math.max(0, limit - currentCount),
      resetSeconds,
      source: "upstash",
    };
  } catch (error) {
    if (!warnedUpstashError) {
      warnedUpstashError = true;
      const reason = error instanceof Error ? error.name : "unknown_error";
      console.warn(
        "[Dalilak RateLimit] Upstash Redis REST request failed (",
        reason,
        ") — falling back to bounded in-memory limiter.",
      );
    }
    return null;
  }
}

/**
 * Distributed-ready fixed-window rate limiter (`SEC-03`).
 *
 * - Uses Upstash Redis REST API (`AbortSignal.timeout(3000)`) when
 *   `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` are configured.
 * - Falls back cleanly to a bounded in-memory store in local development or
 *   when Redis is unconfigured (emitting a single warning in production).
 */
export async function checkRateLimit({
  key,
  limit,
  windowSeconds,
}: RateLimitInput): Promise<RateLimitResult> {
  const safeLimit = Math.max(1, Math.trunc(limit));
  const safeWindowSeconds = Math.max(1, Math.trunc(windowSeconds));
  const normalizedKey = key.trim().slice(0, 160) || "default";

  const upstashConfig = getUpstashRedisConfig();
  if (upstashConfig) {
    const distributed = await checkUpstashRateLimit(
      upstashConfig,
      normalizedKey,
      safeLimit,
      safeWindowSeconds,
    );
    if (distributed) {
      return distributed;
    }
  } else if (
    process.env.NODE_ENV === "production" &&
    !warnedMemoryFallbackInProd
  ) {
    warnedMemoryFallbackInProd = true;
    console.warn(
      "[Dalilak RateLimit] UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN are not configured; using bounded in-memory rate limiting fallback.",
    );
  }

  return checkMemoryRateLimit(normalizedKey, safeLimit, safeWindowSeconds);
}
