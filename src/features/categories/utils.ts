import type { CategoryRow, Locale, SubcategoryRow } from "@/types";
import type {
  CategoryItem,
  CategoryWithSubcategories,
  SubcategoryItem,
} from "./types";

export function mapCategoryRowToItem(row: CategoryRow): CategoryItem {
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
  };
}

export function mapSubcategoryRowToItem(row: SubcategoryRow): SubcategoryItem {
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
  };
}

/**
 * Pure transformation that filters active/inactive categories, sorts categories
 * and subcategories by `sortOrder ASC`, and associates subcategories with their
 * parent category (gracefully yielding `subcategories: []` for categories
 * without subcategories).
 */
export function assembleCategoriesWithSubcategories(
  categories: readonly CategoryItem[],
  subcategories: readonly SubcategoryItem[],
  options: { activeOnly?: boolean } = { activeOnly: true },
): readonly CategoryWithSubcategories[] {
  const activeOnly = options.activeOnly ?? true;

  const filteredCategories = categories
    .filter((cat) => (activeOnly ? cat.isActive : true))
    .slice()
    .sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return a.nameEn.localeCompare(b.nameEn);
    });

  const subByCategoryId = new Map<string, SubcategoryItem[]>();

  for (const sub of subcategories) {
    if (activeOnly && !sub.isActive) {
      continue;
    }
    const existing = subByCategoryId.get(sub.categoryId);
    if (existing) {
      existing.push(sub);
    } else {
      subByCategoryId.set(sub.categoryId, [sub]);
    }
  }

  return filteredCategories.map((cat) => {
    const associatedSubs = (subByCategoryId.get(cat.id) ?? [])
      .slice()
      .sort((a, b) => {
        if (a.sortOrder !== b.sortOrder) {
          return a.sortOrder - b.sortOrder;
        }
        return a.nameEn.localeCompare(b.nameEn);
      });

    return {
      ...cat,
      subcategories: associatedSubs,
    };
  });
}

export function resolveLocalizedCategoryText(
  item: {
    nameAr: string;
    nameEn: string;
    descriptionAr: string | null;
    descriptionEn: string | null;
  },
  locale: Locale,
): { name: string; description: string | null } {
  const name = locale === "ar" ? item.nameAr : item.nameEn;
  const description =
    locale === "ar"
      ? item.descriptionAr || item.descriptionEn
      : item.descriptionEn || item.descriptionAr;

  return { name, description };
}
