import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Constant-time verification of a `Bearer <secret>` Authorization header
 * against the server-only `CRON_SECRET`.
 *
 * Hashing both operands with SHA-256 guarantees equal-length 32-byte digests
 * so `timingSafeEqual` never leaks secret length or prefix timing.
 */
export function verifyCronBearerToken(
  authorizationHeader: string | null | undefined,
  expectedSecret: string | null | undefined,
): boolean {
  if (!authorizationHeader || !expectedSecret) {
    return false;
  }

  const trimmedSecret = expectedSecret.trim();
  if (trimmedSecret.length < 16) {
    return false;
  }

  const match = /^Bearer\s+(.+)$/i.exec(authorizationHeader.trim());
  if (!match || !match[1]) {
    return false;
  }

  const providedToken = match[1].trim();
  if (!providedToken) {
    return false;
  }

  const expectedDigest = createHash("sha256").update(trimmedSecret).digest();
  const providedDigest = createHash("sha256").update(providedToken).digest();

  return timingSafeEqual(expectedDigest, providedDigest);
}
