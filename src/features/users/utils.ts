import type { z } from "zod";

import type { Locale } from "@/types";
import type {
  AllowedAvatarMimeType,
  ProfileCompletionState,
  ProfileCompletionStep,
  ProfileCompletionSummary,
} from "./types";

export interface ProfileCompletionInput {
  fullName: string | null | undefined;
  avatarUrl: string | null | undefined;
  bio: string | null | undefined;
  city: string | null | undefined;
  area: string | null | undefined;
  phone: string | null | undefined;
  contactEmail: string | null | undefined;
}

/**
 * Deterministically computes the user's profile completion percentage, status tier,
 * and step-by-step completion checklist across the 5 core profile dimensions.
 */
export function calculateProfileCompletion(
  input: ProfileCompletionInput,
): ProfileCompletionSummary {
  const steps: readonly ProfileCompletionStep[] = [
    {
      key: "fullName",
      isComplete: Boolean(input.fullName && input.fullName.trim().length >= 2),
    },
    {
      key: "avatar",
      isComplete: Boolean(input.avatarUrl && input.avatarUrl.trim().length > 0),
    },
    {
      key: "bio",
      isComplete: Boolean(input.bio && input.bio.trim().length > 0),
    },
    {
      key: "location",
      isComplete: Boolean(
        input.city &&
          input.city.trim().length >= 2 &&
          input.area &&
          input.area.trim().length >= 2,
      ),
    },
    {
      key: "contact",
      isComplete: Boolean(
        (input.phone && input.phone.trim().length >= 7) ||
          (input.contactEmail && input.contactEmail.trim().length >= 3),
      ),
    },
  ];

  const totalCount = steps.length;
  const completedCount = steps.filter((step) => step.isComplete).length;
  const percentage = Math.round((completedCount / totalCount) * 100);

  let state: ProfileCompletionState = "incomplete";
  if (percentage === 100) {
    state = "complete";
  } else if (percentage >= 40) {
    state = "in_progress";
  }

  return {
    percentage,
    completedCount,
    totalCount,
    state,
    steps,
  };
}

/**
 * Verifies the binary file signature (magic bytes) of an uploaded image buffer
 * to prevent disguised non-image payloads from being uploaded to storage.
 */
export function verifyImageMagicBytes(
  bytes: Uint8Array,
  expectedMimeType: AllowedAvatarMimeType,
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
    // RIFF....WEBP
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
 * Extracts 1–2 display initials from an Arabic or Latin full name.
 */
export function getProfileInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) {
    return "M";
  }

  const firstChar = Array.from(parts[0] ?? "")[0] ?? "M";
  if (parts.length === 1) {
    return firstChar.toUpperCase();
  }

  const lastPart = parts[parts.length - 1] ?? "";
  const secondChar = Array.from(lastPart)[0] ?? "";
  return `${firstChar}${secondChar}`.toUpperCase();
}

/**
 * Formats an ISO timestamp string into a localized calendar date string.
 */
export function formatProfileDate(isoDate: string, locale: Locale): string {
  try {
    const date = new Date(isoDate);
    if (Number.isNaN(date.getTime())) {
      return isoDate;
    }
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }).format(date);
  } catch {
    return isoDate;
  }
}

/**
 * Converts a `ZodError` into a field-indexed dictionary suitable for `AppError.fieldErrors`.
 */
export function formatProfileZodErrors(
  zodError: z.ZodError,
): Record<string, string[]> {
  const fieldErrors: Record<string, string[]> = {};

  for (const issue of zodError.issues) {
    const pathKey = issue.path.join(".") || "root";
    const existing = fieldErrors[pathKey];
    if (existing) {
      existing.push(issue.message);
    } else {
      fieldErrors[pathKey] = [issue.message];
    }
  }

  return fieldErrors;
}
