import { z } from "zod";

import {
  MAX_AREA_LENGTH,
  MAX_CITY_LENGTH,
  MIN_AREA_LENGTH,
  MIN_CITY_LENGTH,
} from "@/features/users/constants";
import {
  ALLOWED_SERVICE_IMAGE_MIME_TYPES,
  MAX_PRICING_UNIT_LENGTH,
  MAX_SERVICE_DESC_LENGTH,
  MAX_SERVICE_IMAGE_BYTES,
  MAX_SERVICE_TITLE_LENGTH,
  MIN_SERVICE_DESC_LENGTH,
  MIN_SERVICE_TITLE_LENGTH,
} from "./constants";
import type {
  AllowedServiceImageMimeType,
  ServiceValidationMessages,
} from "./types";

/**
 * Parses a raw price input (`number | string | null | undefined`) into a finite
 * numeric value or `null` when intentionally left empty.
 */
export function parseServicePriceAmount(
  raw: number | string | null | undefined,
): number | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (trimmed === "") {
      return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : Number.NaN;
  }
  return Number.isFinite(raw) ? raw : Number.NaN;
}

/**
 * Shared Zod validation schema for creating and editing a Service.
 * Supports all 4 pricing models (`fixed`, `starting_at`, `hourly`, `custom_quote`).
 * `priceAmount` may be omitted (`null` / `""`) only when `pricingModel === "custom_quote"`.
 */
export function createServiceFormSchema(messages: ServiceValidationMessages) {
  return z
    .object({
      titleAr: z
        .string()
        .trim()
        .min(1, { message: messages.required })
        .min(MIN_SERVICE_TITLE_LENGTH, {
          message: messages.serviceTitleMinLength,
        })
        .max(MAX_SERVICE_TITLE_LENGTH, {
          message: messages.serviceTitleMaxLength,
        }),
      titleEn: z
        .string()
        .trim()
        .max(MAX_SERVICE_TITLE_LENGTH, {
          message: messages.serviceTitleMaxLength,
        })
        .refine(
          (val) => val.length === 0 || val.length >= MIN_SERVICE_TITLE_LENGTH,
          { message: messages.serviceTitleMinLength },
        ),
      descriptionAr: z
        .string()
        .trim()
        .min(1, { message: messages.required })
        .min(MIN_SERVICE_DESC_LENGTH, { message: messages.serviceDescMinLength })
        .max(MAX_SERVICE_DESC_LENGTH, { message: messages.serviceDescMaxLength }),
      descriptionEn: z
        .string()
        .trim()
        .max(MAX_SERVICE_DESC_LENGTH, { message: messages.serviceDescMaxLength })
        .refine(
          (val) => val.length === 0 || val.length >= MIN_SERVICE_DESC_LENGTH,
          { message: messages.serviceDescMinLength },
        ),
      categoryId: z
        .string()
        .trim()
        .min(1, { message: messages.serviceCategoryRequired }),
      subcategoryId: z.string().trim(),
      pricingModel: z.enum(["fixed", "starting_at", "hourly", "custom_quote"]),
      priceAmount: z.union([z.number(), z.string(), z.null()]).optional(),
      currencyCode: z
        .string()
        .trim()
        .toUpperCase()
        .regex(/^[A-Z]{3}$/, { message: messages.serviceCurrencyInvalid }),
      pricingUnit: z
        .string()
        .trim()
        .max(MAX_PRICING_UNIT_LENGTH, {
          message: messages.servicePricingUnitMaxLength,
        }),
      deliveryType: z.enum(["in_person", "remote", "both"]),
      city: z
        .string()
        .trim()
        .max(MAX_CITY_LENGTH, { message: messages.cityMaxLength })
        .refine((val) => val.length === 0 || val.length >= MIN_CITY_LENGTH, {
          message: messages.cityMinLength,
        }),
      area: z
        .string()
        .trim()
        .max(MAX_AREA_LENGTH, { message: messages.areaMaxLength })
        .refine((val) => val.length === 0 || val.length >= MIN_AREA_LENGTH, {
          message: messages.areaMinLength,
        }),
      status: z.enum(["draft", "published", "inactive"]),
    })
    .superRefine((data, ctx) => {
      const parsedPrice = parseServicePriceAmount(data.priceAmount);

      if (parsedPrice === null) {
        if (data.pricingModel !== "custom_quote") {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["priceAmount"],
            message: messages.servicePriceInvalid,
          });
        }
        return;
      }

      if (
        Number.isNaN(parsedPrice) ||
        parsedPrice < 0 ||
        parsedPrice > 999999999
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["priceAmount"],
          message: messages.servicePriceInvalid,
        });
      }
    });
}

export type ServiceFormValues = z.infer<
  ReturnType<typeof createServiceFormSchema>
>;

/**
 * Validates cover image metadata (MIME type and byte size) before upload.
 */
export function validateServiceCoverImageMetadata(
  file: { type: string; size: number },
  messages: Pick<
    ServiceValidationMessages,
    "serviceImageInvalidType" | "serviceImageTooLarge"
  >,
): { valid: true } | { valid: false; error: string } {
  const isAllowedType = (
    ALLOWED_SERVICE_IMAGE_MIME_TYPES as readonly string[]
  ).includes(file.type);

  if (!isAllowedType) {
    return { valid: false, error: messages.serviceImageInvalidType };
  }

  if (file.size <= 0 || file.size > MAX_SERVICE_IMAGE_BYTES) {
    return { valid: false, error: messages.serviceImageTooLarge };
  }

  return { valid: true };
}

export function isAllowedServiceImageMimeType(
  mimeType: string,
): mimeType is AllowedServiceImageMimeType {
  return (ALLOWED_SERVICE_IMAGE_MIME_TYPES as readonly string[]).includes(
    mimeType,
  );
}
