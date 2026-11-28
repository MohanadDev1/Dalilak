import type { LocationRow } from "@/types";
import type { createSupabaseServerClient } from "./server";

/**
 * Resolves a city UUID from `public.locations` using strictly parameterized `.eq()`
 * lookups rather than raw PostgREST `.or()` string interpolation.
 *
 * This ensures arbitrary city strings containing commas, apostrophes, or parentheses
 * (e.g. `"Sana'a, Center"`) never break PostgREST filter parsing.
 */
export async function resolveCityLocationId(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  cityInput: string | null | undefined,
): Promise<string | null> {
  const normalizedCity = cityInput?.trim();
  if (!normalizedCity) {
    return null;
  }

  const normalizedSlug = normalizedCity.toLowerCase();

  const [arMatch, enMatch, slugMatch] = await Promise.all([
    supabase
      .from("locations")
      .select("id")
      .eq("level", "city")
      .eq("name_ar", normalizedCity)
      .maybeSingle<Pick<LocationRow, "id">>(),
    supabase
      .from("locations")
      .select("id")
      .eq("level", "city")
      .eq("name_en", normalizedCity)
      .maybeSingle<Pick<LocationRow, "id">>(),
    supabase
      .from("locations")
      .select("id")
      .eq("level", "city")
      .eq("slug", normalizedSlug)
      .maybeSingle<Pick<LocationRow, "id">>(),
  ]);

  return arMatch.data?.id ?? enMatch.data?.id ?? slugMatch.data?.id ?? null;
}
