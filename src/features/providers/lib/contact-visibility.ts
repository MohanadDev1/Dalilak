import type {
  ContactVisibilityInput,
  EmailValidationResult,
  FormattedPhoneContact,
  PhoneValidationResult,
  ResolvedProviderContactInfo,
} from "@/types";

const MAX_WHATSAPP_PREFILL_CHARS = 500;
const MAX_EMAIL_LENGTH = 254;
const MAX_EMAIL_SUBJECT_CHARS = 180;

// Permitted characters before normalization: ASCII/Arabic digits, optional leading '+',
// spaces, hyphens, dots, parentheses. Rejects slashes, semicolons, colons, letters, control chars.
const SAFE_RAW_PHONE_CHARS = /^[+\u0660-\u0669\u06F0-\u06F90-9\s().-]+$/;
const CONTROL_CHARS_REGEX = /[\r\n\t\0]/;
const YEMEN_LOCAL_TRUNK_MOBILE = /^0(7[01378]\d{7})$/;
const YEMEN_BARE_MOBILE = /^(7[01378]\d{7})$/;
const YEMEN_E164_WITH_TRUNK = /^\+9670(7[01378]\d{7})$/;
const YEMEN_PREFIXED_WITHOUT_PLUS = /^967(7[01378]\d{7}|[1-6]\d{6,7})$/;
const STRICT_E164_REGEX = /^\+[1-9]\d{7,14}$/;
const DOMESTIC_CALLABLE_REGEX = /^0[1-9]\d{6,13}$/;
const REPEATED_SAME_DIGIT = /^(\d)\1+$/;
const OBVIOUS_SEQUENTIAL_DUMMY = /^(01234567|12345678|123456789|1234567890|987654321)$/;

const SAFE_EMAIL_REGEX =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;

function normalizeArabicDigits(value: string): string {
  return value.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (char) => {
    const code = char.charCodeAt(0);
    if (code >= 0x0660 && code <= 0x0669) {
      return String(code - 0x0660);
    }
    return String(code - 0x06f0);
  });
}

function sanitizeInlineText(value: string, maxLength: number): string {
  return value
    .replace(/[\r\n\0]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function isNonDialableDigits(digitsOnly: string): boolean {
  if (!digitsOnly) return true;
  if (REPEATED_SAME_DIGIT.test(digitsOnly)) return true;
  if (OBVIOUS_SEQUENTIAL_DUMMY.test(digitsOnly)) return true;
  return false;
}

function formatYemenDisplayNumber(e164: string): string {
  if (e164.startsWith("+967") && e164.length === 13) {
    const local = e164.slice(4);
    return `+967 ${local.slice(0, 3)} ${local.slice(3, 6)} ${local.slice(6)}`;
  }
  return e164;
}

/**
 * Builds a validated https://wa.me/<digits> link with optional pre-filled text.
 * Returns null if digits are not valid E.164 WhatsApp digits (8-15 digits, non-zero start).
 */
export function buildWhatsAppHref(
  whatsappDigits: string | null | undefined,
  prefillText?: string | null,
): string | null {
  if (!whatsappDigits) return null;
  const cleanedDigits = whatsappDigits.replace(/\D/g, "");
  if (!/^[1-9]\d{7,14}$/.test(cleanedDigits) || isNonDialableDigits(cleanedDigits)) {
    return null;
  }

  const baseUrl = `https://wa.me/${cleanedDigits}`;
  if (!prefillText) return baseUrl;

  const cleanedText = sanitizeInlineText(prefillText, MAX_WHATSAPP_PREFILL_CHARS);
  if (!cleanedText) return baseUrl;

  return `${baseUrl}?text=${encodeURIComponent(cleanedText)}`;
}

/**
 * Builds a validated mailto: URI with optional sanitized subject.
 */
export function buildMailtoHref(
  email: string,
  subject?: string | null,
): string {
  const cleanEmail = email.trim();
  if (!subject) return `mailto:${cleanEmail}`;

  const cleanSubject = sanitizeInlineText(subject, MAX_EMAIL_SUBJECT_CHARS);
  if (!cleanSubject) return `mailto:${cleanEmail}`;

  return `mailto:${cleanEmail}?subject=${encodeURIComponent(cleanSubject)}`;
}

/**
 * Validates, normalizes, and formats a phone number into safe tel: and WhatsApp links.
 *
 * Supported normalization rules:
 * - Normalizes Arabic-Indic digits and strips safe separators (spaces, dashes, parens, dots)
 * - Converts `00` international prefix into `+`
 * - Normalizes Yemeni mobile formats (`07XXXXXXXX`, `7XXXXXXXX`, `+96707XXXXXXXX`, `9677XXXXXXXX`) into `+9677XXXXXXXX`
 * - Enforces E.164 bounds (8-15 digits) for WhatsApp routing
 * - Allows validated domestic trunk numbers (e.g. `01XXXXXXX`) for `tel:` while omitting WhatsApp when no country code exists
 * - Rejects dummy sequences (e.g. `0000000`, `11111111`) and malformed/injection characters
 */
export function normalizeAndValidatePhone(
  rawPhone: string | null | undefined,
  options?: {
    whatsappPrefillText?: string | null;
  },
): PhoneValidationResult {
  if (!rawPhone || typeof rawPhone !== "string") {
    return { isValid: false, contact: null, reason: "empty" };
  }

  if (CONTROL_CHARS_REGEX.test(rawPhone)) {
    return { isValid: false, contact: null, reason: "invalid_format" };
  }

  const trimmed = rawPhone.trim();
  if (!trimmed) {
    return { isValid: false, contact: null, reason: "empty" };
  }

  if (!SAFE_RAW_PHONE_CHARS.test(trimmed)) {
    return { isValid: false, contact: null, reason: "invalid_format" };
  }

  const ascii = normalizeArabicDigits(trimmed);
  const compact = ascii.replace(/[\s().-]/g, "");

  // Reject misplaced or repeated '+' signs
  const plusCount = (compact.match(/\+/g) ?? []).length;
  if (plusCount > 1 || (plusCount === 1 && !compact.startsWith("+"))) {
    return { isValid: false, contact: null, reason: "invalid_format" };
  }

  let candidate = compact;

  // Convert '00...' international prefix into '+...'
  if (candidate.startsWith("00") && candidate.length > 2) {
    candidate = `+${candidate.slice(2)}`;
  }

  // Strip accidental trunk zero after Yemen country code (+96707XXXXXXXX -> +9677XXXXXXXX)
  const yemenTrunkAfterCountry = candidate.match(YEMEN_E164_WITH_TRUNK);
  if (yemenTrunkAfterCountry?.[1]) {
    candidate = `+967${yemenTrunkAfterCountry[1]}`;
  }

  let e164: string | null = null;
  let dialValue: string | null = null;

  if (candidate.startsWith("+")) {
    const digitsOnly = candidate.slice(1);
    if (digitsOnly.length < 8 || digitsOnly.length > 15) {
      return { isValid: false, contact: null, reason: "invalid_length" };
    }
    if (!STRICT_E164_REGEX.test(candidate)) {
      return { isValid: false, contact: null, reason: "invalid_format" };
    }
    const subscriber =
      candidate.startsWith("+967") && candidate.length > 4
        ? candidate.slice(4)
        : digitsOnly;
    if (isNonDialableDigits(digitsOnly) || isNonDialableDigits(subscriber)) {
      return { isValid: false, contact: null, reason: "non_dialable" };
    }
    e164 = candidate;
    dialValue = candidate;
  } else if (YEMEN_LOCAL_TRUNK_MOBILE.test(candidate)) {
    const match = candidate.match(YEMEN_LOCAL_TRUNK_MOBILE);
    const localMobile = match?.[1];
    if (!localMobile || isNonDialableDigits(localMobile)) {
      return { isValid: false, contact: null, reason: "non_dialable" };
    }
    e164 = `+967${localMobile}`;
    dialValue = e164;
  } else if (YEMEN_BARE_MOBILE.test(candidate)) {
    if (isNonDialableDigits(candidate)) {
      return { isValid: false, contact: null, reason: "non_dialable" };
    }
    e164 = `+967${candidate}`;
    dialValue = e164;
  } else if (YEMEN_PREFIXED_WITHOUT_PLUS.test(candidate)) {
    const subscriber = candidate.slice(3);
    if (isNonDialableDigits(subscriber)) {
      return { isValid: false, contact: null, reason: "non_dialable" };
    }
    e164 = `+${candidate}`;
    dialValue = e164;
  } else if (DOMESTIC_CALLABLE_REGEX.test(candidate)) {
    // Valid domestic number (e.g. Sana'a landline 01XXXXXX) without international country code:
    // Allow tel: calling, but keep e164 / WhatsApp null because wa.me requires a country code.
    if (isNonDialableDigits(candidate) || isNonDialableDigits(candidate.slice(1))) {
      return { isValid: false, contact: null, reason: "non_dialable" };
    }
    e164 = null;
    dialValue = candidate;
  } else {
    if (candidate.length < 7 || candidate.length > 15) {
      return { isValid: false, contact: null, reason: "invalid_length" };
    }
    return { isValid: false, contact: null, reason: "invalid_format" };
  }

  const whatsappDigits = e164 ? e164.slice(1) : null;
  const whatsappHref = buildWhatsAppHref(
    whatsappDigits,
    options?.whatsappPrefillText,
  );
  const displayValue = e164 ? formatYemenDisplayNumber(e164) : dialValue;

  const contact: FormattedPhoneContact = {
    e164,
    whatsappDigits,
    displayValue,
    telHref: `tel:${dialValue}`,
    whatsappHref,
  };

  return { isValid: true, contact };
}

/**
 * Validates and normalizes an email address into a safe mailto: link.
 */
export function normalizeAndValidateEmail(
  rawEmail: string | null | undefined,
  options?: {
    emailSubject?: string | null;
  },
): EmailValidationResult {
  if (!rawEmail || typeof rawEmail !== "string") {
    return { isValid: false, contact: null, reason: "empty" };
  }

  if (CONTROL_CHARS_REGEX.test(rawEmail)) {
    return { isValid: false, contact: null, reason: "invalid_format" };
  }

  const trimmed = rawEmail.trim();
  if (!trimmed) {
    return { isValid: false, contact: null, reason: "empty" };
  }

  if (trimmed.length > MAX_EMAIL_LENGTH) {
    return { isValid: false, contact: null, reason: "invalid_length" };
  }

  if (!SAFE_EMAIL_REGEX.test(trimmed)) {
    return { isValid: false, contact: null, reason: "invalid_format" };
  }

  const parts = trimmed.split("@");
  const localPart = parts[0];
  const domainPart = parts[1];
  if (
    parts.length !== 2 ||
    !localPart ||
    !domainPart ||
    localPart.length > 64 ||
    localPart.startsWith(".") ||
    localPart.endsWith(".") ||
    localPart.includes("..") ||
    domainPart.startsWith(".") ||
    domainPart.endsWith(".") ||
    domainPart.includes("..")
  ) {
    return { isValid: false, contact: null, reason: "invalid_format" };
  }

  const normalizedEmail = `${localPart}@${domainPart.toLowerCase()}`;

  return {
    isValid: true,
    contact: {
      email: normalizedEmail,
      mailtoHref: buildMailtoHref(normalizedEmail, options?.emailSubject),
    },
  };
}

/**
 * Resolves public contact channels strictly respecting privacy visibility settings.
 * Never exposes phone, WhatsApp, or email when its corresponding visibility flag is not explicitly `true`.
 */
export function resolveProviderPublicContact(
  input: ContactVisibilityInput,
): ResolvedProviderContactInfo {
  const isPhoneVisible = input.isPhoneVisible === true;
  const isEmailVisible = input.isEmailVisible === true;

  const hasRawPhone = Boolean(input.phone && input.phone.trim().length > 0);
  const hasRawEmail = Boolean(
    input.contactEmail && input.contactEmail.trim().length > 0,
  );

  const phoneResult = isPhoneVisible
    ? normalizeAndValidatePhone(input.phone, {
        whatsappPrefillText: input.whatsappPrefillText,
      })
    : { isValid: false, contact: null };

  const emailResult = isEmailVisible
    ? normalizeAndValidateEmail(input.contactEmail, {
        emailSubject: input.emailSubject,
      })
    : { isValid: false, contact: null };

  const phone = isPhoneVisible && phoneResult.isValid ? phoneResult.contact : null;
  const whatsapp =
    phone?.whatsappHref && phone.whatsappDigits
      ? {
          digits: phone.whatsappDigits,
          displayValue: phone.displayValue,
          href: phone.whatsappHref,
        }
      : null;
  const email =
    isEmailVisible && emailResult.isValid ? emailResult.contact : null;

  const hasInvalidPublicPhone =
    isPhoneVisible && hasRawPhone && !phoneResult.isValid;
  const hasInvalidPublicEmail =
    isEmailVisible && hasRawEmail && !emailResult.isValid;

  const hasHiddenPhone = !isPhoneVisible && hasRawPhone;
  const hasHiddenEmail = !isEmailVisible && hasRawEmail;

  return {
    phone,
    whatsapp,
    email,
    isPhoneVisible,
    isEmailVisible,
    hasPublicPhone: Boolean(phone),
    hasPublicWhatsapp: Boolean(whatsapp),
    hasPublicEmail: Boolean(email),
    hasAnyPublicContact: Boolean(phone || whatsapp || email),
    hasInvalidPublicPhone,
    hasInvalidPublicEmail,
    hasHiddenPrivateContact: hasHiddenPhone || hasHiddenEmail,
  };
}

/**
 * Extracts 1-2 avatar fallback initials safely for Arabic and Latin display names.
 */
export function getContactInitials(name: string | null | undefined): string {
  const trimmed = name?.trim();
  if (!trimmed) return "M";

  const words = trimmed.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    const first = words[0]?.[0] ?? "";
    const second = words[1]?.[0] ?? "";
    return `${first}${second}`.toUpperCase();
  }

  const firstWord = words[0] ?? "";
  return firstWord.slice(0, 2).toUpperCase();
}
