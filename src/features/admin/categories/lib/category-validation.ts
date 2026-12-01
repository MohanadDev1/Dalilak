import { z } from "zod";

import type {
  CategoryManagementErrorCode,
  CategoryValidationMessages,
} from "@/types";

export const CATEGORY_SLUG_REGEX = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const MIN_CATEGORY_SLUG_LENGTH = 2;
export const MAX_CATEGORY_SLUG_LENGTH = 80;
export const MIN_CATEGORY_NAME_LENGTH = 2;
export const MAX_CATEGORY_NAME_LENGTH = 120;
export const MAX_CATEGORY_DESCRIPTION_LENGTH = 600;
export const MIN_CATEGORY_SORT_ORDER = 0;
export const MAX_CATEGORY_SORT_ORDER = 9999;

/**
 * Icon identifiers supported by `@/features/categories/components/category-icon.tsx`.
 */
export const SUPPORTED_CATEGORY_ICONS = [
  "Layers",
  "GraduationCap",
  "Code",
  "BookOpen",
  "Palette",
  "Briefcase",
  "Smartphone",
  "Globe",
  "Layout",
  "BarChart3",
  "Cpu",
  "Compass",
  "Lightbulb",
  "ClipboardCheck",
  "Film",
  "Camera",
  "PenTool",
  "Languages",
  "Calculator",
  "FileSpreadsheet",
  "UserCheck",
  "Presentation",
  "LifeBuoy",
] as const;

export const CATEGORY_MANAGEMENT_ERROR_CODES: Record<
  CategoryManagementErrorCode,
  CategoryManagementErrorCode
> = {
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  VALIDATION_ERROR: "VALIDATION_ERROR",
  NOT_FOUND: "NOT_FOUND",
  PARENT_NOT_FOUND: "PARENT_NOT_FOUND",
  SLUG_CONFLICT: "SLUG_CONFLICT",
  NAME_AR_CONFLICT: "NAME_AR_CONFLICT",
  NAME_EN_CONFLICT: "NAME_EN_CONFLICT",
  CATEGORY_HAS_SERVICES: "CATEGORY_HAS_SERVICES",
  CATEGORY_HAS_PROVIDERS: "CATEGORY_HAS_PROVIDERS",
  CATEGORY_HAS_SUBCATEGORIES: "CATEGORY_HAS_SUBCATEGORIES",
  SUBCATEGORY_HAS_SERVICES: "SUBCATEGORY_HAS_SERVICES",
  INVALID_REASSIGN_TARGET: "INVALID_REASSIGN_TARGET",
  SAME_REASSIGN_TARGET: "SAME_REASSIGN_TARGET",
  SUPABASE_NOT_CONFIGURED: "SUPABASE_NOT_CONFIGURED",
  SERVER_ERROR: "SERVER_ERROR",
} as const;

const DEFAULT_MESSAGES: CategoryValidationMessages = {
  required: "This field is required.",
  invalidId: "Invalid identifier.",
  slugInvalid: "Slug must contain lowercase letters, numbers, and hyphens only.",
  slugMinLength: `Slug must be at least ${MIN_CATEGORY_SLUG_LENGTH} characters.`,
  slugMaxLength: `Slug cannot exceed ${MAX_CATEGORY_SLUG_LENGTH} characters.`,
  nameMinLength: `Name must be at least ${MIN_CATEGORY_NAME_LENGTH} characters.`,
  nameMaxLength: `Name cannot exceed ${MAX_CATEGORY_NAME_LENGTH} characters.`,
  descriptionMaxLength: `Description cannot exceed ${MAX_CATEGORY_DESCRIPTION_LENGTH} characters.`,
  iconInvalid: "Selected icon is not supported.",
  sortOrderInvalid: `Sort order must be an integer between ${MIN_CATEGORY_SORT_ORDER} and ${MAX_CATEGORY_SORT_ORDER}.`,
  parentCategoryRequired: "Please select a parent category.",
  sameReassignTarget:
    "Destination category must be different from the category being deleted.",
  reassignCategoryRequired:
    "Select a destination category to safely reassign linked services before deleting.",
};

function resolveMessages(
  messages?: Partial<CategoryValidationMessages>,
): CategoryValidationMessages {
  return {
    ...DEFAULT_MESSAGES,
    ...messages,
  };
}

/**
 * Generates a lowercase kebab-case slug suggestion from an English category name.
 */
export function slugifyCategoryName(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, MAX_CATEGORY_SLUG_LENGTH);
}

export const uuidParamSchema = z.string().trim().uuid();

function buildCategoryBaseFields(msg: CategoryValidationMessages) {
  return {
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .min(1, { message: msg.required })
      .min(MIN_CATEGORY_SLUG_LENGTH, { message: msg.slugMinLength })
      .max(MAX_CATEGORY_SLUG_LENGTH, { message: msg.slugMaxLength })
      .regex(CATEGORY_SLUG_REGEX, { message: msg.slugInvalid }),
    nameAr: z
      .string()
      .trim()
      .min(1, { message: msg.required })
      .min(MIN_CATEGORY_NAME_LENGTH, { message: msg.nameMinLength })
      .max(MAX_CATEGORY_NAME_LENGTH, { message: msg.nameMaxLength }),
    nameEn: z
      .string()
      .trim()
      .min(1, { message: msg.required })
      .min(MIN_CATEGORY_NAME_LENGTH, { message: msg.nameMinLength })
      .max(MAX_CATEGORY_NAME_LENGTH, { message: msg.nameMaxLength }),
    descriptionAr: z
      .string()
      .trim()
      .max(MAX_CATEGORY_DESCRIPTION_LENGTH, {
        message: msg.descriptionMaxLength,
      }),
    descriptionEn: z
      .string()
      .trim()
      .max(MAX_CATEGORY_DESCRIPTION_LENGTH, {
        message: msg.descriptionMaxLength,
      }),
    iconName: z
      .string()
      .trim()
      .refine(
        (val) =>
          val === "" ||
          (SUPPORTED_CATEGORY_ICONS as readonly string[]).includes(val),
        { message: msg.iconInvalid },
      ),
    sortOrder: z.coerce
      .number({ invalid_type_error: msg.sortOrderInvalid })
      .int({ message: msg.sortOrderInvalid })
      .min(MIN_CATEGORY_SORT_ORDER, { message: msg.sortOrderInvalid })
      .max(MAX_CATEGORY_SORT_ORDER, { message: msg.sortOrderInvalid }),
    isActive: z.boolean(),
  };
}

export function createCategoryFormSchema(
  messages?: Partial<CategoryValidationMessages>,
) {
  const msg = resolveMessages(messages);
  return z.object(buildCategoryBaseFields(msg));
}

export type CategoryFormValues = z.infer<
  ReturnType<typeof createCategoryFormSchema>
>;

export function createSubcategoryFormSchema(
  messages?: Partial<CategoryValidationMessages>,
) {
  const msg = resolveMessages(messages);
  return z.object({
    categoryId: z
      .string()
      .trim()
      .min(1, { message: msg.parentCategoryRequired })
      .uuid({ message: msg.invalidId }),
    ...buildCategoryBaseFields(msg),
  });
}

export type SubcategoryFormValues = z.infer<
  ReturnType<typeof createSubcategoryFormSchema>
>;

export function createToggleStatusSchema(
  messages?: Partial<CategoryValidationMessages>,
) {
  const msg = resolveMessages(messages);
  return z.object({
    id: z.string().trim().uuid({ message: msg.invalidId }),
    isActive: z.boolean(),
  });
}

export function createReassignCategoryServicesSchema(
  messages?: Partial<CategoryValidationMessages>,
) {
  const msg = resolveMessages(messages);
  return z
    .object({
      sourceCategoryId: z.string().trim().uuid({ message: msg.invalidId }),
      targetCategoryId: z
        .string()
        .trim()
        .min(1, { message: msg.reassignCategoryRequired })
        .uuid({ message: msg.invalidId }),
      targetSubcategoryId: z
        .string()
        .trim()
        .optional()
        .nullable()
        .transform((val) => (!val || val === "none" ? null : val))
        .refine(
          (val) => val === null || uuidParamSchema.safeParse(val).success,
          { message: msg.invalidId },
        ),
    })
    .refine((data) => data.sourceCategoryId !== data.targetCategoryId, {
      path: ["targetCategoryId"],
      message: msg.sameReassignTarget,
    });
}

export function createDeleteCategorySchema(
  messages?: Partial<CategoryValidationMessages>,
) {
  const msg = resolveMessages(messages);
  return z
    .object({
      categoryId: z.string().trim().uuid({ message: msg.invalidId }),
      reassignToCategoryId: z
        .string()
        .trim()
        .optional()
        .nullable()
        .transform((val) => (!val || val === "none" ? null : val))
        .refine(
          (val) => val === null || uuidParamSchema.safeParse(val).success,
          { message: msg.invalidId },
        ),
      reassignToSubcategoryId: z
        .string()
        .trim()
        .optional()
        .nullable()
        .transform((val) => (!val || val === "none" ? null : val))
        .refine(
          (val) => val === null || uuidParamSchema.safeParse(val).success,
          { message: msg.invalidId },
        ),
    })
    .refine(
      (data) =>
        !data.reassignToCategoryId ||
        data.reassignToCategoryId !== data.categoryId,
      {
        path: ["reassignToCategoryId"],
        message: msg.sameReassignTarget,
      },
    )
    .refine(
      (data) =>
        !data.reassignToSubcategoryId || Boolean(data.reassignToCategoryId),
      {
        path: ["reassignToCategoryId"],
        message: msg.reassignCategoryRequired,
      },
    );
}

export function createDeleteSubcategorySchema(
  messages?: Partial<CategoryValidationMessages>,
) {
  const msg = resolveMessages(messages);
  return z
    .object({
      subcategoryId: z.string().trim().uuid({ message: msg.invalidId }),
      reassignToSubcategoryId: z
        .string()
        .trim()
        .optional()
        .nullable()
        .transform((val) => (!val || val === "none" ? null : val))
        .refine(
          (val) => val === null || uuidParamSchema.safeParse(val).success,
          { message: msg.invalidId },
        ),
      clearSubcategoryReference: z.boolean().optional().default(false),
    })
    .refine(
      (data) =>
        !data.reassignToSubcategoryId ||
        data.reassignToSubcategoryId !== data.subcategoryId,
      {
        path: ["reassignToSubcategoryId"],
        message: msg.sameReassignTarget,
      },
    );
}

export function createSwapCategoryOrderSchema(
  messages?: Partial<CategoryValidationMessages>,
) {
  const msg = resolveMessages(messages);
  return z
    .object({
      firstCategoryId: z.string().trim().uuid({ message: msg.invalidId }),
      secondCategoryId: z.string().trim().uuid({ message: msg.invalidId }),
    })
    .refine((data) => data.firstCategoryId !== data.secondCategoryId, {
      path: ["secondCategoryId"],
      message: msg.sameReassignTarget,
    });
}
