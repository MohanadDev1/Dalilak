import { z } from "zod";

import {
  DELIVERY_MAX_EXTERNAL_LINKS,
  DELIVERY_MODES,
} from "./constants";
import { validateDeliveryExternalUrl } from "./file-security";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const deliveryExternalLinkSchema = z
  .object({
    label: z.string().trim().max(120).optional().default(""),
    url: z.string().trim().min(1).max(500),
  })
  .superRefine((val, ctx) => {
    const check = validateDeliveryExternalUrl(val.url);
    if (!check.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["url"],
        message: "INVALID_EXTERNAL_LINK",
      });
    }
  })
  .transform((val) => {
    const check = validateDeliveryExternalUrl(val.url);
    const normalizedUrl = check.normalizedUrl ?? val.url.trim();
    return {
      label: val.label.trim() || normalizedUrl.slice(0, 120),
      url: normalizedUrl,
    };
  });

export const submitDeliveryFieldsSchema = z.object({
  requestId: z.string().trim().regex(UUID_REGEX),
  deliveryMode: z.enum(DELIVERY_MODES),
  summary: z.string().trim().min(10).max(4000),
  completionProofNote: z
    .string()
    .trim()
    .max(2000)
    .optional()
    .nullable()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
  externalLinks: z
    .array(deliveryExternalLinkSchema)
    .max(DELIVERY_MAX_EXTERNAL_LINKS)
    .default([]),
});

export const requestDeliveryRevisionSchema = z.object({
  requestId: z.string().trim().regex(UUID_REGEX),
  deliveryId: z.string().trim().regex(UUID_REGEX),
  reason: z.string().trim().min(5).max(2000),
});

export const confirmDeliveryAndCompleteSchema = z.object({
  requestId: z.string().trim().regex(UUID_REGEX),
  deliveryId: z.string().trim().regex(UUID_REGEX),
});
