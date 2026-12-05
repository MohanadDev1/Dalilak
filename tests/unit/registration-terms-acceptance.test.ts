import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  CURRENT_SERVICE_POLICY_VERSION,
  CURRENT_TERMS_OF_SERVICE_VERSION,
} from "@/features/authentication/constants";
import {
  createRegisterSchema,
  createUpdatePasswordSchema,
} from "@/features/authentication/schemas";

const REPO_ROOT = process.cwd();

describe("Task 04 — Mandatory Registration Terms & Policy Acceptance Validation", () => {
  const schema = createRegisterSchema({
    termsAcceptanceRequired: "TERMS_MUST_BE_ACCEPTED",
  });

  const validBase = {
    fullName: "Mohanad Al-Redwani",
    email: "user@example.com",
    password: "Password123",
    confirmPassword: "Password123",
  };

  it("rejects registration when acceptTerms is false, omitted, or a spoofed non-boolean", () => {
    const withFalse = schema.safeParse({ ...validBase, acceptTerms: false });
    assert.equal(withFalse.success, false);
    if (!withFalse.success) {
      assert.ok(
        withFalse.error.issues.some(
          (i) =>
            i.path[0] === "acceptTerms" &&
            i.message === "TERMS_MUST_BE_ACCEPTED",
        ),
      );
    }

    const withOmitted = schema.safeParse(validBase);
    assert.equal(withOmitted.success, false);

    const withString = schema.safeParse({
      ...validBase,
      acceptTerms: "true",
    });
    assert.equal(withString.success, false);
  });

  it("accepts registration only when acceptTerms is explicitly boolean true", () => {
    const res = schema.safeParse({ ...validBase, acceptTerms: true });
    assert.equal(res.success, true);
  });

  it("does not require acceptTerms on password reset schema", () => {
    const resetSchema = createUpdatePasswordSchema();
    const res = resetSchema.safeParse({
      password: "NewPassword123",
      confirmPassword: "NewPassword123",
    });
    assert.equal(res.success, true);
  });

  it("defines non-empty version constants and wires server-side persistence in registerAction", () => {
    assert.ok(CURRENT_TERMS_OF_SERVICE_VERSION.trim().length > 0);
    assert.ok(CURRENT_SERVICE_POLICY_VERSION.trim().length > 0);

    const actionsSrc = fs.readFileSync(
      path.join(REPO_ROOT, "src/features/authentication/actions.ts"),
      "utf8",
    );
    assert.match(actionsSrc, /createRegisterSchema\(validationMessages\)\.safeParse\(rawInput\)/);
    assert.match(actionsSrc, /terms_accepted_at:\s*acceptedAtIso/);
    assert.match(actionsSrc, /terms_version:\s*CURRENT_TERMS_OF_SERVICE_VERSION/);
    assert.match(actionsSrc, /service_policy_version:\s*CURRENT_SERVICE_POLICY_VERSION/);

    const formSrc = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "src/features/authentication/components/register-form.tsx",
      ),
      "utf8",
    );
    assert.match(formSrc, /acceptTerms:\s*false/);
    assert.match(formSrc, /disabled=\{isAuthBusy \|\| !hasAcceptedTerms\}/);
    assert.match(formSrc, /id="register-accept-terms"/);
  });

  it("adds minimal backward-compatible Migration 061 protecting consent fields from client tampering", () => {
    const sql = fs.readFileSync(
      path.join(
        REPO_ROOT,
        "supabase/migrations/20261205000061_registration_terms_acceptance.sql",
      ),
      "utf8",
    );
    assert.match(sql, /ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz NULL/);
    assert.match(sql, /ADD COLUMN IF NOT EXISTS terms_version text NULL/);
    assert.match(sql, /ADD COLUMN IF NOT EXISTS service_policy_version text NULL/);
    assert.match(sql, /chk_profiles_registration_terms_consistency/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.handle_new_auth_user\(\)/);
    assert.match(sql, /CREATE OR REPLACE FUNCTION public\.protect_profile_privileged_columns\(\)/);
    assert.match(sql, /registration terms acceptance records cannot be modified directly/);
  });

  it("keeps AR/EN i18n parity for registration terms acceptance messages", () => {
    const ar = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "messages/ar.json"), "utf8"),
    );
    const en = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, "messages/en.json"), "utf8"),
    );
    assert.ok(typeof ar.Validation.termsAcceptanceRequired === "string");
    assert.ok(typeof en.Validation.termsAcceptanceRequired === "string");
    assert.ok(typeof ar.Authentication.termsAcceptance.label === "string");
    assert.ok(typeof en.Authentication.termsAcceptance.label === "string");
    assert.ok(
      typeof ar.Authentication.termsAcceptance.policyPagesPendingNote === "string",
    );
    assert.ok(
      typeof en.Authentication.termsAcceptance.policyPagesPendingNote === "string",
    );
  });
});
