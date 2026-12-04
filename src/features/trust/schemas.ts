import { z } from "zod";

import { TRUST_VIOLATION_CATEGORIES } from "./constants";

export const trustThresholdsSchema = z
  .object({
    normalMax: z.coerce.number().int().min(0).max(50),
    warningMax: z.coerce.number().int().min(1).max(80),
    targetedRestrictionMax: z.coerce.number().int().min(5).max(120),
    transactionRestrictionMax: z.coerce.number().int().min(10).max(160),
    temporarySuspensionMax: z.coerce.number().int().min(20).max(200),
    elevatedReviewMin: z.coerce.number().int().min(25).max(250),
  })
  .superRefine((d, ctx) => {
    if (
      !(
        d.normalMax < d.warningMax &&
        d.warningMax < d.targetedRestrictionMax &&
        d.targetedRestrictionMax < d.transactionRestrictionMax &&
        d.transactionRestrictionMax < d.temporarySuspensionMax &&
        d.temporarySuspensionMax < d.elevatedReviewMin
      )
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Progressive enforcement thresholds must strictly increase.",
      });
    }
  });

export const updateTrustPolicySchema = z.object({
  minSampleSize: z.coerce.number().int().min(3).max(100),
  successRateWindowDays: z
    .union([z.coerce.number().int().min(30).max(365), z.null()])
    .optional()
    .default(null),
  appealWindowDays: z.coerce.number().int().min(3).max(30),
  thresholds: trustThresholdsSchema,
});

export const adminRecordTrustViolationSchema = z.object({
  subjectUserId: z.string().trim().uuid(),
  roleContext: z.enum(["customer", "provider", "both"]),
  violationCategory: z.enum(TRUST_VIOLATION_CATEGORIES),
  evidenceReference: z.string().trim().min(5).max(500),
  findingsSummary: z.string().trim().min(15).max(2000),
  participantVisibleReason: z.string().trim().min(10).max(2000),
  relatedDisputeId: z.string().trim().uuid().optional().nullable(),
  relatedSafetyReportId: z.string().trim().uuid().optional().nullable(),
  relatedRequestId: z.string().trim().uuid().optional().nullable(),
  incidentKey: z.string().trim().max(120).optional().nullable(),
});

export const adminApproveTrustViolationSchema = z.object({
  entryId: z.string().trim().uuid(),
  decision: z.enum(["approved", "rejected"]),
  reason: z.string().trim().min(10).max(1000),
});

export const adminReverseTrustViolationSchema = z.object({
  entryId: z.string().trim().uuid(),
  reversalReason: z.string().trim().min(10).max(2000),
});

export const requestTrustViolationAppealSchema = z.object({
  entryId: z.string().trim().uuid(),
  appealReason: z.string().trim().min(15).max(2000),
});

export const adminDecideTrustAppealSchema = z.object({
  entryId: z.string().trim().uuid(),
  appealDecision: z.enum(["upheld", "overturned"]),
  decisionNote: z.string().trim().min(10).max(2000),
});
