import { z } from "zod";

import type { LocationLevel } from "@/types";
import type {
  AdminLocationCityOption,
  AdminLocationRecord,
  AdminLocationsListResult,
} from "../types";

export const LOCATIONS_DEFAULT_PAGE_SIZE = 20;
export const LOCATIONS_MAX_PAGE_SIZE = 50;

export const LOCATION_ERROR_CODES = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  NOT_FOUND: "NOT_FOUND",
  DUPLICATE_SLUG_OR_NAME: "DUPLICATE_SLUG_OR_NAME",
  LOCATION_HAS_CHILDREN: "LOCATION_HAS_CHILDREN",
  LOCATION_HAS_SERVICES: "LOCATION_HAS_SERVICES",
  LOCATION_HAS_PROVIDERS: "LOCATION_HAS_PROVIDERS",
  LOCATION_HAS_PROFILES: "LOCATION_HAS_PROFILES",
  SAME_REASSIGN_TARGET: "SAME_REASSIGN_TARGET",
  INVALID_REASSIGN_TARGET: "INVALID_REASSIGN_TARGET",
  INVALID_REASSIGN_CITY_TARGET: "INVALID_REASSIGN_CITY_TARGET",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  MIGRATION_REQUIRED: "MIGRATION_REQUIRED",
  SERVER_ERROR: "SERVER_ERROR",
} as const;

export type LocationErrorCode =
  (typeof LOCATION_ERROR_CODES)[keyof typeof LOCATION_ERROR_CODES];

export function doesLocationRequireReassignment(counts: {
  childrenCount: number;
  profilesCount: number;
  providersCount: number;
  servicesCount: number;
}): boolean {
  return (
    counts.childrenCount > 0 ||
    counts.profilesCount > 0 ||
    counts.providersCount > 0 ||
    counts.servicesCount > 0
  );
}

const SLUG_REGEX = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const adminLocationFilterSchema = z.object({
  search: z.string().trim().max(100).optional().default(""),
  status: z.enum(["all", "active", "inactive"]).optional().default("all"),
  level: z.enum(["all", "city", "district"]).optional().default("all"),
  page: z.coerce.number().int().min(1).optional().default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1)
    .max(LOCATIONS_MAX_PAGE_SIZE)
    .optional()
    .default(LOCATIONS_DEFAULT_PAGE_SIZE),
});

const baseLocationFields = z.object({
  level: z.enum(["city", "district"]),
  parentId: z
    .string()
    .trim()
    .uuid()
    .nullable()
    .optional()
    .transform((v) => v || null),
  slug: z
    .string()
    .trim()
    .transform((v) =>
      v
        .toLowerCase()
        .replace(/[\s_]+/g, "-")
        .replace(/-+/g, "-")
        .replace(/^-|-$/g, ""),
    )
    .pipe(z.string().min(2).max(80).regex(SLUG_REGEX)),
  nameAr: z.string().trim().min(2).max(100),
  nameEn: z.string().trim().min(2).max(100),
  sortOrder: z.coerce.number().int().min(0).max(9999).optional().default(0),
  isActive: z.boolean().optional().default(true),
});

export const createLocationSchema = baseLocationFields.superRefine(
  (data, ctx) => {
    if (data.level === "district" && !data.parentId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parentId"],
        message: "Parent city is required for a district.",
      });
    }
    if (data.level === "city" && data.parentId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parentId"],
        message: "A city cannot have a parent location.",
      });
    }
  },
);

export const updateLocationSchema = baseLocationFields
  .extend({
    id: z.string().trim().uuid(),
  })
  .superRefine((data, ctx) => {
    if (data.level === "district" && !data.parentId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parentId"],
        message: "Parent city is required for a district.",
      });
    }
    if (data.level === "city" && data.parentId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parentId"],
        message: "A city cannot have a parent location.",
      });
    }
    if (data.parentId && data.parentId === data.id) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parentId"],
        message: "A location cannot be its own parent.",
      });
    }
  });

export const toggleLocationStatusSchema = z.object({
  locationId: z.string().trim().uuid(),
  isActive: z.boolean(),
});

export const swapLocationOrderSchema = z
  .object({
    firstLocationId: z.string().trim().uuid(),
    secondLocationId: z.string().trim().uuid(),
  })
  .refine((d) => d.firstLocationId !== d.secondLocationId, {
    message: "Two distinct location IDs are required.",
  });

export const deleteLocationSchema = z
  .object({
    locationId: z.string().trim().uuid(),
    reassignToLocationId: z
      .string()
      .trim()
      .uuid()
      .nullable()
      .optional()
      .transform((v) => v || null),
  })
  .refine(
    (d) =>
      !d.reassignToLocationId || d.reassignToLocationId !== d.locationId,
    { message: "Replacement location must differ from the deleted location." },
  );

export function parseLocationRpcError(
  message?: string | null,
  pgCode?: string | null,
): { code: LocationErrorCode; count?: number } {
  const raw = String(message ?? "");
  const upper = raw.toUpperCase();

  if (pgCode === "23505" || upper.includes("DUPLICATE KEY")) {
    return { code: LOCATION_ERROR_CODES.DUPLICATE_SLUG_OR_NAME };
  }
  if (pgCode === "42501" || upper.includes("FORBIDDEN") || upper.includes("UNAUTHORIZED")) {
    return { code: LOCATION_ERROR_CODES.FORBIDDEN };
  }

  const countMatch = (prefix: string): number | undefined => {
    const idx = upper.indexOf(prefix);
    if (idx === -1) return undefined;
    const rest = raw.slice(idx + prefix.length).trim();
    const num = Number.parseInt(rest, 10);
    return Number.isFinite(num) ? num : undefined;
  };

  if (upper.includes("LOCATION_HAS_CHILDREN:")) {
    return {
      code: LOCATION_ERROR_CODES.LOCATION_HAS_CHILDREN,
      count: countMatch("LOCATION_HAS_CHILDREN:"),
    };
  }
  if (upper.includes("LOCATION_HAS_SERVICES:")) {
    return {
      code: LOCATION_ERROR_CODES.LOCATION_HAS_SERVICES,
      count: countMatch("LOCATION_HAS_SERVICES:"),
    };
  }
  if (upper.includes("LOCATION_HAS_PROVIDERS:")) {
    return {
      code: LOCATION_ERROR_CODES.LOCATION_HAS_PROVIDERS,
      count: countMatch("LOCATION_HAS_PROVIDERS:"),
    };
  }
  if (upper.includes("LOCATION_HAS_PROFILES:")) {
    return {
      code: LOCATION_ERROR_CODES.LOCATION_HAS_PROFILES,
      count: countMatch("LOCATION_HAS_PROFILES:"),
    };
  }
  if (upper.includes("SAME_REASSIGN_TARGET")) {
    return { code: LOCATION_ERROR_CODES.SAME_REASSIGN_TARGET };
  }
  if (upper.includes("INVALID_REASSIGN_CITY_TARGET")) {
    return { code: LOCATION_ERROR_CODES.INVALID_REASSIGN_CITY_TARGET };
  }
  if (upper.includes("INVALID_REASSIGN_TARGET")) {
    return { code: LOCATION_ERROR_CODES.INVALID_REASSIGN_TARGET };
  }
  if (upper.includes("NOT_FOUND")) {
    return { code: LOCATION_ERROR_CODES.NOT_FOUND };
  }
  if (upper.includes("VALIDATION_ERROR")) {
    return { code: LOCATION_ERROR_CODES.VALIDATION_ERROR };
  }

  return { code: LOCATION_ERROR_CODES.SERVER_ERROR };
}

export function parseAdminLocationsRpcPayload(
  raw: unknown,
  page: number,
  pageSize: number,
): AdminLocationsListResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const payload = raw as Record<string, unknown>;
  const rawItems = Array.isArray(payload.items)
    ? (payload.items as Record<string, unknown>[])
    : [];
  const rawCities = Array.isArray(payload.cities)
    ? (payload.cities as Record<string, unknown>[])
    : [];
  const rawSummary =
    payload.summary && typeof payload.summary === "object"
      ? (payload.summary as Record<string, unknown>)
      : {};

  const totalCount = Number(payload.total_count ?? 0);
  if (!Number.isFinite(totalCount)) return null;

  const items: AdminLocationRecord[] = rawItems.map((row) => ({
    id: String(row.id ?? ""),
    parentId: row.parent_id ? String(row.parent_id) : null,
    parentNameAr: row.parent_name_ar ? String(row.parent_name_ar) : null,
    parentNameEn: row.parent_name_en ? String(row.parent_name_en) : null,
    level: (row.level === "district" ? "district" : "city") as LocationLevel,
    slug: String(row.slug ?? ""),
    nameAr: String(row.name_ar ?? ""),
    nameEn: String(row.name_en ?? ""),
    countryCode: String(row.country_code ?? "YE"),
    sortOrder: Number(row.sort_order ?? 0) || 0,
    isActive: row.is_active !== false,
    createdAt: String(row.created_at ?? ""),
    updatedAt: String(row.updated_at ?? row.created_at ?? ""),
    childrenCount: Number(row.children_count ?? 0) || 0,
    profilesCount: Number(row.profiles_count ?? 0) || 0,
    providersCount: Number(row.providers_count ?? 0) || 0,
    servicesCount: Number(row.services_count ?? 0) || 0,
  }));

  const cities: AdminLocationCityOption[] = rawCities.map((c) => ({
    id: String(c.id ?? ""),
    slug: String(c.slug ?? ""),
    nameAr: String(c.name_ar ?? ""),
    nameEn: String(c.name_en ?? ""),
    isActive: c.is_active !== false,
    sortOrder: Number(c.sort_order ?? 0) || 0,
  }));

  return {
    items,
    totalCount: Math.max(0, Math.floor(totalCount)),
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(Math.max(0, totalCount) / pageSize)),
    cities,
    summary: {
      totalCount: Number(rawSummary.total_count ?? items.length) || 0,
      activeCount: Number(rawSummary.active_count ?? 0) || 0,
      inactiveCount: Number(rawSummary.inactive_count ?? 0) || 0,
      citiesCount: Number(rawSummary.cities_count ?? 0) || 0,
      districtsCount: Number(rawSummary.districts_count ?? 0) || 0,
    },
  };
}
