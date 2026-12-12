// Slice 2b (MMAC-35): contract v3, multiple animals per request. Fictional data only.
import test from "node:test";
import assert from "node:assert/strict";
import { appLoader } from "./helpers/load-app.mjs";

const submissionId = "7b828e94-bc49-435b-a1dc-f2d4d01f6fe0";
const requestId = "bc9db68e-6eae-4aca-a22e-3571ae10e8b4";
const receipt = { assistance_request_id: requestId, status: "new" };
const privateDetail = "PRIVATE_DATABASE_DETAIL_AND_SUBMITTED_CONTACT";
const surgery = "50000000-0000-0000-0000-000000000101";
const vaccineClinic = "50000000-0000-0000-0000-000000000103";
const plain = (value) => JSON.parse(JSON.stringify(value));

const schemas = appLoader()("src/features/assistance/validation/getHelpSchema.ts");
const { getHelpV2Schema, getHelpV1Schema, getHelpSchema, servicesRequiredMessage, otherSpeciesServicesMessage,
  animalCountMessage, animalLimitMessage, maxAnimals } = schemas;
const { getHelpSubmissionSchema } = appLoader()("src/features/assistance/validation/getHelpSubmissionSchema.ts");
const attempts = appLoader()("src/features/assistance/lib/publicSubmissionAttempt.ts");

// Raw form input (strings, untrimmed), as the browser would send it.
const animal = (overrides = {}) => ({
  animalName: " Roscoe ", species: "dog", sex: "male", alteredStatus: "unaltered", age: " 2.5 ",
  breed: " Mixed ", colorDescription: "", lastHeatCycleNotes: "", rabiesStatus: "unknown",
  preventionUseStatus: "not_using", preventionProduct: "", medicalConcerns: " PRIVATE_MEDICAL ",
  serviceIds: [surgery], serviceAdviceRequested: false, ...overrides,
});
const shared = (overrides = {}) => ({
  firstName: " Jamie ", lastName: " Example ", phone: " 555-0102 ", email: "",
  helpSummary: " Help with veterinary care ", availableDays: ["monday", "friday"],
  transportationNotes: " Morning only ", statedContributionAmount: "25", additionalInformation: "", ...overrides,
});
const v3Input = (animals = [animal()], overrides = {}) => ({ ...shared(overrides), animals });
const threeAnimals = () => [
  animal(),
  animal({ animalName: " Pepper ", species: "cat", sex: "female", alteredStatus: "unaltered",
    lastHeatCycleNotes: " Unknown ", age: "", serviceIds: [vaccineClinic.toUpperCase(), surgery] }),
  animal({ animalName: "", species: "other", sex: "unknown", alteredStatus: "unknown", age: "",
    serviceIds: [], serviceAdviceRequested: true }),
];
// The flat v2 form shape (one animal).
const v2Input = (overrides = {}) => {
  const { animals: [first], ...rest } = v3Input();
  return { ...rest, ...first, ...overrides };
};
// The v1 (pre-Slice 2a) shape: the flat form without service fields.
const v1Input = () => {
  const data = v2Input();
  delete data.serviceIds;
  delete data.serviceAdviceRequested;
  return data;
};
const issuesOf = (result) => result.success ? [] : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).sort();

// --- Schema -----------------------------------------------------------------------------

test("v3 accepts one to three animals and canonicalizes each one", () => {
  for (const count of [1, 2, 3]) {
    assert.equal(getHelpSchema.safeParse(v3Input(threeAnimals().slice(0, count))).success, true, `${count} animals`);
  }
  const parsed = getHelpSchema.parse(v3Input(threeAnimals()));
  assert.equal(parsed.firstName, "Jamie");
  assert.deepEqual(parsed.animals.map((a) => a.animalName), ["Roscoe", "Pepper", undefined]);
  assert.deepEqual(parsed.animals[1].serviceIds, [surgery, vaccineClinic]);
  assert.equal(parsed.animals[1].age, undefined);
  assert.equal(maxAnimals, 3);
});

test("v3 rejects zero animals, four animals and a missing list", () => {
  assert.deepEqual(issuesOf(getHelpSchema.safeParse(v3Input([]))), [`animals: ${animalCountMessage}`]);
  assert.deepEqual(issuesOf(getHelpSchema.safeParse(v3Input([...threeAnimals(), animal()]))), [`animals: ${animalLimitMessage}`]);
  assert.deepEqual(issuesOf(getHelpSchema.safeParse(shared())), [`animals: ${animalCountMessage}`]);
  assert.equal(animalLimitMessage, "You can add up to 3 animals.");
});

test("per-animal rules report on the animal that broke them", () => {
  const animals = threeAnimals();
  animals[1] = animal({ species: "cat", sex: "female", alteredStatus: "unaltered", lastHeatCycleNotes: " " });
  animals[2] = animal({ species: "other", serviceIds: [surgery] });
  assert.deepEqual(issuesOf(getHelpSchema.safeParse(v3Input(animals))), [
    "animals.1.lastHeatCycleNotes: Please enter the last heat cycle or \"Unknown.\"",
    `animals.2.serviceIds: ${otherSpeciesServicesMessage}`,
  ]);
  animals[2] = animal({ serviceIds: [], serviceAdviceRequested: false });
  assert.deepEqual(issuesOf(getHelpSchema.safeParse(v3Input([animal(), animals[2]]))), [`animals.1.serviceIds: ${servicesRequiredMessage}`]);
});

test("every problem is reported in one pass, and rules only read fields that passed", () => {
  // Animal 0: bad species, so its species rule is skipped; animal 1 still gets its
  // cross-field rule even though another animal and a shared field failed.
  const result = getHelpSchema.safeParse(v3Input([
    animal({ species: "", serviceIds: [surgery] }),
    animal({ serviceIds: [], serviceAdviceRequested: false }),
  ], { firstName: "", phone: "", email: "" }));
  assert.deepEqual(issuesOf(result), [
    "animals.0.species: Select a species.",
    `animals.1.serviceIds: ${servicesRequiredMessage}`,
    "firstName: First name is required.",
    "phone: Please provide a phone number or email address.",
  ]);
});

test("v2 and v3 data can never be read as each other", () => {
  assert.equal(getHelpV2Schema.safeParse(v2Input()).success, true);
  assert.equal(getHelpSchema.safeParse(v2Input()).success, false);
  assert.equal(getHelpSchema.safeParse({ ...v3Input(), species: "dog" }).success, false, "flat animal key refused");
  assert.equal(getHelpSchema.safeParse({ ...v3Input(), serviceIds: [] }).success, false, "flat service key refused");
  assert.equal(getHelpV2Schema.safeParse(v3Input()).success, false);
  assert.equal(getHelpV1Schema.safeParse(v3Input()).success, false);
});

test("the submission union routes each envelope to its own contract only", () => {
  const v3 = getHelpSubmissionSchema.safeParse({ submissionId, contractVersion: 3, data: v3Input(threeAnimals()) });
  assert.equal(v3.success, true);
  assert.equal(v3.data.data.animals.length, 3);
  const v1Data = v1Input();
  assert.equal(getHelpSubmissionSchema.safeParse({ submissionId, contractVersion: 2, data: v2Input() }).success, true);
  assert.equal(getHelpSubmissionSchema.safeParse({ submissionId, data: v1Data }).success, true);
  for (const [label, envelope] of [
    ["v2 data labelled v3", { submissionId, contractVersion: 3, data: v2Input() }],
    ["v3 data labelled v2", { submissionId, contractVersion: 2, data: v3Input() }],
    ["v3 data without a version", { submissionId, data: v3Input() }],
    ["unknown version", { submissionId, contractVersion: 4, data: v3Input() }],
    ["extra envelope key", { submissionId, contractVersion: 3, data: v3Input(), animals: [] }],
  ]) {
    assert.equal(getHelpSubmissionSchema.safeParse(envelope).success, false, label);
  }
});

// --- Server action ------------------------------------------------------------------------

function harness(options = {}) {
  const calls = { rpc: [] };
  const load = appLoader({
    "@/lib/supabase/admin": { createAdminClient: () => ({ rpc: async (name, payload) => {
      calls.rpc.push({ name, payload });
      return Object.hasOwn(options, "response") ? options.response : { data: [receipt], error: null };
    } }) },
  });
  return { calls, submit: load("src/features/assistance/actions/submitGetHelpRequest.ts").submitGetHelpRequest };
}

test("v3 sends the animals in order in p_animals, with every per-animal scalar null", async () => {
  const h = harness();
  const result = await h.submit({ submissionId, contractVersion: 3, data: v3Input(threeAnimals()) });
  assert.deepEqual(plain(result), { success: true, requestId, status: "new" });
  assert.equal(h.calls.rpc.length, 1);
  assert.equal(h.calls.rpc[0].name, "submit_public_assistance_request");
  const base = { breed: "Mixed", color_description: null, rabies_status: "unknown", prevention_use_status: "not_using",
    prevention_product: null, medical_concerns: "PRIVATE_MEDICAL", service_advice_requested: false };
  assert.deepEqual(plain(h.calls.rpc[0].payload), {
    p_submission_id: submissionId, p_first_name: "Jamie", p_last_name: "Example", p_phone: "555-0102", p_email: "",
    p_help_summary: "Help with veterinary care", p_stated_contribution_amount: 25,
    p_transportation_notes: "Morning only", p_additional_information: "", p_available_days: ["monday", "friday"],
    p_animal_name: null, p_species: null, p_sex: null, p_altered_status: null, p_age_years: null, p_breed: null,
    p_color_description: null, p_rabies_status: null, p_prevention_use_status: null, p_prevention_product: null,
    p_medical_concerns: null, p_last_heat_cycle_notes: null,
    p_contract_version: 3, p_service_ids: [], p_service_advice_requested: false,
    p_animals: [
      { ...base, name: "Roscoe", species: "dog", sex: "male", altered_status: "unaltered", age_years: 2.5,
        last_heat_cycle_notes: null, service_ids: [surgery] },
      { ...base, name: "Pepper", species: "cat", sex: "female", altered_status: "unaltered", age_years: null,
        last_heat_cycle_notes: "Unknown", service_ids: [surgery, vaccineClinic] },
      { ...base, name: null, species: "other", sex: "unknown", altered_status: "unknown", age_years: null,
        last_heat_cycle_notes: null, service_ids: [], service_advice_requested: true },
    ],
  });
});

test("v2 and v1 calls are exactly the Slice 2a call, with no p_animals", async () => {
  const h = harness();
  await h.submit({ submissionId, contractVersion: 2, data: v2Input() });
  const { serviceIds, serviceAdviceRequested, ...v1Data } = v2Input();
  await h.submit({ submissionId, data: v1Data });
  const common = {
    p_submission_id: submissionId, p_first_name: "Jamie", p_last_name: "Example", p_phone: "555-0102", p_email: "",
    p_animal_name: "Roscoe", p_species: "dog", p_sex: "male", p_altered_status: "unaltered", p_age_years: 2.5,
    p_breed: "Mixed", p_color_description: "", p_help_summary: "Help with veterinary care",
    p_stated_contribution_amount: 25, p_transportation_notes: "Morning only", p_additional_information: "",
    p_rabies_status: "unknown", p_prevention_use_status: "not_using", p_prevention_product: "",
    p_medical_concerns: "PRIVATE_MEDICAL", p_last_heat_cycle_notes: "", p_available_days: ["monday", "friday"],
  };
  assert.deepEqual(plain(h.calls.rpc[0].payload), { ...common, p_contract_version: 2,
    p_service_ids: serviceIds, p_service_advice_requested: serviceAdviceRequested });
  assert.deepEqual(plain(h.calls.rpc[1].payload), { ...common, p_contract_version: 1,
    p_service_ids: [], p_service_advice_requested: false });
  assert.equal(Object.hasOwn(h.calls.rpc[0].payload, "p_animals"), false);
  assert.equal(Object.hasOwn(h.calls.rpc[1].payload, "p_animals"), false);
});

test("invalid v3 submissions never reach the database", async () => {
  const h = harness();
  for (const data of [v3Input([]), v3Input([...threeAnimals(), animal()]), v3Input([animal({ species: "other" })])]) {
    assert.equal((await h.submit({ submissionId, contractVersion: 3, data })).code, "validation");
  }
  assert.equal(h.calls.rpc.length, 0);
});

for (const [code, expected] of [["PT409", "submission_conflict"], ["PT422", "unconfirmed"], ["XX000", "unconfirmed"]]) {
  test(`v3 ${code} maps to ${expected} and logs no submitted values`, async (t) => {
    const logger = t.mock.method(console, "error", () => {});
    const h = harness({ response: { data: null, error: { code, message: privateDetail, details: privateDetail } } });
    const result = await h.submit({ submissionId, contractVersion: 3, data: v3Input(threeAnimals()) });
    assert.equal(result.success, false);
    assert.equal(result.code, expected);
    const logged = JSON.stringify(logger.mock.calls.map((call) => call.arguments));
    for (const secret of [privateDetail, "PRIVATE_MEDICAL", "Pepper", "555-0102", "Jamie"]) assert.equal(logged.includes(secret), false, secret);
  });
}

// --- Saved attempts -------------------------------------------------------------------------

function memoryStorage() {
  const values = new Map();
  return { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) };
}
const saveRaw = (s, submission, state = "pending") =>
  s.setItem(attempts.submissionStorageKey, JSON.stringify({ version: 1, state, submission }));
const v3Submission = () => getHelpSubmissionSchema.parse({ submissionId, contractVersion: 3, data: v3Input(threeAnimals()) });

test("the form creates v3 attempts (MMAC-17) and refuses flat v2 data", () => {
  const s = memoryStorage();
  const pending = attempts.beginSubmissionAttempt(s, getHelpSchema.parse(v3Input(threeAnimals())), () => submissionId);
  assert.equal(pending.submission.contractVersion, 3);
  assert.equal(JSON.parse(s.getItem(attempts.submissionStorageKey)).submission.contractVersion, 3);
  assert.equal(JSON.parse(s.getItem(attempts.submissionStorageKey)).submission.data.animals.length, 3);
  const other = memoryStorage();
  assert.throws(() => attempts.beginSubmissionAttempt(other, getHelpV2Schema.parse(v2Input()), () => submissionId));
  assert.equal(other.getItem(attempts.submissionStorageKey), null);
});

for (const state of ["pending", "conflict"]) {
  test(`a saved v3 ${state} attempt restores with every animal frozen`, () => {
    const s = memoryStorage();
    saveRaw(s, v3Submission(), state);
    const restored = attempts.readSubmissionAttempt(s);
    assert.equal(restored.state, state);
    assert.equal(restored.submission.contractVersion, 3);
    assert.deepEqual(restored.submission.data.animals.map((a) => a.animalName), ["Roscoe", "Pepper", undefined]);
    assert.throws(() => restored.submission.data.animals.push({}));
    assert.throws(() => { restored.submission.data.animals[1].species = "dog"; });
    assert.throws(() => restored.submission.data.animals[0].serviceIds.push(vaccineClinic));
    assert.equal(s.getItem(attempts.submissionGuardKey), submissionId);
  });
}

test("a saved v3 attempt retries end to end exactly as saved", async () => {
  const s = memoryStorage();
  saveRaw(s, v3Submission());
  const restored = attempts.readSubmissionAttempt(s);
  const h = harness();
  assert.equal((await h.submit(attempts.verifyPendingAttempt(s, restored))).success, true);
  assert.equal(h.calls.rpc[0].payload.p_contract_version, 3);
  assert.deepEqual(plain(h.calls.rpc[0].payload.p_animals.map((a) => a.name)), ["Roscoe", "Pepper", null]);
  const complete = attempts.finishSubmissionAttempt(s, restored, requestId);
  assert.deepEqual(plain(complete), { version: 1, state: "complete", submissionId, requestId });
  assert.equal(s.getItem(attempts.submissionStorageKey).includes("PRIVATE_MEDICAL"), false);
});

test("saved v1 and v2 attempts still restore and retry as their own contract", async () => {
  const v1Data = v1Input();
  for (const [submission, version] of [
    [{ submissionId, contractVersion: 2, data: getHelpV2Schema.parse(v2Input()) }, 2],
    [{ submissionId, data: getHelpV1Schema.parse(v1Data) }, 1],
  ]) {
    const s = memoryStorage();
    saveRaw(s, submission);
    const h = harness();
    await h.submit(attempts.verifyPendingAttempt(s, attempts.readSubmissionAttempt(s)));
    assert.equal(h.calls.rpc[0].payload.p_contract_version, version);
    assert.equal(Object.hasOwn(h.calls.rpc[0].payload, "p_animals"), false);
  }
});

for (const [label, tamper] of [
  ["a fourth animal", (raw) => { raw.submission.data.animals.push(raw.submission.data.animals[0]); }],
  ["no animals", (raw) => { raw.submission.data.animals = []; }],
  ["version changed to 2", (raw) => { raw.submission.contractVersion = 2; }],
  ["version removed", (raw) => { delete raw.submission.contractVersion; }],
  ["flat animal key added", (raw) => { raw.submission.data.species = "dog"; }],
  ["service ID replaced with a non-GUID", (raw) => { raw.submission.data.animals[0].serviceIds = ["surgery"]; }],
]) {
  test(`tampered v3 snapshot fails closed: ${label}`, () => {
    const s = memoryStorage();
    const raw = { version: 1, state: "pending", submission: plain(v3Submission()) };
    tamper(raw);
    s.setItem(attempts.submissionStorageKey, JSON.stringify(raw));
    assert.throws(() => attempts.readSubmissionAttempt(s));
  });
}

// --- toFormValues (display only) -------------------------------------------------------------

test("toFormValues shows a v2 snapshot as one animal", () => {
  const submission = attempts.readSubmissionAttempt((() => {
    const s = memoryStorage(); saveRaw(s, { submissionId, contractVersion: 2, data: getHelpV2Schema.parse(v2Input()) }); return s;
  })()).submission;
  const values = attempts.toFormValues(submission);
  assert.equal(values.firstName, "Jamie");
  assert.deepEqual(plain(values.availableDays), ["monday", "friday"]);
  assert.equal(values.animals.length, 1);
  assert.equal(values.animals[0].animalName, "Roscoe");
  assert.deepEqual(plain(values.animals[0].serviceIds), [surgery]);
  assert.equal(values.animals[0].serviceAdviceRequested, false);
  for (const key of ["species", "serviceIds", "serviceAdviceRequested", "medicalConcerns"]) assert.equal(Object.hasOwn(values, key), false, key);
  // Fresh copies: editing them never touches the frozen snapshot.
  values.animals[0].serviceIds.push(vaccineClinic);
  values.availableDays.push("sunday");
  assert.deepEqual(plain(submission.data.serviceIds), [surgery]);
  assert.deepEqual(plain(submission.data.availableDays), ["monday", "friday"]);
  assert.equal(getHelpSchema.safeParse(attempts.toFormValues(submission)).success, true);
});

test("toFormValues shows a v1 snapshot as one animal with no services", () => {
  const v1Data = v1Input();
  const values = attempts.toFormValues(getHelpSubmissionSchema.parse({ submissionId, data: v1Data }));
  assert.equal(values.animals.length, 1);
  assert.equal(values.animals[0].species, "dog");
  assert.deepEqual(plain(values.animals[0].serviceIds), []);
  assert.equal(values.animals[0].serviceAdviceRequested, false);
});

test("toFormValues copies a v3 snapshot, keeping animal order", () => {
  const s = memoryStorage();
  saveRaw(s, v3Submission());
  const submission = attempts.readSubmissionAttempt(s).submission;
  const values = attempts.toFormValues(submission);
  assert.deepEqual(plain(values.animals.map((a) => a.species)), ["dog", "cat", "other"]);
  values.animals[0].serviceIds.push(vaccineClinic);
  values.animals[1].species = "dog";
  assert.deepEqual(plain(submission.data.animals[0].serviceIds), [surgery]);
  assert.equal(submission.data.animals[1].species, "cat");
});
