import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  calculateProviderDashboardStats,
  deriveProviderActionableTasks,
} from "@/features/provider-dashboard/lib/dashboard-data";
import {
  evaluateProviderOnboardingReadiness,
  getNextOnboardingStage,
  getPreviousOnboardingStage,
  PROVIDER_ONBOARDING_STAGES,
  resolveOnboardingStageParam,
} from "@/features/providers/onboarding";
import { SERVICE_FORM_STEPS } from "@/features/services/constants";
import type { ServiceRequest } from "@/types/service-request";

const PROJECT_ROOT = process.cwd();
const UUID_CAT = "11111111-1111-4111-8111-111111111111";

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(PROJECT_ROOT, relativePath), "utf8");
}

function makeMockRequest(overrides: Partial<ServiceRequest>): ServiceRequest {
  return {
    id: "req-1",
    customer_id: "cust-1",
    provider_id: "prov-1",
    service_id: "svc-1",
    description: "طلب خدمة تجريبي",
    location: "صنعاء",
    delivery_type: "remote",
    status: "pending",
    created_at: "2026-12-06T08:00:00.000Z",
    updated_at: "2026-12-06T09:00:00.000Z",
    service: {
      id: "svc-1",
      slug: "arch-design",
      title_ar: "تصميم معماري متكامل",
      title_en: "Architectural Design",
      pricing_model: "fixed",
      price_amount: 25000,
      currency_code: "YER",
      pricing_unit: null,
    },
    customer: {
      id: "cust-1",
      full_name: "عميل تجريبي",
    },
    ...overrides,
  };
}

describe("UX06 — 1. Provider Onboarding Sequence, Non-Circular Readiness & Previous Navigation", () => {
  it("orders the 8 onboarding stages by real readiness dependencies and maps legacy step params", () => {
    assert.deepEqual(PROVIDER_ONBOARDING_STAGES, [
      "basic",
      "expertise",
      "identity",
      "terms",
      "payment",
      "optional",
      "readiness",
      "service",
    ]);

    assert.equal(resolveOnboardingStageParam("identity"), "identity");
    assert.equal(resolveOnboardingStageParam("terms"), "terms");
    assert.equal(resolveOnboardingStageParam("payment"), "payment");
    assert.equal(resolveOnboardingStageParam("experience"), "optional");
    assert.equal(resolveOnboardingStageParam("portfolio"), "optional");
    assert.equal(resolveOnboardingStageParam("unknown_step"), undefined);
  });

  it("never skips identity verification when navigating backward with getPreviousOnboardingStage", () => {
    const visitedBackwards: string[] = [];
    let cursor = PROVIDER_ONBOARDING_STAGES[PROVIDER_ONBOARDING_STAGES.length - 1] ?? null;

    while (cursor) {
      visitedBackwards.push(cursor);
      cursor = getPreviousOnboardingStage(cursor);
    }

    assert.deepEqual(visitedBackwards, [
      "service",
      "readiness",
      "optional",
      "payment",
      "terms",
      "identity",
      "expertise",
      "basic",
    ]);
    assert.equal(getPreviousOnboardingStage("terms"), "identity");
    assert.equal(getNextOnboardingStage("identity"), "terms");
  });

  it("eliminates circular service requirement before profile readiness and keeps optional items non-blocking", () => {
    const completeWithoutService = evaluateProviderOnboardingReadiness({
      displayName: "مكتب التصميم الحديث",
      city: "صنعاء",
      area: "حدة",
      primaryCategoryId: UUID_CAT,
      primarySpecialization: "التصميم المعماري",
      headlineAr: "مكتب هندسي متخصص في التصميم المعماري الحديث",
      headlineEn: "",
      bioAr:
        "نقدم خدمات التصميم المعماري والتخطيط الهندسي للمباني السكنية والتجارية بدقة واحترافية.",
      bioEn: "",
      skills: ["AutoCAD", "Revit"],
      identityVerificationStatus: "approved",
      providerTermsAccepted: true,
      requirePaymentMethod: true,
      activePaymentMethodsCount: 1,
      // Zero services, zero qualifications, zero portfolio items!
      services: [],
      qualificationsCount: 0,
      portfolioCount: 0,
      yearsOfExperience: 0,
      isPublished: false,
      canCreateService: true,
    });

    assert.equal(completeWithoutService.percentage, 100);
    assert.equal(completeWithoutService.isReadyToPublish, true);
    assert.equal(completeWithoutService.hasFirstService, false);
    assert.equal(completeWithoutService.canCreateFirstService, true);
    assert.equal(completeWithoutService.recommendedNextStage, "readiness");

    const optionalStage = completeWithoutService.stages.find(
      (s) => s.id === "optional",
    );
    assert.equal(optionalStage?.isOptional, true);

    // Once published, recommendedNextStage advances cleanly to Stage 8 (`service`)
    const afterPublish = evaluateProviderOnboardingReadiness({
      displayName: "مكتب التصميم الحديث",
      city: "صنعاء",
      area: "حدة",
      primaryCategoryId: UUID_CAT,
      primarySpecialization: "التصميم المعماري",
      headlineAr: "مكتب هندسي متخصص في التصميم المعماري الحديث",
      headlineEn: "",
      bioAr:
        "نقدم خدمات التصميم المعماري والتخطيط الهندسي للمباني السكنية والتجارية بدقة واحترافية.",
      bioEn: "",
      skills: ["AutoCAD"],
      identityVerificationStatus: "approved",
      providerTermsAccepted: true,
      requirePaymentMethod: true,
      activePaymentMethodsCount: 1,
      services: [],
      isPublished: true,
      canCreateService: true,
    });
    assert.equal(afterPublish.recommendedNextStage, "service");
  });
});

describe("UX06 — 2. Provider Dashboard Actionable Tasks, Stats & Identity Upload Suppression", () => {
  it("derives incoming requests, payment reviews, agreement proposals, revisions, and extensions accurately", () => {
    const requests: ServiceRequest[] = [
      makeMockRequest({ id: "r-pending", status: "pending" }),
      makeMockRequest({
        id: "r-pay-review",
        status: "accepted",
        agreement_status: "approved",
        payment_status: "pending_review",
      }),
      makeMockRequest({
        id: "r-agreement",
        status: "accepted",
        agreement_status: "not_set",
      }),
      makeMockRequest({
        id: "r-revision",
        status: "revision_requested",
      }),
      makeMockRequest({
        id: "r-exec",
        status: "in_progress",
        payment_status: "confirmed",
      }),
      makeMockRequest({
        id: "r-done",
        status: "completed",
      }),
    ];

    const tasks = deriveProviderActionableTasks(
      requests,
      new Set(["r-exec"]),
      "ar",
    );
    const kinds = tasks.map((t) => `${t.requestId}:${t.kind}`);

    assert.ok(kinds.includes("r-pending:respond_incoming"));
    assert.ok(kinds.includes("r-pay-review:review_payment_receipt"));
    assert.ok(kinds.includes("r-agreement:propose_agreement"));
    assert.ok(kinds.includes("r-revision:handle_revision"));
    assert.ok(kinds.includes("r-exec:decide_extension"));
    assert.ok(kinds.includes("r-exec:submit_delivery"));
    assert.equal(
      tasks.some((t) => t.requestId === "r-done"),
      false,
      "Completed orders must not appear as actionable tasks",
    );

    const stats = calculateProviderDashboardStats(
      [{ is_active: true }, { is_active: false }],
      requests,
      2,
      {
        pendingPaymentReviewsCount: 1,
        actionRequiredCount: tasks.length,
      },
    );
    assert.equal(stats.publishedServicesCount, 1);
    assert.equal(stats.totalServicesCount, 2);
    assert.equal(stats.pendingRequestsCount, 1);
    assert.equal(stats.activeWorkCount, 4);
    assert.equal(stats.pendingPaymentReviewsCount, 1);
    assert.equal(stats.completedRequestsCount, 1);
  });

  it("hides full identity upload card for approved providers, passes server initialStatus, and keeps AI reply assistant collapsible", () => {
    const dashSrc = readProjectFile(
      "src/features/provider-dashboard/components/provider-dashboard.tsx",
    );
    assert.match(dashSrc, /shouldShowIdentityUploadCard/);
    assert.match(dashSrc, /!isIdentityApproved/);
    assert.match(dashSrc, /initialStatus=\{data\.ownIdentityStatus \?\? null\}/);
    assert.match(dashSrc, /data-provider-reply-assistant-toggle="true"/);
    assert.match(dashSrc, /data-provider-performance-metrics="true"/);
  });
});

describe("UX06 — 3. Profile Tabs, 4-Step Service Editor, Card Simplification & Delete Confirmations", () => {
  it("organizes professional profile into 6 tabs with one unified readiness summary and removes legacy workspace detours", () => {
    const profileFormSrc = readProjectFile(
      "src/features/providers/components/provider-profile-form.tsx",
    );
    for (const tab of [
      "info",
      "qualifications",
      "identity",
      "payments",
      "portfolio",
      "settings",
    ]) {
      assert.match(profileFormSrc, new RegExp(`data-profile-tab="${tab}"`));
    }
    assert.match(profileFormSrc, /data-profile-ai-tools-toggle="true"/);
    assert.equal(
      profileFormSrc.includes("ProviderCompletionCard"),
      false,
      "Competing ProviderCompletionCard must not render alongside unified readiness summary",
    );

    const workspacePageSrc = readProjectFile(
      "src/app/[locale]/(provider)/workspace/page.tsx",
    );
    assert.match(workspacePageSrc, /ROUTES\.provider\.dashboard/);
    assert.match(workspacePageSrc, /ROUTES\.provider\.profile/);
  });

  it("organizes ServiceForm into 4 steps and groups AI writing tools behind expandable actions", () => {
    assert.deepEqual(SERVICE_FORM_STEPS, [
      "content",
      "pricing",
      "cover",
      "review",
    ]);

    const serviceFormSrc = readProjectFile(
      "src/features/services/components/service-form.tsx",
    );
    for (const step of SERVICE_FORM_STEPS) {
      assert.match(
        serviceFormSrc,
        new RegExp(`data-service-step-panel="${step}"`),
      );
    }
    assert.match(serviceFormSrc, /data-service-ai-draft-toggle="true"/);
    assert.match(serviceFormSrc, /data-service-ai-refine-toggle="true"/);
    assert.match(serviceFormSrc, /ServiceDraftAssistantPanel/);
    assert.match(serviceFormSrc, /DescriptionRefineToolbar/);
    assert.match(serviceFormSrc, /CategoryMismatchAlert/);
  });

  it("fixes service/portfolio cards, breadcrumbs, and adds missing delete confirmations for qualifications and avatar", () => {
    const servicesManagerSrc = readProjectFile(
      "src/features/services/components/provider-services-manager.tsx",
    );
    assert.match(servicesManagerSrc, /backToDashboardButton/);
    assert.equal(
      /ROUTES\.provider\.root[\s\S]{0,80}activateProviderProfileButton/.test(
        servicesManagerSrc,
      ),
      false,
      "Active services manager header must not label Back to Dashboard as activateProviderProfileButton",
    );
    assert.match(servicesManagerSrc, /deleteConfirmTitle/);

    const portfolioPageSrc = readProjectFile(
      "src/app/[locale]/provider/portfolio/page.tsx",
    );
    assert.match(portfolioPageSrc, /data-portfolio-breadcrumb="true"/);
    assert.equal(
      portfolioPageSrc.includes("ROUTES.provider.services"),
      false,
      "Portfolio breadcrumb must not route through /provider/services",
    );

    const portfolioCardSrc = readProjectFile(
      "src/features/portfolio/components/portfolio-card.tsx",
    );
    assert.match(portfolioCardSrc, /publishItemAction/);
    assert.match(portfolioCardSrc, /unpublishItemAction/);
    assert.equal(
      portfolioCardSrc.includes("DropdownMenu"),
      false,
      "PortfolioCard must not duplicate footer actions inside an extra dropdown menu",
    );

    const qualSrc = readProjectFile(
      "src/features/providers/components/provider-qualifications-manager.tsx",
    );
    assert.match(qualSrc, /data-qualification-delete-dialog="true"/);

    const avatarSrc = readProjectFile(
      "src/features/users/components/avatar-upload-field.tsx",
    );
    assert.match(avatarSrc, /data-avatar-remove-dialog="true"/);
  });

  it("maintains 100% i18n key parity between messages/ar.json and messages/en.json", () => {
    const ar = JSON.parse(readProjectFile("messages/ar.json")) as Record<
      string,
      unknown
    >;
    const en = JSON.parse(readProjectFile("messages/en.json")) as Record<
      string,
      unknown
    >;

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
