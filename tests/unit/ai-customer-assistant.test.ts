import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  INITIAL_CATEGORIES_SEED,
  INITIAL_SUBCATEGORIES_SEED,
} from "@/features/categories/constants";
import { assembleCategoriesWithSubcategories } from "@/features/categories/utils";
import {
  decideNextCustomerDialogStep,
  extractAndMergeCustomerSlots,
} from "@/features/ai/customer/dialog-engine";
import { EMPTY_CUSTOMER_SLOTS } from "@/features/ai/customer/schemas";

const REAL_CATEGORIES = assembleCategoriesWithSubcategories(
  INITIAL_CATEGORIES_SEED,
  INITIAL_SUBCATEGORIES_SEED,
  { activeOnly: true },
);

describe("AI-03 — Customer Assistant Progressive Conversation Flow", () => {
  it("guides in-person tutoring one question at a time: delivery -> city -> subject/stage -> readyToSearch", () => {
    // Turn 1: "أريد مدرس خصوصي."
    const slots1 = extractAndMergeCustomerSlots({
      message: "أريد مدرس خصوصي.",
      previousSlots: EMPTY_CUSTOMER_SLOTS,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });
    const step1 = decideNextCustomerDialogStep({ slots: slots1, locale: "ar" });
    assert.equal(step1.readyToSearch, false);
    assert.equal(step1.nextQuestionSlot, "deliveryType");
    assert.ok(step1.quickOptions.length >= 2);

    // Turn 2: "حضوري."
    const slots2 = extractAndMergeCustomerSlots({
      message: "حضوري.",
      previousSlots: slots1,
      categories: REAL_CATEGORIES,
      locale: "ar",
      lastAskedSlot: step1.nextQuestionSlot,
    });
    const step2 = decideNextCustomerDialogStep({ slots: slots2, locale: "ar" });
    assert.equal(slots2.deliveryType, "in_person");
    assert.equal(step2.readyToSearch, false);
    assert.equal(step2.nextQuestionSlot, "city");

    // Turn 3: "تعز."
    const slots3 = extractAndMergeCustomerSlots({
      message: "تعز.",
      previousSlots: slots2,
      categories: REAL_CATEGORIES,
      locale: "ar",
      lastAskedSlot: step2.nextQuestionSlot,
    });
    const step3 = decideNextCustomerDialogStep({ slots: slots3, locale: "ar" });
    assert.equal(slots3.city, "تعز");
    assert.equal(slots3.deliveryType, "in_person", "Must preserve earlier delivery slot");
    assert.equal(step3.readyToSearch, false);
    assert.equal(step3.nextQuestionSlot, "subjectOrSpecialty");

    // Turn 4: "رياضيات للثانوية."
    const slots4 = extractAndMergeCustomerSlots({
      message: "رياضيات للثانوية.",
      previousSlots: slots3,
      categories: REAL_CATEGORIES,
      locale: "ar",
      lastAskedSlot: step3.nextQuestionSlot,
    });
    const step4 = decideNextCustomerDialogStep({ slots: slots4, locale: "ar" });
    assert.equal(slots4.city, "تعز", "Must preserve city across turns");
    assert.equal(slots4.deliveryType, "in_person");
    assert.ok(slots4.subjectOrSpecialty?.includes("رياضيات"));
    assert.equal(step4.readyToSearch, true);
    assert.equal(step4.nextQuestionSlot, null);
  });

  it("SKIPS asking for governorate/city when customer selects remote tutoring", () => {
    const slots1 = extractAndMergeCustomerSlots({
      message: "أريد مدرس خصوصي.",
      previousSlots: EMPTY_CUSTOMER_SLOTS,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });
    const step1 = decideNextCustomerDialogStep({ slots: slots1, locale: "ar" });
    assert.equal(step1.nextQuestionSlot, "deliveryType");

    // Turn 2: "عن بُعد."
    const slots2 = extractAndMergeCustomerSlots({
      message: "عن بُعد.",
      previousSlots: slots1,
      categories: REAL_CATEGORIES,
      locale: "ar",
      lastAskedSlot: step1.nextQuestionSlot,
    });
    const step2 = decideNextCustomerDialogStep({ slots: slots2, locale: "ar" });
    assert.equal(slots2.deliveryType, "remote");
    assert.equal(slots2.city, null);
    assert.equal(
      step2.nextQuestionSlot,
      "subjectOrSpecialty",
      "Must skip city question for remote lessons",
    );

    // Turn 3: "رياضيات للثانوية"
    const slots3 = extractAndMergeCustomerSlots({
      message: "رياضيات للثانوية",
      previousSlots: slots2,
      categories: REAL_CATEGORIES,
      locale: "ar",
      lastAskedSlot: step2.nextQuestionSlot,
    });
    const step3 = decideNextCustomerDialogStep({ slots: slots3, locale: "ar" });
    assert.equal(step3.readyToSearch, true);
    assert.equal(slots3.city, null);
  });

  it("starts searching immediately without redundant questions when customer supplies complete info in one message", () => {
    const slots = extractAndMergeCustomerSlots({
      message: "أريد مدرس رياضيات للثانوية حضوري في صنعاء بميزانية 10000 ريال",
      previousSlots: EMPTY_CUSTOMER_SLOTS,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });
    const step = decideNextCustomerDialogStep({ slots, locale: "ar" });

    assert.equal(slots.categorySlug, "educational-services");
    assert.equal(slots.deliveryType, "in_person");
    assert.equal(slots.city, "صنعاء");
    assert.equal(slots.maxBudget, 10000);
    assert.ok(slots.subjectOrSpecialty?.includes("رياضيات"));
    assert.equal(step.readyToSearch, true);
  });

  it("understands compound natural requests like house blueprint drawing and home electrical repair", () => {
    const archSlots = extractAndMergeCustomerSlots({
      message: "أريد شخصاً يرسم لي مخطط بيت",
      previousSlots: EMPTY_CUSTOMER_SLOTS,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });
    assert.ok(archSlots.keywords.some((k) => k.includes("معماري")));

    const elecSlots = extractAndMergeCustomerSlots({
      message: "أريد أحد يصلح لي مشكلة الكهرباء في المنزل",
      previousSlots: EMPTY_CUSTOMER_SLOTS,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });
    assert.equal(elecSlots.deliveryType, "in_person");
    assert.equal(elecSlots.requiresPhysicalLocation, true);
    assert.ok(elecSlots.keywords.some((k) => k.includes("كهربائي")));
    const elecStep = decideNextCustomerDialogStep({ slots: elecSlots, locale: "ar" });
    assert.equal(elecStep.nextQuestionSlot, "city");
  });

  it("asks a simple clarifying question when request is vague or greeting-only", () => {
    const slots = extractAndMergeCustomerSlots({
      message: "مرحباً أحتاج مساعدة",
      previousSlots: EMPTY_CUSTOMER_SLOTS,
      categories: REAL_CATEGORIES,
      locale: "ar",
    });
    const step = decideNextCustomerDialogStep({ slots, locale: "ar" });
    assert.equal(step.readyToSearch, false);
    assert.equal(step.nextQuestionSlot, "need");
  });
});
