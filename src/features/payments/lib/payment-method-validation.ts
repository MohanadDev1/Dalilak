import type { ProviderPaymentMethodType } from "../types";

export type PaymentMethodFormatErrorReason =
  | "unsupported_method_type"
  | "too_short_or_long"
  | "control_characters"
  | "placeholder_sequence"
  | "invalid_kuraimi_format"
  | "invalid_yemeni_bank_format"
  | "invalid_local_network_format"
  | "invalid_exchange_company_format";

export interface PaymentMethodIdentifierValidationResult {
  valid: boolean;
  reasonCode: PaymentMethodFormatErrorReason | null;
}

const YEMENI_MOBILE_REGEX = /^(?:(?:\+|00)?967)?7[01378]\d{7}$/;
const IBAN_REGEX = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;

/**
 * Payment-method-specific account / transfer identifier validator.
 *
 * Mirrors `public.is_valid_provider_payment_method_identifier(text, text)` in
 * Migration `055` 1:1 so client, Server Action, and PostgreSQL trigger enforce
 * the exact same rules for Yemeni local channels without assuming every
 * transfer channel uses a conventional bank account number.
 */
export function validatePaymentMethodIdentifier(
  methodType: ProviderPaymentMethodType | string,
  identifier: string | null | undefined,
): PaymentMethodIdentifierValidationResult {
  const type = String(methodType ?? "").trim().toLowerCase();
  const raw = String(identifier ?? "").trim();

  if (
    type !== "kuraimi" &&
    type !== "yemeni_bank" &&
    type !== "exchange_company" &&
    type !== "local_network"
  ) {
    return { valid: false, reasonCode: "unsupported_method_type" };
  }

  if (raw.length < 4 || raw.length > 120) {
    return { valid: false, reasonCode: "too_short_or_long" };
  }

  if (/[\r\n\t]/.test(raw)) {
    return { valid: false, reasonCode: "control_characters" };
  }

  const compact = raw.replace(/[\s\-_/.()]+/g, "");
  if (compact.length < 4) {
    return { valid: false, reasonCode: "too_short_or_long" };
  }

  // Reject repeated single-character placeholders like "000000" or "aaaaaa"
  if (/^(.)\1{3,}$/.test(compact)) {
    return { valid: false, reasonCode: "placeholder_sequence" };
  }

  const digits = raw.replace(/[^0-9]+/g, "");

  if (type === "kuraimi") {
    // Al-Kuraimi numeric account (6..20 digits), Yemeni mobile/Mfloos number,
    // or alphanumeric Kuraimi identifier with 5..20 digits
    if (/^[0-9][0-9\s-]{5,24}$/.test(raw) && digits.length >= 6 && digits.length <= 20) {
      return { valid: true, reasonCode: null };
    }
    if (YEMENI_MOBILE_REGEX.test(compact)) {
      return { valid: true, reasonCode: null };
    }
    if (
      /^[A-Za-z0-9][A-Za-z0-9\s\-_]{4,35}$/.test(raw) &&
      digits.length >= 5 &&
      digits.length <= 20
    ) {
      return { valid: true, reasonCode: null };
    }
    return { valid: false, reasonCode: "invalid_kuraimi_format" };
  }

  if (type === "yemeni_bank") {
    // Conventional bank account number (6..28 digits) OR international IBAN
    if (/^[0-9][0-9\s-]{5,34}$/.test(raw) && digits.length >= 6 && digits.length <= 28) {
      return { valid: true, reasonCode: null };
    }
    if (IBAN_REGEX.test(compact.toUpperCase())) {
      return { valid: true, reasonCode: null };
    }
    return { valid: false, reasonCode: "invalid_yemeni_bank_format" };
  }

  if (type === "local_network") {
    // Mobile wallets & local networks (Jawali, Jaib, OneCash, Flosak, Cash, etc.):
    // Yemeni mobile number, 5..20 digit wallet/merchant ID, or structured wallet handle
    if (YEMENI_MOBILE_REGEX.test(compact)) {
      return { valid: true, reasonCode: null };
    }
    if (/^[0-9][0-9\s-]{4,24}$/.test(raw) && digits.length >= 5 && digits.length <= 20) {
      return { valid: true, reasonCode: null };
    }
    if (
      /^[A-Za-z0-9][A-Za-z0-9\s\-_.@]{3,39}$/.test(raw) &&
      compact.length >= 4 &&
      compact.length <= 32
    ) {
      return { valid: true, reasonCode: null };
    }
    return { valid: false, reasonCode: "invalid_local_network_format" };
  }

  // exchange_company: remittance/exchange channels (Al-Najm, Al-Emtiaz, Al-Busairi, etc.)
  // Do NOT require a conventional bank account number: allow recipient phone,
  // exchange account number, or meaningful branch/desk remittance details.
  if (/^\+?[0-9]{7,15}$/.test(compact)) {
    return { valid: true, reasonCode: null };
  }
  if (/^[0-9][0-9\s-]{4,28}$/.test(raw) && digits.length >= 5 && digits.length <= 24) {
    return { valid: true, reasonCode: null };
  }
  const meaningfulChars = raw.replace(/[^0-9A-Za-z\u0600-\u06FF]+/g, "");
  if (meaningfulChars.length >= 4) {
    return { valid: true, reasonCode: null };
  }

  return { valid: false, reasonCode: "invalid_exchange_company_format" };
}

export interface PaymentMethodEligibilityCandidate {
  method_type?: string | null;
  methodType?: string | null;
  provider_name?: string | null;
  providerName?: string | null;
  beneficiary_name?: string | null;
  beneficiaryName?: string | null;
  account_identifier?: string | null;
  accountIdentifier?: string | null;
  is_active?: boolean | null;
  isActive?: boolean | null;
}

/**
 * Checks whether a single provider payment method record is active and passes
 * all channel-specific identifier format rules.
 */
export function isValidActivePaymentMethod(
  method: PaymentMethodEligibilityCandidate,
): boolean {
  const isActive =
    method.isActive !== undefined ? Boolean(method.isActive) : Boolean(method.is_active);
  if (!isActive) return false;

  const providerName = (method.providerName ?? method.provider_name ?? "").trim();
  const beneficiaryName = (method.beneficiaryName ?? method.beneficiary_name ?? "").trim();
  if (providerName.length < 2 || beneficiaryName.length < 2) {
    return false;
  }

  const methodType = method.methodType ?? method.method_type ?? "";
  const identifier = method.accountIdentifier ?? method.account_identifier ?? "";

  return validatePaymentMethodIdentifier(methodType, identifier).valid;
}

/**
 * Counts how many payment methods qualify as valid, active receiving methods.
 */
export function countValidActivePaymentMethods(
  methods: readonly PaymentMethodEligibilityCandidate[],
): number {
  return methods.filter(isValidActivePaymentMethod).length;
}

/**
 * Returns true iff the provider has at least one valid, active receiving method.
 */
export function hasValidActivePaymentMethod(
  methods: readonly PaymentMethodEligibilityCandidate[],
): boolean {
  return methods.some(isValidActivePaymentMethod);
}

/**
 * Determines whether a service configuration represents a paid remote-capable
 * offering (`delivery_type` is `remote` or `both`, and price is not explicitly 0).
 */
export function isPaidRemoteCapableService(
  deliveryType: string | null | undefined,
  priceAmount: number | null | undefined,
): boolean {
  const normalizedDelivery = String(deliveryType ?? "in_person").trim().toLowerCase();
  if (normalizedDelivery !== "remote" && normalizedDelivery !== "both") {
    return false;
  }
  if (priceAmount === null || priceAmount === undefined) {
    return true;
  }
  return Number(priceAmount) > 0;
}
