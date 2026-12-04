import { z } from "zod";

import {
  ALL_DISPUTE_REASON_CATEGORIES,
  DISPUTE_MAX_SUMMARY_LENGTH,
  DISPUTE_MIN_APPEAL_LENGTH,
  DISPUTE_MIN_RESPONSE_LENGTH,
  DISPUTE_MIN_SUMMARY_LENGTH,
} from "./constants";

export const openRequestDisputeSchema = z.object({
  requestId: z.string().trim().uuid(),
  reasonCategory: z.enum(ALL_DISPUTE_REASON_CATEGORIES),
  summary: z
    .string()
    .trim()
    .min(DISPUTE_MIN_SUMMARY_LENGTH)
    .max(DISPUTE_MAX_SUMMARY_LENGTH),
});

export const submitDisputeResponseSchema = z.object({
  disputeId: z.string().trim().uuid(),
  requestId: z.string().trim().uuid(),
  message: z
    .string()
    .trim()
    .min(DISPUTE_MIN_RESPONSE_LENGTH)
    .max(DISPUTE_MAX_SUMMARY_LENGTH),
});

export const requestDisputeAppealSchema = z.object({
  disputeId: z.string().trim().uuid(),
  requestId: z.string().trim().uuid(),
  appealReason: z
    .string()
    .trim()
    .min(DISPUTE_MIN_APPEAL_LENGTH)
    .max(DISPUTE_MAX_SUMMARY_LENGTH),
});
