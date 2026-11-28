import { z } from "zod";

import { CATEGORY_SLUG_REGEX } from "@/features/categories/constants";
import {
  DEFAULT_SEARCH_SCOPE,
  DEFAULT_SEARCH_SORT_OPTION,
  MAX_SEARCH_QUERY_LENGTH,
  SEARCH_SCOPES,
  SEARCH_SORT_OPTIONS,
} from "./constants";

export const searchScopeSchema = z
  .enum(SEARCH_SCOPES)
  .catch(DEFAULT_SEARCH_SCOPE);

export const searchSortOptionSchema = z
  .enum(SEARCH_SORT_OPTIONS)
  .catch(DEFAULT_SEARCH_SORT_OPTION);

export const searchQueryInputSchema = z
  .string()
  .trim()
  .max(MAX_SEARCH_QUERY_LENGTH);

export const searchCategorySlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(CATEGORY_SLUG_REGEX);

export const rawSearchUrlParamsSchema = z.object({
  q: z.string().optional(),
  query: z.string().optional(),
  type: z.string().optional(),
  scope: z.string().optional(),
  category: z.string().optional(),
  subcategory: z.string().optional(),
  city: z.string().optional(),
  area: z.string().optional(),
  deliveryType: z.string().optional(),
  minExp: z.string().optional(),
  minExperience: z.string().optional(),
  minPrice: z.string().optional(),
  maxPrice: z.string().optional(),
  minRating: z.string().optional(),
  sort: z.string().optional(),
  page: z.string().optional(),
});

export type RawSearchUrlParams = z.infer<typeof rawSearchUrlParamsSchema>;
