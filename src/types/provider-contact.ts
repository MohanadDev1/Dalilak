/**
 * T-028: Provider Contact & Communication Types
 *
 * Pure domain types for contact visibility resolution, validation,
 * and safe formatting across provider profiles, service details, and requests.
 * Supports strictly the contact methods backed by the profile model:
 * phone (call / WhatsApp) and contact email, plus service request initiation.
 */

export type ContactMethodKind = "phone" | "whatsapp" | "email";

export type ContactValidationFailureReason =
  | "empty"
  | "invalid_format"
  | "invalid_length"
  | "non_dialable";

export interface ContactVisibilityInput {
  phone?: string | null;
  contactEmail?: string | null;
  isPhoneVisible?: boolean | null;
  isEmailVisible?: boolean | null;
  /** Optional message pre-filled when opening a WhatsApp link. */
  whatsappPrefillText?: string | null;
  /** Optional email subject used in formatted mailto links. */
  emailSubject?: string | null;
}

export interface FormattedPhoneContact {
  /** Normalized international E.164 value when an international/Yemeni number is available. */
  e164: string | null;
  /** Digits-only international representation required by https://wa.me/<digits>. */
  whatsappDigits: string | null;
  /** Clean display string formatted for LTR rendering. */
  displayValue: string;
  /** Safe tel: URI. */
  telHref: string;
  /** Safe https://wa.me/... URI, strictly null unless a valid WhatsApp-routable number exists. */
  whatsappHref: string | null;
}

export interface FormattedEmailContact {
  /** Normalized trimmed email address. */
  email: string;
  /** Safe mailto: URI (with optional encoded subject). */
  mailtoHref: string;
}

export interface PhoneValidationResult {
  isValid: boolean;
  contact: FormattedPhoneContact | null;
  reason?: ContactValidationFailureReason;
}

export interface EmailValidationResult {
  isValid: boolean;
  contact: FormattedEmailContact | null;
  reason?: ContactValidationFailureReason;
}

export interface WhatsAppContactChannel {
  digits: string;
  displayValue: string;
  href: string;
}

export interface ResolvedProviderContactInfo {
  /** Validated phone channel; strictly null unless isPhoneVisible === true and valid. */
  phone: FormattedPhoneContact | null;
  /** Validated WhatsApp channel; strictly null unless a valid public international number exists. */
  whatsapp: WhatsAppContactChannel | null;
  /** Validated email channel; strictly null unless isEmailVisible === true and valid. */
  email: FormattedEmailContact | null;
  isPhoneVisible: boolean;
  isEmailVisible: boolean;
  hasPublicPhone: boolean;
  hasPublicWhatsapp: boolean;
  hasPublicEmail: boolean;
  hasAnyPublicContact: boolean;
  /** True when a phone value was marked visible but failed format/dialable validation. */
  hasInvalidPublicPhone: boolean;
  /** True when an email value was marked visible but failed email validation. */
  hasInvalidPublicEmail: boolean;
  /** True when raw contact data exists on the record but is hidden by privacy settings. */
  hasHiddenPrivateContact: boolean;
}

export interface ProviderContactIdentity {
  id?: string | null;
  slug?: string | null;
  displayName: string;
  avatarUrl?: string | null;
  headline?: string | null;
  city?: string | null;
  isVerified?: boolean;
  isAvailable?: boolean;
}
