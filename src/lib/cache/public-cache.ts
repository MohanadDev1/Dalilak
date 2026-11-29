import { revalidateTag } from "next/cache";

/**
 * Cache tags for strictly public, anonymous-visible marketplace catalog data.
 *
 * SECURITY INVARIANT:
 * - Only data readable by anonymous visitors under public Supabase RLS policies
 *   may be cached under these tags (active categories/subcategories, published
 *   providers/services/portfolio items, visible reviews, sanitized public_profiles).
 * - User-specific, authenticated, owner-preview, private contact, request,
 *   payment, notification, and admin queries must NEVER use these caches.
 */
export const PUBLIC_CACHE_TAGS = {
  catalog: "public-catalog",
  categories: "public-categories",
  home: "public-home",
  providers: "public-providers",
  services: "public-services",
  portfolio: "public-portfolio",
  reviews: "public-reviews",
} as const;

export type PublicCacheTag =
  (typeof PUBLIC_CACHE_TAGS)[keyof typeof PUBLIC_CACHE_TAGS];

export function revalidatePublicCatalogTags(
  ...tags: readonly PublicCacheTag[]
): void {
  const uniqueTags = new Set<PublicCacheTag>(
    tags.length > 0 ? tags : [PUBLIC_CACHE_TAGS.catalog],
  );
  for (const tag of uniqueTags) {
    try {
      revalidateTag(tag);
    } catch {
      // Ignore outside of a Next.js request/action lifecycle (e.g. unit scripts)
    }
  }
}
