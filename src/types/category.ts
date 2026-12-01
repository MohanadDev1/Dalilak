/**
 * Administrative Categories & Subcategories Management Types (Task T-026).
 * Defines safe DTOs, filter types, validation messages, and mutation payloads
 * for managing bilingual marketplace categories and preserving service links.
 */

export type CategoryStatusFilter = "all" | "active" | "inactive";

export type CategoryManagementErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "PARENT_NOT_FOUND"
  | "SLUG_CONFLICT"
  | "NAME_AR_CONFLICT"
  | "NAME_EN_CONFLICT"
  | "CATEGORY_HAS_SERVICES"
  | "CATEGORY_HAS_PROVIDERS"
  | "CATEGORY_HAS_SUBCATEGORIES"
  | "SUBCATEGORY_HAS_SERVICES"
  | "INVALID_REASSIGN_TARGET"
  | "SAME_REASSIGN_TARGET"
  | "SUPABASE_NOT_CONFIGURED"
  | "SERVER_ERROR";

export interface AdminSubcategoryRecord {
  id: string;
  categoryId: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  iconName: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  servicesCount: number;
}

export interface AdminCategoryRecord {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string | null;
  descriptionEn: string | null;
  iconName: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  servicesCount: number;
  providersCount: number;
  subcategories: AdminSubcategoryRecord[];
}

export interface AdminCategoryStats {
  totalCategories: number;
  activeCategories: number;
  inactiveCategories: number;
  totalSubcategories: number;
  activeSubcategories: number;
  totalLinkedServices: number;
}

export interface AdminCategoriesOverviewData {
  categories: AdminCategoryRecord[];
  stats: AdminCategoryStats;
}

export interface AdminCategoryMutationInput {
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr?: string | null;
  descriptionEn?: string | null;
  iconName?: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface UpdateAdminCategoryInput extends AdminCategoryMutationInput {
  categoryId: string;
}

export interface AdminSubcategoryMutationInput {
  categoryId: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr?: string | null;
  descriptionEn?: string | null;
  iconName?: string | null;
  sortOrder: number;
  isActive: boolean;
}

export interface UpdateAdminSubcategoryInput
  extends AdminSubcategoryMutationInput {
  subcategoryId: string;
}

export interface ToggleCategoryStatusInput {
  categoryId: string;
  isActive: boolean;
}

export interface ToggleSubcategoryStatusInput {
  subcategoryId: string;
  isActive: boolean;
}

export interface ReassignCategoryServicesInput {
  sourceCategoryId: string;
  targetCategoryId: string;
  targetSubcategoryId?: string | null;
}

export interface ReassignCategoryServicesResult {
  sourceCategoryId: string;
  targetCategoryId: string;
  targetSubcategoryId: string | null;
  reassignedServicesCount: number;
  reassignedProvidersCount: number;
}

export interface DeleteAdminCategoryInput {
  categoryId: string;
  reassignToCategoryId?: string | null;
  reassignToSubcategoryId?: string | null;
}

export interface DeleteAdminCategoryResult {
  deletedCategoryId: string;
  reassignedServicesCount: number;
  reassignedProvidersCount: number;
  deletedSubcategoriesCount: number;
}

export interface DeleteAdminSubcategoryInput {
  subcategoryId: string;
  reassignToSubcategoryId?: string | null;
  clearSubcategoryReference?: boolean;
}

export interface DeleteAdminSubcategoryResult {
  deletedSubcategoryId: string;
  reassignedServicesCount: number;
}

export interface SwapAdminCategoryOrderInput {
  firstCategoryId: string;
  secondCategoryId: string;
}

export interface SwapAdminCategoryOrderResult {
  firstCategoryId: string;
  firstSortOrder: number;
  secondCategoryId: string;
  secondSortOrder: number;
}

export interface CategoryValidationMessages {
  required: string;
  invalidId: string;
  slugInvalid: string;
  slugMinLength: string;
  slugMaxLength: string;
  nameMinLength: string;
  nameMaxLength: string;
  descriptionMaxLength: string;
  iconInvalid: string;
  sortOrderInvalid: string;
  parentCategoryRequired: string;
  sameReassignTarget: string;
  reassignCategoryRequired: string;
}
