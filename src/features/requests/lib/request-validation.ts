import { z } from "zod";

import type {
  ServiceRequestDeliveryType,
  ServiceRequestValidationMessages,
} from "@/types/service-request";

export const MIN_REQUEST_DESC_LENGTH = 10;
export const MAX_REQUEST_DESC_LENGTH = 3000;
export const MIN_LOCATION_LENGTH = 2;
export const MAX_LOCATION_LENGTH = 250;

export const VALID_DELIVERY_TYPES: readonly ServiceRequestDeliveryType[] = [
  "in_person",
  "remote",
  "both",
] as const;

export const REQUEST_ERROR_CODES = {
  UNAUTHORIZED: "REQUEST_UNAUTHORIZED",
  SELF_REQUEST: "REQUEST_SELF_REQUEST",
  SERVICE_NOT_FOUND: "REQUEST_SERVICE_NOT_FOUND",
  PROVIDER_NOT_FOUND: "REQUEST_PROVIDER_NOT_FOUND",
  SERVICE_UNAVAILABLE: "REQUEST_SERVICE_UNAVAILABLE",
  PROVIDER_UNAVAILABLE: "REQUEST_PROVIDER_UNAVAILABLE",
  DUPLICATE_SUBMISSION: "REQUEST_DUPLICATE_SUBMISSION",
  ACTIVE_REQUEST_EXISTS: "REQUEST_ACTIVE_REQUEST_EXISTS",
  VALIDATION_ERROR: "REQUEST_VALIDATION_ERROR",
  SAVE_FAILED: "REQUEST_SAVE_FAILED",
  SUPABASE_NOT_CONFIGURED: "REQUEST_SUPABASE_NOT_CONFIGURED",
} as const;

export type RequestErrorCode =
  (typeof REQUEST_ERROR_CODES)[keyof typeof REQUEST_ERROR_CODES];

const DUPLICATE_ACTIVE_REQUEST_PATTERN =
  /DUPLICATE_ACTIVE_REQUEST:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i;

/**
 * Extracts the existing active request UUID raised by the database
 * `trg_prevent_duplicate_active_service_request` trigger on concurrent inserts.
 */
export function extractDuplicateActiveRequestId(
  rawMessage: string | null | undefined,
): string | null {
  if (!rawMessage) return null;
  const match = DUPLICATE_ACTIVE_REQUEST_PATTERN.exec(rawMessage);
  return match?.[1] ?? null;
}

export function createServiceRequestFormSchema(
  messages?: Partial<ServiceRequestValidationMessages>,
) {
  return z
    .object({
      service_id: z.string().trim().min(1, {
        message: messages?.serviceRequired ?? "Service is required",
      }),
      provider_id: z.string().trim().min(1, {
        message: messages?.providerRequired ?? "Provider is required",
      }),
      description: z
        .string()
        .trim()
        .min(1, {
          message:
            messages?.descriptionRequired ??
            messages?.required ??
            "Description is required",
        })
        .min(MIN_REQUEST_DESC_LENGTH, {
          message:
            messages?.descriptionMinLength ??
            `Description must be at least ${MIN_REQUEST_DESC_LENGTH} characters`,
        })
        .max(MAX_REQUEST_DESC_LENGTH, {
          message:
            messages?.descriptionMaxLength ??
            `Description cannot exceed ${MAX_REQUEST_DESC_LENGTH} characters`,
        }),
      delivery_type: z.enum(["in_person", "remote", "both"], {
        required_error:
          messages?.deliveryTypeRequired ?? "Delivery mode is required",
      }),
      location: z
        .string()
        .trim()
        .max(MAX_LOCATION_LENGTH, {
          message: `Location cannot exceed ${MAX_LOCATION_LENGTH} characters`,
        })
        .optional()
        .nullable()
        .transform((val) => (val && val.length > 0 ? val : null)),
    })
    .superRefine((data, ctx) => {
      // Conditional location validation (WP03):
      // - Remote requests NEVER require a physical address, city, or district.
      // - On-site / hybrid (`in_person` or `both`) requests MUST provide a valid location.
      if (
        (data.delivery_type === "in_person" || data.delivery_type === "both") &&
        (!data.location || data.location.length < MIN_LOCATION_LENGTH)
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["location"],
          message:
            messages?.locationRequired ??
            "Please specify a meeting city or address for in-person service",
        });
      }
    });
}

export const serviceRequestSchema = createServiceRequestFormSchema();
export type ServiceRequestFormValues = z.infer<typeof serviceRequestSchema>;
