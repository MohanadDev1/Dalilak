import { z } from "zod";

import {
  SAFETY_REPORT_CATEGORIES,
  SAFETY_REPORT_MAX_DESC_LENGTH,
  SAFETY_REPORT_MIN_DESC_LENGTH,
  SAFETY_REPORT_TARGET_TYPES,
} from "./constants";

export const submitSafetyReportSchema = z
  .object({
    targetType: z.enum(SAFETY_REPORT_TARGET_TYPES),
    targetId: z.string().trim().uuid().optional().nullable(),
    category: z.enum(SAFETY_REPORT_CATEGORIES),
    description: z
      .string()
      .trim()
      .min(SAFETY_REPORT_MIN_DESC_LENGTH)
      .max(SAFETY_REPORT_MAX_DESC_LENGTH),
  })
  .superRefine((data, ctx) => {
    if (data.targetType !== "platform_safety" && !data.targetId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["targetId"],
        message: "Target entity ID is required.",
      });
    }
  });
