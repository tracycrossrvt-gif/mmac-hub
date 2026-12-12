import { z } from "zod";
import { getHelpSubmissionSchema, type GetHelpSubmission } from "../validation/getHelpSubmissionSchema";
import type { GetHelpFormData, GetHelpFormInput } from "../validation/getHelpSchema";
import { receivedNames } from "../animalLabels";

// The record format is unchanged (version 1). The submission inside carries its
// own contract: v3 (multiple animals) for new attempts, v2 for an attempt saved
// before Slice 2b, or v1 for one saved before Slice 2a. Every saved contract must
// still restore and retry exactly as saved.

export const submissionStorageKey = "mmac.public-assistance-attempt.v1";
// Non-sensitive marker survives emergency snapshot removal. A reload must not
// interpret lost recovery data as permission to create a new submission.
export const submissionGuardKey = `${submissionStorageKey}.guard`;
const attemptSchema = z.discriminatedUnion("state", [
  z.object({ version: z.literal(1), state: z.literal("pending"), submission: getHelpSubmissionSchema }).strict(),
  z.object({ version: z.literal(1), state: z.literal("conflict"), submission: getHelpSubmissionSchema }).strict(),
  z.object({ version: z.literal(1), state: z.literal("complete"), submissionId: z.uuid(), requestId: z.uuid() }).strict(),
]);
export type PublicSubmissionAttempt = z.output<typeof attemptSchema>;
export type PendingSubmissionAttempt = Extract<PublicSubmissionAttempt, { state: "pending" }>;
type AttemptStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function freezeAttempt(attempt: PublicSubmissionAttempt): PublicSubmissionAttempt {
  if (attempt.state !== "complete") {
    const data = attempt.submission.data;
    if (data.availableDays) Object.freeze(data.availableDays);
    if ("animals" in data) {
      for (const animal of data.animals) {
        Object.freeze(animal.serviceIds);
        Object.freeze(animal);
      }
      Object.freeze(data.animals);
    } else if (data.serviceIds) {
      Object.freeze(data.serviceIds);
    }
    Object.freeze(data);
    Object.freeze(attempt.submission);
  }
  return Object.freeze(attempt);
}

// For DISPLAY of a restored attempt in the (multi-animal) form only: a v1/v2
// snapshot is flat, so it becomes one animal. Retry must always send
// attempt.submission as saved, never these values. Returns fresh copies, so the
// frozen snapshot is never handed to the form library.
export function toFormValues(submission: GetHelpSubmission): GetHelpFormInput {
  if ("contractVersion" in submission && submission.contractVersion === 3) {
    const { animals, availableDays, ...shared } = submission.data;
    return {
      ...shared,
      ...(availableDays ? { availableDays: [...availableDays] } : {}),
      animals: animals.map((animal) => ({ ...animal, serviceIds: [...animal.serviceIds] })),
    };
  }
  const {
    animalName, species, sex, alteredStatus, age, breed, colorDescription, lastHeatCycleNotes,
    rabiesStatus, preventionUseStatus, preventionProduct, medicalConcerns,
    serviceIds, serviceAdviceRequested, availableDays, ...shared
  } = submission.data;
  return {
    ...shared,
    ...(availableDays ? { availableDays: [...availableDays] } : {}),
    animals: [{
      animalName, species, sex, alteredStatus, age, breed, colorDescription, lastHeatCycleNotes,
      rabiesStatus, preventionUseStatus, preventionProduct, medicalConcerns,
      // A v1 attempt predates requested services.
      serviceIds: serviceIds ? [...serviceIds] : [],
      serviceAdviceRequested: serviceAdviceRequested ?? false,
    }],
  };
}

// Success card names (D10), from the saved submission rather than the live form,
// so they are right after a retry or a reload while the attempt is pending.
export function submittedAnimalNames(submission: GetHelpSubmission): string[] {
  return receivedNames("contractVersion" in submission && submission.contractVersion === 3
    ? submission.data.animals.map((animal) => animal.animalName)
    : [submission.data.animalName]);
}

export function readSubmissionAttempt(storage: AttemptStorage): PublicSubmissionAttempt | null {
  const raw = storage.getItem(submissionStorageKey);
  const guard = storage.getItem(submissionGuardKey);
  if (guard !== null) z.uuid().parse(guard);
  if (raw === null) {
    if (guard !== null) throw new Error("Submission recovery data is missing");
    return null;
  }
  // Invalid/unsupported state must never be treated as a fresh form.
  const attempt = attemptSchema.parse(JSON.parse(raw));
  ensureGuard(storage, attempt); // Also protects valid snapshots saved before this fix.
  return freezeAttempt(attempt);
}

function ensureGuard(storage: AttemptStorage, attempt: PublicSubmissionAttempt): void {
  const id = attempt.state === "complete" ? attempt.submissionId : attempt.submission.submissionId;
  const existing = storage.getItem(submissionGuardKey);
  if (existing !== null && existing !== id) throw new Error("Submission marker conflicts");
  if (existing === null) storage.setItem(submissionGuardKey, id);
  if (storage.getItem(submissionGuardKey) !== id) throw new Error("Submission marker verification failed");
}

function writeAttempt(storage: AttemptStorage, attempt: PublicSubmissionAttempt): void {
  ensureGuard(storage, attempt);
  const encoded = JSON.stringify(attemptSchema.parse(attempt));
  storage.setItem(submissionStorageKey, encoded);
  if (storage.getItem(submissionStorageKey) !== encoded) throw new Error("Attempt storage verification failed");
}

export function beginSubmissionAttempt(
  storage: AttemptStorage, data: GetHelpFormData, makeId: () => string,
): PendingSubmissionAttempt {
  if (readSubmissionAttempt(storage) !== null) throw new Error("An attempt already exists");
  // Parsing clones the caller's form data. Neither later edits nor retries may
  // change this snapshot. Save and verify it BEFORE the first network call.
  const submission = getHelpSubmissionSchema.parse({ submissionId: makeId(), contractVersion: 3, data });
  const attempt = freezeAttempt({ version: 1, state: "pending", submission }) as PendingSubmissionAttempt;
  writeAttempt(storage, attempt);
  return attempt;
}

export function verifyPendingAttempt(storage: AttemptStorage, expected: PendingSubmissionAttempt): GetHelpSubmission {
  const current = readSubmissionAttempt(storage);
  if (current?.state !== "pending" || JSON.stringify(current) !== JSON.stringify(expected)) {
    throw new Error("Pending attempt changed or disappeared");
  }
  return expected.submission;
}

export function finishSubmissionAttempt(storage: AttemptStorage, pending: PendingSubmissionAttempt, requestId: string): PublicSubmissionAttempt {
  const completed = attemptSchema.parse({ version: 1, state: "complete", submissionId: pending.submission.submissionId, requestId });
  try {
    verifyPendingAttempt(storage, pending);
    // Replace the entire item: no submitted data survives confirmed success.
    writeAttempt(storage, completed);
  } catch {
    // Best-effort removal protects privacy if replacing the item fails. The UI
    // remains blocked across reload because the non-sensitive guard is retained.
    storage.removeItem(submissionStorageKey);
    throw new Error("Could not preserve submission confirmation");
  }
  return freezeAttempt(completed);
}

export function blockSubmissionAttempt(storage: AttemptStorage, pending: PendingSubmissionAttempt): PublicSubmissionAttempt {
  verifyPendingAttempt(storage, pending);
  const blocked = freezeAttempt({ ...pending, state: "conflict" });
  writeAttempt(storage, blocked);
  return blocked;
}
