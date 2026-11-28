/**
 * Determines whether an image URL should bypass Next.js Image Optimization
 * (for example, local `blob:` / `data:` previews or external hosts outside
 * the configured Supabase Storage allowlist) so `next/image` optimizes all
 * local `/...` assets and Supabase Storage uploads without runtime crashes.
 */
export function shouldBypassImageOptimization(src: string): boolean {
  const trimmed = src.trim();
  if (!trimmed) {
    return true;
  }

  if (trimmed.startsWith("/")) {
    return false;
  }

  if (trimmed.startsWith("blob:") || trimmed.startsWith("data:")) {
    return true;
  }

  try {
    const parsed = new URL(trimmed);
    const isSupabaseStoragePath = parsed.pathname.startsWith(
      "/storage/v1/object/",
    );
    if (!isSupabaseStoragePath) {
      return true;
    }

    if (
      parsed.protocol === "https:" &&
      parsed.hostname.endsWith(".supabase.co")
    ) {
      return false;
    }

    const configuredUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    if (configuredUrl) {
      const configuredParsed = new URL(configuredUrl);
      if (parsed.origin === configuredParsed.origin) {
        return false;
      }
    }

    return true;
  } catch {
    return true;
  }
}
