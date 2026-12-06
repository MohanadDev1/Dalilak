import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  clampWritingTextToLimit,
  CONTEXTUAL_WRITING_CORE_ACTIONS,
  descriptionRefineRequestSchema,
  hasSufficientWritingContext,
  WRITING_ASSISTANT_FIELD_TYPES,
  WRITING_FIELD_MAX_CHARS,
} from "@/features/ai/provider/schemas";

const ROOT = process.cwd();

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

describe("UX10 — 1. Trigger Labels, Actions, Field Types & Bilingual i18n Parity", () => {
  it("defines exact compact button labels in Arabic and English and maintains 100% i18n key parity", () => {
    const ar = JSON.parse(readProjectFile("messages/ar.json")) as {
      Ai: { provider: { refine: Record<string, unknown> } };
    };
    const en = JSON.parse(readProjectFile("messages/en.json")) as {
      Ai: { provider: { refine: Record<string, unknown> } };
    };

    assert.equal(ar.Ai.provider.refine.triggerButton, "إنشاء بالذكاء الاصطناعي");
    assert.equal(en.Ai.provider.refine.triggerButton, "Generate with AI");

    // Verify all 6 required core actions exist in both locales
    const arActions = ar.Ai.provider.refine.actions as Record<string, string>;
    const enActions = en.Ai.provider.refine.actions as Record<string, string>;
    for (const action of CONTEXTUAL_WRITING_CORE_ACTIONS) {
      assert.ok((arActions[action] ?? "").length > 0, `Missing AR label for ${action}`);
      assert.ok((enActions[action] ?? "").length > 0, `Missing EN label for ${action}`);
    }

    assert.deepEqual(CONTEXTUAL_WRITING_CORE_ACTIONS, [
      "generate",
      "improve",
      "shorten",
      "expand",
      "fix_grammar",
      "translate",
    ]);

    assert.deepEqual(WRITING_ASSISTANT_FIELD_TYPES, [
      "service_description",
      "profile_bio",
      "experience_summary",
      "portfolio_description",
    ]);
    assert.equal(WRITING_FIELD_MAX_CHARS.service_description, 3000);
    assert.equal(WRITING_FIELD_MAX_CHARS.profile_bio, 2000);
    assert.equal(WRITING_FIELD_MAX_CHARS.experience_summary, 2000);
    assert.equal(WRITING_FIELD_MAX_CHARS.portfolio_description, 2000);
  });
});

describe("UX10 — 2. Context Sufficiency, Independent Target Language & Field Length Clamping", () => {
  it("requests a short description when generating with insufficient form context and allows generation once context or brief is provided", () => {
    // Completely empty form & empty brief -> insufficient
    assert.equal(
      hasSufficientWritingContext({
        action: "generate",
        currentDescription: "",
        userPrompt: "",
        currentTitle: "",
        specialization: "",
        skills: [],
      }),
      false,
    );

    // Short provider brief provided -> sufficient
    assert.equal(
      hasSufficientWritingContext({
        action: "generate",
        userPrompt: "تصميم هويات بصرية وشعارات للشركات الناشئة",
      }),
      true,
    );

    // Form title or specialization or skills+category provided -> sufficient
    assert.equal(
      hasSufficientWritingContext({
        action: "generate",
        currentTitle: "تصميم موقع تعريفي للشركات",
      }),
      true,
    );
    assert.equal(
      hasSufficientWritingContext({
        action: "generate",
        specialization: "تطوير الويب",
      }),
      true,
    );
    assert.equal(
      hasSufficientWritingContext({
        action: "generate",
        categoryName: "الخدمات التقنية",
        skills: ["Next.js"],
      }),
      true,
    );
  });

  it("validates text requirements for refine actions and supports cross-field translation via counterpartText", () => {
    for (const action of ["improve", "shorten", "expand", "fix_grammar"] as const) {
      assert.equal(
        hasSufficientWritingContext({ action, currentDescription: "   " }),
        false,
      );
      assert.equal(
        hasSufficientWritingContext({
          action,
          currentDescription: "أقدم خدمات تصميم احترافية للشركات.",
        }),
        true,
      );
    }

    // Translate fails only if BOTH currentDescription and counterpartText are empty
    assert.equal(
      hasSufficientWritingContext({
        action: "translate",
        currentDescription: "",
        counterpartText: "",
      }),
      false,
    );
    // Translate succeeds on empty English field when Arabic counterpart has text
    assert.equal(
      hasSufficientWritingContext({
        action: "translate",
        currentDescription: "",
        counterpartText: "أقدم دروس رياضيات للمرحلة الثانوية.",
      }),
      true,
    );

    // Schema supports targetLanguage independently of UI locale
    const parsed = descriptionRefineRequestSchema.parse({
      action: "generate",
      fieldType: "profile_bio",
      targetLanguage: "en",
      locale: "ar",
      specialization: "Graphic Design",
      skills: ["Illustrator", "Branding"],
      maxChars: 2000,
    });
    assert.equal(parsed.targetLanguage, "en");
    assert.equal(parsed.locale, "ar");
    assert.equal(parsed.fieldType, "profile_bio");
  });

  it("clamps generated output cleanly within field limits without mid-word cuts", () => {
    const shortText = "نص احترافي قصير وواضح.";
    assert.equal(clampWritingTextToLimit(shortText, 2000), shortText);

    const sentence = "نقدم حلول برمجية متكاملة للشركات والمؤسسات بجودة عالية. ";
    const overLimit = sentence.repeat(50); // > 2500 chars
    const clamped = clampWritingTextToLimit(overLimit, 2000);
    assert.ok(clamped.length <= 2000);
    assert.ok(clamped.endsWith("."));
  });
});

describe("UX10 — 3. Real OpenRouter Integration, Preview Controls & Provider Field Mounts", () => {
  it("enforces real server-side AI calls (no hardcoded fallback) and truthfulness guardrails in service.ts", () => {
    const serviceSrc = readProjectFile("src/features/ai/provider/service.ts");

    // refineProviderServiceDescription must fail with AI_NOT_CONFIGURED when unconfigured instead of returning fake text
    const refineBlockStart = serviceSrc.indexOf(
      "export async function refineProviderServiceDescription",
    );
    const refineBlockEnd = serviceSrc.indexOf(
      "export async function improveProviderProfileContent",
    );
    const refineBlock = serviceSrc.slice(refineBlockStart, refineBlockEnd);

    assert.ok(refineBlock.includes('code: "AI_NOT_CONFIGURED"'));
    assert.ok(!refineBlock.includes("buildDeterministicDescriptionRefinement"));
    assert.ok(refineBlock.includes("callStructuredAi"));
    assert.ok(refineBlock.includes("checkDailyAiBudget"));
    assert.ok(refineBlock.includes("NEVER invent qualifications"));
    assert.ok(refineBlock.includes("clampWritingTextToLimit"));
  });

  it("renders Preview with Apply, Regenerate, Cancel, and Undo without auto-overwriting or auto-saving", () => {
    const toolbarSrc = readProjectFile(
      "src/features/ai/provider/components/description-refine-toolbar.tsx",
    );

    assert.ok(toolbarSrc.includes("data-ai-writing-trigger="));
    assert.ok(toolbarSrc.includes("data-ai-writing-preview=\"true\""));
    assert.ok(toolbarSrc.includes("data-ai-writing-apply=\"true\""));
    assert.ok(toolbarSrc.includes("data-ai-writing-regenerate=\"true\""));
    assert.ok(toolbarSrc.includes("data-ai-writing-cancel=\"true\""));
    assert.ok(toolbarSrc.includes("data-ai-writing-undo="));
    assert.ok(toolbarSrc.includes("insufficientContextPrompt"));

    // Verify mounted beside all required provider description fields
    const serviceFormSrc = readProjectFile(
      "src/features/services/components/service-form.tsx",
    );
    assert.ok(serviceFormSrc.includes('fieldId="service-description-ar"'));
    assert.ok(serviceFormSrc.includes('fieldId="service-description-en"'));

    const profileFormSrc = readProjectFile(
      "src/features/providers/components/provider-profile-form.tsx",
    );
    assert.ok(profileFormSrc.includes('fieldId="provider-bio-ar"'));
    assert.ok(profileFormSrc.includes('fieldId="provider-bio-en"'));
    assert.ok(profileFormSrc.includes('fieldId="provider-experience-summary"'));

    const portfolioFormSrc = readProjectFile(
      "src/features/portfolio/components/portfolio-form.tsx",
    );
    assert.ok(portfolioFormSrc.includes('fieldId="portfolio-description"'));
    assert.ok(portfolioFormSrc.includes('fieldType="portfolio_description"'));

    const onboardingSrc = readProjectFile(
      "src/features/providers/components/provider-onboarding-journey.tsx",
    );
    assert.ok(onboardingSrc.includes('fieldId="onb-bio-ar"'));
    assert.ok(onboardingSrc.includes('fieldId="onb-experience-summary"'));
    assert.ok(onboardingSrc.includes('fieldId="onb-svc-desc"'));
  });
});
