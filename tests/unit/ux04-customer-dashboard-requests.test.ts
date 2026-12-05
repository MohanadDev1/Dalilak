import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  calculateCustomerRequestStats,
  deriveCustomerActionableTasks,
} from "@/features/customer-dashboard/lib/dashboard-data";
import type { ServiceRequest } from "@/types/service-request";

const ROOT = process.cwd();

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT, relativePath), "utf8");
}

function collectLeafKeys(obj: Record<string, unknown>, prefix = ""): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const full = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...collectLeafKeys(v as Record<string, unknown>, full));
    } else {
      keys.push(full);
    }
  }
  return keys.sort();
}

function makeSyntheticRequest(
  overrides: Partial<ServiceRequest> & { id: string; status: ServiceRequest["status"] },
): ServiceRequest {
  return {
    customer_id: "cust-1",
    provider_id: "prov-1",
    service_id: "svc-1",
    description: "Synthetic order description",
    location: null,
    delivery_type: "remote",
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
    service: {
      id: "svc-1",
      slug: "svc-1",
      title_ar: "تصميم شعار",
      title_en: "Logo Design",
      pricing_model: "fixed",
      price_amount: 10000,
      currency_code: "YER",
      pricing_unit: null,
    },
    provider: {
      id: "prov-1",
      slug: "prov-1",
      display_name: "Test Provider",
    },
    ...overrides,
  };
}

describe("UX04 — Customer Actionable Tasks & Dashboard Statistics", () => {
  it("derives exact actionable tasks for agreement approval, required payment, delivery review, and extension decisions", () => {
    const requests: ServiceRequest[] = [
      // Needs agreement approval
      makeSyntheticRequest({
        id: "req-agree",
        status: "accepted",
        agreement_status: "proposed",
      }),
      // Needs payment receipt
      makeSyntheticRequest({
        id: "req-pay",
        status: "accepted",
        agreement_status: "approved",
        agreement_is_free: false,
        payment_status: "not_uploaded",
      }),
      // Needs delivery review
      makeSyntheticRequest({
        id: "req-deliv",
        status: "delivered",
        agreement_status: "approved",
        payment_status: "confirmed",
      }),
      // In progress with pending provider extension
      makeSyntheticRequest({
        id: "req-ext",
        status: "in_progress",
        agreement_status: "approved",
        agreement_is_free: true,
      }),
      // Waiting on provider (NO customer action!)
      makeSyntheticRequest({
        id: "req-pending",
        status: "pending",
      }),
      // Completed (NO customer action!)
      makeSyntheticRequest({
        id: "req-done",
        status: "completed",
      }),
    ];

    const tasks = deriveCustomerActionableTasks(
      requests,
      new Set(["req-ext"]),
      "ar",
    );

    assert.equal(tasks.length, 4);
    assert.deepEqual(
      tasks.map((t) => `${t.requestId}:${t.kind}`).sort(),
      [
        "req-agree:approve_agreement",
        "req-deliv:review_delivery",
        "req-ext:decide_extension",
        "req-pay:submit_payment",
      ],
    );

    const stats = calculateCustomerRequestStats(requests, {
      actionRequiredCount: tasks.length,
      favoriteProvidersCount: 3,
    });
    assert.equal(stats.activeRequests, 5);
    assert.equal(stats.actionRequiredCount, 4);
    assert.equal(stats.completedRequests, 1);
    assert.equal(stats.favoriteProvidersCount, 3);
  });
});

describe("UX04 — Dashboard, Request List Groups, Simplified Card & Wizard Chat CTA", () => {
  it("mounts ActionRequiredSection, 4 KPI cards, and compact collapsible notifications on CustomerDashboard", () => {
    const dash = readProjectFile(
      "src/features/customer-dashboard/components/customer-dashboard.tsx",
    );
    const statsComp = readProjectFile(
      "src/features/customer-dashboard/components/customer-stats.tsx",
    );
    const quickActions = readProjectFile(
      "src/features/customer-dashboard/components/quick-actions.tsx",
    );

    assert.ok(dash.includes("<ActionRequiredSection"));
    assert.ok(statsComp.includes("stats.activeRequests"));
    assert.ok(statsComp.includes("stats.actionRequiredCount"));
    assert.ok(statsComp.includes("stats.completedRequests"));
    assert.ok(statsComp.includes("stats.favoriteProvidersCount"));
    assert.ok(quickActions.includes('data-compact-notifications-card="true"'));
  });

  it("organizes /customer/requests into 4 primary groups while preserving detailed status filters & pagination", () => {
    const reqList = readProjectFile(
      "src/features/requests/components/request-list.tsx",
    );
    const reqPage = readProjectFile(
      "src/app/[locale]/customer/requests/page.tsx",
    );
    const reqActions = readProjectFile(
      "src/features/requests/actions/request-actions.ts",
    );

    assert.ok(reqList.includes('data-request-primary-groups="true"'));
    assert.ok(reqList.includes('data-request-detailed-statuses="true"'));
    assert.ok(reqList.includes("PaginationNav"));
    assert.ok(reqPage.includes("currentGroup={group}"));
    assert.ok(reqActions.includes('effectiveGroup === "action_required"'));
  });

  it("simplifies RequestCard and preserves 3-step wizard, remote location rules, duplicate guard & direct chat CTA", () => {
    const card = readProjectFile(
      "src/features/requests/components/request-card.tsx",
    );
    const form = readProjectFile(
      "src/features/requests/components/request-form.tsx",
    );
    const confirm = readProjectFile(
      "src/features/requests/components/request-confirmation.tsx",
    );

    assert.ok(card.includes('data-request-card-action-cue="true"'));
    assert.ok(card.includes("/chat"));
    assert.equal(card.includes("{request.description}"), false);

    assert.ok(form.includes('data-remote-location-omitted="true"'));
    assert.ok(form.includes("existingActiveRequestId"));
    assert.equal(form.includes("postRequestRoadmap"), false);

    assert.ok(confirm.includes('data-confirmation-open-chat="true"'));
    assert.ok(confirm.includes("requestChatHref"));
  });

  it("maintains full AR/EN i18n key parity for all UX04 namespaces", () => {
    const ar = JSON.parse(readProjectFile("messages/ar.json"));
    const en = JSON.parse(readProjectFile("messages/en.json"));

    assert.deepEqual(
      collectLeafKeys(ar.CustomerDashboard),
      collectLeafKeys(en.CustomerDashboard),
    );
    assert.deepEqual(
      collectLeafKeys(ar.Requests.groups),
      collectLeafKeys(en.Requests.groups),
    );
    assert.equal(typeof ar.Requests.journey.openOrderChat, "string");
    assert.equal(typeof en.Requests.journey.openOrderChat, "string");
  });
});
