"use server";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { getHelpSubmissionSchema, type GetHelpSubmission } from "@/features/assistance/validation/getHelpSubmissionSchema";

export type SubmitGetHelpResult =
  | { success: false; code: "validation" | "submission_conflict" | "unconfirmed"; message: string }
  | { success: true; requestId: string; status: "new" };

const createdRequestSchema = z.array(z.object({
  assistance_request_id: z.uuid(),
  status: z.literal("new"),
})).length(1);

const unconfirmedMessage = "We couldn't confirm whether your request was received. Use “Retry this submission” to check or send the same request. Do not start another request for this attempt.";

const ageYears = (age: string | undefined) => (age === undefined ? null : Number(age));

// Shared (once per request) arguments, identical for every contract version.
function sharedArguments({ submissionId, data }: GetHelpSubmission) {
  return {
    p_submission_id: submissionId,
    p_first_name: data.firstName,
    p_last_name: data.lastName,
    p_phone: data.phone ?? "",
    p_email: data.email ?? "",
    p_help_summary: data.helpSummary,
    p_stated_contribution_amount: data.statedContributionAmount ?? null,
    p_transportation_notes: data.transportationNotes ?? "",
    p_additional_information: data.additionalInformation ?? "",
    p_available_days: data.availableDays ?? [],
  };
}

function rpcArguments(submission: GetHelpSubmission) {
  if ("contractVersion" in submission && submission.contractVersion === 3) {
    // v3: animals travel only in p_animals, in the applicant's order. The
    // per-animal scalars have no defaults in the database signature, so they are
    // sent as null, which the database requires for v3.
    return {
      ...sharedArguments(submission),
      p_animal_name: null, p_species: null, p_sex: null, p_altered_status: null,
      p_age_years: null, p_breed: null, p_color_description: null,
      p_rabies_status: null, p_prevention_use_status: null, p_prevention_product: null,
      p_medical_concerns: null, p_last_heat_cycle_notes: null,
      p_contract_version: 3, p_service_ids: [], p_service_advice_requested: false,
      p_animals: submission.data.animals.map((animal) => ({
        name: animal.animalName ?? null,
        species: animal.species,
        sex: animal.sex,
        altered_status: animal.alteredStatus,
        age_years: ageYears(animal.age),
        breed: animal.breed ?? null,
        color_description: animal.colorDescription ?? null,
        rabies_status: animal.rabiesStatus,
        prevention_use_status: animal.preventionUseStatus,
        prevention_product: animal.preventionProduct ?? null,
        medical_concerns: animal.medicalConcerns ?? null,
        last_heat_cycle_notes: animal.lastHeatCycleNotes ?? null,
        service_ids: animal.serviceIds,
        service_advice_requested: animal.serviceAdviceRequested,
      })),
    };
  }
  // v1 and v2: exactly the Slice 2a call. p_animals is omitted (database default
  // null), so a saved attempt replays to the same fingerprint it was first sent with.
  const data = submission.data;
  // v1 is a saved pre-Slice 2a attempt: it has no service inputs at all.
  const services = "contractVersion" in submission
    ? { p_contract_version: 2, p_service_ids: submission.data.serviceIds,
        p_service_advice_requested: submission.data.serviceAdviceRequested }
    : { p_contract_version: 1, p_service_ids: [], p_service_advice_requested: false };
  return {
    ...sharedArguments(submission),
    p_animal_name: data.animalName ?? "",
    p_species: data.species,
    p_sex: data.sex,
    p_altered_status: data.alteredStatus,
    p_age_years: ageYears(data.age),
    p_breed: data.breed ?? "",
    p_color_description: data.colorDescription ?? "",
    p_rabies_status: data.rabiesStatus,
    p_prevention_use_status: data.preventionUseStatus,
    p_prevention_product: data.preventionProduct ?? "",
    p_medical_concerns: data.medicalConcerns ?? "",
    p_last_heat_cycle_notes: data.lastHeatCycleNotes ?? "",
    ...services,
  };
}

export async function submitGetHelpRequest(input: unknown): Promise<SubmitGetHelpResult> {
  try {
    const result = getHelpSubmissionSchema.safeParse(input);

    if (!result.success) {
      return {
        success: false,
        code: "validation",
        message: "Please review the information you submitted.",
      };
    }

    const supabase = createAdminClient();

    const { data: createdRequest, error } = await supabase
      .rpc("submit_public_assistance_request", rpcArguments(result.data));

    if (error) {
      if (error.code === "PT409") {
        console.error("Get-help submission identifier conflict.");
        return { success: false, code: "submission_conflict", message:
          "This submission could not be confirmed because its saved details do not match. Do not start another request for this attempt." };
      }
      // Fixed diagnostics only: provider details can contain submitted private data.
      console.error("Get-help submission returned an RPC error.");
      return { success: false, code: "unconfirmed", message: unconfirmedMessage };
    }

    const confirmed = createdRequestSchema.safeParse(createdRequest);

    if (!confirmed.success) {
      console.error("Get-help submission returned an unconfirmed receipt.");
      return { success: false, code: "unconfirmed", message: unconfirmedMessage };
    }

    const created = confirmed.data[0];
    return {
      success: true,
      requestId: created.assistance_request_id,
      status: created.status,
    };
  } catch {
    // A thrown/transport error is not proof that the database rolled back.
    // The browser retains the same identifier and payload for an explicit retry.
    console.error("Get-help submission raised an unexpected error.");
    return { success: false, code: "unconfirmed", message: unconfirmedMessage };
  }
}
