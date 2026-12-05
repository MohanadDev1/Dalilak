import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  extractDuplicateActiveRequestId,
  REQUEST_ERROR_CODES,
} from "@/features/requests/lib/request-validation";
import {
  ACTIVE_REQUEST_STATUSES,
  TERMINAL_REQUEST_STATUSES,
} from "@/types/request-status";

const REPO_ROOT = process.cwd();

describe("Task 05A — Duplicate Active Order Prevention (Server, DB & UI)", () => {
  it("extracts existing active request UUID deterministically from DB trigger exceptions", () => {
    const uuid = "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d";
    assert.equal(
      extractDuplicateActiveRequestId(`DUPLICATE_ACTIVE_REQUEST:${uuid}`),
      uuid,
    );
    assert.equal(
      extractDuplicateActiveRequestId(
        `ERROR: DUPLICATE_ACTIVE_REQUEST:${uuid} (SQLSTATE 23505)`,
      ),
      uuid,
    );
    assert.equal(extractDuplicateActiveRequestId("unrelated error"), null);
    assert.equal(extractDuplicateActiveRequestId(null), null);
    assert.equal(
      REQUEST_ERROR_CODES.ACTIVE_REQUEST_EXISTS,
      "REQUEST_ACTIVE_REQUEST_EXISTS",
    );
  });

  it("covers all non-terminal lifecycle stages and distinguishes terminal closed stages", () => {
    assert.deepEqual(ACTIVE_REQUEST_STATUSES, [
      "pending",
      "accepted",
      "in_progress",
      "delivered",
      "revision_requested",
    ]);
    assert.deepEqual(TERMINAL_REQUEST_STATUSES, [
      "rejected",
      "completed",
      "cancelled",
    ]);
  });

  it("enforces duplicate prevention safely in Server Action, Init Query, and UI with direct link", () => {
    const actionsSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src/features/requests/actions/request-actions.ts"),
      "utf8",
    );
    assert.match(actionsSrc, /REQUEST_ERROR_CODES\.ACTIVE_REQUEST_EXISTS/);
    assert.match(actionsSrc, /has_active_dispute\.eq\.true/);
    assert.match(actionsSrc, /extractDuplicateActiveRequestId/);
    assert.match(actionsSrc, /metadata:\s*\{\s*existingRequestId/);
    assert.match(actionsSrc, /\.limit\(1\)/);

    const queriesSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src/features/requests/queries.ts"),
      "utf8",
    );
    assert.match(queriesSrc, /existingActiveRequest/);
    assert.match(queriesSrc, /has_active_dispute\.eq\.true/);

    const newPageSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src/app/[locale]/customer/requests/new/page.tsx"),
      "utf8",
    );
    assert.match(newPageSrc, /data-duplicate-active-request-card="true"/);
    assert.match(
      newPageSrc,
      /\/customer\/requests\/\$\{existingActiveRequest\.id\}/,
    );

    const formSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src/features/requests/components/request-form.tsx"),
      "utf8",
    );
    assert.match(formSrc, /existingActiveRequestId/);
    assert.match(
      formSrc,
      /\/customer\/requests\/\$\{existingActiveRequestId\}/,
    );
  });

  it("enforces atomic DB protection via Migration 062 without mutating legacy duplicates", () => {
    const sql = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "supabase/migrations/20261205000062_prevent_duplicate_active_service_requests.sql",
      ),
      "utf8",
    );
    assert.match(sql, /pg_advisory_xact_lock/);
    assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_service_requests_active_customer_provider_service/);
    assert.doesNotMatch(sql, /CREATE UNIQUE INDEX/i);
    assert.doesNotMatch(sql, /DELETE FROM public\.service_requests/i);
    assert.match(sql, /'pending'/);
    assert.match(sql, /'accepted'/);
    assert.match(sql, /'in_progress'/);
    assert.match(sql, /'delivered'/);
    assert.match(sql, /'revision_requested'/);
    assert.match(sql, /has_active_dispute/);
    assert.match(sql, /ERRCODE = '23505'/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.prevent_duplicate_active_service_request\(\) FROM PUBLIC, anon, authenticated/);
  });
});

describe("Task 05B — Existing Service Deletion Confirmation Dialog Verification", () => {
  it("confirms provider-services-manager already provides a complete confirmation dialog", () => {
    const managerSrc = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "src/features/services/components/provider-services-manager.tsx",
      ),
      "utf8",
    );
    assert.match(managerSrc, /<Dialog[\s\S]*open=\{Boolean\(serviceToDelete\)\}/);
    assert.match(managerSrc, /actions\.deleteConfirmTitle/);
    assert.match(managerSrc, /actions\.deleteConfirmDesc/);
    assert.match(managerSrc, /resolveLocalizedServiceText\(serviceToDelete, locale\)\.title/);
    assert.match(managerSrc, /tCommon\("cancel"\)/);
    assert.match(managerSrc, /handleConfirmDelete/);

    const ar = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "messages/ar.json"), "utf8"),
    );
    const en = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "messages/en.json"), "utf8"),
    );
    assert.ok(ar.Services.actions.deleteConfirmDesc.includes("{title}"));
    assert.ok(en.Services.actions.deleteConfirmDesc.includes("{title}"));
    assert.ok(typeof ar.Requests.feedback.activeRequestExistsError === "string");
    assert.ok(typeof en.Requests.feedback.activeRequestExistsError === "string");
    assert.ok(typeof ar.Requests.duplicateActive.viewActiveRequestButton === "string");
    assert.ok(typeof en.Requests.duplicateActive.viewActiveRequestButton === "string");
  });
});
