import { z } from "zod";
import { getHelpSchema, getHelpV1Schema, getHelpV3Schema } from "./getHelpSchema";

// v3 (Slice 2b) carries 1–3 animals. v2 (Slice 2a, one animal with services) is
// what the form creates until MMAC-17 switches it to v3; after that v2 exists only
// so saved attempts can still be retried. v1 exists only so an attempt saved before
// Slice 2a can still be retried (and replayed). The database keeps accepting v1 and
// v2 until a follow-up migration retires them.
// Strict envelopes: unexpected keys are corruption, not data to strip.
export const getHelpSubmissionSchema = z.union([
  z.strictObject({ submissionId: z.uuid(), contractVersion: z.literal(3), data: getHelpV3Schema }),
  z.strictObject({ submissionId: z.uuid(), contractVersion: z.literal(2), data: getHelpSchema }),
  z.strictObject({ submissionId: z.uuid(), data: getHelpV1Schema }),
]);

export type GetHelpSubmission = z.output<typeof getHelpSubmissionSchema>;
