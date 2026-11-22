import { z } from "zod";

import {
  CATEGORY_SLUG_REGEX,
  MAX_CATEGORY_DESCRIPTION_LENGTH,
  MAX_CATEGORY_NAME_LENGTH,
  MIN_CATEGORY_NAME_LENGTH,
} from "./constants";

/**
 * Validation schema for administrative Category creation and updates.
 * Prepared as the administration foundation for future Admin Dashboard mutations.
 */
export const categoryMutationSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(CATEGORY_SLUG_REGEX, "Slug must be lowercase kebab-case"),
  nameAr: z
    .string()
    .trim()
    .min(MIN_CATEGORY_NAME_LENGTH)
    .max(MAX_CATEGORY_NAME_LENGTH),
  nameEn: z
    .string()
    .trim()
    .min(MIN_CATEGORY_NAME_LENGTH)
    .max(MAX_CATEGORY_NAME_LENGTH),
  descriptionAr: z
    .string()
    .trim()
    .max(MAX_CATEGORY_DESCRIPTION_LENGTH)
    .optional()
    .or(z.literal("")),
  descriptionEn: z
    .string()
    .trim()
    .max(MAX_CATEGORY_DESCRIPTION_LENGTH)
    .optional()
    .or(z.literal("")),
  iconName: z.string().trim().max(60).optional().or(z.literal("")),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(0),
  isActive: z.boolean().default(true),
});

export type CategoryMutationInput = z.infer<typeof categoryMutationSchema>;

/**
 * Validation schema for administrative Subcategory creation and updates.
 */
export const subcategoryMutationSchema = z.object({
  categoryId: z.string().uuid(),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(CATEGORY_SLUG_REGEX, "Slug must be lowercase kebab-case"),
  nameAr: z
    .string()
    .trim()
    .min(MIN_CATEGORY_NAME_LENGTH)
    .max(MAX_CATEGORY_NAME_LENGTH),
  nameEn: z
    .string()
    .trim()
    .min(MIN_CATEGORY_NAME_LENGTH)
    .max(MAX_CATEGORY_NAME_LENGTH),
  descriptionAr: z
    .string()
    .trim()
    .max(MAX_CATEGORY_DESCRIPTION_LENGTH)
    .optional()
    .or(z.literal("")),
  descriptionEn: z
    .string()
    .trim()
    .max(MAX_CATEGORY_DESCRIPTION_LENGTH)
    .optional()
    .or(z.literal("")),
  iconName: z.string().trim().max(60).optional().or(z.literal("")),
  sortOrder: z.coerce.number().int().min(0).max(9999).default(0),
  isActive: z.boolean().default(true),
});

export type SubcategoryMutationInput = z.infer<
  typeof subcategoryMutationSchema
>;
