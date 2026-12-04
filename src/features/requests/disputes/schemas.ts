import { z } from "zod";

import {
  DISPUTE_MAX_SUMMARY_LENGTH,
  DISPUTE_MIN_SUMMARY_LENGTH,
  DISPUTE_REASON_CATEGORIES,
} from "./constants";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const openRequestDisputeSchema = z.object({
  requestId: z.string().trim().regex(UUID_REGEX),
  reasonCategory: z.enum(DISPUTE_REASON_CATEGORIES),
  summary: z
    .string()
    .trim()
    .min(DISPUTE_MIN_SUMMARY_LENGTH, "DISPUTE_SUMMARY_TOO_SHORT")
    .max(DISPUTE_MAX_SUMMARY_LENGTH, "DISPUTE_SUMMARY_TOO_LONG"),
});
