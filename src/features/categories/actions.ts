"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";

import { getCurrentAuthUser } from "@/features/authentication";
import { DEFAULT_LOCALE, ROUTES } from "@/lib/constants";
import { isSupabaseConfigured } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase";
import type { CategoryRow, Locale, ProfileRow, SubcategoryRow } from "@/types";
import {
  type CategoryMutationInput,
  categoryMutationSchema,
  type SubcategoryMutationInput,
  subcategoryMutationSchema,
} from "./schemas";
import type {
  CategoryAdminActionResult,
  CategoryItem,
  SubcategoryItem,
} from "./types";
import { mapCategoryRowToItem, mapSubcategoryRowToItem } from "./utils";

/**
 * Verifies on the server that the current caller is an authenticated platform
 * administrator (`profiles.role === 'admin'` and `profiles.is_active === true`).
 * Database RLS (`public.is_admin()`) provides a second enforcement layer.
 */
async function verifyAdminAuthorization(): Promise<boolean> {
  if (!isSupabaseConfigured()) {
    return false;
  }

  const [supabase, authUser] = await Promise.all([
    createSupabaseServerClient(),
    getCurrentAuthUser(),
  ]);

  if (!authUser) {
    return false;
  }

  const { data: profile, error } = await supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", authUser.id)
    .maybeSingle<Pick<ProfileRow, "role" | "is_active">>();

  if (error || !profile || !profile.is_active) {
    return false;
  }

  return profile.role === "admin";
}

function revalidateCategoryPaths(slug?: string): void {
  revalidatePath(`/ar${ROUTES.categories}`);
  revalidatePath(`/en${ROUTES.categories}`);
  if (slug) {
    revalidatePath(`/ar${ROUTES.categories}/${slug}`);
    revalidatePath(`/en${ROUTES.categories}/${slug}`);
  }
}

/**
 * Administrative Server Action: Create a new Category.
 * Restricted strictly to authorized administrators (`role === 'admin'`).
 */
export async function createCategoryAdminAction(
  rawInput: CategoryMutationInput,
  locale: Locale = DEFAULT_LOCALE,
): Promise<CategoryAdminActionResult<CategoryItem>> {
  const tCat = await getTranslations({ locale, namespace: "Categories" });

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: tCat("adminErrors.supabaseNotConfigured"),
    };
  }

  const isAdmin = await verifyAdminAuthorization();
  if (!isAdmin) {
    return {
      success: false,
      error: tCat("adminErrors.unauthorized"),
    };
  }

  const parsed = categoryMutationSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? tCat("adminErrors.genericError"),
    };
  }

  const values = parsed.data;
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
    } as never)
    .select("*")
    .single<CategoryRow>();

  if (error || !data) {
    const isDuplicate = error?.code === "23505";
    return {
      success: false,
      error: isDuplicate
        ? tCat("adminErrors.slugConflict")
        : tCat("adminErrors.genericError"),
    };
  }

  revalidateCategoryPaths(data.slug);

  return {
    success: true,
    data: mapCategoryRowToItem(data),
  };
}

/**
 * Administrative Server Action: Update an existing Category.
 * Restricted strictly to authorized administrators (`role === 'admin'`).
 */
export async function updateCategoryAdminAction(
  categoryId: string,
  rawInput: CategoryMutationInput,
  locale: Locale = DEFAULT_LOCALE,
): Promise<CategoryAdminActionResult<CategoryItem>> {
  const tCat = await getTranslations({ locale, namespace: "Categories" });

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: tCat("adminErrors.supabaseNotConfigured"),
    };
  }

  const isAdmin = await verifyAdminAuthorization();
  if (!isAdmin) {
    return {
      success: false,
      error: tCat("adminErrors.unauthorized"),
    };
  }

  const parsed = categoryMutationSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? tCat("adminErrors.genericError"),
    };
  }

  const values = parsed.data;
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase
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
    } as never)
    .eq("id", categoryId)
    .select("*")
    .single<CategoryRow>();

  if (error || !data) {
    const isDuplicate = error?.code === "23505";
    return {
      success: false,
      error: isDuplicate
        ? tCat("adminErrors.slugConflict")
        : tCat("adminErrors.genericError"),
    };
  }

  revalidateCategoryPaths(data.slug);

  return {
    success: true,
    data: mapCategoryRowToItem(data),
  };
}

/**
 * Administrative Server Action: Activate or deactivate a Category.
 * Restricted strictly to authorized administrators (`role === 'admin'`).
 */
export async function setCategoryActiveStatusAdminAction(
  categoryId: string,
  isActive: boolean,
  locale: Locale = DEFAULT_LOCALE,
): Promise<CategoryAdminActionResult<CategoryItem>> {
  const tCat = await getTranslations({ locale, namespace: "Categories" });

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: tCat("adminErrors.supabaseNotConfigured"),
    };
  }

  const isAdmin = await verifyAdminAuthorization();
  if (!isAdmin) {
    return {
      success: false,
      error: tCat("adminErrors.unauthorized"),
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("categories")
    .update({ is_active: Boolean(isActive) } as never)
    .eq("id", categoryId)
    .select("*")
    .single<CategoryRow>();

  if (error || !data) {
    return {
      success: false,
      error: tCat("adminErrors.genericError"),
    };
  }

  revalidateCategoryPaths(data.slug);

  return {
    success: true,
    data: mapCategoryRowToItem(data),
  };
}

/**
 * Administrative Server Action: Delete a Category.
 * Restricted strictly to authorized administrators (`role === 'admin'`).
 */
export async function deleteCategoryAdminAction(
  categoryId: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<CategoryAdminActionResult> {
  const tCat = await getTranslations({ locale, namespace: "Categories" });

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: tCat("adminErrors.supabaseNotConfigured"),
    };
  }

  const isAdmin = await verifyAdminAuthorization();
  if (!isAdmin) {
    return {
      success: false,
      error: tCat("adminErrors.unauthorized"),
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("categories")
    .delete()
    .eq("id", categoryId);

  if (error) {
    const isForeignKeyRestriction = error.code === "23503";
    return {
      success: false,
      error: isForeignKeyRestriction
        ? tCat("adminErrors.categoryHasDependencies")
        : tCat("adminErrors.genericError"),
    };
  }

  revalidateCategoryPaths();

  return {
    success: true,
    data: undefined,
  };
}

/**
 * Administrative Server Action: Create a new Subcategory.
 * Restricted strictly to authorized administrators (`role === 'admin'`).
 */
export async function createSubcategoryAdminAction(
  rawInput: SubcategoryMutationInput,
  locale: Locale = DEFAULT_LOCALE,
): Promise<CategoryAdminActionResult<SubcategoryItem>> {
  const tCat = await getTranslations({ locale, namespace: "Categories" });

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: tCat("adminErrors.supabaseNotConfigured"),
    };
  }

  const isAdmin = await verifyAdminAuthorization();
  if (!isAdmin) {
    return {
      success: false,
      error: tCat("adminErrors.unauthorized"),
    };
  }

  const parsed = subcategoryMutationSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? tCat("adminErrors.genericError"),
    };
  }

  const values = parsed.data;
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase
    .from("subcategories")
    .insert({
      category_id: values.categoryId,
      slug: values.slug,
      name_ar: values.nameAr,
      name_en: values.nameEn,
      description_ar: values.descriptionAr || null,
      description_en: values.descriptionEn || null,
      icon_name: values.iconName || null,
      sort_order: values.sortOrder,
      is_active: values.isActive,
    } as never)
    .select("*")
    .single<SubcategoryRow>();

  if (error || !data) {
    const isDuplicate = error?.code === "23505";
    return {
      success: false,
      error: isDuplicate
        ? tCat("adminErrors.slugConflict")
        : tCat("adminErrors.genericError"),
    };
  }

  revalidateCategoryPaths();

  return {
    success: true,
    data: mapSubcategoryRowToItem(data),
  };
}

/**
 * Administrative Server Action: Update an existing Subcategory.
 * Restricted strictly to authorized administrators (`role === 'admin'`).
 */
export async function updateSubcategoryAdminAction(
  subcategoryId: string,
  rawInput: SubcategoryMutationInput,
  locale: Locale = DEFAULT_LOCALE,
): Promise<CategoryAdminActionResult<SubcategoryItem>> {
  const tCat = await getTranslations({ locale, namespace: "Categories" });

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: tCat("adminErrors.supabaseNotConfigured"),
    };
  }

  const isAdmin = await verifyAdminAuthorization();
  if (!isAdmin) {
    return {
      success: false,
      error: tCat("adminErrors.unauthorized"),
    };
  }

  const parsed = subcategoryMutationSchema.safeParse(rawInput);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message ?? tCat("adminErrors.genericError"),
    };
  }

  const values = parsed.data;
  const supabase = await createSupabaseServerClient();

  const { data, error } = await supabase
    .from("subcategories")
    .update({
      category_id: values.categoryId,
      slug: values.slug,
      name_ar: values.nameAr,
      name_en: values.nameEn,
      description_ar: values.descriptionAr || null,
      description_en: values.descriptionEn || null,
      icon_name: values.iconName || null,
      sort_order: values.sortOrder,
      is_active: values.isActive,
    } as never)
    .eq("id", subcategoryId)
    .select("*")
    .single<SubcategoryRow>();

  if (error || !data) {
    const isDuplicate = error?.code === "23505";
    return {
      success: false,
      error: isDuplicate
        ? tCat("adminErrors.slugConflict")
        : tCat("adminErrors.genericError"),
    };
  }

  revalidateCategoryPaths();

  return {
    success: true,
    data: mapSubcategoryRowToItem(data),
  };
}

/**
 * Administrative Server Action: Activate or deactivate a Subcategory.
 * Restricted strictly to authorized administrators (`role === 'admin'`).
 */
export async function setSubcategoryActiveStatusAdminAction(
  subcategoryId: string,
  isActive: boolean,
  locale: Locale = DEFAULT_LOCALE,
): Promise<CategoryAdminActionResult<SubcategoryItem>> {
  const tCat = await getTranslations({ locale, namespace: "Categories" });

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: tCat("adminErrors.supabaseNotConfigured"),
    };
  }

  const isAdmin = await verifyAdminAuthorization();
  if (!isAdmin) {
    return {
      success: false,
      error: tCat("adminErrors.unauthorized"),
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase
    .from("subcategories")
    .update({ is_active: Boolean(isActive) } as never)
    .eq("id", subcategoryId)
    .select("*")
    .single<SubcategoryRow>();

  if (error || !data) {
    return {
      success: false,
      error: tCat("adminErrors.genericError"),
    };
  }

  revalidateCategoryPaths();

  return {
    success: true,
    data: mapSubcategoryRowToItem(data),
  };
}

/**
 * Administrative Server Action: Delete a Subcategory.
 * Restricted strictly to authorized administrators (`role === 'admin'`).
 */
export async function deleteSubcategoryAdminAction(
  subcategoryId: string,
  locale: Locale = DEFAULT_LOCALE,
): Promise<CategoryAdminActionResult> {
  const tCat = await getTranslations({ locale, namespace: "Categories" });

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: tCat("adminErrors.supabaseNotConfigured"),
    };
  }

  const isAdmin = await verifyAdminAuthorization();
  if (!isAdmin) {
    return {
      success: false,
      error: tCat("adminErrors.unauthorized"),
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("subcategories")
    .delete()
    .eq("id", subcategoryId);

  if (error) {
    return {
      success: false,
      error: tCat("adminErrors.genericError"),
    };
  }

  revalidateCategoryPaths();

  return {
    success: true,
    data: undefined,
  };
}
