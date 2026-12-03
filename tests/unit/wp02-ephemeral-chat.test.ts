import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  ORDER_CHAT_CLOSED_STATUSES,
  ORDER_CHAT_MAX_MESSAGE_LENGTH,
  ORDER_CHAT_MAX_MESSAGES_PER_ORDER,
  ORDER_CHAT_OPEN_STATUSES,
  ORDER_CHAT_PAGE_SIZE,
  ORDER_CHAT_RATE_LIMITS,
  ORDER_CHAT_SOFT_WARNING_THRESHOLD,
} from "../../src/features/requests/chat/constants";
import {
  countUnreadMessages,
  createClientMessageId,
  dedupeAndSortChatMessages,
  getOrderChatPageSchema,
  isMessageSeenByCounterparty,
  isOrderChatOpenStatus,
  markOrderChatReadSchema,
  normalizeOrderChatBody,
  segmentChatMessageText,
  sendOrderChatMessageSchema,
} from "../../src/features/requests/chat/schemas";
import type { OrderChatMessage, OrderChatReadState } from "../../src/types/chat";
import { resolveNotificationHref } from "../../src/types/notification";

const REPO_ROOT = process.cwd();
const MIGRATION_050_PATH = path.join(
  REPO_ROOT,
  "supabase",
  "migrations",
  "20261203000050_wp02_ephemeral_order_chat.sql",
);
const CHAT_ACTIONS_PATH = path.join(
  REPO_ROOT,
  "src",
  "features",
  "requests",
  "chat",
  "actions.ts",
);
const CHAT_PANEL_PATH = path.join(
  REPO_ROOT,
  "src",
  "features",
  "requests",
  "chat",
  "components",
  "order-chat-panel.tsx",
);
const AR_MESSAGES_PATH = path.join(REPO_ROOT, "messages", "ar.json");
const EN_MESSAGES_PATH = path.join(REPO_ROOT, "messages", "en.json");
const MIDDLEWARE_PATH = path.join(REPO_ROOT, "src", "middleware.ts");

function flattenKeys(
  obj: Record<string, unknown>,
  prefix = "",
): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const next = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      keys.push(...flattenKeys(v as Record<string, unknown>, next));
    } else {
      keys.push(next);
    }
  }
  return keys.sort();
}

describe("WP-02 Ephemeral Order Chat — Status Lifecycle & Guardrails", () => {
  it("opens chat for all 5 non-terminal statuses starting at pending", () => {
    for (const status of ORDER_CHAT_OPEN_STATUSES) {
      assert.equal(isOrderChatOpenStatus(status), true, `Expected ${status} to be open`);
    }
    assert.deepEqual(ORDER_CHAT_OPEN_STATUSES, [
      "pending",
      "accepted",
      "in_progress",
      "delivered",
      "revision_requested",
    ]);
  });

  it("closes chat for all terminal statuses including legacy declined", () => {
    for (const status of ORDER_CHAT_CLOSED_STATUSES) {
      assert.equal(isOrderChatOpenStatus(status), false, `Expected ${status} to be closed`);
    }
    assert.equal(isOrderChatOpenStatus("declined"), false);
  });

  it("enforces low-consumption configurable limits", () => {
    assert.equal(ORDER_CHAT_MAX_MESSAGE_LENGTH, 2000);
    assert.equal(ORDER_CHAT_PAGE_SIZE, 30);
    assert.equal(ORDER_CHAT_MAX_MESSAGES_PER_ORDER, 500);
    assert.ok(ORDER_CHAT_SOFT_WARNING_THRESHOLD < ORDER_CHAT_MAX_MESSAGES_PER_ORDER);
    assert.ok(ORDER_CHAT_RATE_LIMITS.userBurst.limit <= 10);
    assert.ok(ORDER_CHAT_RATE_LIMITS.userPerMinute.limit <= 30);
    assert.ok(ORDER_CHAT_RATE_LIMITS.requestPerMinute.limit <= 60);
  });
});

describe("WP-02 Validation, Sanitization & XSS Defense", () => {
  const validUuid1 = "11111111-1111-4111-8111-111111111111";
  const validUuid2 = "22222222-2222-4222-8222-222222222222";

  it("rejects empty, whitespace-only, and >2000 char messages", () => {
    const empty = sendOrderChatMessageSchema.safeParse({
      requestId: validUuid1,
      body: "   \n\t  ",
      clientMessageId: validUuid2,
    });
    assert.equal(empty.success, false);

    const tooLong = sendOrderChatMessageSchema.safeParse({
      requestId: validUuid1,
      body: "أ".repeat(ORDER_CHAT_MAX_MESSAGE_LENGTH + 1),
      clientMessageId: validUuid2,
    });
    assert.equal(tooLong.success, false);

    const exactLimit = sendOrderChatMessageSchema.safeParse({
      requestId: validUuid1,
      body: "  " + "ب".repeat(ORDER_CHAT_MAX_MESSAGE_LENGTH) + "  ",
      clientMessageId: validUuid2,
    });
    assert.equal(exactLimit.success, true);
    if (exactLimit.success) {
      assert.equal(exactLimit.data.body.length, ORDER_CHAT_MAX_MESSAGE_LENGTH);
    }
  });

  it("normalizes CRLF line endings while preserving multiline Arabic/English text", () => {
    const normalized = normalizeOrderChatBody("  مرحباً\r\nكيف الحال؟\rسطر جديد  ");
    assert.equal(normalized, "مرحباً\nكيف الحال؟\nسطر جديد");
  });

  it("validates cursor strictly to block PostgREST filter injection", () => {
    const valid = getOrderChatPageSchema.safeParse({
      requestId: validUuid1,
      before: {
        createdAt: "2026-12-03T12:00:00.000Z",
        id: validUuid2,
      },
      limit: 30,
    });
    assert.equal(valid.success, true);

    const injected = getOrderChatPageSchema.safeParse({
      requestId: validUuid1,
      before: {
        createdAt: "2026-12-03T12:00:00Z,id.neq.0000",
        id: validUuid2,
      },
    });
    assert.equal(injected.success, false);

    const oversizedPage = getOrderChatPageSchema.safeParse({
      requestId: validUuid1,
      limit: 500,
    });
    assert.equal(oversizedPage.success, false);
  });

  it("validates markOrderChatReadSchema strictly", () => {
    assert.equal(
      markOrderChatReadSchema.safeParse({
        requestId: validUuid1,
        lastReadMessageId: validUuid2,
      }).success,
      true,
    );
    assert.equal(
      markOrderChatReadSchema.safeParse({
        requestId: "not-a-uuid",
      }).success,
      false,
    );
  });

  it("neutralizes XSS, HTML tags, javascript:, data:, and http:// URLs while linkifying safe https:// only", () => {
    const xssPayload =
      '<script>alert(1)</script> <img src=x onerror=alert(2)> javascript:alert(3) data:text/html,<svg onload=1> http://insecure.example.com https://dalilak-ye.vercel.app/ar/services.';

    const segments = segmentChatMessageText(xssPayload);
    const links = segments.filter((s) => s.type === "link");

    assert.equal(links.length, 1);
    assert.equal(links[0]?.href, "https://dalilak-ye.vercel.app/ar/services");

    // Every unsafe URI & HTML payload stays strictly plain text (rendered as React text node)
    const reconstructed = segments.map((s) => s.value).join("");
    assert.equal(reconstructed, xssPayload);
    for (const seg of links) {
      assert.ok(seg.href?.startsWith("https://"));
    }
  });
});

describe("WP-02 Idempotent Deduplication, Ordering & Read Receipts", () => {
  const userA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const userB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const reqId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const clientMsgId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";

  it("merges optimistic sending placeholder with confirmed server/Realtime message without duplicates", () => {
    const optimistic: OrderChatMessage = {
      id: `optimistic-${clientMsgId}`,
      requestId: reqId,
      senderId: userA,
      body: "السلام عليكم",
      clientMessageId: clientMsgId,
      createdAt: "2026-12-03T10:00:01.000Z",
      deliveryState: "sending",
    };

    const confirmed: OrderChatMessage = {
      id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
      requestId: reqId,
      senderId: userA,
      body: "السلام عليكم",
      clientMessageId: clientMsgId,
      createdAt: "2026-12-03T10:00:01.500Z",
      deliveryState: "sent",
    };

    const duplicateRealtimeEcho: OrderChatMessage = { ...confirmed };

    const merged = dedupeAndSortChatMessages([
      optimistic,
      confirmed,
      duplicateRealtimeEcho,
    ]);

    assert.equal(merged.length, 1);
    assert.equal(merged[0]?.id, confirmed.id);
    assert.equal(merged[0]?.deliveryState, "sent");
  });

  it("sorts chronologically even when older pages and reconnect resync rows arrive out of order", () => {
    const m3: OrderChatMessage = {
      id: "00000003-0000-4000-8000-000000000003",
      requestId: reqId,
      senderId: userB,
      body: "Third",
      clientMessageId: null,
      createdAt: "2026-12-03T10:05:00.000Z",
      deliveryState: "sent",
    };
    const m1: OrderChatMessage = {
      id: "00000001-0000-4000-8000-000000000001",
      requestId: reqId,
      senderId: userA,
      body: "First",
      clientMessageId: null,
      createdAt: "2026-12-03T10:01:00.000Z",
      deliveryState: "sent",
    };
    const m2: OrderChatMessage = {
      id: "00000002-0000-4000-8000-000000000002",
      requestId: reqId,
      senderId: userB,
      body: "Second",
      clientMessageId: null,
      createdAt: "2026-12-03T10:02:00.000Z",
      deliveryState: "sent",
    };

    const sorted = dedupeAndSortChatMessages([m3, m1, m2]);
    assert.deepEqual(
      sorted.map((m) => m.body),
      ["First", "Second", "Third"],
    );
  });

  it("computes seen state and unread count strictly per participant", () => {
    const msg1: OrderChatMessage = {
      id: "10000001-0000-4000-8000-000000000001",
      requestId: reqId,
      senderId: userA,
      body: "From A",
      clientMessageId: null,
      createdAt: "2026-12-03T10:00:00.000Z",
      deliveryState: "sent",
    };
    const msg2: OrderChatMessage = {
      id: "10000002-0000-4000-8000-000000000002",
      requestId: reqId,
      senderId: userB,
      body: "From B (read)",
      clientMessageId: null,
      createdAt: "2026-12-03T10:01:00.000Z",
      deliveryState: "sent",
    };
    const msg3: OrderChatMessage = {
      id: "10000003-0000-4000-8000-000000000003",
      requestId: reqId,
      senderId: userB,
      body: "From B (unread)",
      clientMessageId: null,
      createdAt: "2026-12-03T10:03:00.000Z",
      deliveryState: "sent",
    };

    const userAReadState: OrderChatReadState = {
      requestId: reqId,
      userId: userA,
      lastReadMessageId: msg2.id,
      lastReadAt: "2026-12-03T10:01:00.000Z",
    };
    const userBReadState: OrderChatReadState = {
      requestId: reqId,
      userId: userB,
      lastReadMessageId: msg1.id,
      lastReadAt: "2026-12-03T10:00:30.000Z",
    };

    assert.equal(isMessageSeenByCounterparty(msg1, userA, userBReadState), true);
    assert.equal(isMessageSeenByCounterparty(msg2, userA, userBReadState), false);
    assert.equal(countUnreadMessages([msg1, msg2, msg3], userA, userAReadState), 1);
    assert.equal(countUnreadMessages([msg1, msg2, msg3], userA, null), 2);
  });

  it("generates valid UUIDv4 client message IDs", () => {
    const id = createClientMessageId();
    assert.match(
      id,
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });
});

describe("WP-02 Notification Routing & Privacy Guarantees", () => {
  it("routes customer and provider chat notifications to exact order chat anchors", () => {
    const requestId = "99999999-9999-4999-8999-999999999999";
    assert.equal(
      resolveNotificationHref({
        type: "order_message_for_customer",
        related_entity_id: requestId,
      }),
      `/customer/requests/${requestId}#order-chat-panel`,
    );
    assert.equal(
      resolveNotificationHref({
        type: "order_message_for_provider",
        related_entity_id: requestId,
      }),
      `/provider/requests/${requestId}#order-chat-panel`,
    );
  });
});

describe("WP-02 Migration 050 Security, Hard-Delete & Zero-Leakage Static Audit", () => {
  const sql = fs.readFileSync(MIGRATION_050_PATH, "utf8");
  const actionsSrc = fs.readFileSync(CHAT_ACTIONS_PATH, "utf8");
  const panelSrc = fs.readFileSync(CHAT_PANEL_PATH, "utf8");
  const middlewareSrc = fs.readFileSync(MIDDLEWARE_PATH, "utf8");

  it("enforces RLS, revokes direct client mutations, and forbids blanket admin read access", () => {
    assert.match(sql, /ALTER TABLE public\.request_messages ENABLE ROW LEVEL SECURITY;/);
    assert.match(sql, /ALTER TABLE public\.request_chat_read_states ENABLE ROW LEVEL SECURITY;/);
    assert.match(sql, /REVOKE ALL ON TABLE public\.request_messages FROM PUBLIC, anon;/);
    assert.match(sql, /REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public\.request_messages FROM authenticated;/);
    assert.match(sql, /REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE public\.request_chat_read_states FROM authenticated;/);
    assert.match(sql, /public\.is_account_active\(auth\.uid\(\)\)/);

    // CRITICAL PRIVACY GATE: ZERO admin bypass inside chat authorization or RLS!
    assert.doesNotMatch(sql, /is_admin\s*\(/i);
    assert.doesNotMatch(sql, /is_active_admin\s*\(/i);
    assert.doesNotMatch(sql, /can_read_admin_requests\s*\(/i);
    assert.doesNotMatch(sql, /has_admin_permission\s*\(/i);
  });

  it("implements real SQL HARD DELETE (not soft delete) inside the exact order closure trigger", () => {
    assert.match(sql, /CREATE TRIGGER trg_service_requests_purge_ephemeral_chat/);
    assert.match(sql, /AFTER UPDATE OF status ON public\.service_requests/);
    assert.match(sql, /NEW\.status IN \('completed', 'rejected', 'cancelled'\)/);
    assert.match(sql, /DELETE FROM public\.request_chat_read_states\s+WHERE request_id = NEW\.id;/);
    assert.match(sql, /DELETE FROM public\.request_messages\s+WHERE request_id = NEW\.id;/);

    // Must NOT use soft-delete columns (`deleted_at` / `is_deleted`) on request_messages
    assert.doesNotMatch(sql, /deleted_at/i);
    assert.doesNotMatch(sql, /is_deleted/i);

    // Must preserve REPLICA IDENTITY DEFAULT so WAL deletes never expose body
    assert.match(sql, /ALTER TABLE public\.request_messages REPLICA IDENTITY DEFAULT;/);
  });

  it("serializes send-vs-close concurrency via service_requests FOR UPDATE lock order", () => {
    assert.match(sql, /FROM public\.service_requests\s+WHERE id = p_request_id\s+FOR UPDATE;/);
    assert.match(sql, /uq_request_messages_idempotency/);
    assert.match(sql, /CHAT_MESSAGE_LIMIT_REACHED/);
    assert.match(sql, /CHAT_RATE_LIMITED/);
    assert.match(sql, /IMMUTABLE_CHAT_MESSAGE/);
    assert.match(sql, /FORBIDDEN_DIRECT_DELETE/);
  });

  it("never copies message body into notifications and coalesces unread chat notifications", () => {
    // Extract the full coalescing + notifications insert block in send_order_chat_message
    const notifStartIdx = sql.indexOf("Coalesced, privacy-preserving notification");
    const notifEndIdx = sql.indexOf("RETURN jsonb_build_object(", notifStartIdx);
    assert.ok(notifStartIdx > 0 && notifEndIdx > notifStartIdx);
    const notifBlock = sql.slice(notifStartIdx, notifEndIdx);
    assert.doesNotMatch(notifBlock, /v_clean_body/);
    assert.doesNotMatch(notifBlock, /v_inserted\.body/);
    assert.doesNotMatch(notifBlock, /p_body/);
    assert.match(notifBlock, /n\.is_read = false/);
  });

  it("adds request_messages and request_chat_read_states to supabase_realtime publication", () => {
    assert.match(sql, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.request_messages;/);
    assert.match(sql, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.request_chat_read_states;/);
  });

  it("never uses dangerouslySetInnerHTML, localStorage, sessionStorage, or body logging in chat code", () => {
    const stripComments = (src: string) =>
      src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const panelCode = stripComments(panelSrc);
    const actionsCode = stripComments(actionsSrc);

    assert.doesNotMatch(panelCode, /dangerouslySetInnerHTML/);
    assert.doesNotMatch(panelCode, /localStorage/);
    assert.doesNotMatch(panelCode, /sessionStorage/);
    assert.doesNotMatch(panelCode, /indexedDB/i);
    assert.doesNotMatch(actionsCode, /console\.(log|info|warn|error)/);
    assert.doesNotMatch(actionsCode, /dangerouslySetInnerHTML/);
    // Middleware CSP remains tightly scoped (no wildcard wss:)
    assert.doesNotMatch(middlewareSrc, /wss:\*/);
    assert.match(middlewareSrc, /wsOrigin/);
  });

  it("maintains 100% Arabic & English i18n key parity for Requests.chat and AdminRequests.forceCancel", () => {
    const ar = JSON.parse(fs.readFileSync(AR_MESSAGES_PATH, "utf8")) as {
      Requests: { chat: Record<string, unknown> };
      AdminRequests: { forceCancel: Record<string, unknown> };
    };
    const en = JSON.parse(fs.readFileSync(EN_MESSAGES_PATH, "utf8")) as {
      Requests: { chat: Record<string, unknown> };
      AdminRequests: { forceCancel: Record<string, unknown> };
    };

    const arChatKeys = flattenKeys(ar.Requests.chat);
    const enChatKeys = flattenKeys(en.Requests.chat);
    assert.ok(arChatKeys.length >= 30);
    assert.deepEqual(arChatKeys, enChatKeys);

    assert.ok(typeof ar.AdminRequests.forceCancel.chatDeletionWarning === "string");
    assert.ok(typeof en.AdminRequests.forceCancel.chatDeletionWarning === "string");
  });

  it("wires permanent chat deletion warnings into all order-closing dialogs and never exposes chat in Admin request views", () => {
    const requestActionsSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src", "features", "requests", "components", "request-actions.tsx"),
      "utf8",
    );
    const deliveryPanelSrc = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "src",
        "features",
        "requests",
        "delivery",
        "components",
        "request-delivery-panel.tsx",
      ),
      "utf8",
    );
    const adminForceCancelSrc = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "src",
        "features",
        "admin",
        "requests",
        "components",
        "admin-force-cancel-dialog.tsx",
      ),
      "utf8",
    );

    assert.match(requestActionsSrc, /chat\.closeDeletesChatWarning/);
    assert.match(deliveryPanelSrc, /chat\.closeDeletesChatWarning/);
    assert.match(adminForceCancelSrc, /forceCancel\.chatDeletionWarning/);

    // Verify zero admin request files render or query request_messages / OrderChatPanel
    const adminRequestsDir = path.join(REPO_ROOT, "src", "features", "admin", "requests");
    const walkTsFiles = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...walkTsFiles(full));
        } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
          files.push(full);
        }
      }
      return files;
    };

    for (const file of walkTsFiles(adminRequestsDir)) {
      const content = fs.readFileSync(file, "utf8");
      assert.doesNotMatch(content, /OrderChatPanel/, `Admin file ${file} must not render OrderChatPanel`);
      assert.doesNotMatch(content, /request_messages/, `Admin file ${file} must not query request_messages`);
    }
  });
});
