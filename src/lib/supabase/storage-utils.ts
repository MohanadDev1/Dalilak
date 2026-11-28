import { env } from "@/lib/env";
import type { createSupabaseServerClient } from "./server";

/**
 * Generates an unpredictable, collision-free Supabase Storage object path
 * using `crypto.randomUUID()` scoped under the given folder prefix.
 */
export function buildUuidStoragePath(
  folderPrefix: string,
  extension: string,
): string {
  const cleanPrefix = folderPrefix.replace(/^\/+|\/+$/g, "");
  const cleanExt = extension.replace(/[^a-z0-9]/gi, "").toLowerCase() || "bin";
  return `${cleanPrefix}/${crypto.randomUUID()}.${cleanExt}`;
}

/**
 * Extracts and validates the relative storage object path from a public
 * Supabase Storage URL, verifying strictly that:
 * 1. The URL origin matches this project's `NEXT_PUBLIC_SUPABASE_URL`.
 * 2. The pathname starts with `/storage/v1/object/public/<bucket>/`.
 * 3. The decoded object path is non-empty and free of traversal segments (`..`).
 *
 * Returns `null` for external URLs, other buckets, or malformed paths.
 */
export function extractProjectStorageObjectPath(
  publicUrl: string | null | undefined,
  bucket: string,
): string | null {
  if (!publicUrl || !bucket) {
    return null;
  }

  const supabaseBase = env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseBase) {
    return null;
  }

  try {
    const expectedOrigin = new URL(supabaseBase).origin;
    const parsedUrl = new URL(publicUrl.trim());

    if (parsedUrl.origin !== expectedOrigin) {
      return null;
    }

    const expectedPrefix = `/storage/v1/object/public/${bucket}/`;
    if (!parsedUrl.pathname.startsWith(expectedPrefix)) {
      return null;
    }

    const encodedRelative = parsedUrl.pathname.slice(expectedPrefix.length);
    if (!encodedRelative) {
      return null;
    }

    const decodedPath = decodeURIComponent(encodedRelative);
    if (
      !decodedPath ||
      decodedPath.startsWith("/") ||
      decodedPath.includes("\0") ||
      decodedPath.split("/").some((segment) => segment === "..")
    ) {
      return null;
    }

    return decodedPath;
  } catch {
    return null;
  }
}

/**
 * Validates that a URL is a genuine public object URL belonging to this
 * project's Supabase Storage instance and the specified bucket (and optionally
 * scoped to an owner folder prefix such as `${userId}/`).
 */
export function isValidProjectStoragePublicUrl(
  publicUrl: string | null | undefined,
  bucket: string,
  requiredPathPrefix?: string,
): boolean {
  const objectPath = extractProjectStorageObjectPath(publicUrl, bucket);
  if (!objectPath) {
    return false;
  }
  if (requiredPathPrefix && !objectPath.startsWith(requiredPathPrefix)) {
    return false;
  }
  return true;
}

/**
 * Best-effort removal of storage objects that never throws and never masks a
 * primary database error or breaks a completed write.
 */
export async function safeRemoveStoragePaths(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  bucket: string,
  paths: readonly (string | null | undefined)[],
): Promise<void> {
  const cleanPaths = paths.filter(
    (p): p is string => typeof p === "string" && p.trim().length > 0,
  );
  if (cleanPaths.length === 0) {
    return;
  }

  try {
    await supabase.storage.from(bucket).remove(cleanPaths);
  } catch {
    // Best-effort cleanup only
  }
}
