import { z } from "zod";

import type { PortfolioValidationMessages } from "@/types/portfolio";

export const PORTFOLIO_STORAGE_BUCKET = "portfolio";

export const ALLOWED_PORTFOLIO_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type AllowedPortfolioImageMimeType =
  (typeof ALLOWED_PORTFOLIO_IMAGE_MIME_TYPES)[number];

export const PORTFOLIO_IMAGE_MIME_TO_EXT: Record<AllowedPortfolioImageMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export const MAX_PORTFOLIO_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MIN_PORTFOLIO_TITLE_LENGTH = 2;
export const MAX_PORTFOLIO_TITLE_LENGTH = 160;
export const MAX_PORTFOLIO_DESC_LENGTH = 2000;

export const PORTFOLIO_ERROR_CODES = {
  UNAUTHORIZED: "PORTFOLIO_UNAUTHORIZED",
  PROVIDER_REQUIRED: "PORTFOLIO_PROVIDER_REQUIRED",
  NOT_FOUND: "PORTFOLIO_NOT_FOUND",
  VALIDATION_ERROR: "PORTFOLIO_VALIDATION_ERROR",
  IMAGE_REQUIRED: "PORTFOLIO_IMAGE_REQUIRED",
  IMAGE_INVALID_TYPE: "PORTFOLIO_IMAGE_INVALID_TYPE",
  IMAGE_TOO_LARGE: "PORTFOLIO_IMAGE_TOO_LARGE",
  UPLOAD_FAILED: "PORTFOLIO_UPLOAD_FAILED",
  SAVE_FAILED: "PORTFOLIO_SAVE_FAILED",
  DELETE_FAILED: "PORTFOLIO_DELETE_FAILED",
  SUPABASE_NOT_CONFIGURED: "PORTFOLIO_SUPABASE_NOT_CONFIGURED",
} as const;

export type PortfolioErrorCode =
  (typeof PORTFOLIO_ERROR_CODES)[keyof typeof PORTFOLIO_ERROR_CODES];

export function isAllowedPortfolioImageMimeType(
  mimeType: string,
): mimeType is AllowedPortfolioImageMimeType {
  return (ALLOWED_PORTFOLIO_IMAGE_MIME_TYPES as readonly string[]).includes(
    mimeType.toLowerCase(),
  );
}

/**
 * Validates binary signature (magic bytes) to verify actual file format.
 */
export function verifyPortfolioImageMagicBytes(
  bytes: Uint8Array,
  expectedMimeType: string,
): boolean {
  if (bytes.length < 12) {
    return false;
  }

  if (expectedMimeType === "image/jpeg") {
    return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }

  if (expectedMimeType === "image/png") {
    return (
      bytes[0] === 0x89 &&
      bytes[1] === 0x50 &&
      bytes[2] === 0x4e &&
      bytes[3] === 0x47 &&
      bytes[4] === 0x0d &&
      bytes[5] === 0x0a &&
      bytes[6] === 0x1a &&
      bytes[7] === 0x0a
    );
  }

  if (expectedMimeType === "image/webp") {
    const isRiff =
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46;
    const isWebp =
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50;
    return isRiff && isWebp;
  }

  return false;
}

/**
 * Validates a client-side or server-side File object for portfolio image upload.
 */
export function validatePortfolioImage(
  file: File,
  messages?: Partial<PortfolioValidationMessages>,
): { valid: boolean; error?: string } {
  if (!isAllowedPortfolioImageMimeType(file.type)) {
    return {
      valid: false,
      error:
        messages?.portfolioImageInvalidType ??
        "Unsupported image format. Upload a JPEG, PNG, or WebP file.",
    };
  }

  if (file.size > MAX_PORTFOLIO_IMAGE_BYTES) {
    return {
      valid: false,
      error:
        messages?.portfolioImageTooLarge ??
        "Portfolio image exceeds the 5 MB size limit.",
    };
  }

  return { valid: true };
}

/**
 * Creates a localized Zod validation schema for portfolio item form values.
 */
export function createPortfolioFormSchema(
  messages?: Partial<PortfolioValidationMessages>,
) {
  return z.object({
    title: z
      .string()
      .trim()
      .min(1, {
        message:
          messages?.portfolioTitleRequired ??
          messages?.required ??
          "Project title is required.",
      })
      .min(MIN_PORTFOLIO_TITLE_LENGTH, {
        message:
          messages?.portfolioTitleMinLength ??
          `Title must be at least ${MIN_PORTFOLIO_TITLE_LENGTH} characters.`,
      })
      .max(MAX_PORTFOLIO_TITLE_LENGTH, {
        message:
          messages?.portfolioTitleMaxLength ??
          `Title cannot exceed ${MAX_PORTFOLIO_TITLE_LENGTH} characters.`,
      }),
    description: z
      .string()
      .trim()
      .max(MAX_PORTFOLIO_DESC_LENGTH, {
        message:
          messages?.portfolioDescMaxLength ??
          `Description cannot exceed ${MAX_PORTFOLIO_DESC_LENGTH} characters.`,
      })
      .optional()
      .nullable()
      .transform((val) => (val && val.length > 0 ? val : null)),
    is_published: z.boolean().default(true),
  });
}

export const portfolioItemSchema = createPortfolioFormSchema();
export type PortfolioFormValues = z.infer<typeof portfolioItemSchema>;
