import { z } from "zod";

import {
  ALLOWED_RECEIPT_MIME_TYPES,
  CONFIGURABLE_PAYMENT_TIMING_OPTIONS,
  MAX_RECEIPT_FILE_BYTES,
  PAYMENT_CURRENCIES,
  PAYMENT_ERROR_CODES,
  PAYMENT_TIMING_OPTIONS,
  PROVIDER_PAYMENT_METHOD_TYPES,
} from "./constants";
import type { AllowedReceiptMimeType } from "./types";
import { validatePaymentMethodIdentifier } from "./lib/payment-method-validation";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const providerPaymentMethodSchema = z
  .object({
    id: z
      .string()
      .trim()
      .regex(UUID_REGEX)
      .optional(),
    methodType: z.enum(PROVIDER_PAYMENT_METHOD_TYPES),
    providerName: z.string().trim().min(2).max(160),
    beneficiaryName: z.string().trim().min(2).max(160),
    accountIdentifier: z.string().trim().min(4).max(120),
    accountLabel: z
      .string()
      .trim()
      .max(80)
      .optional()
      .nullable()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
    currencyCode: z.enum(PAYMENT_CURRENCIES).default("YER"),
    instructions: z
      .string()
      .trim()
      .max(500)
      .optional()
      .nullable()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
    isActive: z.boolean().default(true),
  })
  .superRefine((val, ctx) => {
    const check = validatePaymentMethodIdentifier(
      val.methodType,
      val.accountIdentifier,
    );
    if (!check.valid) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["accountIdentifier"],
        message: `INVALID_PAYMENT_ACCOUNT_FORMAT:${val.methodType}`,
      });
    }
  });

export const updateRequestPaymentTermsSchema = z.object({
  requestId: z.string().trim().regex(UUID_REGEX),
  agreedAmount: z
    .number()
    .min(0)
    .max(999_999_999)
    .nullable(),
  agreedCurrency: z.enum(PAYMENT_CURRENCIES),
  paymentTiming: z.enum(PAYMENT_TIMING_OPTIONS),
  upfrontRequiredAmount: z.number().min(0).max(999_999_999).optional(),
  isFree: z.boolean().optional(),
  paymentTermsNote: z
    .string()
    .trim()
    .max(600)
    .optional()
    .nullable()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
});

export const proposeFinancialAgreementSchema = z
  .object({
    requestId: z.string().trim().regex(UUID_REGEX),
    agreedAmount: z.number().finite().min(0).max(999_999_999).nullable(),
    agreedCurrency: z.enum(PAYMENT_CURRENCIES),
    paymentTiming: z.enum(CONFIGURABLE_PAYMENT_TIMING_OPTIONS),
    upfrontRequiredAmount: z.number().finite().min(0).max(999_999_999).default(0),
    isFree: z.boolean().default(false),
    executionDurationHours: z
      .number()
      .int()
      .min(1)
      .max(4320)
      .optional()
      .nullable(),
    paymentTermsNote: z
      .string()
      .trim()
      .max(600)
      .optional()
      .nullable()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
  })
  .superRefine((val, ctx) => {
    if (val.paymentTiming === "free_service") {
      if (!val.isFree) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["isFree"],
          message: "FREE_SERVICE_EXPLICIT_FLAG_REQUIRED",
        });
      }
      return;
    }

    if (val.isFree) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["isFree"],
        message: "PAID_MODEL_CANNOT_BE_FREE",
      });
    }

    if (val.agreedAmount === null || val.agreedAmount <= 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["agreedAmount"],
        message: "AGREED_AMOUNT_REQUIRED",
      });
      return;
    }

    if (val.paymentTiming === "partial_deposit") {
      if (
        val.upfrontRequiredAmount <= 0 ||
        val.upfrontRequiredAmount >= val.agreedAmount
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["upfrontRequiredAmount"],
          message: "INVALID_DEPOSIT_AMOUNT",
        });
      }
    }
  });

export const approveFinancialAgreementSchema = z.object({
  requestId: z.string().trim().regex(UUID_REGEX),
  expectedVersion: z.number().int().min(1),
});

export const uploadPaymentReceiptFieldsSchema = z.object({
  requestId: z.string().trim().regex(UUID_REGEX),
  paymentMethodId: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => (v && UUID_REGEX.test(v) ? v : null)),
  transferredAmount: z.coerce
    .number()
    .finite()
    .positive()
    .max(999_999_999),
  currencyCode: z.enum(PAYMENT_CURRENCIES).default("YER"),
  transferChannelName: z.string().trim().min(2).max(160),
  transferReference: z
    .string()
    .trim()
    .max(120)
    .optional()
    .nullable()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
  transferDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/),
  senderName: z.string().trim().min(2).max(160),
  customerNote: z
    .string()
    .trim()
    .max(500)
    .optional()
    .nullable()
    .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
  transferSentConfirmed: z.literal(true, {
    errorMap: () => ({ message: "TRANSFER_CONFIRMATION_REQUIRED" }),
  }),
});

export const reviewPaymentReceiptSchema = z
  .object({
    receiptId: z.string().trim().regex(UUID_REGEX),
    decision: z.enum(["confirmed", "rejected"]),
    rejectionReason: z
      .string()
      .trim()
      .max(500)
      .optional()
      .nullable()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
    providerReviewNote: z
      .string()
      .trim()
      .max(500)
      .optional()
      .nullable()
      .transform((v) => (v && v.trim().length > 0 ? v.trim() : null)),
  })
  .superRefine((val, ctx) => {
    if (
      val.decision === "rejected" &&
      (!val.rejectionReason || val.rejectionReason.length < 3)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["rejectionReason"],
        message: "REJECTION_REASON_REQUIRED",
      });
    }
  });

export function validateReceiptFileMetadata(file: {
  type: string;
  size: number;
}):
  | { valid: true; mimeType: AllowedReceiptMimeType }
  | { valid: false; code: string } {
  const normalizedMime = file.type.trim().toLowerCase();
  if (
    !(ALLOWED_RECEIPT_MIME_TYPES as readonly string[]).includes(normalizedMime)
  ) {
    return {
      valid: false,
      code: PAYMENT_ERROR_CODES.INVALID_FILE_TYPE,
    };
  }

  if (file.size <= 0 || file.size > MAX_RECEIPT_FILE_BYTES) {
    return {
      valid: false,
      code: PAYMENT_ERROR_CODES.FILE_TOO_LARGE,
    };
  }

  return {
    valid: true,
    mimeType: normalizedMime as AllowedReceiptMimeType,
  };
}
