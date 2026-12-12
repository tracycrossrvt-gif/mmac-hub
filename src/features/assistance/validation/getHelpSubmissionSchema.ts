import { z } from "zod";
import { getHelpSchema, getHelpV1Schema, getHelpV2Schema } from "./getHelpSchema";

// Every new submission is contract v3 (Slice 2b, 1–3 animals). v2 (Slice 2a, one
// animal with services) and v1 (before Slice 2a) exist only so an attempt saved in
// a browser before the matching deploy can still be retried (and replayed). The
// database keeps accepting v1 and v2 until a follow-up migration retires them.
// Strict envelopes: unexpected keys are corruption, not data to strip.
export const getHelpSubmissionSchema = z.union([
  z.strictObject({ submissionId: z.uuid(), contractVersion: z.literal(3), data: getHelpSchema }),
  z.strictObject({ submissionId: z.uuid(), contractVersion: z.literal(2), data: getHelpV2Schema }),
  z.strictObject({ submissionId: z.uuid(), data: getHelpV1Schema }),
]);

export type GetHelpSubmission = z.output<typeof getHelpSubmissionSchema>;
