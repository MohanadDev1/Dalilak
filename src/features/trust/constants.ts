import type {
  TrustEnforcementPolicy,
  TrustEnforcementThresholds,
  TrustViolationCategory,
} from "@/types/trust";

export const TRUST_VIOLATION_CATEGORIES = [
  "proven_payment_evidence_fraud",
  "proven_delivery_fraud",
  "confirmed_harassment_or_abuse",
  "confirmed_impersonation",
  "confirmed_transaction_manipulation",
  "repeated_intentional_non_delivery",
  "proven_reporting_or_dispute_abuse",
] as const satisfies readonly TrustViolationCategory[];

export const DEFAULT_TRUST_MIN_SAMPLE_SIZE = 10;

export const DEFAULT_TRUST_THRESHOLDS: TrustEnforcementThresholds = {
  normalMax: 9,
  warningMax: 19,
  targetedRestrictionMax: 39,
  transactionRestrictionMax: 59,
  temporarySuspensionMax: 79,
  elevatedReviewMin: 80,
};

export const DEFAULT_TRUST_ENFORCEMENT_POLICY: TrustEnforcementPolicy = {
  policyVersion: 1,
  minSampleSize: DEFAULT_TRUST_MIN_SAMPLE_SIZE,
  successRateWindowDays: null,
  appealWindowDays: 14,
  thresholds: { ...DEFAULT_TRUST_THRESHOLDS },
  restrictionDurationsDays: {
    targetedRestriction: 7,
    transactionRestriction: 14,
    temporarySuspension: 30,
  },
  violationCatalog: {
    proven_payment_evidence_fraud: {
      severity: "critical",
      points: 40,
      expirationDays: 365,
      requiresApproval: true,
      appealAvailable: true,
      applicableRestrictions: [
        "restrict_new_transactions",
        "restrict_new_requests",
        "restrict_accept_orders",
      ],
    },
    proven_delivery_fraud: {
      severity: "critical",
      points: 40,
      expirationDays: 365,
      requiresApproval: true,
      appealAvailable: true,
      applicableRestrictions: [
        "restrict_accept_orders",
        "restrict_publish_services",
      ],
    },
    confirmed_harassment_or_abuse: {
      severity: "high",
      points: 25,
      expirationDays: 180,
      requiresApproval: false,
      appealAvailable: true,
      applicableRestrictions: ["restrict_messaging", "restrict_new_requests"],
    },
    confirmed_impersonation: {
      severity: "critical",
      points: 50,
      expirationDays: 365,
      requiresApproval: true,
      appealAvailable: true,
      applicableRestrictions: [
        "restrict_new_transactions",
        "restrict_publish_services",
        "restrict_create_services",
      ],
    },
    confirmed_transaction_manipulation: {
      severity: "critical",
      points: 45,
      expirationDays: 365,
      requiresApproval: true,
      appealAvailable: true,
      applicableRestrictions: [
        "restrict_new_transactions",
        "restrict_accept_orders",
        "restrict_new_requests",
      ],
    },
    repeated_intentional_non_delivery: {
      severity: "high",
      points: 25,
      expirationDays: 180,
      requiresApproval: false,
      appealAvailable: true,
      applicableRestrictions: [
        "restrict_accept_orders",
        "restrict_publish_services",
      ],
    },
    proven_reporting_or_dispute_abuse: {
      severity: "medium",
      points: 15,
      expirationDays: 120,
      requiresApproval: false,
      appealAvailable: true,
      applicableRestrictions: ["formal_warning"],
    },
  },
};

export const TRUST_POLICY_SETTING_KEY = "trust_enforcement_policy" as const;
