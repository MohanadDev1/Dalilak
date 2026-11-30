"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import type { ZodError } from "zod";

import { checkUserIsAdmin } from "@/features/admin/lib/admin-permissions";
import { getCurrentAuthUser } from "@/features/authentication/queries";
import {
  PUBLIC_CACHE_TAGS,
  revalidatePublicCatalogTags,
} from "@/lib/cache/public-cache";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type {
  ActionResult,
  AdminCategoriesOverviewData,
  AdminCategoryMutationInput,
  AdminCategoryRecord,
  AdminCategoryStats,
  AdminSubcategoryMutationInput,
  AdminSubcategoryRecord,
  CategoryManagementErrorCode,
  CategoryRow,
  CategoryValidationMessages,
  DeleteAdminCategoryInput,
  DeleteAdminCategoryResult,
  DeleteAdminSubcategoryInput,
  DeleteAdminSubcategoryResult,
  Locale,
  ReassignCategoryServicesInput,
  ReassignCategoryServicesResult,
  SubcategoryRow,
  ToggleCategoryStatusInput,
  ToggleSubcategoryStatusInput,
  UpdateAdminCategoryInput,
  UpdateAdminSubcategoryInput,
} from "@/types";
import {
  CATEGORY_MANAGEMENT_ERROR_CODES,
  createCategoryFormSchema,
  createDeleteCategorySchema,
  createDeleteSubcategorySchema,
  createReassignCategoryServicesSchema,
  createSubcategoryFormSchema,
  createToggleStatusSchema,
  uuidParamSchema,
} from "../lib/category-validation";

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function formatZodFieldErrors(error: ZodError): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "root");
    if (!fieldErrors[key]) {
      fieldErrors[key] = [];
    }
    fieldErrors[key].push(issue.message);
  }
  return fieldErrors;
}

async function getServerCategoryValidationMessages(
  locale: Locale,
): Promise<CategoryValidationMessages> {
  const t = await getTranslations({ locale, namespace: "AdminCategories" });
  return {
    required: t("validation.required"),
    invalidId: t("validation.invalidId"),
    slugInvalid: t("validation.slugInvalid"),
    slugMinLength: t("validation.slugMinLength"),
    slugMaxLength: t("validation.slugMaxLength"),
    nameMinLength: t("validation.nameMinLength"),
    nameMaxLength: t("validation.nameMaxLength"),
    descriptionMaxLength: t("validation.descriptionMaxLength"),
    iconInvalid: t("validation.iconInvalid"),
    sortOrderInvalid: t("validation.sortOrderInvalid"),
    parentCategoryRequired: t("validation.parentCategoryRequired"),
    sameReassignTarget: t("validation.sameReassignTarget"),
    reassignCategoryRequired: t("validation.reassignCategoryRequired"),
  };
}

async function authorizeAdminActor(locale: Locale): Promise<
  | { ok: true; adminUserId: string }
  | {
      ok: false;
      result: { success: false; error: { code: string; message: string } };
    }
> {
  const t = await getTranslations({ locale, namespace: "AdminCategories" });

  if (!isSupabaseConfigured()) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
          message: t("feedback.supabaseNotConfigured"),
        },
      },
    };
  }

  const user = await getCurrentAuthUser();
  if (!user) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.UNAUTHORIZED,
          message: t("feedback.unauthorized"),
        },
      },
    };
  }

  // `checkUserIsAdmin` enforces Fail-Closed active profile verification and
  // reuses per-request memoization (`React.cache`) when invoked during SSR.
  const isAdmin = await checkUserIsAdmin(user.id);
  if (!isAdmin) {
    return {
      ok: false,
      result: {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.FORBIDDEN,
          message: t("feedback.forbidden"),
        },
      },
    };
  }

  return { ok: true, adminUserId: user.id };
}

function mapCategoryRow(
  row: CategoryRow,
  subcategories: AdminSubcategoryRecord[],
  servicesCount: number,
  providersCount: number,
): AdminCategoryRecord {
  return {
    id: row.id,
    slug: row.slug,
    nameAr: row.name_ar,
    nameEn: row.name_en,
    descriptionAr: row.description_ar,
    descriptionEn: row.description_en,
    iconName: row.icon_name,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    servicesCount,
    providersCount,
    subcategories,
  };
}

function mapSubcategoryRow(
  row: SubcategoryRow,
  servicesCount: number,
): AdminSubcategoryRecord {
  return {
    id: row.id,
    categoryId: row.category_id,
    slug: row.slug,
    nameAr: row.name_ar,
    nameEn: row.name_en,
    descriptionAr: row.description_ar,
    descriptionEn: row.description_en,
    iconName: row.icon_name ?? null,
    sortOrder: row.sort_order,
    isActive: row.is_active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    servicesCount,
  };
}

interface PostgrestErrorShape {
  code?: string;
  message?: string;
  details?: string;
  hint?: string;
}

function mapCategoryDbError(
  error: PostgrestErrorShape | null | undefined,
  entity: "category" | "subcategory",
  t: Awaited<ReturnType<typeof getTranslations<"AdminCategories">>>,
): {
  code: CategoryManagementErrorCode;
  message: string;
  fieldErrors?: Record<string, string[]>;
} {
  if (!error) {
    return {
      code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
      message: t("feedback.genericError"),
    };
  }

  const combinedText =
    `${error.message ?? ""} ${error.details ?? ""}`.toLowerCase();

  if (error.code === "23505") {
    if (combinedText.includes("name_ar")) {
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.NAME_AR_CONFLICT,
        message: t("feedback.nameArConflict"),
        fieldErrors: { nameAr: [t("feedback.nameArConflict")] },
      };
    }
    if (combinedText.includes("name_en")) {
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.NAME_EN_CONFLICT,
        message: t("feedback.nameEnConflict"),
        fieldErrors: { nameEn: [t("feedback.nameEnConflict")] },
      };
    }
    return {
      code: CATEGORY_MANAGEMENT_ERROR_CODES.SLUG_CONFLICT,
      message: t("feedback.slugConflict"),
      fieldErrors: { slug: [t("feedback.slugConflict")] },
    };
  }

  if (error.code === "23503") {
    if (entity === "subcategory") {
      return {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SUBCATEGORY_HAS_SERVICES,
        message: t("feedback.subcategoryHasServicesGeneric"),
      };
    }
    return {
      code: CATEGORY_MANAGEMENT_ERROR_CODES.CATEGORY_HAS_SERVICES,
      message: t("feedback.categoryHasServicesGeneric"),
    };
  }

  if (
    error.code === "42501" ||
    combinedText.includes("row-level security") ||
    combinedText.includes("permission denied")
  ) {
    return {
      code: CATEGORY_MANAGEMENT_ERROR_CODES.FORBIDDEN,
      message: t("feedback.forbidden"),
    };
  }

  return {
    code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
    message: t("feedback.genericError"),
  };
}

function revalidateCategoryAdminAndPublicPaths(
  categorySlugs: readonly string[] = [],
): void {
  const staticPaths = [
    "/admin/categories",
    "/admin/dashboard",
    ROUTES.categories,
    ROUTES.services,
    ROUTES.provider.services,
    ROUTES.search,
    ROUTES.providers,
  ];

  for (const path of staticPaths) {
    revalidatePath(`/ar${path}`);
    revalidatePath(`/en${path}`);
  }

  const uniqueSlugs = Array.from(
    new Set(categorySlugs.map((s) => s.trim()).filter(Boolean)),
  );
  for (const slug of uniqueSlugs) {
    revalidatePath(`/ar${ROUTES.categories}/${slug}`);
    revalidatePath(`/en${ROUTES.categories}/${slug}`);
  }
  revalidatePublicCatalogTags(
    PUBLIC_CACHE_TAGS.categories,
    PUBLIC_CACHE_TAGS.home,
    PUBLIC_CACHE_TAGS.services,
    PUBLIC_CACHE_TAGS.providers,
  );
}

interface EmbeddedCountRow {
  count?: number | string | null;
}

interface CategoryWithAggregateCountsRow extends CategoryRow {
  services?: EmbeddedCountRow[] | EmbeddedCountRow | null;
  provider_profiles?: EmbeddedCountRow[] | EmbeddedCountRow | null;
}

interface SubcategoryWithAggregateCountsRow extends SubcategoryRow {
  services?: EmbeddedCountRow[] | EmbeddedCountRow | null;
}

function extractEmbeddedAggregateCount(rel: unknown): number {
  if (Array.isArray(rel) && rel.length > 0) {
    const parsed = Number((rel[0] as EmbeddedCountRow | null)?.count ?? 0);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  }
  if (rel && typeof rel === "object" && "count" in rel) {
    const parsed = Number((rel as EmbeddedCountRow).count ?? 0);
    return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;
  }
  return 0;
}

/**
 * Fallback exact-count helper using `{ count: "exact", head: true }` in bounded batches
 * (zero row payloads transferred) if PostgREST embedded count syntax ever errors.
 */
async function countByColumnValuesExactHead(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  target:
    | { table: "services"; column: "category_id" | "subcategory_id" }
    | { table: "provider_profiles"; column: "primary_category_id" },
  ids: readonly string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const batchSize = 12;

  for (let i = 0; i < ids.length; i += batchSize) {
    const batch = ids.slice(i, i + batchSize);
    const results = await Promise.all(
      batch.map(async (id) => {
        const { count } =
          target.table === "services"
            ? await supabase
                .from("services")
                .select("id", { count: "exact", head: true })
                .eq(target.column, id)
            : await supabase
                .from("provider_profiles")
                .select("id", { count: "exact", head: true })
                .eq(target.column, id);
        return [id, count ?? 0] as const;
      }),
    );
    for (const [id, count] of results) {
      counts.set(id, count);
    }
  }

  return counts;
}

async function getCategoryDependencyCounts(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  categoryId: string,
): Promise<{
  servicesCount: number;
  providersCount: number;
  subcategoriesCount: number;
}> {
  const [servicesRes, providersRes, subcategoriesRes] = await Promise.all([
    supabase
      .from("services")
      .select("id", { count: "exact", head: true })
      .eq("category_id", categoryId),
    supabase
      .from("provider_profiles")
      .select("id", { count: "exact", head: true })
      .eq("primary_category_id", categoryId),
    supabase
      .from("subcategories")
      .select("id", { count: "exact", head: true })
      .eq("category_id", categoryId),
  ]);

  return {
    servicesCount: servicesRes.count ?? 0,
    providersCount: providersRes.count ?? 0,
    subcategoriesCount: subcategoriesRes.count ?? 0,
  };
}

async function hydrateAdminCategoryRecord(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  categoryRow: CategoryRow,
): Promise<AdminCategoryRecord> {
  const [deps, subsRes] = await Promise.all([
    getCategoryDependencyCounts(supabase, categoryRow.id),
    supabase
      .from("subcategories")
      .select("*, services(count)")
      .eq("category_id", categoryRow.id)
      .order("sort_order", { ascending: true })
      .order("name_en", { ascending: true })
      .returns<SubcategoryWithAggregateCountsRow[]>(),
  ]);

  let mappedSubs: AdminSubcategoryRecord[];

  if (!subsRes.error && subsRes.data) {
    mappedSubs = subsRes.data.map((s) =>
      mapSubcategoryRow(s, extractEmbeddedAggregateCount(s.services)),
    );
  } else {
    const fallbackSubsRes = await supabase
      .from("subcategories")
      .select("*")
      .eq("category_id", categoryRow.id)
      .order("sort_order", { ascending: true })
      .order("name_en", { ascending: true })
      .returns<SubcategoryRow[]>();

    const fallbackSubs = fallbackSubsRes.data ?? [];
    const subCountMap = await countByColumnValuesExactHead(
      supabase,
      { table: "services", column: "subcategory_id" },
      fallbackSubs.map((s) => s.id),
    );
    mappedSubs = fallbackSubs.map((s) =>
      mapSubcategoryRow(s, subCountMap.get(s.id) ?? 0),
    );
  }

  return mapCategoryRow(
    categoryRow,
    mappedSubs,
    deps.servicesCount,
    deps.providersCount,
  );
}

/**
 * Fetches all categories (active & inactive) with their nested subcategories
 * and live service/provider relationship counts for authorized administrators.
 * Computes all counts directly in PostgreSQL via PostgREST embedded `count`
 * aggregation (with `{ count: "exact", head: true }` fallback) — zero 1,000-row loops.
 */
export async function getAdminCategoriesOverviewAction(
  localeInput?: Locale,
): Promise<ActionResult<AdminCategoriesOverviewData>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const t = await getTranslations({ locale, namespace: "AdminCategories" });

  try {
    const supabase = await createSupabaseServerClient();

    const [categoriesAggRes, subcategoriesAggRes, totalServicesRes] =
      await Promise.all([
        supabase
          .from("categories")
          .select("*, services(count), provider_profiles(count)")
          .order("sort_order", { ascending: true })
          .order("name_en", { ascending: true })
          .returns<CategoryWithAggregateCountsRow[]>(),
        supabase
          .from("subcategories")
          .select("*, services(count)")
          .order("sort_order", { ascending: true })
          .order("name_en", { ascending: true })
          .returns<SubcategoryWithAggregateCountsRow[]>(),
        supabase
          .from("services")
          .select("id", { count: "exact", head: true }),
      ]);

    let categoryRows: CategoryRow[];
    let subcategoryRows: SubcategoryRow[];
    const serviceCountByCategory = new Map<string, number>();
    const providerCountByCategory = new Map<string, number>();
    const serviceCountBySubcategory = new Map<string, number>();

    if (
      !categoriesAggRes.error &&
      !subcategoriesAggRes.error &&
      categoriesAggRes.data &&
      subcategoriesAggRes.data
    ) {
      categoryRows = categoriesAggRes.data;
      subcategoryRows = subcategoriesAggRes.data;

      for (const catRow of categoriesAggRes.data) {
        serviceCountByCategory.set(
          catRow.id,
          extractEmbeddedAggregateCount(catRow.services),
        );
        providerCountByCategory.set(
          catRow.id,
          extractEmbeddedAggregateCount(catRow.provider_profiles),
        );
      }
      for (const subRow of subcategoriesAggRes.data) {
        serviceCountBySubcategory.set(
          subRow.id,
          extractEmbeddedAggregateCount(subRow.services),
        );
      }
    } else {
      // Fallback: plain metadata queries + exact head-only counts (zero row scans)
      const [categoriesRes, subcategoriesRes] = await Promise.all([
        supabase
          .from("categories")
          .select("*")
          .order("sort_order", { ascending: true })
          .order("name_en", { ascending: true })
          .returns<CategoryRow[]>(),
        supabase
          .from("subcategories")
          .select("*")
          .order("sort_order", { ascending: true })
          .order("name_en", { ascending: true })
          .returns<SubcategoryRow[]>(),
      ]);

      if (categoriesRes.error || subcategoriesRes.error) {
        const mapped = mapCategoryDbError(
          categoriesRes.error ?? subcategoriesRes.error,
          "category",
          t,
        );
        return { success: false, error: mapped };
      }

      categoryRows = categoriesRes.data ?? [];
      subcategoryRows = subcategoriesRes.data ?? [];

      const categoryIds = categoryRows.map((c) => c.id);
      const subcategoryIds = subcategoryRows.map((s) => s.id);

      const [catSvcCounts, catProvCounts, subSvcCounts] = await Promise.all([
        countByColumnValuesExactHead(
          supabase,
          { table: "services", column: "category_id" },
          categoryIds,
        ),
        countByColumnValuesExactHead(
          supabase,
          { table: "provider_profiles", column: "primary_category_id" },
          categoryIds,
        ),
        countByColumnValuesExactHead(
          supabase,
          { table: "services", column: "subcategory_id" },
          subcategoryIds,
        ),
      ]);

      for (const [id, count] of catSvcCounts) {
        serviceCountByCategory.set(id, count);
      }
      for (const [id, count] of catProvCounts) {
        providerCountByCategory.set(id, count);
      }
      for (const [id, count] of subSvcCounts) {
        serviceCountBySubcategory.set(id, count);
      }
    }

    const subcategoriesByCategoryId = new Map<
      string,
      AdminSubcategoryRecord[]
    >();

    for (const subRow of subcategoryRows) {
      const mappedSub = mapSubcategoryRow(
        subRow,
        serviceCountBySubcategory.get(subRow.id) ?? 0,
      );
      const list = subcategoriesByCategoryId.get(subRow.category_id);
      if (list) {
        list.push(mappedSub);
      } else {
        subcategoriesByCategoryId.set(subRow.category_id, [mappedSub]);
      }
    }

    const categories: AdminCategoryRecord[] = categoryRows.map((catRow) => {
      const childSubs = (subcategoriesByCategoryId.get(catRow.id) ?? [])
        .slice()
        .sort((a, b) =>
          a.sortOrder !== b.sortOrder
            ? a.sortOrder - b.sortOrder
            : a.nameEn.localeCompare(b.nameEn),
        );
      return mapCategoryRow(
        catRow,
        childSubs,
        serviceCountByCategory.get(catRow.id) ?? 0,
        providerCountByCategory.get(catRow.id) ?? 0,
      );
    });

    const summedServices = categories.reduce(
      (sum, c) => sum + c.servicesCount,
      0,
    );
    const totalLinkedServices =
      typeof totalServicesRes.count === "number"
        ? totalServicesRes.count
        : summedServices;

    const stats: AdminCategoryStats = {
      totalCategories: categories.length,
      activeCategories: categories.filter((c) => c.isActive).length,
      inactiveCategories: categories.filter((c) => !c.isActive).length,
      totalSubcategories: subcategoryRows.length,
      activeSubcategories: subcategoryRows.filter((s) => s.is_active).length,
      totalLinkedServices,
    };

    return {
      success: true,
      data: {
        categories,
        stats,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.loadError"),
      },
    };
  }
}

/**
 * Creates a new marketplace category. Strictly authorized for admins.
 */
export async function createAdminCategoryAction(
  rawInput: AdminCategoryMutationInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminCategoryRecord>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const schema = createCategoryFormSchema(validationMessages);
  const parsed = schema.safeParse({
    slug: rawInput.slug ?? "",
    nameAr: rawInput.nameAr ?? "",
    nameEn: rawInput.nameEn ?? "",
    descriptionAr: rawInput.descriptionAr ?? "",
    descriptionEn: rawInput.descriptionEn ?? "",
    iconName: rawInput.iconName ?? "",
    sortOrder: rawInput.sortOrder ?? 0,
    isActive: Boolean(rawInput.isActive),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const values = parsed.data;

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("categories")
      .insert({
        slug: values.slug,
        name_ar: values.nameAr,
        name_en: values.nameEn,
        description_ar: values.descriptionAr || null,
        description_en: values.descriptionEn || null,
        icon_name: values.iconName || null,
        sort_order: values.sortOrder,
        is_active: values.isActive,
      })
      .select("*")
      .single<CategoryRow>();

    if (error || !data) {
      return {
        success: false,
        error: mapCategoryDbError(error, "category", t),
      };
    }

    revalidateCategoryAdminAndPublicPaths([data.slug]);

    return {
      success: true,
      data: mapCategoryRow(data, [], 0, 0),
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Updates an existing category's names, descriptions, icon, slug, sort order,
 * or active status while keeping all linked services and subcategories intact.
 */
export async function updateAdminCategoryAction(
  rawInput: UpdateAdminCategoryInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminCategoryRecord>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsedId = uuidParamSchema.safeParse(rawInput.categoryId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
        message: t("feedback.notFound"),
      },
    };
  }

  const schema = createCategoryFormSchema(validationMessages);
  const parsed = schema.safeParse({
    slug: rawInput.slug ?? "",
    nameAr: rawInput.nameAr ?? "",
    nameEn: rawInput.nameEn ?? "",
    descriptionAr: rawInput.descriptionAr ?? "",
    descriptionEn: rawInput.descriptionEn ?? "",
    iconName: rawInput.iconName ?? "",
    sortOrder: rawInput.sortOrder ?? 0,
    isActive: Boolean(rawInput.isActive),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const categoryId = parsedId.data;
  const values = parsed.data;

  try {
    const supabase = await createSupabaseServerClient();

    const { data: existing, error: fetchError } = await supabase
      .from("categories")
      .select("id, slug")
      .eq("id", categoryId)
      .maybeSingle<Pick<CategoryRow, "id" | "slug">>();

    if (fetchError) {
      return {
        success: false,
        error: mapCategoryDbError(fetchError, "category", t),
      };
    }

    if (!existing) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    const { data: updated, error: updateError } = await supabase
      .from("categories")
      .update({
        slug: values.slug,
        name_ar: values.nameAr,
        name_en: values.nameEn,
        description_ar: values.descriptionAr || null,
        description_en: values.descriptionEn || null,
        icon_name: values.iconName || null,
        sort_order: values.sortOrder,
        is_active: values.isActive,
      })
      .eq("id", categoryId)
      .select("*")
      .single<CategoryRow>();

    if (updateError || !updated) {
      return {
        success: false,
        error: mapCategoryDbError(updateError, "category", t),
      };
    }

    const hydrated = await hydrateAdminCategoryRecord(supabase, updated);

    revalidateCategoryAdminAndPublicPaths([existing.slug, updated.slug]);

    return {
      success: true,
      data: hydrated,
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Activates or deactivates a category without altering any existing service
 * or subcategory foreign-key relationships.
 */
export async function toggleCategoryActiveStatusAction(
  rawInput: ToggleCategoryStatusInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminCategoryRecord>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsed = createToggleStatusSchema(validationMessages).safeParse({
    id: rawInput.categoryId,
    isActive: Boolean(rawInput.isActive),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
      },
    };
  }

  const { id: categoryId, isActive } = parsed.data;

  try {
    const supabase = await createSupabaseServerClient();

    const { data: updated, error } = await supabase
      .from("categories")
      .update({ is_active: isActive })
      .eq("id", categoryId)
      .select("*")
      .maybeSingle<CategoryRow>();

    if (error) {
      return {
        success: false,
        error: mapCategoryDbError(error, "category", t),
      };
    }

    if (!updated) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    const hydrated = await hydrateAdminCategoryRecord(supabase, updated);

    revalidateCategoryAdminAndPublicPaths([updated.slug]);

    return {
      success: true,
      data: hydrated,
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Safely reassigns all services and primary provider categories from a source
 * category to an active target category (and optional subcategory belonging to
 * that target category), keeping composite FK constraints valid.
 */
export async function reassignCategoryServicesAction(
  rawInput: ReassignCategoryServicesInput,
  localeInput?: Locale,
): Promise<ActionResult<ReassignCategoryServicesResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsed = createReassignCategoryServicesSchema(
    validationMessages,
  ).safeParse(rawInput);

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const { sourceCategoryId, targetCategoryId, targetSubcategoryId } =
    parsed.data;

  try {
    const supabase = await createSupabaseServerClient();

    const [sourceRes, targetRes] = await Promise.all([
      supabase
        .from("categories")
        .select("id, slug")
        .eq("id", sourceCategoryId)
        .maybeSingle<Pick<CategoryRow, "id" | "slug">>(),
      supabase
        .from("categories")
        .select("id, slug, is_active")
        .eq("id", targetCategoryId)
        .maybeSingle<Pick<CategoryRow, "id" | "slug" | "is_active">>(),
    ]);

    if (sourceRes.error || targetRes.error) {
      return {
        success: false,
        error: mapCategoryDbError(
          sourceRes.error ?? targetRes.error,
          "category",
          t,
        ),
      };
    }

    if (!sourceRes.data) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    if (!targetRes.data || !targetRes.data.is_active) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.INVALID_REASSIGN_TARGET,
          message: t("feedback.invalidReassignTarget"),
        },
      };
    }

    let resolvedSubcategoryId: string | null = null;
    if (targetSubcategoryId) {
      const { data: targetSub, error: subErr } = await supabase
        .from("subcategories")
        .select("id, category_id, is_active")
        .eq("id", targetSubcategoryId)
        .maybeSingle<
          Pick<SubcategoryRow, "id" | "category_id" | "is_active">
        >();

      if (
        subErr ||
        !targetSub ||
        targetSub.category_id !== targetRes.data.id ||
        !targetSub.is_active
      ) {
        return {
          success: false,
          error: {
            code: CATEGORY_MANAGEMENT_ERROR_CODES.INVALID_REASSIGN_TARGET,
            message: t("feedback.invalidReassignSubcategoryTarget"),
          },
        };
      }

      resolvedSubcategoryId = targetSub.id;
    }

    const { servicesCount, providersCount } = await getCategoryDependencyCounts(
      supabase,
      sourceCategoryId,
    );

    if (servicesCount > 0) {
      const { error: serviceUpdateError } = await supabase
        .from("services")
        .update({
          category_id: targetRes.data.id,
          subcategory_id: resolvedSubcategoryId,
        })
        .eq("category_id", sourceCategoryId);

      if (serviceUpdateError) {
        return {
          success: false,
          error: mapCategoryDbError(serviceUpdateError, "category", t),
        };
      }
    }

    if (providersCount > 0) {
      const { error: providerUpdateError } = await supabase
        .from("provider_profiles")
        .update({
          primary_category_id: targetRes.data.id,
        })
        .eq("primary_category_id", sourceCategoryId);

      if (providerUpdateError) {
        return {
          success: false,
          error: mapCategoryDbError(providerUpdateError, "category", t),
        };
      }
    }

    revalidateCategoryAdminAndPublicPaths([
      sourceRes.data.slug,
      targetRes.data.slug,
    ]);

    return {
      success: true,
      data: {
        sourceCategoryId,
        targetCategoryId: targetRes.data.id,
        targetSubcategoryId: resolvedSubcategoryId,
        reassignedServicesCount: servicesCount,
        reassignedProvidersCount: providersCount,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Deletes a category ONLY when no services or subcategories depend on it, OR
 * after safely reassigning all dependent services and providers to an active
 * destination category first.
 */
export async function deleteAdminCategoryAction(
  rawInput: DeleteAdminCategoryInput,
  localeInput?: Locale,
): Promise<ActionResult<DeleteAdminCategoryResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsed = createDeleteCategorySchema(validationMessages).safeParse(
    rawInput,
  );
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const { categoryId, reassignToCategoryId, reassignToSubcategoryId } =
    parsed.data;

  try {
    const supabase = await createSupabaseServerClient();

    const { data: existingCat, error: fetchError } = await supabase
      .from("categories")
      .select("id, slug")
      .eq("id", categoryId)
      .maybeSingle<Pick<CategoryRow, "id" | "slug">>();

    if (fetchError) {
      return {
        success: false,
        error: mapCategoryDbError(fetchError, "category", t),
      };
    }

    if (!existingCat) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    const { servicesCount, providersCount, subcategoriesCount } =
      await getCategoryDependencyCounts(supabase, categoryId);

    // Block unsafe deletion when referenced by services or subcategories without reassignment
    if (
      (servicesCount > 0 || subcategoriesCount > 0) &&
      !reassignToCategoryId
    ) {
      if (servicesCount > 0) {
        return {
          success: false,
          error: {
            code: CATEGORY_MANAGEMENT_ERROR_CODES.CATEGORY_HAS_SERVICES,
            message: t("feedback.categoryHasServices", { count: servicesCount }),
          },
        };
      }
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.CATEGORY_HAS_SUBCATEGORIES,
          message: t("feedback.categoryHasSubcategories", {
            count: subcategoriesCount,
          }),
        },
      };
    }

    const slugsToRevalidate = [existingCat.slug];
    let reassignedServicesCount = 0;
    let reassignedProvidersCount = 0;
    let deletedSubcategoriesCount = 0;

    if (reassignToCategoryId) {
      const { data: targetCat, error: targetErr } = await supabase
        .from("categories")
        .select("id, slug, is_active")
        .eq("id", reassignToCategoryId)
        .maybeSingle<Pick<CategoryRow, "id" | "slug" | "is_active">>();

      if (targetErr || !targetCat || !targetCat.is_active) {
        return {
          success: false,
          error: {
            code: CATEGORY_MANAGEMENT_ERROR_CODES.INVALID_REASSIGN_TARGET,
            message: t("feedback.invalidReassignTarget"),
          },
        };
      }

      let resolvedSubId: string | null = null;
      if (reassignToSubcategoryId) {
        const { data: targetSub, error: subErr } = await supabase
          .from("subcategories")
          .select("id, category_id, is_active")
          .eq("id", reassignToSubcategoryId)
          .maybeSingle<
            Pick<SubcategoryRow, "id" | "category_id" | "is_active">
          >();

        if (
          subErr ||
          !targetSub ||
          targetSub.category_id !== targetCat.id ||
          !targetSub.is_active
        ) {
          return {
            success: false,
            error: {
              code: CATEGORY_MANAGEMENT_ERROR_CODES.INVALID_REASSIGN_TARGET,
              message: t("feedback.invalidReassignSubcategoryTarget"),
            },
          };
        }
        resolvedSubId = targetSub.id;
      }

      if (servicesCount > 0) {
        const { error: reassignServicesErr } = await supabase
          .from("services")
          .update({
            category_id: targetCat.id,
            subcategory_id: resolvedSubId,
          })
          .eq("category_id", categoryId);

        if (reassignServicesErr) {
          return {
            success: false,
            error: mapCategoryDbError(reassignServicesErr, "category", t),
          };
        }
        reassignedServicesCount = servicesCount;
      }

      if (providersCount > 0) {
        const { error: reassignProvidersErr } = await supabase
          .from("provider_profiles")
          .update({
            primary_category_id: targetCat.id,
          })
          .eq("primary_category_id", categoryId);

        if (reassignProvidersErr) {
          return {
            success: false,
            error: mapCategoryDbError(reassignProvidersErr, "category", t),
          };
        }
        reassignedProvidersCount = providersCount;
      }

      if (subcategoriesCount > 0) {
        const { count: remainingServices } = await supabase
          .from("services")
          .select("id", { count: "exact", head: true })
          .eq("category_id", categoryId);

        if ((remainingServices ?? 0) > 0) {
          return {
            success: false,
            error: {
              code: CATEGORY_MANAGEMENT_ERROR_CODES.CATEGORY_HAS_SERVICES,
              message: t("feedback.categoryHasServices", {
                count: remainingServices ?? 0,
              }),
            },
          };
        }

        const { error: deleteSubsErr } = await supabase
          .from("subcategories")
          .delete()
          .eq("category_id", categoryId);

        if (deleteSubsErr) {
          return {
            success: false,
            error: mapCategoryDbError(deleteSubsErr, "subcategory", t),
          };
        }
        deletedSubcategoriesCount = subcategoriesCount;
      }

      slugsToRevalidate.push(targetCat.slug);
    }

    const { error: deleteCategoryError } = await supabase
      .from("categories")
      .delete()
      .eq("id", categoryId);

    if (deleteCategoryError) {
      return {
        success: false,
        error: mapCategoryDbError(deleteCategoryError, "category", t),
      };
    }

    revalidateCategoryAdminAndPublicPaths(slugsToRevalidate);

    return {
      success: true,
      data: {
        deletedCategoryId: categoryId,
        reassignedServicesCount,
        reassignedProvidersCount,
        deletedSubcategoriesCount,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Creates a new subcategory under a verified parent category.
 */
export async function createAdminSubcategoryAction(
  rawInput: AdminSubcategoryMutationInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminSubcategoryRecord>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const schema = createSubcategoryFormSchema(validationMessages);
  const parsed = schema.safeParse({
    categoryId: rawInput.categoryId ?? "",
    slug: rawInput.slug ?? "",
    nameAr: rawInput.nameAr ?? "",
    nameEn: rawInput.nameEn ?? "",
    descriptionAr: rawInput.descriptionAr ?? "",
    descriptionEn: rawInput.descriptionEn ?? "",
    iconName: rawInput.iconName ?? "",
    sortOrder: rawInput.sortOrder ?? 0,
    isActive: Boolean(rawInput.isActive),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const values = parsed.data;

  try {
    const supabase = await createSupabaseServerClient();

    const { data: parentCat, error: parentErr } = await supabase
      .from("categories")
      .select("id, slug")
      .eq("id", values.categoryId)
      .maybeSingle<Pick<CategoryRow, "id" | "slug">>();

    if (parentErr) {
      return {
        success: false,
        error: mapCategoryDbError(parentErr, "category", t),
      };
    }

    if (!parentCat) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.PARENT_NOT_FOUND,
          message: t("feedback.parentNotFound"),
        },
      };
    }

    const { data: created, error: insertError } = await supabase
      .from("subcategories")
      .insert({
        category_id: parentCat.id,
        slug: values.slug,
        name_ar: values.nameAr,
        name_en: values.nameEn,
        description_ar: values.descriptionAr || null,
        description_en: values.descriptionEn || null,
        icon_name: values.iconName || null,
        sort_order: values.sortOrder,
        is_active: values.isActive,
      })
      .select("*")
      .single<SubcategoryRow>();

    if (insertError || !created) {
      return {
        success: false,
        error: mapCategoryDbError(insertError, "subcategory", t),
      };
    }

    revalidateCategoryAdminAndPublicPaths([parentCat.slug]);

    return {
      success: true,
      data: mapSubcategoryRow(created, 0),
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Updates an existing subcategory. Prevents changing `categoryId` if any
 * services reference this subcategory so composite FK relationships remain valid.
 */
export async function updateAdminSubcategoryAction(
  rawInput: UpdateAdminSubcategoryInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminSubcategoryRecord>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsedId = uuidParamSchema.safeParse(rawInput.subcategoryId);
  if (!parsedId.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
        message: t("feedback.notFound"),
      },
    };
  }

  const schema = createSubcategoryFormSchema(validationMessages);
  const parsed = schema.safeParse({
    categoryId: rawInput.categoryId ?? "",
    slug: rawInput.slug ?? "",
    nameAr: rawInput.nameAr ?? "",
    nameEn: rawInput.nameEn ?? "",
    descriptionAr: rawInput.descriptionAr ?? "",
    descriptionEn: rawInput.descriptionEn ?? "",
    iconName: rawInput.iconName ?? "",
    sortOrder: rawInput.sortOrder ?? 0,
    isActive: Boolean(rawInput.isActive),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const subcategoryId = parsedId.data;
  const values = parsed.data;

  try {
    const supabase = await createSupabaseServerClient();

    const { data: existing, error: fetchErr } = await supabase
      .from("subcategories")
      .select("id, category_id")
      .eq("id", subcategoryId)
      .maybeSingle<Pick<SubcategoryRow, "id" | "category_id">>();

    if (fetchErr) {
      return {
        success: false,
        error: mapCategoryDbError(fetchErr, "subcategory", t),
      };
    }

    if (!existing) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    const { count: linkedServicesCount } = await supabase
      .from("services")
      .select("id", { count: "exact", head: true })
      .eq("subcategory_id", subcategoryId);

    const servicesCount = linkedServicesCount ?? 0;

    if (existing.category_id !== values.categoryId && servicesCount > 0) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.SUBCATEGORY_HAS_SERVICES,
          message: t("feedback.subcategoryMoveBlockedByServices", {
            count: servicesCount,
          }),
          fieldErrors: {
            categoryId: [
              t("feedback.subcategoryMoveBlockedByServices", {
                count: servicesCount,
              }),
            ],
          },
        },
      };
    }

    const { data: targetParent, error: parentErr } = await supabase
      .from("categories")
      .select("id, slug")
      .eq("id", values.categoryId)
      .maybeSingle<Pick<CategoryRow, "id" | "slug">>();

    if (parentErr) {
      return {
        success: false,
        error: mapCategoryDbError(parentErr, "category", t),
      };
    }

    if (!targetParent) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.PARENT_NOT_FOUND,
          message: t("feedback.parentNotFound"),
        },
      };
    }

    const { data: updated, error: updateErr } = await supabase
      .from("subcategories")
      .update({
        category_id: targetParent.id,
        slug: values.slug,
        name_ar: values.nameAr,
        name_en: values.nameEn,
        description_ar: values.descriptionAr || null,
        description_en: values.descriptionEn || null,
        icon_name: values.iconName || null,
        sort_order: values.sortOrder,
        is_active: values.isActive,
      })
      .eq("id", subcategoryId)
      .select("*")
      .single<SubcategoryRow>();

    if (updateErr || !updated) {
      return {
        success: false,
        error: mapCategoryDbError(updateErr, "subcategory", t),
      };
    }

    const slugs = [targetParent.slug];
    if (existing.category_id !== targetParent.id) {
      const { data: oldParent } = await supabase
        .from("categories")
        .select("slug")
        .eq("id", existing.category_id)
        .maybeSingle<Pick<CategoryRow, "slug">>();
      if (oldParent?.slug) {
        slugs.push(oldParent.slug);
      }
    }

    revalidateCategoryAdminAndPublicPaths(slugs);

    return {
      success: true,
      data: mapSubcategoryRow(updated, servicesCount),
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Activates or deactivates a subcategory without modifying service links.
 */
export async function toggleSubcategoryActiveStatusAction(
  rawInput: ToggleSubcategoryStatusInput,
  localeInput?: Locale,
): Promise<ActionResult<AdminSubcategoryRecord>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsed = createToggleStatusSchema(validationMessages).safeParse({
    id: rawInput.subcategoryId,
    isActive: Boolean(rawInput.isActive),
  });

  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
      },
    };
  }

  const { id: subcategoryId, isActive } = parsed.data;

  try {
    const supabase = await createSupabaseServerClient();

    const { data: updated, error } = await supabase
      .from("subcategories")
      .update({ is_active: isActive })
      .eq("id", subcategoryId)
      .select("*")
      .maybeSingle<SubcategoryRow>();

    if (error) {
      return {
        success: false,
        error: mapCategoryDbError(error, "subcategory", t),
      };
    }

    if (!updated) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    const [{ count: servicesCount }, { data: parentCat }] = await Promise.all([
      supabase
        .from("services")
        .select("id", { count: "exact", head: true })
        .eq("subcategory_id", subcategoryId),
      supabase
        .from("categories")
        .select("slug")
        .eq("id", updated.category_id)
        .maybeSingle<Pick<CategoryRow, "slug">>(),
    ]);

    revalidateCategoryAdminAndPublicPaths(
      parentCat?.slug ? [parentCat.slug] : [],
    );

    return {
      success: true,
      data: mapSubcategoryRow(updated, servicesCount ?? 0),
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}

/**
 * Deletes a subcategory ONLY when unreferenced by services, OR after safely
 * reassigning services to a sibling active subcategory or clearing their
 * optional subcategory reference while preserving their parent category.
 */
export async function deleteAdminSubcategoryAction(
  rawInput: DeleteAdminSubcategoryInput,
  localeInput?: Locale,
): Promise<ActionResult<DeleteAdminSubcategoryResult>> {
  const locale = resolveSafeLocale(localeInput);
  const auth = await authorizeAdminActor(locale);
  if (!auth.ok) {
    return auth.result;
  }

  const [t, validationMessages] = await Promise.all([
    getTranslations({ locale, namespace: "AdminCategories" }),
    getServerCategoryValidationMessages(locale),
  ]);

  const parsed = createDeleteSubcategorySchema(validationMessages).safeParse(
    rawInput,
  );
  if (!parsed.success) {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.VALIDATION_ERROR,
        message:
          parsed.error.issues[0]?.message ?? t("feedback.validationError"),
        fieldErrors: formatZodFieldErrors(parsed.error),
      },
    };
  }

  const { subcategoryId, reassignToSubcategoryId, clearSubcategoryReference } =
    parsed.data;

  try {
    const supabase = await createSupabaseServerClient();

    const { data: existingSub, error: fetchErr } = await supabase
      .from("subcategories")
      .select("id, category_id")
      .eq("id", subcategoryId)
      .maybeSingle<Pick<SubcategoryRow, "id" | "category_id">>();

    if (fetchErr) {
      return {
        success: false,
        error: mapCategoryDbError(fetchErr, "subcategory", t),
      };
    }

    if (!existingSub) {
      return {
        success: false,
        error: {
          code: CATEGORY_MANAGEMENT_ERROR_CODES.NOT_FOUND,
          message: t("feedback.notFound"),
        },
      };
    }

    const { count: linkedCount } = await supabase
      .from("services")
      .select("id", { count: "exact", head: true })
      .eq("subcategory_id", subcategoryId);

    const servicesCount = linkedCount ?? 0;
    let reassignedServicesCount = 0;

    if (servicesCount > 0) {
      if (reassignToSubcategoryId) {
        const { data: targetSub, error: targetErr } = await supabase
          .from("subcategories")
          .select("id, category_id, is_active")
          .eq("id", reassignToSubcategoryId)
          .maybeSingle<
            Pick<SubcategoryRow, "id" | "category_id" | "is_active">
          >();

        if (
          targetErr ||
          !targetSub ||
          targetSub.category_id !== existingSub.category_id ||
          !targetSub.is_active
        ) {
          return {
            success: false,
            error: {
              code: CATEGORY_MANAGEMENT_ERROR_CODES.INVALID_REASSIGN_TARGET,
              message: t("feedback.invalidReassignSubcategoryTarget"),
            },
          };
        }

        const { error: reassignErr } = await supabase
          .from("services")
          .update({ subcategory_id: targetSub.id })
          .eq("subcategory_id", subcategoryId);

        if (reassignErr) {
          return {
            success: false,
            error: mapCategoryDbError(reassignErr, "subcategory", t),
          };
        }
        reassignedServicesCount = servicesCount;
      } else if (clearSubcategoryReference) {
        const { error: clearErr } = await supabase
          .from("services")
          .update({ subcategory_id: null })
          .eq("subcategory_id", subcategoryId);

        if (clearErr) {
          return {
            success: false,
            error: mapCategoryDbError(clearErr, "subcategory", t),
          };
        }
        reassignedServicesCount = servicesCount;
      } else {
        return {
          success: false,
          error: {
            code: CATEGORY_MANAGEMENT_ERROR_CODES.SUBCATEGORY_HAS_SERVICES,
            message: t("feedback.subcategoryHasServices", {
              count: servicesCount,
            }),
          },
        };
      }
    }

    const [{ error: deleteErr }, { data: parentCat }] = await Promise.all([
      supabase.from("subcategories").delete().eq("id", subcategoryId),
      supabase
        .from("categories")
        .select("slug")
        .eq("id", existingSub.category_id)
        .maybeSingle<Pick<CategoryRow, "slug">>(),
    ]);

    if (deleteErr) {
      return {
        success: false,
        error: mapCategoryDbError(deleteErr, "subcategory", t),
      };
    }

    revalidateCategoryAdminAndPublicPaths(
      parentCat?.slug ? [parentCat.slug] : [],
    );

    return {
      success: true,
      data: {
        deletedSubcategoryId: subcategoryId,
        reassignedServicesCount,
      },
    };
  } catch {
    return {
      success: false,
      error: {
        code: CATEGORY_MANAGEMENT_ERROR_CODES.SERVER_ERROR,
        message: t("feedback.genericError"),
      },
    };
  }
}
