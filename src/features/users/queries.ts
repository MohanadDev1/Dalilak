import {
  getCurrentAuthUser,
  requireAuthenticatedUser,
} from "@/features/authentication/queries";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import {
  isLaravelApiConfigured,
  isLaravelAuthAdapterEnabled,
  isLaravelCatalogAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { createSupabaseServerClient } from "@/lib/supabase";
import type { Locale, LocationRow, ProfileRow } from "@/types";
import { YEMEN_CITIES_CATALOG } from "./constants";
import type { CityCatalogItem, PersonalProfileViewModel } from "./types";
import { calculateProfileCompletion } from "./utils";

function mapProfileToViewModel(
  userId: string,
  authEmail: string,
  fallbackCreatedAt: string,
  profile: ProfileRow | null,
  fallbackFullName: string,
  fallbackLocale: Locale,
): PersonalProfileViewModel {
  const fullName = profile?.full_name ?? fallbackFullName;
  const avatarUrl = profile?.avatar_url ?? null;
  const bio = profile?.bio ?? null;
  const city = profile?.city ?? null;
  const area = profile?.area ?? null;
  const locationId = profile?.location_id ?? null;
  const phone = profile?.phone ?? null;
  const contactEmail = profile?.contact_email ?? null;
  const isPhoneVisible = profile?.is_phone_visible ?? false;
  const isEmailVisible = profile?.is_email_visible ?? false;
  const role = profile?.role ?? "user";
  const preferredLocale = profile?.preferred_locale ?? fallbackLocale;
  const createdAt = profile?.created_at ?? fallbackCreatedAt;
  const updatedAt = profile?.updated_at ?? createdAt;

  const completion = calculateProfileCompletion({
    fullName,
    avatarUrl,
    bio,
    city,
    area,
    phone,
    contactEmail,
  });

  return {
    id: userId,
    authEmail,
    fullName,
    avatarUrl,
    bio,
    city,
    area,
    locationId,
    phone,
    contactEmail,
    isPhoneVisible,
    isEmailVisible,
    role,
    preferredLocale,
    createdAt,
    updatedAt,
    completion,
  };
}

/**
 * Fetches the currently authenticated user's personal profile on the server.
 * Returns `null` if no active session exists.
 */
export async function getCurrentPersonalProfile(): Promise<PersonalProfileViewModel | null> {
  if (isLaravelAuthAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return null;
    }

    const res = await laravelFetch<{ profile: PersonalProfileViewModel }>(
      "/api/v1/me/profile",
      {
        method: "GET",
        bearerToken: token,
      },
    );

    if (!res.ok || !res.data?.profile) {
      return null;
    }

    return res.data.profile;
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return null;
  }

  const supabase = await createSupabaseServerClient();
  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle<ProfileRow>();

  const metaFullName =
    typeof user.user_metadata?.full_name === "string" &&
    user.user_metadata.full_name.trim().length >= 2
      ? user.user_metadata.full_name.trim()
      : user.email?.split("@")[0] ?? "Dalilak User";

  const metaLocale: Locale =
    user.user_metadata?.preferred_locale === "en" ? "en" : "ar";

  return mapProfileToViewModel(
    user.id,
    user.email ?? "",
    user.created_at,
    profile ?? null,
    metaFullName,
    metaLocale,
  );
}

/**
 * Server Component guard that requires an authenticated session and returns
 * the user's personal profile view model, redirecting to `/[locale]/login` if unauthenticated.
 */
export async function requirePersonalProfile(
  locale: Locale = DEFAULT_LOCALE,
  redirectToPath: string = ROUTES.profile.root,
): Promise<PersonalProfileViewModel> {
  const accountContext = await requireAuthenticatedUser(locale, redirectToPath);

  return mapProfileToViewModel(
    accountContext.userId,
    accountContext.email,
    new Date().toISOString(),
    accountContext.profile,
    accountContext.profile?.full_name ??
      (accountContext.email.split("@")[0] || "Dalilak User"),
    locale,
  );
}

/**
 * Returns the hierarchical catalog of active cities and administrative areas/districts.
 * Queries `public.locations` when Supabase is configured and falls back cleanly to
 * `YEMEN_CITIES_CATALOG`.
 */
export async function getCitiesAndAreasCatalog(): Promise<
  readonly CityCatalogItem[]
> {
  if (
    (isLaravelAuthAdapterEnabled() || isLaravelCatalogAdapterEnabled()) &&
    isLaravelApiConfigured()
  ) {
    try {
      const res = await laravelFetch<{
        locations: Array<{
          id: string;
          slug: string;
          name_ar: string;
          name_en: string;
          level: string;
          parent_id: string | null;
        }>;
      }>("/api/v1/public/locations", { method: "GET" });

      if (
        res.ok &&
        Array.isArray(res.data?.locations) &&
        res.data.locations.length > 0
      ) {
        const rows = res.data.locations;
        const cities = rows.filter((row) => row.level === "city");
        if (cities.length > 0) {
          const districtsByParent = new Map<string, typeof rows>();
          for (const row of rows) {
            if (row.level === "district" && row.parent_id) {
              const list = districtsByParent.get(row.parent_id) ?? [];
              list.push(row);
              districtsByParent.set(row.parent_id, list);
            }
          }

          return cities.map((city) => {
            const dbAreas = districtsByParent.get(city.id) ?? [];
            const fallbackCity = YEMEN_CITIES_CATALOG.find(
              (c) => c.slug === city.slug,
            );
            const areas =
              dbAreas.length > 0
                ? dbAreas.map((d) => ({
                    slug: d.slug,
                    nameAr: d.name_ar,
                    nameEn: d.name_en,
                  }))
                : (fallbackCity?.areas ?? []);

            return {
              slug: city.slug,
              nameAr: city.name_ar,
              nameEn: city.name_en,
              areas,
            };
          });
        }
      }
    } catch {
      return YEMEN_CITIES_CATALOG;
    }

    return YEMEN_CITIES_CATALOG;
  }

  if (!isSupabaseConfigured()) {
    return YEMEN_CITIES_CATALOG;
  }

  try {
    const supabase = await createSupabaseServerClient();
    const { data: rows, error } = await supabase
      .from("locations")
      .select("*")
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .returns<LocationRow[]>();

    if (error || !rows || rows.length === 0) {
      return YEMEN_CITIES_CATALOG;
    }

    const cities = rows.filter((row) => row.level === "city");
    if (cities.length === 0) {
      return YEMEN_CITIES_CATALOG;
    }

    const districtsByParent = new Map<string, LocationRow[]>();
    for (const row of rows) {
      if (row.level === "district" && row.parent_id) {
        const list = districtsByParent.get(row.parent_id) ?? [];
        list.push(row);
        districtsByParent.set(row.parent_id, list);
      }
    }

    return cities.map((city) => {
      const dbAreas = districtsByParent.get(city.id) ?? [];
      const fallbackCity = YEMEN_CITIES_CATALOG.find(
        (c) => c.slug === city.slug,
      );

      const areas =
        dbAreas.length > 0
          ? dbAreas.map((d) => ({
              slug: d.slug,
              nameAr: d.name_ar,
              nameEn: d.name_en,
            }))
          : (fallbackCity?.areas ?? []);

      return {
        slug: city.slug,
        nameAr: city.name_ar,
        nameEn: city.name_en,
        areas,
      };
    });
  } catch {
    return YEMEN_CITIES_CATALOG;
  }
}
