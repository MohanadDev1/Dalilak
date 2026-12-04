import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  ADMIN_PROVIDERS_ERROR_CODES,
  createSetProviderServiceRestrictionSchema,
} from "@/features/admin/providers/lib/provider-review-schemas";
import {
  ADMIN_SERVICES_ERROR_CODES,
  evaluateServiceReactivationEligibility,
  parseAdminServiceRpcError,
} from "@/features/admin/services/lib/service-admin-schemas";
import {
  CURRENT_PROVIDER_TERMS_VERSION,
  evaluateProviderReadiness,
  parseProviderReadinessRpcPayload,
  parseServiceEligibilityDbError,
  type ProviderReadinessInput,
} from "@/features/providers/readiness";
import { ROUTES } from "@/lib/constants";

const PROJECT_ROOT = process.cwd();
const UUID_1 = "11111111-1111-4111-8111-111111111111";
const UUID_2 = "22222222-2222-4222-8222-222222222222";

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(PROJECT_ROOT, relativePath), "utf8");
}

function buildCompleteEligibleInput(
  overrides: Partial<ProviderReadinessInput> = {},
): ProviderReadinessInput {
  return {
    hasProviderProfile: true,
    providerId: UUID_1,
    isAccountActive: true,
    accountStatus: "active",
    fullName: "مهند العولقي",
    displayName: "مكتب العولقي للتصميم المعماري",
    city: "صنعاء",
    area: "حدة",
    primaryCategoryId: UUID_2,
    isPrimaryCategoryActive: true,
    primarySpecialization: "التصميم المعماري",
    headlineAr: "مهندس معماري معتمد بخبرة عملية في التصاميم الحديثة",
    headlineEn: "",
    bioAr:
      "نقدم خدمات التصميم المعماري والإشراف الهندسي الاحترافي للمشاريع السكنية والتجارية بدقة عالية.",
    bioEn: "",
    skills: ["AutoCAD", "Revit"],
    identityVerificationStatus: "approved",
    providerTermsAcceptedAt: "2026-12-04T10:00:00.000Z",
    providerTermsVersion: CURRENT_PROVIDER_TERMS_VERSION,
    currentTermsVersion: CURRENT_PROVIDER_TERMS_VERSION,
    requirePaymentMethod: true,
    activePaymentMethodsCount: 1,
    serviceCreationRestricted: false,
    servicePublicationRestricted: false,
    // Optional items intentionally ZERO to prove they are NEVER mandatory
    qualificationsCount: 0,
    portfolioCount: 0,
    yearsOfExperience: 0,
    experienceSummary: "",
    publishedServicesCount: 0,
    draftServicesCount: 0,
    inactiveServicesCount: 0,
    ...overrides,
  };
}

describe("WP02 — 1. Complete Provider & Optional Enhancements Separation", () => {
  it("grants 100% readiness and allows service creation/publication without optional portfolio, qualifications, or experience", () => {
    const readiness = evaluateProviderReadiness(buildCompleteEligibleInput());

    assert.equal(readiness.completionPercentage, 100);
    assert.equal(readiness.completedMandatoryCount, 8);
    assert.equal(readiness.totalMandatoryCount, 8);
    assert.equal(readiness.canCreateService, true);
    assert.equal(readiness.canPublishService, true);
    assert.equal(readiness.canAccessExistingOrders, true);
    assert.deepEqual(readiness.missingRequirements, []);
    assert.deepEqual(readiness.pendingAdminRequirements, []);
    assert.deepEqual(readiness.blockedRequirements, []);
    assert.deepEqual(readiness.blockingReasons, []);
    assert.equal(readiness.primaryNextAction.kind, "ready");
    assert.equal(readiness.primaryNextAction.href, ROUTES.provider.serviceNew);

    // Optional enhancements exist and are incomplete without reducing mandatory readiness
    assert.equal(readiness.optionalEnhancements.length, 3);
    assert.equal(
      readiness.optionalEnhancements.every((o) => o.completed === false),
      true,
    );
  });
});

describe("WP02 — 2. Incomplete Provider Attempting Service Creation & Next-Step Navigation", () => {
  it("blocks brand-new user with no provider profile and routes to exact missing personal/professional steps", () => {
    const readiness = evaluateProviderReadiness({
      hasProviderProfile: false,
      isAccountActive: true,
      accountStatus: "active",
      fullName: "",
      identityVerificationStatus: "not_submitted",
      activePaymentMethodsCount: 0,
    });

    assert.equal(readiness.canCreateService, false);
    assert.equal(readiness.canPublishService, false);
    assert.equal(readiness.completionPercentage, 25); // active_account + no_active_restriction
    assert.ok(readiness.missingRequirements.includes("personal_info"));
    assert.ok(readiness.missingRequirements.includes("professional_info"));
    assert.ok(readiness.missingRequirements.includes("specialization_category"));
    assert.ok(readiness.missingRequirements.includes("identity_verification"));
    assert.ok(readiness.missingRequirements.includes("provider_terms"));
    assert.ok(readiness.missingRequirements.includes("payment_method"));

    assert.equal(readiness.primaryNextAction.kind, "complete_requirement");
    assert.equal(readiness.primaryNextAction.requirementKey, "personal_info");
    assert.equal(readiness.primaryNextAction.href, ROUTES.profile.edit);
  });

  it("blocks when primary category is inactive and routes directly to expertise stage", () => {
    const readiness = evaluateProviderReadiness(
      buildCompleteEligibleInput({
        isPrimaryCategoryActive: false,
      }),
    );

    assert.equal(readiness.canCreateService, false);
    assert.equal(readiness.canPublishService, false);
    assert.ok(
      readiness.blockingReasons.some((r) => r.code === "category_inactive"),
    );
    assert.equal(
      readiness.primaryNextAction.requirementKey,
      "specialization_category",
    );
    assert.equal(
      readiness.primaryNextAction.href,
      `${ROUTES.provider.profile}?step=expertise`,
    );
  });

  it("blocks when provider terms are unaccepted or outdated version", () => {
    const notAccepted = evaluateProviderReadiness(
      buildCompleteEligibleInput({
        providerTermsAcceptedAt: null,
        providerTermsVersion: null,
      }),
    );
    assert.equal(notAccepted.canCreateService, false);
    assert.equal(notAccepted.canPublishService, false);
    assert.ok(
      notAccepted.blockingReasons.some((r) => r.code === "terms_not_accepted"),
    );
    assert.equal(notAccepted.primaryNextAction.requirementKey, "provider_terms");

    const outdated = evaluateProviderReadiness(
      buildCompleteEligibleInput({
        providerTermsAcceptedAt: "2026-01-01T00:00:00.000Z",
        providerTermsVersion: "2026-01-v0",
      }),
    );
    assert.equal(outdated.canCreateService, false);
    assert.ok(
      outdated.blockingReasons.some((r) => r.code === "terms_version_outdated"),
    );
  });
});

describe("WP02 — 3. Pending Identity Approval vs. Rejected / Resubmission Required", () => {
  it("blocks service creation for pending identity WITHOUT showing any misleading fix action or link", () => {
    for (const status of [
      "submitted",
      "screening_pending",
      "screening_completed",
      "under_review",
    ] as const) {
      const readiness = evaluateProviderReadiness(
        buildCompleteEligibleInput({
          identityVerificationStatus: status,
        }),
      );

      assert.equal(readiness.canCreateService, false);
      assert.equal(readiness.canPublishService, false);
      assert.deepEqual(readiness.missingRequirements, []);
      assert.deepEqual(readiness.pendingAdminRequirements, [
        "identity_verification",
      ]);

      const identityReq = readiness.mandatoryRequirements.find(
        (r) => r.key === "identity_verification",
      );
      assert.equal(identityReq?.status, "pending_admin");
      assert.equal(
        identityReq?.actionHref,
        null,
        `Pending admin status "${status}" MUST NEVER provide a misleading fix URL`,
      );
      assert.deepEqual(readiness.authorizedNextActionRoutes, []);
      assert.equal(readiness.primaryNextAction.kind, "await_admin_review");
      assert.equal(readiness.primaryNextAction.href, null);
    }
  });

  it("blocks rejected and resubmission_required identity WITH actionable link and reviewer note", () => {
    const rejected = evaluateProviderReadiness(
      buildCompleteEligibleInput({
        identityVerificationStatus: "rejected",
        identityRejectionReason: "الوثيقة منتهية الصلاحية",
      }),
    );
    assert.equal(rejected.canCreateService, false);
    assert.ok(rejected.missingRequirements.includes("identity_verification"));
    const rejReq = rejected.mandatoryRequirements.find(
      (r) => r.key === "identity_verification",
    );
    assert.equal(rejReq?.detailCode, "identity_rejected");
    assert.equal(rejReq?.reasonText, "الوثيقة منتهية الصلاحية");
    assert.equal(rejReq?.actionHref, `${ROUTES.provider.profile}?step=identity`);

    const resub = evaluateProviderReadiness(
      buildCompleteEligibleInput({
        identityVerificationStatus: "resubmission_required",
        identityResubmissionInstructions: "يرجى رفع صورة أوضح للوجه الخلفي",
      }),
    );
    assert.equal(resub.canCreateService, false);
    const resubReq = resub.mandatoryRequirements.find(
      (r) => r.key === "identity_verification",
    );
    assert.equal(resubReq?.detailCode, "identity_resubmission_required");
    assert.equal(resubReq?.reasonText, "يرجى رفع صورة أوضح للوجه الخلفي");
    assert.equal(
      resubReq?.actionHref,
      `${ROUTES.provider.profile}?step=identity`,
    );
  });
});

describe("WP02 — 4. Missing Payment Requirements, Suspended Accounts & Active Restrictions", () => {
  it("blocks missing active payment method when policy requires it, and links to payment methods page", () => {
    const missingPay = evaluateProviderReadiness(
      buildCompleteEligibleInput({
        requirePaymentMethod: true,
        activePaymentMethodsCount: 0,
      }),
    );
    assert.equal(missingPay.canCreateService, false);
    assert.equal(missingPay.canPublishService, false);
    assert.ok(missingPay.missingRequirements.includes("payment_method"));
    assert.equal(missingPay.primaryNextAction.kind, "complete_requirement");
    assert.equal(missingPay.primaryNextAction.href, ROUTES.provider.paymentMethods);

    const optionalPay = evaluateProviderReadiness(
      buildCompleteEligibleInput({
        requirePaymentMethod: false,
        activePaymentMethodsCount: 0,
      }),
    );
    assert.equal(optionalPay.canCreateService, true);
    assert.equal(optionalPay.canPublishService, true);
  });

  it("blocks suspended accounts fail-closed across create, publish, and order access", () => {
    const suspended = evaluateProviderReadiness(
      buildCompleteEligibleInput({
        isAccountActive: false,
        accountStatus: "suspended",
      }),
    );
    assert.equal(suspended.canCreateService, false);
    assert.equal(suspended.canPublishService, false);
    assert.equal(suspended.canAccessExistingOrders, false);
    assert.ok(suspended.blockedRequirements.includes("active_account"));
    assert.equal(suspended.primaryNextAction.kind, "restricted");
    assert.equal(suspended.primaryNextAction.href, null);
  });

  it("enforces administrative service creation/publication restrictions while preserving existing active orders", () => {
    const createOnlyRestricted = evaluateProviderReadiness(
      buildCompleteEligibleInput({
        serviceCreationRestricted: true,
        servicePublicationRestricted: false,
        serviceRestrictionReason: "مراجعة جودة الخدمات المضافة حديثاً",
      }),
    );
    assert.equal(createOnlyRestricted.canCreateService, false);
    assert.equal(createOnlyRestricted.canPublishService, true);
    assert.equal(createOnlyRestricted.canAccessExistingOrders, true);
    assert.equal(
      createOnlyRestricted.restrictions.reason,
      "مراجعة جودة الخدمات المضافة حديثاً",
    );

    const publishRestricted = evaluateProviderReadiness(
      buildCompleteEligibleInput({
        serviceCreationRestricted: false,
        servicePublicationRestricted: true,
        serviceRestrictionReason: "تقييد مؤقت للنشر لحين استكمال المراجعة",
      }),
    );
    assert.equal(publishRestricted.canCreateService, true);
    assert.equal(publishRestricted.canPublishService, false);
    assert.equal(publishRestricted.canAccessExistingOrders, true);
  });
});

describe("WP02 — 5. Legacy Services, Draft Preservation & RPC/DB Error Mapping", () => {
  it("tracks legacy published services safely without deleting them and flags compliance state", () => {
    const legacyIncomplete = evaluateProviderReadiness(
      buildCompleteEligibleInput({
        identityVerificationStatus: "not_submitted",
        publishedServicesCount: 3,
        draftServicesCount: 1,
      }),
    );

    assert.equal(legacyIncomplete.canCreateService, false);
    assert.equal(legacyIncomplete.canPublishService, false);
    assert.equal(legacyIncomplete.canAccessExistingOrders, true);
    assert.equal(legacyIncomplete.legacy.hasLegacyPublishedServices, true);
    assert.equal(legacyIncomplete.legacy.publishedServicesCount, 3);
    assert.equal(legacyIncomplete.legacy.draftServicesCount, 1);
    assert.equal(
      legacyIncomplete.legacy.transitionState,
      "legacy_needs_compliance",
    );
  });

  it("hydrates SQL get_provider_readiness JSON payload cleanly and maps DB trigger errors", () => {
    const hydrated = parseProviderReadinessRpcPayload({
      has_provider_profile: true,
      provider_id: UUID_1,
      current_terms_version: CURRENT_PROVIDER_TERMS_VERSION,
      accepted_terms_version: CURRENT_PROVIDER_TERMS_VERSION,
      terms_accepted_at: "2026-12-04T12:00:00Z",
      require_payment_method: true,
      active_payment_methods_count: 2,
      identity_verification_status: "under_review",
      service_creation_restricted: false,
      service_publication_restricted: false,
      published_services_count: 1,
      draft_services_count: 2,
      inactive_services_count: 0,
      mandatory_requirements: [
        { key: "active_account", status: "completed", detail_code: "account_active" },
        { key: "personal_info", status: "completed", detail_code: "personal_info_complete" },
        { key: "professional_info", status: "completed", detail_code: "professional_info_complete" },
        { key: "specialization_category", status: "completed", detail_code: "specialization_category_complete" },
        { key: "identity_verification", status: "pending_admin", detail_code: "identity_pending_review" },
        { key: "provider_terms", status: "completed", detail_code: "terms_accepted" },
        { key: "payment_method", status: "completed", detail_code: "payment_method_active" },
        { key: "no_active_restriction", status: "completed", detail_code: "no_active_restriction" },
      ],
      optional_enhancements: [
        { key: "qualifications", completed: false, count: 0 },
        { key: "portfolio", completed: true, count: 3 },
        { key: "experience", completed: false, count: 0 },
      ],
    });

    assert.ok(hydrated);
    assert.equal(hydrated.canCreateService, false);
    assert.equal(hydrated.canPublishService, false);
    assert.equal(hydrated.completionPercentage, 88);
    assert.equal(hydrated.primaryNextAction.kind, "await_admin_review");
    assert.equal(hydrated.primaryNextAction.href, null);

    assert.deepEqual(
      parseServiceEligibilityDbError(
        "PROVIDER_NOT_ELIGIBLE_CREATE:identity_not_submitted: blocked",
      ),
      {
        code: "PROVIDER_NOT_ELIGIBLE_CREATE",
        reasonCode: "identity_not_submitted",
      },
    );
    assert.deepEqual(
      parseServiceEligibilityDbError(
        "PROVIDER_NOT_ELIGIBLE_PUBLISH:payment_method_required: blocked",
      ),
      {
        code: "PROVIDER_NOT_ELIGIBLE_PUBLISH",
        reasonCode: "payment_method_required",
      },
    );
  });

  it("enforces mandatory reason on admin service restrictions and blocks admin reactivation when identity is unapproved or restricted", () => {
    const restrictionSchema = createSetProviderServiceRestrictionSchema();
    assert.equal(
      restrictionSchema.safeParse({
        providerId: UUID_1,
        restrictCreation: true,
        restrictPublication: true,
        reason: "short",
      }).success,
      false,
    );
    assert.equal(
      restrictionSchema.safeParse({
        providerId: UUID_1,
        restrictCreation: true,
        restrictPublication: false,
        reason: "Temporary service creation hold pending policy compliance review",
      }).success,
      true,
    );

    assert.deepEqual(
      evaluateServiceReactivationEligibility({
        status: "inactive",
        providerAccountStatus: "active",
        providerProfileIsActive: true,
        providerIsPublished: true,
        providerIdentityStatus: "under_review",
        categoryIsActive: true,
        hasSubcategory: false,
        subcategoryIsActive: null,
      }),
      { canReactivate: false, blockReason: "provider_identity_unapproved" },
    );

    assert.deepEqual(
      evaluateServiceReactivationEligibility({
        status: "inactive",
        providerAccountStatus: "active",
        providerProfileIsActive: true,
        providerIsPublished: true,
        providerIdentityStatus: "approved",
        providerPublicationRestricted: true,
        categoryIsActive: true,
        hasSubcategory: false,
        subcategoryIsActive: null,
      }),
      { canReactivate: false, blockReason: "provider_publication_restricted" },
    );

    assert.equal(
      parseAdminServiceRpcError("PROVIDER_IDENTITY_UNAPPROVED: blocked").code,
      ADMIN_SERVICES_ERROR_CODES.PROVIDER_IDENTITY_UNAPPROVED,
    );
    assert.equal(
      parseAdminServiceRpcError("PROVIDER_PUBLICATION_RESTRICTED: blocked").code,
      ADMIN_SERVICES_ERROR_CODES.PROVIDER_PUBLICATION_RESTRICTED,
    );
    assert.equal(
      parseAdminServiceRpcError("PROVIDER_REQUIREMENTS_INCOMPLETE: blocked").code,
      ADMIN_SERVICES_ERROR_CODES.PROVIDER_REQUIREMENTS_INCOMPLETE,
    );
    assert.ok(ADMIN_PROVIDERS_ERROR_CODES.REASON_REQUIRED);
  });
});

describe("WP02 — 6. Static Security Audit: DB Trigger, RLS, APIs, Actions & i18n Parity", () => {
  it("enforces eligibility at database trigger, RLS, Server Actions, and API routes without mass-unpublishing legacy services", () => {
    const migration054 = readProjectFile(
      "supabase/migrations/20261204000054_wp02_provider_readiness_enforcement.sql",
    );

    // Must protect privileged terms & restriction columns
    assert.match(migration054, /app\.provider_terms_rpc_context/);
    assert.match(migration054, /app\.provider_restriction_rpc_context/);
    assert.match(migration054, /app\.identity_rpc_context/); // Preserves WP01!

    // Must enforce BEFORE INSERT OR UPDATE trigger on public.services
    assert.match(migration054, /trg_services_enforce_provider_eligibility/);
    assert.match(migration054, /PROVIDER_NOT_ELIGIBLE_CREATE/);
    assert.match(migration054, /PROVIDER_NOT_ELIGIBLE_PUBLISH/);
    assert.match(migration054, /app_private\.has_customer_request_for_service/);
    assert.match(migration054, /admin_set_provider_service_restriction/);
    assert.match(migration054, /PROVIDER_IDENTITY_UNAPPROVED/);

    // Must NEVER delete or mass-unpublish existing services
    assert.equal(
      /DELETE\s+FROM\s+public\.services/i.test(migration054),
      false,
      "Migration must never delete existing services",
    );
    assert.equal(
      /UPDATE\s+public\.services\s+SET\s+status\s*=\s*'inactive'/i.test(
        migration054,
      ),
      false,
      "Migration must never mass-unpublish existing production services",
    );

    // Server actions must evaluate server-side readiness, never trusting client flags
    const servicesActions = readProjectFile("src/features/services/actions.ts");
    assert.match(servicesActions, /getAuthoritativeProviderReadinessForUser/);
    assert.match(servicesActions, /SERVICE_READINESS_BLOCKED/);
    assert.match(servicesActions, /SERVICE_PUBLICATION_BLOCKED/);

    // Direct API routes enforce readiness / auth fail-closed
    const draftRoute = readProjectFile(
      "src/app/api/ai/provider/service-draft/route.ts",
    );
    assert.match(draftRoute, /getAuthoritativeProviderReadinessForUser/);
    assert.match(draftRoute, /PROVIDER_NOT_ELIGIBLE/);
    assert.match(draftRoute, /status:\s*403/);

    const readinessRoute = readProjectFile(
      "src/app/api/provider/readiness/route.ts",
    );
    assert.match(readinessRoute, /getCurrentAuthUser/);
    assert.match(readinessRoute, /status:\s*401/);
    assert.match(readinessRoute, /no-store/);
  });

  it("includes exact required Arabic message and 100% Arabic/English i18n key parity", () => {
    const ar = JSON.parse(readProjectFile("messages/ar.json")) as Record<
      string,
      unknown
    >;
    const en = JSON.parse(readProjectFile("messages/en.json")) as Record<
      string,
      unknown
    >;

    const arProvider = ar.ProviderProfile as Record<string, unknown>;
    const arReadiness = arProvider.readiness as Record<string, unknown>;
    assert.equal(
      arReadiness.createServiceBlockedMessage,
      "لا يمكنك إضافة خدمة حالياً. يرجى استكمال المتطلبات التالية لتفعيل حساب مقدم الخدمة.",
    );

    const flatten = (
      obj: Record<string, unknown>,
      prefix = "",
    ): string[] => {
      const out: string[] = [];
      for (const [k, v] of Object.entries(obj)) {
        const key = prefix ? `${prefix}.${k}` : k;
        if (v && typeof v === "object" && !Array.isArray(v)) {
          out.push(...flatten(v as Record<string, unknown>, key));
        } else {
          out.push(key);
        }
      }
      return out;
    };

    const arKeys = new Set(flatten(ar));
    const enKeys = new Set(flatten(en));
    assert.equal(arKeys.size, enKeys.size);
    for (const k of arKeys) {
      assert.equal(enKeys.has(k), true, `Missing EN key: ${k}`);
    }
  });
});
