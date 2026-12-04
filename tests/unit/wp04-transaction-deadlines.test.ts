import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  DEFAULT_TRANSACTION_DEADLINE_POLICY,
  parseTransactionDeadlinePolicyValue,
  transactionDeadlinePolicySchema,
} from "@/features/admin/settings/lib/platform-settings-schemas";
import {
  canActorRequestStageExtension,
  canActorRespondToExtension,
  computeServerClockOffsetMs,
  computeServerSyncedCountdown,
  formatLocalizedDeadlineTimestamp,
  splitMilliseconds,
} from "@/features/requests/deadlines/deadline-engine";
import {
  requestStageDeadlineExtensionSchema,
  respondStageDeadlineExtensionSchema,
} from "@/features/requests/deadlines/schemas";
import type {
  RequestDeadlineExtensionItem,
  RequestDeadlineSnapshot,
} from "@/types/deadline";
import { resolveNotificationHref } from "@/types/notification";

const REPO_ROOT = process.cwd();

function makeSnapshot(
  overrides: Partial<RequestDeadlineSnapshot> = {},
): RequestDeadlineSnapshot {
  return {
    requestId: "11111111-1111-4111-8111-111111111111",
    currentStageType: "service_execution",
    stageStartedAt: "2026-12-04T10:00:00.000Z",
    stageDeadlineAt: "2026-12-07T10:00:00.000Z",
    originalStageDeadlineAt: "2026-12-07T10:00:00.000Z",
    deadlinePausedAt: null,
    deadlineRemainingSeconds: null,
    deadlineOverdueAt: null,
    deadlinePolicyVersion: 1,
    deadlineExtensionsUsed: 0,
    agreedExecutionDurationHours: 72,
    maxExtensionsAllowed: 2,
    maxExtensionHours: 168,
    reminderBeforeHours: 12,
    serverNowIso: "2026-12-05T10:00:00.000Z",
    extensions: [],
    ...overrides,
  };
}

function makeExtension(
  overrides: Partial<RequestDeadlineExtensionItem> = {},
): RequestDeadlineExtensionItem {
  return {
    id: "22222222-2222-4222-8222-222222222222",
    requestId: "11111111-1111-4111-8111-111111111111",
    stageType: "service_execution",
    requestedBy: "provider-user-1",
    requestedByName: "Provider One",
    requestedByRole: "provider",
    previousDeadlineAt: "2026-12-07T10:00:00.000Z",
    proposedDeadlineAt: "2026-12-08T10:00:00.000Z",
    extensionHours: 24,
    reason: "Additional design refinement requested by customer.",
    status: "pending_approval",
    reviewedBy: null,
    reviewedByName: null,
    reviewedAt: null,
    reviewNote: null,
    createdAt: "2026-12-05T10:00:00.000Z",
    updatedAt: "2026-12-05T10:00:00.000Z",
    ...overrides,
  };
}

describe("WP04 — Authoritative Clock Synchronization & Countdown Engine", () => {
  it("stays immune to client clock manipulation (+5h / -5h tampered device clock)", () => {
    const serverNowIso = "2026-12-05T10:00:00.000Z";
    const deadlineIso = "2026-12-05T16:00:00.000Z"; // Exactly 6 hours left in server UTC

    // Case A: Client device clock pushed +5 hours ahead (trying to fake expiration)
    const tamperedAheadMs = Date.parse("2026-12-05T15:00:00.000Z");
    const offsetAhead = computeServerClockOffsetMs(
      serverNowIso,
      tamperedAheadMs,
    );
    const stateAhead = computeServerSyncedCountdown({
      stageDeadlineAt: deadlineIso,
      deadlinePausedAt: null,
      deadlineRemainingSeconds: null,
      reminderBeforeHours: 12,
      clockOffsetMs: offsetAhead,
      clientNowMs: tamperedAheadMs,
    });
    assert.ok(stateAhead);
    assert.equal(stateAhead.isOverdue, false);
    assert.equal(stateAhead.hours, 6);
    assert.equal(stateAhead.urgency, "warning");

    // Case B: Client device clock rolled -5 hours back (trying to hide overdue)
    const serverOverdueIso = "2026-12-05T18:30:00.000Z"; // 2h30m overdue on server
    const tamperedBehindMs = Date.parse("2026-12-05T13:30:00.000Z");
    const offsetBehind = computeServerClockOffsetMs(
      serverOverdueIso,
      tamperedBehindMs,
    );
    const stateBehind = computeServerSyncedCountdown({
      stageDeadlineAt: deadlineIso,
      deadlinePausedAt: null,
      deadlineRemainingSeconds: null,
      clockOffsetMs: offsetBehind,
      clientNowMs: tamperedBehindMs,
    });
    assert.ok(stateBehind);
    assert.equal(stateBehind.isOverdue, true);
    assert.equal(stateBehind.urgency, "overdue");
    assert.equal(stateBehind.hours, 2);
    assert.equal(stateBehind.minutes, 30);
  });

  it("resynchronizes cleanly after reconnect when new server timestamp arrives", () => {
    const deadlineIso = "2026-12-05T14:00:00.000Z";
    const initialServerNow = "2026-12-05T10:00:00.000Z";
    const clientTick1 = Date.parse("2026-12-05T10:00:00.000Z");
    const offset1 = computeServerClockOffsetMs(initialServerNow, clientTick1);

    const afterReconnectServerNow = "2026-12-05T13:00:00.000Z";
    const driftedClientNow = Date.parse("2026-12-05T13:20:00.000Z");
    const offsetAfterResync = computeServerClockOffsetMs(
      afterReconnectServerNow,
      driftedClientNow,
    );

    assert.equal(offset1, 0);
    assert.equal(offsetAfterResync, -20 * 60 * 1000);

    const countdown = computeServerSyncedCountdown({
      stageDeadlineAt: deadlineIso,
      deadlinePausedAt: null,
      deadlineRemainingSeconds: null,
      reminderBeforeHours: 2,
      clockOffsetMs: offsetAfterResync,
      clientNowMs: driftedClientNow,
    });
    assert.ok(countdown);
    assert.equal(countdown.hours, 1);
    assert.equal(countdown.minutes, 0);
    assert.equal(countdown.urgency, "warning");
  });

  it("freezes remaining duration when paused under an active dispute hold", () => {
    const state = computeServerSyncedCountdown({
      stageDeadlineAt: "2026-12-01T10:00:00.000Z",
      deadlinePausedAt: "2026-12-01T06:00:00.000Z",
      deadlineRemainingSeconds: 4 * 3600 + 15 * 60,
      clientNowMs: Date.parse("2026-12-10T10:00:00.000Z"),
    });
    assert.ok(state);
    assert.equal(state.isPaused, true);
    assert.equal(state.isOverdue, false);
    assert.equal(state.urgency, "paused");
    assert.equal(state.hours, 4);
    assert.equal(state.minutes, 15);
  });

  it("localizes UTC timestamps accurately across timezones (Asia/Aden, UTC, America/New_York)", () => {
    const utcIso = "2026-12-05T12:00:00.000Z";
    const adenEn = formatLocalizedDeadlineTimestamp(utcIso, "en", "Asia/Aden");
    const nyEn = formatLocalizedDeadlineTimestamp(
      utcIso,
      "en",
      "America/New_York",
    );
    const adenAr = formatLocalizedDeadlineTimestamp(utcIso, "ar", "Asia/Aden");

    assert.ok(adenEn.includes("3:00"));
    assert.ok(nyEn.includes("7:00"));
    assert.ok(adenAr.length > 5);
    assert.notEqual(adenEn, nyEn);
  });

  it("splits millisecond durations accurately into days/hours/minutes/seconds", () => {
    const parts = splitMilliseconds(
      (2 * 86400 + 5 * 3600 + 34 * 60 + 19) * 1000,
    );
    assert.deepEqual(parts, { days: 2, hours: 5, minutes: 34, seconds: 19 });
  });
});

describe("WP04 — Counterparty-Approved Deadline Extension Guards", () => {
  it("allows only eligible stage role to request an extension", () => {
    const execSnap = makeSnapshot({ currentStageType: "service_execution" });
    assert.equal(
      canActorRequestStageExtension({
        snapshot: execSnap,
        actorRole: "provider",
        hasActiveDispute: false,
      }),
      true,
    );
    assert.equal(
      canActorRequestStageExtension({
        snapshot: execSnap,
        actorRole: "customer",
        hasActiveDispute: false,
      }),
      false,
    );

    const paySnap = makeSnapshot({ currentStageType: "customer_payment" });
    assert.equal(
      canActorRequestStageExtension({
        snapshot: paySnap,
        actorRole: "customer",
        hasActiveDispute: false,
      }),
      true,
    );
    assert.equal(
      canActorRequestStageExtension({
        snapshot: paySnap,
        actorRole: "provider",
        hasActiveDispute: false,
      }),
      false,
    );
  });

  it("blocks extension requests when dispute hold active, paused, pending exists, or cap reached", () => {
    assert.equal(
      canActorRequestStageExtension({
        snapshot: makeSnapshot(),
        actorRole: "provider",
        hasActiveDispute: true,
      }),
      false,
    );

    assert.equal(
      canActorRequestStageExtension({
        snapshot: makeSnapshot({
          deadlineExtensionsUsed: 2,
          maxExtensionsAllowed: 2,
        }),
        actorRole: "provider",
        hasActiveDispute: false,
      }),
      false,
    );

    assert.equal(
      canActorRequestStageExtension({
        snapshot: makeSnapshot({ extensions: [makeExtension()] }),
        actorRole: "provider",
        hasActiveDispute: false,
      }),
      false,
    );
  });

  it("strictly forbids unilateral self-approval and allows only the counterparty", () => {
    const pendingExt = makeExtension({
      requestedBy: "provider-user-1",
      requestedByRole: "provider",
    });

    assert.equal(
      canActorRespondToExtension({
        extension: pendingExt,
        actorUserId: "provider-user-1",
        actorRole: "provider",
        hasActiveDispute: false,
      }),
      false,
    );

    assert.equal(
      canActorRespondToExtension({
        extension: pendingExt,
        actorUserId: "customer-user-1",
        actorRole: "customer",
        hasActiveDispute: false,
      }),
      true,
    );

    assert.equal(
      canActorRespondToExtension({
        extension: pendingExt,
        actorUserId: "customer-user-1",
        actorRole: "customer",
        hasActiveDispute: true,
      }),
      false,
    );
  });

  it("validates extension request & response schemas strictly", () => {
    assert.equal(
      requestStageDeadlineExtensionSchema.safeParse({
        requestId: "11111111-1111-4111-8111-111111111111",
        extensionHours: 24,
        reason: "Need extra time for detailed review.",
      }).success,
      true,
    );

    assert.equal(
      requestStageDeadlineExtensionSchema.safeParse({
        requestId: "11111111-1111-4111-8111-111111111111",
        extensionHours: 0,
        reason: "short",
      }).success,
      false,
    );

    assert.equal(
      respondStageDeadlineExtensionSchema.safeParse({
        extensionId: "22222222-2222-4222-8222-222222222222",
        decision: "approved",
        reviewNote: "Approved for 24h.",
      }).success,
      true,
    );
  });
});

describe("WP04 — Admin Deadline Policy Validation & Notification Routing", () => {
  it("enforces strict bounds on admin deadline policy settings", () => {
    assert.equal(
      transactionDeadlinePolicySchema.safeParse({
        responseReminderHours: 24,
        paymentWindowHours: 48,
        paymentReviewTargetHours: 24,
        deliveryReviewWindowHours: 72,
        revisionDeliveryWindowHours: 48,
        disputeHandlingTargetHours: 48,
        reminderBeforeHours: 12,
        maxExtensionsPerRequest: 2,
        maxExtensionHours: 168,
      }).success,
      true,
    );

    assert.equal(
      transactionDeadlinePolicySchema.safeParse({
        ...DEFAULT_TRANSACTION_DEADLINE_POLICY,
        paymentWindowHours: 1,
      }).success,
      false,
    );

    assert.equal(
      transactionDeadlinePolicySchema.safeParse({
        ...DEFAULT_TRANSACTION_DEADLINE_POLICY,
        maxExtensionsPerRequest: 99,
      }).success,
      false,
    );

    const fallback = parseTransactionDeadlinePolicyValue(null);
    assert.equal(fallback.policyVersion, 1);
    assert.equal(fallback.maxExtensionsPerRequest, 2);
  });

  it("routes all 6 directional WP04 deadline notification types to the right dashboard", () => {
    const reqId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    assert.equal(
      resolveNotificationHref({
        type: "deadline_reminder_for_customer",
        related_entity_id: reqId,
      }),
      `/customer/requests/${reqId}`,
    );
    assert.equal(
      resolveNotificationHref({
        type: "deadline_reminder_for_provider",
        related_entity_id: reqId,
      }),
      `/provider/requests/${reqId}`,
    );
    assert.equal(
      resolveNotificationHref({
        type: "deadline_overdue_for_customer",
        related_entity_id: reqId,
      }),
      `/customer/requests/${reqId}`,
    );
    assert.equal(
      resolveNotificationHref({
        type: "deadline_overdue_for_provider",
        related_entity_id: reqId,
      }),
      `/provider/requests/${reqId}`,
    );
    assert.equal(
      resolveNotificationHref({
        type: "deadline_extension_for_customer",
        related_entity_id: reqId,
      }),
      `/customer/requests/${reqId}`,
    );
    assert.equal(
      resolveNotificationHref({
        type: "deadline_extension_for_provider",
        related_entity_id: reqId,
      }),
      `/provider/requests/${reqId}`,
    );
  });
});

describe("WP04 — SQL Migration 056 Security & Safety Invariants + i18n Parity", () => {
  const migrationPath = path.join(
    REPO_ROOT,
    "supabase/migrations/20261204000056_wp04_transaction_deadlines_timers_reminders.sql",
  );
  const sql = fs.readFileSync(migrationPath, "utf8");

  it("protects deadline columns from direct client tampering in protect_service_request_columns", () => {
    assert.ok(sql.includes("protect_service_request_columns"));
    assert.ok(sql.includes("stage_deadline_at"));
    assert.ok(sql.includes("deadline_paused_at"));
    assert.ok(sql.includes("agreed_execution_duration_hours"));
  });

  it("uses FOR UPDATE SKIP LOCKED and unique deduplication index for idempotent Cron runs", () => {
    assert.ok(sql.includes("FOR UPDATE OF sr SKIP LOCKED"));
    assert.ok(sql.includes("uq_request_deadline_reminders_dedup"));
    assert.ok(sql.includes("ON CONFLICT DO NOTHING"));
    assert.ok(
      sql.includes(
        "REVOKE ALL ON FUNCTION public.process_transaction_deadlines_and_reminders",
      ),
    );
    assert.ok(
      sql.includes(
        "GRANT EXECUTE ON FUNCTION public.process_transaction_deadlines_and_reminders(integer) TO service_role",
      ),
    );
  });

  it("preserves payment & completion gates: NEVER auto-completes orders in deadline processor", () => {
    const procStart = sql.indexOf(
      "CREATE OR REPLACE FUNCTION public.process_transaction_deadlines_and_reminders",
    );
    assert.ok(procStart > -1);
    const procBody = sql.slice(procStart);
    assert.doesNotMatch(procBody, /SET\s+status\s*=\s*'completed'/i);
    assert.doesNotMatch(procBody, /status\s*=\s*'completed'/i);
  });

  it("pauses participant deadlines on active dispute while keeping admin_handling_deadline_at unpaused", () => {
    assert.ok(sql.includes("admin_handling_deadline_at"));
    assert.ok(sql.includes("trg_stamp_dispute_admin_handling_deadline"));
    assert.ok(sql.includes("deadline_paused_at"));
    assert.ok(sql.includes("deadline_remaining_seconds"));
  });

  it("maintains 100% AR/EN translation key parity for all WP04 keys", () => {
    const ar = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "messages/ar.json"), "utf8"),
    ) as Record<string, unknown>;
    const en = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "messages/en.json"), "utf8"),
    ) as Record<string, unknown>;

    function collectLeafKeys(obj: unknown, prefix = ""): string[] {
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
        return [prefix];
      }
      const keys: string[] = [];
      for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        keys.push(...collectLeafKeys(v, prefix ? `${prefix}.${k}` : k));
      }
      return keys.sort();
    }

    const arReqDeadlines = collectLeafKeys(
      (ar.Requests as Record<string, unknown>).deadlines,
    );
    const enReqDeadlines = collectLeafKeys(
      (en.Requests as Record<string, unknown>).deadlines,
    );
    assert.deepEqual(arReqDeadlines, enReqDeadlines);
    assert.ok(arReqDeadlines.length >= 45);

    const arAdminDeadlines = collectLeafKeys(
      (ar.AdminSettings as Record<string, unknown>).deadlines,
    );
    const enAdminDeadlines = collectLeafKeys(
      (en.AdminSettings as Record<string, unknown>).deadlines,
    );
    assert.deepEqual(arAdminDeadlines, enAdminDeadlines);
    assert.ok(arAdminDeadlines.length >= 15);
  });
});
