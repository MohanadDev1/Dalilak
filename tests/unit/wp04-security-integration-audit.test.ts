import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  buildFavoriteLoginRedirectHref,
  reconcileFavoriteItems,
} from "../../src/features/favorites/schemas";
import { evaluateRequestPaymentGate } from "../../src/features/payments/lib/payment-gates";
import {
  isOrderChatOpenStatus,
  segmentChatMessageText,
} from "../../src/features/requests/chat/schemas";
import {
  hasBlockedFileExtension,
  validateDeliveryExternalUrl,
  verifyDeliveryFileMagicBytes,
} from "../../src/features/requests/delivery/file-security";
import {
  sanitizeSensitiveExtra,
  scrubSensitiveText,
} from "../../src/lib/errors/error-logger";
import { scrubSentryEvent } from "../../src/lib/errors/sentry-config";

const REPO_ROOT = process.cwd();

function readRepoFile(relativePath: string): string {
  return fs.readFileSync(path.join(REPO_ROOT, relativePath), "utf8");
}

function collectSourceFiles(dirRelative: string): string[] {
  const fullDir = path.join(REPO_ROOT, dirRelative);
  if (!fs.existsSync(fullDir)) return [];
  const results: string[] = [];
  const stack = [fullDir];
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const nextPath = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(nextPath);
      } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
        results.push(nextPath);
      }
    }
  }
  return results;
}

const MIGRATION_049 = readRepoFile(
  "supabase/migrations/20261203000049_wp01_order_lifecycle_payment_gates_delivery.sql",
);
const MIGRATION_050 = readRepoFile(
  "supabase/migrations/20261203000050_wp02_ephemeral_order_chat.sql",
);
const MIGRATION_051 = readRepoFile(
  "supabase/migrations/20261203000051_wp03_provider_favorites.sql",
);
const MIGRATION_052 = readRepoFile(
  "supabase/migrations/20261203000052_wp04_audit_hardening_and_status_sync.sql",
);
const NEXT_CONFIG = readRepoFile("next.config.ts");
const MIDDLEWARE_TS = readRepoFile("src/middleware.ts");
const DELIVERY_ACTIONS = readRepoFile(
  "src/features/requests/delivery/actions.ts",
);
const PAYMENT_RECEIPT_ACTIONS = readRepoFile(
  "src/features/payments/actions/payment-receipt-actions.ts",
);

describe("WP-04 Independent Security & Regression Audit — Migration 052 Remediations", () => {
  it("AUDIT-01 (P1): get_request_counterpart_profile includes delivered and revision_requested with pinned search_path", () => {
    const fnMatch = MIGRATION_052.match(
      /CREATE OR REPLACE FUNCTION public\.get_request_counterpart_profile[\s\S]*?REVOKE ALL ON FUNCTION public\.get_request_counterpart_profile/,
    );
    assert.ok(fnMatch, "Migration 052 must replace get_request_counterpart_profile");
    const fnBody = fnMatch[0];
    assert.match(fnBody, /SET search_path = public, pg_catalog/);
    assert.match(fnBody, /'delivered'/);
    assert.match(fnBody, /'revision_requested'/);
    assert.match(fnBody, /'accepted'/);
    assert.match(fnBody, /'in_progress'/);
    assert.match(fnBody, /'completed'/);
  });

  it("AUDIT-02 (P1): admin_list_services, admin_get_service_detail, and admin_delete_service count delivered & revision_requested as active", () => {
    for (const fnName of [
      "admin_list_services",
      "admin_get_service_detail",
      "admin_delete_service",
    ]) {
      const rx = new RegExp(
        `CREATE OR REPLACE FUNCTION public\\.${fnName}[\\s\\S]*?REVOKE ALL ON FUNCTION public\\.${fnName}`,
      );
      const match = MIGRATION_052.match(rx);
      assert.ok(match, `Migration 052 must update ${fnName}`);
      assert.match(
        match[0],
        /'pending',\s*'accepted',\s*'in_progress',\s*'delivered',\s*'revision_requested'/,
        `${fnName} must treat delivered and revision_requested as active requests`,
      );
      assert.match(match[0], /SET search_path = public, pg_catalog/);
    }
  });

  it("AUDIT-03 (P1): submit_request_delivery verifies authoritative storage.objects size/mime & blocks quota spoofing, empty objects, and duplicate paths", () => {
    const fnMatch = MIGRATION_052.match(
      /CREATE OR REPLACE FUNCTION public\.submit_request_delivery[\s\S]*?REVOKE ALL ON FUNCTION public\.submit_request_delivery/,
    );
    assert.ok(fnMatch, "Migration 052 must harden submit_request_delivery");
    const fnBody = fnMatch[0];

    assert.match(fnBody, /o\.metadata->>'size'/);
    assert.match(fnBody, /o\.metadata->>'mimetype'/);
    assert.match(fnBody, /INCOMPLETE_STAGED_FILE/);
    assert.match(fnBody, /DUPLICATE_DELIVERY_FILE/);
    assert.match(fnBody, /REQUEST_STORAGE_QUOTA_EXCEEDED/);
    assert.match(fnBody, /26214400/);

    // Storage INSERT requires in_progress + approved agreement
    assert.match(
      MIGRATION_052,
      /CREATE POLICY "request_deliveries_storage_insert_provider"[\s\S]*?sr\.status = 'in_progress'[\s\S]*?sr\.agreement_status = 'approved'/,
    );
    // Storage DELETE forbids deleting committed request_delivery_files even by admins
    assert.match(
      MIGRATION_052,
      /CREATE POLICY "request_deliveries_storage_delete_cleanup_or_admin"[\s\S]*?NOT EXISTS \(\s*SELECT 1\s*FROM public\.request_delivery_files rdf/,
    );
  });

  it("AUDIT-04 (P1): validate_payment_receipt_lifecycle enforces path binding, removes admin insert bypass, and makes receipts non-deletable", () => {
    const fnMatch = MIGRATION_052.match(
      /CREATE OR REPLACE FUNCTION public\.validate_payment_receipt_lifecycle[\s\S]*?REVOKE ALL ON FUNCTION public\.validate_payment_receipt_lifecycle/,
    );
    assert.ok(fnMatch, "Migration 052 must harden validate_payment_receipt_lifecycle");
    const fnBody = fnMatch[0];

    assert.match(fnBody, /INVALID_RECEIPT_STORAGE_PATH/);
    assert.match(fnBody, /RECEIPT_IMMUTABLE/);
    assert.match(fnBody, /v_clean_path LIKE '%\.\.%'/);
    // No admin bypass on INSERT or DELETE
    assert.equal(
      fnBody.includes("NOT public.is_active_admin()"),
      false,
      "validate_payment_receipt_lifecycle must NOT contain is_active_admin() bypass",
    );
  });

  it("AUDIT-05 (P1): next.config.ts serverActions bodySizeLimit supports WP-01 delivery upload quota", () => {
    assert.match(NEXT_CONFIG, /bodySizeLimit:\s*"26mb"/);
  });

  it("AUDIT-06 (P2): provider_payment_methods_select_authorized restores providers:read permission alongside payments:read", () => {
    assert.match(
      MIGRATION_052,
      /CREATE POLICY "provider_payment_methods_select_authorized"[\s\S]*?public\.can_read_admin_payments\(\)[\s\S]*?public\.has_admin_permission\('providers:read'\)/,
    );
  });

  it("AUDIT-07 (P2): is_open_order_chat_status pins search_path and signed URL actions enforce UUID + attachment downloads", () => {
    assert.match(
      MIGRATION_052,
      /CREATE OR REPLACE FUNCTION public\.is_open_order_chat_status[\s\S]*?SET search_path = public, pg_catalog/,
    );
    assert.match(DELIVERY_ACTIONS, /DELIVERY_UUID_REGEX\.test\(normalizedFileId\)/);
    assert.match(DELIVERY_ACTIONS, /shouldForceDownload \? \{ download: fileRow\.file_name \}/);
    assert.match(
      PAYMENT_RECEIPT_ACTIONS,
      /PAYMENT_UUID_REGEX\.test\(normalizedReceiptId\)/,
    );
  });
  it("AUDIT-08 (P2): ProviderCard and directory grid items enforce min-w-0 to prevent 320px horizontal overflow", () => {
    const providerCard = readRepoFile(
      "src/features/providers/components/provider-card.tsx",
    );
    const sharedProviderCardFrame = readRepoFile(
      "src/features/providers/components/provider-card-shared.tsx",
    );
    const providersDirectory = readRepoFile(
      "src/features/providers/components/public-providers-directory.tsx",
    );
    const featuredProviders = readRepoFile(
      "src/features/home/components/featured-providers.tsx",
    );
    assert.match(providerCard, /<SharedProviderCardFrame\b/);
    assert.match(sharedProviderCardFrame, /CardHoverSurface className=\{cn\("h-full w-full min-w-0"/);
    assert.match(providersDirectory, /StaggerItem key=\{provider\.id\} className="min-w-0"/);
    assert.match(featuredProviders, /h-full min-w-0/);
  });
});

describe("WP-04 Privacy, Telemetry Scrubbing & Cross-Feature Isolation Invariants", () => {
  it("AUDIT-07: Sentry & error logger scrub private delivery/receipt signed URLs and chat body keys", () => {
    const rawSigned =
      "Failed to fetch https://ocokitggghbaienhgqgs.supabase.co/storage/v1/object/sign/request-deliveries/req-1/user-1/final.pdf?token=eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sig12345";
    const scrubbed = scrubSensitiveText(rawSigned);
    assert.equal(scrubbed.includes("request-deliveries/req-1"), false);
    assert.equal(scrubbed.includes("final.pdf"), false);
    assert.equal(scrubbed.includes("eyJhbGci"), false);

    const receiptSigned =
      "Error on /storage/v1/object/sign/payment-receipts/req-9/cust-9/receipt.jpg?token=abc";
    const scrubbedReceipt = scrubSensitiveText(receiptSigned);
    assert.equal(scrubbedReceipt.includes("payment-receipts/req-9"), false);

    const safeExtra = sanitizeSensitiveExtra({
      signedUrl: "https://example.supabase.co/storage/v1/object/sign/request-deliveries/a/b/c.pdf?token=secret",
      storage_path: "req-1/user-1/secret.pdf",
      messageBody: "Private WhatsApp number 777123456",
      chatBody: "Sensitive order discussion",
      p_body: "Confidential note",
      safeMetric: 42,
    });

    assert.equal(safeExtra?.signedUrl, "[REDACTED]");
    assert.equal(safeExtra?.storage_path, "[REDACTED]");
    assert.equal(safeExtra?.messageBody, "[REDACTED]");
    assert.equal(safeExtra?.chatBody, "[REDACTED]");
    assert.equal(safeExtra?.p_body, "[REDACTED]");
    assert.equal(safeExtra?.safeMetric, 42);

    const scrubbedEvent = scrubSentryEvent({
      message: rawSigned,
      extra: {
        chat_message: "Secret ephemeral message",
        storagePath: "req/usr/file.zip",
      },
      breadcrumbs: [
        {
          message: "Signed preview failed",
          data: {
            signedUrl: "https://x.supabase.co/storage/v1/object/sign/request-deliveries/1/2/3.pdf?token=xyz",
            url: "https://dalilak.example/ar/customer/requests/1?token=secret123",
          },
        },
      ],
    });
    assert.ok(scrubbedEvent);
    const serialized = JSON.stringify(scrubbedEvent);
    assert.equal(serialized.includes("Secret ephemeral message"), false);
    assert.equal(serialized.includes("request-deliveries/1"), false);
    assert.equal(serialized.includes("secret123"), false);
  });

  it("WP-01/WP-02/WP-03 feature code never uses service_role, dangerouslySetInnerHTML, or browser storage for chat", () => {
    const featureDirs = [
      "src/features/payments",
      "src/features/requests/delivery",
      "src/features/requests/chat",
      "src/features/favorites",
    ];
    for (const dir of featureDirs) {
      for (const file of collectSourceFiles(dir)) {
        const content = fs.readFileSync(file, "utf8");
        assert.equal(
          content.includes("createSupabaseAdminClient"),
          false,
          `${file} must never call createSupabaseAdminClient`,
        );
        assert.equal(
          content.includes("SUPABASE_SERVICE_ROLE_KEY"),
          false,
          `${file} must never reference SUPABASE_SERVICE_ROLE_KEY`,
        );
        assert.equal(
          /\bdangerouslySetInnerHTML\s*[=:]/.test(content),
          false,
          `${file} must never use dangerouslySetInnerHTML`,
        );
        assert.equal(
          /\b(?:localStorage|sessionStorage)\./.test(content),
          false,
          `${file} must never persist sensitive data in localStorage/sessionStorage`,
        );
      }
    }
  });

  it("Admin and AI subsystems have zero access to private ephemeral chat or personal favorites tables", () => {
    const isolatedDirs = ["src/features/admin", "src/features/ai"];
    for (const dir of isolatedDirs) {
      for (const file of collectSourceFiles(dir)) {
        const content = fs.readFileSync(file, "utf8");
        assert.equal(
          content.includes("request_messages"),
          false,
          `${file} must never query request_messages`,
        );
        assert.equal(
          content.includes("request_chat_read_states"),
          false,
          `${file} must never query request_chat_read_states`,
        );
        assert.equal(
          content.includes("provider_favorites"),
          false,
          `${file} must never query provider_favorites`,
        );
      }
    }
  });

  it("CSP middleware enforces nonce + strict-dynamic + object-src none + Supabase wss Realtime origin", () => {
    assert.match(MIDDLEWARE_TS, /'nonce-\$\{nonce\}'/);
    assert.match(MIDDLEWARE_TS, /'strict-dynamic'/);
    assert.match(MIDDLEWARE_TS, /object-src 'none'/);
    assert.match(MIDDLEWARE_TS, /wss:\/\/\*\.supabase\.co/);
    assert.match(MIDDLEWARE_TS, /supabaseOrigins\.wsOrigin/);
  });

  it("Migrations 049, 050, 051 enable RLS on every new table and lock down grants", () => {
    assert.match(MIGRATION_049, /ALTER TABLE public\.request_deliveries ENABLE ROW LEVEL SECURITY/);
    assert.match(MIGRATION_049, /ALTER TABLE public\.request_delivery_files ENABLE ROW LEVEL SECURITY/);
    assert.match(MIGRATION_050, /ALTER TABLE public\.request_messages ENABLE ROW LEVEL SECURITY/);
    assert.match(MIGRATION_050, /ALTER TABLE public\.request_chat_read_states ENABLE ROW LEVEL SECURITY/);
    assert.match(MIGRATION_051, /ALTER TABLE public\.provider_favorites ENABLE ROW LEVEL SECURITY/);
    assert.match(MIGRATION_050, /ALTER TABLE public\.request_messages REPLICA IDENTITY DEFAULT/);
    assert.match(MIGRATION_050, /DELETE FROM public\.request_messages/);
    assert.match(MIGRATION_051, /REVOKE ALL ON TABLE public\.provider_favorites FROM PUBLIC, anon/);
  });
});

describe("WP-04 Cross-Feature Edge-Case Logic Verification", () => {
  it("Payment gate fails closed on NULL, 0, negative, currency-mismatch, pending, rejected, and cross-order receipts", () => {
    // Missing price must NEVER be treated as free
    const missingGate = evaluateRequestPaymentGate({
      requestId: "req-1",
      agreementStatus: "approved",
      agreementVersion: 1,
      agreementIsFree: false,
      paymentTiming: "upfront_full",
      agreedAmount: null,
      agreedCurrency: "USD",
      upfrontRequiredAmount: 0,
      receipts: [],
    });
    assert.equal(missingGate.canStartExecution, false);
    assert.equal(missingGate.canCompleteOrder, false);

    // Zero price without free_service explicit opt-in fails closed
    const zeroPaidGate = evaluateRequestPaymentGate({
      requestId: "req-1",
      agreementStatus: "approved",
      agreementVersion: 1,
      agreementIsFree: false,
      paymentTiming: "upfront_full",
      agreedAmount: 0,
      agreedCurrency: "USD",
      upfrontRequiredAmount: 0,
      receipts: [],
    });
    assert.equal(zeroPaidGate.canStartExecution, false);
    assert.equal(zeroPaidGate.canCompleteOrder, false);

    // Mismatched currency, pending, rejected, and wrong-request receipts are ignored
    const partialGate = evaluateRequestPaymentGate({
      requestId: "req-1",
      agreementStatus: "approved",
      agreementVersion: 1,
      agreementIsFree: false,
      paymentTiming: "partial_deposit",
      agreedAmount: 100,
      agreedCurrency: "USD",
      upfrontRequiredAmount: 30,
      receipts: [
        {
          requestId: "req-1",
          status: "pending_review",
          transferredAmount: 100,
          currencyCode: "USD",
          agreementVersion: 1,
        },
        {
          requestId: "req-1",
          status: "rejected",
          transferredAmount: 100,
          currencyCode: "USD",
          agreementVersion: 1,
        },
        {
          requestId: "req-1",
          status: "confirmed",
          transferredAmount: 100,
          currencyCode: "YER",
          agreementVersion: 1,
        },
        {
          requestId: "req-OTHER",
          status: "confirmed",
          transferredAmount: 100,
          currencyCode: "USD",
          agreementVersion: 1,
        },
      ],
    });
    assert.equal(partialGate.confirmedAmount, 0);
    assert.equal(partialGate.canStartExecution, false);
    assert.equal(partialGate.canCompleteOrder, false);
    assert.equal(partialGate.mismatchedCurrencyConfirmedCount, 1);
  });

  it("Delivery security blocks dangerous payloads, double extensions, private SSRF links, and spoofed binaries", () => {
    assert.equal(hasBlockedFileExtension("payload.svg"), true);
    assert.equal(hasBlockedFileExtension("invoice.pdf.exe"), true);
    assert.equal(hasBlockedFileExtension("shell.html"), true);
    assert.equal(validateDeliveryExternalUrl("javascript:alert(1)").valid, false);
    assert.equal(validateDeliveryExternalUrl("http://example.com/file").valid, false);
    assert.equal(validateDeliveryExternalUrl("https://127.0.0.1/admin").valid, false);
    assert.equal(validateDeliveryExternalUrl("https://169.254.169.254/latest").valid, false);
    assert.equal(validateDeliveryExternalUrl("https://github.com/org/repo").valid, true);

    // MZ Windows executable masquerading as PDF
    const fakePdf = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03]);
    assert.equal(verifyDeliveryFileMagicBytes(fakePdf, "application/pdf"), false);
    // HTML masquerading as text/plain
    const fakeTxt = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    assert.equal(verifyDeliveryFileMagicBytes(fakeTxt, "text/plain"), false);
  });

  it("Chat XSS sanitizer & lifecycle status gates protect against script injection and terminal chat reuse", () => {
    const segments = segmentChatMessageText(
      'Check javascript:alert(1) and <script>alert(2)</script> and https://example.com/work.',
    );
    const links = segments.filter((s) => s.type === "link");
    assert.equal(links.length, 1);
    assert.equal(links[0]?.href, "https://example.com/work");

    for (const open of ["pending", "accepted", "in_progress", "delivered", "revision_requested"]) {
      assert.equal(isOrderChatOpenStatus(open), true, `${open} must keep chat open`);
    }
    for (const closed of ["completed", "rejected", "cancelled"]) {
      assert.equal(isOrderChatOpenStatus(closed), false, `${closed} must close chat`);
    }
  });

  it("Favorites redirect sanitizer blocks open redirects and reconciles unpublished providers safely", () => {
    const evilRedirect = buildFavoriteLoginRedirectHref("https://evil.example/steal");
    assert.equal(evilRedirect.includes("evil.example"), false);
    assert.match(evilRedirect, /reason=favorite_provider/);

    const items = reconcileFavoriteItems(
      [
        {
          provider_id: "11111111-1111-4111-8111-111111111111",
          created_at: "2026-12-03T00:00:00.000Z",
        },
      ],
      new Map(),
    );
    assert.equal(items.length, 1);
    assert.equal(items[0]?.kind, "unavailable");
    assert.equal("provider" in (items[0] ?? {}), false);
  });
});
