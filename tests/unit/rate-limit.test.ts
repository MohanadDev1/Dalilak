import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { checkRateLimit, extractClientIp } from "@/lib/security/rate-limit";

describe("extractClientIp", () => {
  it("prioritizes trusted proxy headers over client-spoofable leftmost x-forwarded-for hops", () => {
    const headers = new Headers({
      "x-forwarded-for": "1.2.3.4, 203.0.113.10",
      "x-vercel-forwarded-for": "198.51.100.77",
      "x-real-ip": "198.51.100.5",
      "cf-connecting-ip": "192.0.2.9",
    });
    assert.equal(extractClientIp(headers), "198.51.100.77");

    assert.equal(
      extractClientIp(
        new Headers({
          "x-forwarded-for": "1.2.3.4, 203.0.113.10",
          "cf-connecting-ip": "192.0.2.9",
          "x-real-ip": "198.51.100.5",
        }),
      ),
      "192.0.2.9",
    );

    assert.equal(
      extractClientIp(
        new Headers({
          "x-forwarded-for": " 1.2.3.4, 203.0.113.10 ",
        }),
      ),
      "203.0.113.10",
    );
  });

  it("falls back to x-real-ip, cf-connecting-ip, and unknown", () => {
    assert.equal(
      extractClientIp(new Headers({ "x-real-ip": "198.51.100.5" })),
      "198.51.100.5",
    );
    assert.equal(
      extractClientIp(new Headers({ "cf-connecting-ip": "192.0.2.9" })),
      "192.0.2.9",
    );
    assert.equal(extractClientIp(new Headers()), "unknown");
  });

  it("truncates overly long header values to 64 characters", () => {
    const longValue = "a".repeat(120);
    const ip = extractClientIp(new Headers({ "x-real-ip": longValue }));
    assert.equal(ip.length, 64);
  });
});

describe("checkRateLimit", () => {
  it("enforces fixed-window limits and isolates distinct keys in memory fallback", async () => {
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
    const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    try {
      const keyA = `unit:rl:a:${Date.now()}`;
      const keyB = `unit:rl:b:${Date.now()}`;

      const first = await checkRateLimit({ key: keyA, limit: 2, windowSeconds: 60 });
      assert.equal(first.allowed, true);
      assert.equal(first.remaining, 1);
      assert.equal(first.limit, 2);
      assert.equal(first.source, "memory");

      const second = await checkRateLimit({ key: keyA, limit: 2, windowSeconds: 60 });
      assert.equal(second.allowed, true);
      assert.equal(second.remaining, 0);

      const third = await checkRateLimit({ key: keyA, limit: 2, windowSeconds: 60 });
      assert.equal(third.allowed, false);
      assert.equal(third.remaining, 0);
      assert.ok(third.resetSeconds >= 1 && third.resetSeconds <= 60);

      // Independent key must remain unaffected
      const isolated = await checkRateLimit({ key: keyB, limit: 2, windowSeconds: 60 });
      assert.equal(isolated.allowed, true);
      assert.equal(isolated.remaining, 1);
    } finally {
      if (prevUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUrl;
      if (prevToken !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
    }
  });

  it("resets the bucket after the time window expires", async (t) => {
    const prevUrl = process.env.UPSTASH_REDIS_REST_URL;
    const prevToken = process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    let nowMs = 1_700_000_000_000;
    t.mock.method(Date, "now", () => nowMs);

    try {
      const key = "unit:rl:window-expiry";

      const hit1 = await checkRateLimit({ key, limit: 1, windowSeconds: 10 });
      assert.equal(hit1.allowed, true);

      const blocked = await checkRateLimit({ key, limit: 1, windowSeconds: 10 });
      assert.equal(blocked.allowed, false);
      assert.equal(blocked.resetSeconds, 10);

      // Advance clock past 10-second window
      nowMs += 10_001;
      const afterReset = await checkRateLimit({ key, limit: 1, windowSeconds: 10 });
      assert.equal(afterReset.allowed, true);
      assert.equal(afterReset.remaining, 0);
      assert.equal(afterReset.resetSeconds, 10);
    } finally {
      if (prevUrl !== undefined) process.env.UPSTASH_REDIS_REST_URL = prevUrl;
      if (prevToken !== undefined) process.env.UPSTASH_REDIS_REST_TOKEN = prevToken;
    }
  });
});
