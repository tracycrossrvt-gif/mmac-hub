/* MMAC-17: the public form for up to 3 animals (docs/slice2b-multiple-animals.md §4).
 * Runs the actual component with real RHF + zodResolver and controlled React hooks;
 * this is NOT a DOM/browser test. Fictional data only. */
import test from "node:test";
import assert from "node:assert/strict";
import { appLoader } from "./helpers/load-app.mjs";
import { find, getHelpFormHarness, memoryStorage, textOf, tick } from "./helpers/get-help-form.mjs";

const surgery = "50000000-0000-0000-0000-000000000101";
const dogOnly = "50000000-0000-0000-0000-000000000199";
const options = [
  { id: surgery, name: "Surgery", speciesScope: "all" },
  { id: dogOnly, name: "Test dog-only option", speciesScope: "dog" },
];
const submissionId = "7b828e94-bc49-435b-a1dc-f2d4d01f6fe0";
const requestId = "bc9db68e-6eae-4aca-a22e-3571ae10e8b4";
const plain = (value) => JSON.parse(JSON.stringify(value));
const attempts = appLoader()("src/features/assistance/lib/publicSubmissionAttempt.ts");
const { animalLimitMessage, servicesRequiredMessage } = appLoader()("src/features/assistance/validation/getHelpSchema.ts");
const fallback = "Macon Moves Animal Care has received your request and will review it.";

const headings = (tree) => find(tree, (n) => n.type === "h2" && /^animal-\d-heading$/.test(n.props.id ?? ""))
  .map((n) => [n.props.id, textOf(n)]);
const names = (h) => h.form.control._formValues.animals.map((a) => a.animalName);
const addTo = (h, count) => { while (h.form.control._formValues.animals.length < count) h.clickAdd(); };
const animalInput = (overrides = {}) => ({
  animalName: "", species: "dog", sex: "male", alteredStatus: "unknown", age: "", breed: "", colorDescription: "",
  lastHeatCycleNotes: "", rabiesStatus: "unknown", preventionUseStatus: "unknown", preventionProduct: "",
  medicalConcerns: "", serviceIds: [], serviceAdviceRequested: true, ...overrides,
});
const validInput = (animals) => ({
  firstName: "Test", lastName: "Applicant", phone: "555-0100", email: "", helpSummary: "Fictional test request",
  availableDays: [], transportationNotes: "", statedContributionAmount: "", additionalInformation: "", animals,
});
// Fill the form as the applicant would; reset() would also replace the blank defaults.
const fill = (h, values) => { for (const [name, value] of Object.entries(values)) h.form.setValue(name, value); };
const successCard = (tree) => find(tree, (n) => n.props?.role === "status")[0];

// --- Add and remove (§4.1, §4.2) ----------------------------------------------------------

test("adding goes up to 3 animals, then the button becomes the limit message", async () => {
  const h = await getHelpFormHarness({ props: { serviceOptions: options } });
  assert.deepEqual(headings(h.render()), [["animal-1-heading", "Animal 1"]]);
  assert.doesNotMatch(textOf(h.render()), /Start with one animal/, "the Slice 2a hint is gone");
  h.clickAdd();
  assert.equal(h.liveText(), "Animal 2 added.");
  assert.deepEqual(h.focused, ["animal-2-heading"]);
  const tree = h.clickAdd();
  assert.equal(h.liveText(), "Animal 3 added.");
  assert.deepEqual(h.focused, ["animal-2-heading", "animal-3-heading"]);
  assert.deepEqual(headings(tree), [["animal-1-heading", "Animal 1"], ["animal-2-heading", "Animal 2"], ["animal-3-heading", "Animal 3"]]);
  assert.equal(find(tree, (n) => n.type === "button" && n.props.id === "add-animal").length, 0, "no fourth slot");
  const limit = find(tree, (n) => n.props?.id === "add-animal")[0];
  assert.equal(limit.type, "p");
  assert.equal(textOf(limit), "You can add up to 3 animals. If you have more, tell us about them under “Anything else?”");
  assert.equal(h.form.control._formValues.animals.length, 3);
  // New animals start blank: nothing copied from the one above.
  assert.deepEqual(plain(h.form.control._formValues.animals[2]), plain(animalInput({ species: "", sex: "", alteredStatus: "",
    rabiesStatus: "", preventionUseStatus: "", serviceAdviceRequested: false })));
});

test("only animals 2 and 3 can be removed, with an accessible name that says which", async () => {
  const h = await getHelpFormHarness();
  addTo(h, 3);
  h.form.setValue("animals.1.animalName", "Test Pepper");
  const buttons = find(h.render(), (n) => n.type === "button" && /^Remove/.test(n.props["aria-label"] ?? ""));
  assert.deepEqual(buttons.map((b) => [b.props["aria-label"], textOf(b)]),
    [["Remove Animal 2 (Test Pepper)", "Remove"], ["Remove Animal 3", "Remove"]]);
  for (const button of buttons) assert.match(button.props.className, /\bw-full\b.*\bsm:w-auto\b/);
});

test("removing animal 2 of 3 renumbers the rest, announces it and focuses the card above", async () => {
  const h = await getHelpFormHarness({ props: { serviceOptions: options } });
  addTo(h, 3);
  ["Test Biscuit", "Test Pepper", "Test Mango"].forEach((name, i) => h.form.setValue(`animals.${i}.animalName`, name));
  const keysBefore = find(h.render(), (n) => n.type === "section" && /^animal-\d-heading$/.test(n.props["aria-labelledby"] ?? "")).map((n) => n.key);
  h.focused.length = 0;
  const tree = h.clickRemove(2);
  assert.deepEqual(names(h), ["Test Biscuit", "Test Mango"]);
  assert.deepEqual(headings(tree), [["animal-1-heading", "Animal 1 (Test Biscuit)"], ["animal-2-heading", "Animal 2 (Test Mango)"]]);
  assert.equal(h.liveText(), "Animal 2 (Test Pepper) removed. 2 animals in this request.");
  assert.deepEqual(h.focused, ["animal-1-heading"]);
  // Test Mango's card keeps its React key, so its notices and inputs move with it.
  const keysAfter = find(tree, (n) => n.type === "section" && /^animal-\d-heading$/.test(n.props["aria-labelledby"] ?? "")).map((n) => n.key);
  assert.deepEqual(keysAfter, [keysBefore[0], keysBefore[2]]);
  assert.equal(find(tree, (n) => n.type === "button" && n.props.id === "add-animal").length, 1, "the add button is back");

  h.focused.length = 0;
  h.clickRemove(2);
  assert.deepEqual(names(h), ["Test Biscuit"]);
  assert.equal(h.liveText(), "Animal 2 (Test Mango) removed. 1 animal in this request.");
  assert.deepEqual(h.focused, ["animal-1-heading"]);
});

test("removing the last of three focuses animal 2", async () => {
  const h = await getHelpFormHarness();
  addTo(h, 3);
  h.focused.length = 0;
  h.clickRemove(3);
  assert.deepEqual(h.focused, ["animal-2-heading"]);
  assert.equal(h.liveText(), "Animal 3 removed. 2 animals in this request.");
});

test("one polite live region carries every announcement", async () => {
  const h = await getHelpFormHarness();
  addTo(h, 3);
  const regions = find(h.render(), (n) => n.props?.["aria-live"]);
  assert.equal(regions.length, 1);
  assert.equal(regions[0].props["aria-live"], "polite");
  assert.match(regions[0].props.className, /\bsr-only\b/);
});

// --- Ids (§4.3) ------------------------------------------------------------------------------

test("with three animals every id is unique and every label and description points at one", async () => {
  const h = await getHelpFormHarness({ props: { serviceOptions: options } });
  addTo(h, 3);
  for (const position of [1, 2, 3]) {
    await h.changeSpecies(position, "dog");
    h.form.setValue(`animals.${position - 1}.sex`, "female");
    h.form.setValue(`animals.${position - 1}.alteredStatus`, "unaltered"); // shows the heat-cycle field too
  }
  const tree = await h.submitForm();
  const ids = find(tree, (n) => typeof n.props?.id === "string" && typeof n.type === "string").map((n) => n.props.id);
  // FieldError renders its <p id="<id>-error"> itself; count those too.
  const errorIds = find(tree, (n) => typeof n.type === "function" && n.props?.message).map((n) => `${n.props.id}-error`);
  const all = [...ids, ...errorIds];
  assert.equal(new Set(all).size, all.length, JSON.stringify(all.filter((id, i) => all.indexOf(id) !== i)));
  for (const position of [1, 2, 3]) {
    for (const suffix of ["heading", "animal-name", "species", "sex", "altered-status", "age", "breed", "color-description",
      "last-heat-cycle", "rabies-status", "prevention-use", "prevention-product", "medical-concerns", "services-hint",
      "service-0", "service-1", "service-advice"]) assert.ok(ids.includes(`animal-${position}-${suffix}`), `animal-${position}-${suffix}`);
  }
  for (const label of find(tree, (n) => n.type === "label" && n.props.htmlFor)) assert.ok(ids.includes(label.props.htmlFor), label.props.htmlFor);
  for (const node of find(tree, (n) => typeof n.props?.["aria-describedby"] === "string")) {
    for (const ref of node.props["aria-describedby"].split(" ")) assert.ok(all.includes(ref), ref);
  }
  for (const node of find(tree, (n) => typeof n.props?.["aria-labelledby"] === "string")) assert.ok(ids.includes(node.props["aria-labelledby"]));
});

// --- Error summary (§4.4) ------------------------------------------------------------------

test("summary entries name the animal and follow the page order", async () => {
  const h = await getHelpFormHarness({ props: { serviceOptions: options } });
  addTo(h, 3);
  h.form.setValue("animals.1.animalName", "Test Pepper");
  await h.changeSpecies(3, "dog");
  const tree = await h.submitForm();
  const links = find(tree, (n) => n.type === "a" && n.props.href?.startsWith("#")).map((a) => [a.props.href, textOf(a)]);
  const animalLinks = (position, label) => [
    [`#animal-${position}-species`, `${label}: Select a species.`],
    [`#animal-${position}-sex`, `${label}: Select a sex.`],
    [`#animal-${position}-altered-status`, `${label}: Select a spay/neuter status.`],
    [`#animal-${position}-rabies-status`, `${label}: Select a rabies status.`],
    [`#animal-${position}-prevention-use`, `${label}: Select a prevention status.`],
    // No species yet: no service options, so the services error links to “Not sure”.
    [`#animal-${position}-service-advice`, `${label}: ${servicesRequiredMessage}`],
  ];
  assert.deepEqual(links, [
    ["#first-name", "First name is required."],
    ["#last-name", "Last name is required."],
    ["#phone", "Please provide a phone number or email address."],
    ...animalLinks(1, "Animal 1"),
    ...animalLinks(2, "Animal 2 (Test Pepper)"),
    // Animal 3 has a species, so its services error links to its first service checkbox.
    ...animalLinks(3, "Animal 3").slice(1, -1),
    ["#animal-3-service-0", `Animal 3: ${servicesRequiredMessage}`],
    ["#help-summary", "Please tell us a little more (at least 5 characters)."],
  ]);
  // Each card's own messages stay unprefixed next to the field.
  const fieldError = find(tree, (n) => n.props?.id === "animal-2-species" && "message" in n.props)[0];
  assert.equal(fieldError.props.message, "Select a species.");
});

test("an array-level error links to the add-animal control", async () => {
  const h = await getHelpFormHarness();
  addTo(h, 3);
  h.form.control._formValues.animals = [...h.form.control._formValues.animals, animalInput()]; // cannot happen from the UI
  const tree = await h.submitForm();
  const link = find(tree, (n) => n.type === "a" && n.props.href === "#add-animal")[0];
  assert.equal(textOf(link), animalLimitMessage);
});

// --- Species pruning per animal ------------------------------------------------------------

test("changing one animal's species prunes only that animal's services; the notice follows the animal", async () => {
  const h = await getHelpFormHarness({ props: { serviceOptions: options } });
  addTo(h, 3);
  for (const position of [1, 2, 3]) await h.changeSpecies(position, "dog");
  for (const i of [0, 1, 2]) h.form.setValue(`animals.${i}.serviceIds`, [surgery, dogOnly]);
  h.form.setValue("animals.2.animalName", "Test Mango");
  await h.changeSpecies(3, "cat");
  assert.deepEqual(plain(h.form.control._formValues.animals.map((a) => a.serviceIds)), [[surgery, dogOnly], [surgery, dogOnly], [surgery]]);
  const notice = "Test dog-only option was removed because it isn't offered for this animal.";
  assert.equal(h.liveText(), `Animal 3 (Test Mango): ${notice}`);
  const fieldsetText = (position, tree = h.render()) => textOf(find(tree, (n) => n.type === "fieldset" &&
    (n.props["aria-describedby"] ?? "").startsWith(`animal-${position}-services-hint`))[0]);
  assert.doesNotMatch(fieldsetText(1), /was removed/);
  assert.doesNotMatch(fieldsetText(2), /was removed/);
  assert.match(fieldsetText(3), new RegExp(notice));
  assert.match(fieldsetText(3), /Which services are you asking about for Test Mango\?/);
  h.clickRemove(2);
  assert.match(fieldsetText(2), new RegExp(notice), "Test Mango is now animal 2 and keeps its notice");
  assert.doesNotMatch(fieldsetText(1), /was removed/);
});

// --- Saved attempts --------------------------------------------------------------------------

const saveRaw = (storage, submission, state = "pending") =>
  storage.setItem(attempts.submissionStorageKey, JSON.stringify({ version: 1, state, submission }));
const v2Data = () => ({ firstName: "Test", lastName: "Applicant", phone: "555-0100", animalName: "Test Biscuit",
  species: "dog", sex: "male", alteredStatus: "unknown", rabiesStatus: "unknown", preventionUseStatus: "unknown",
  helpSummary: "Fictional test request", availableDays: [], serviceIds: [surgery], serviceAdviceRequested: false });

const v1Data = () => { const data = v2Data(); delete data.serviceIds; delete data.serviceAdviceRequested; return data; };

for (const [label, submission, version] of [
  ["v2", { submissionId, contractVersion: 2, data: v2Data() }, 2],
  ["v1", { submissionId, data: v1Data() }, 1],
]) {
  test(`a restored ${label} attempt shows one animal, stays disabled and retries as saved`, async () => {
    const storage = memoryStorage();
    saveRaw(storage, submission);
    const sent = [];
    const h = await getHelpFormHarness({ storage, props: { serviceOptions: options },
      submit: async (envelope) => { sent.push(plain(envelope)); return { success: true, requestId, status: "new" }; } });
    const tree = h.render();
    assert.deepEqual(headings(tree), [["animal-1-heading", "Animal 1 (Test Biscuit)"]]);
    assert.equal(find(tree, (n) => n.type === "fieldset" && "disabled" in n.props)[0].props.disabled, true);
    assert.equal(find(tree, (n) => n.type === "button" && n.props.id === "add-animal")[0].props.disabled, true);
    h.clickAdd();
    assert.equal(h.form.control._formValues.animals.length, 1, "locked: no animal added");
    find(h.render(), (n) => n.type === "button" && n.props.children === "Retry this submission")[0].props.onClick();
    await tick();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].contractVersion, version === 1 ? undefined : version, "v1 envelopes carry no version");
    assert.deepEqual(sent[0], plain(submission), "sent exactly as saved");
    assert.equal(Object.hasOwn(sent[0].data, "animals"), false);
    assert.equal(sent[0].data.animalName, "Test Biscuit");
    assert.equal(textOf(successCard(h.render())), "Request received.We received your request for Test Biscuit. Macon Moves Animal Care will review it.");
  });
}

// --- Success card (§4.6, D10) ----------------------------------------------------------------

for (const [animals, expected] of [
  [[animalInput({ animalName: "Test Biscuit" })], "Test Biscuit"],
  [[animalInput({ animalName: "Test Biscuit" }), animalInput({ animalName: "Test Pepper", species: "cat" })], "Test Biscuit and Test Pepper"],
  [[animalInput({ animalName: "Test Biscuit" }), animalInput({ animalName: "Test Pepper" }), animalInput()], "Test Biscuit, Test Pepper and Animal 3"],
  [[animalInput(), animalInput()], "Animal 1 and Animal 2"],
]) {
  test(`success card names ${expected}`, async () => {
    const sent = [];
    const h = await getHelpFormHarness({ submit: async (envelope) => { sent.push(plain(envelope)); return { success: true, requestId, status: "new" }; } });
    fill(h, validInput(animals));
    const tree = await h.submitForm();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].contractVersion, 3);
    assert.equal(sent[0].data.animals.length, animals.length);
    assert.equal(textOf(successCard(tree)), `Request received.We received your request for ${expected}. Macon Moves Animal Care will review it.`);
    assert.equal(h.form.control._formValues.animals.length, 1, "the form is cleared");
    assert.doesNotMatch(JSON.stringify(h.form.control._formValues), /Test Biscuit|555-0100/);
  });
}

test("after an unconfirmed send, the retry's success card names the saved animals", async () => {
  let calls = 0;
  const h = await getHelpFormHarness({ submit: async () => {
    if (++calls === 1) throw new Error("lost response");
    return { success: true, requestId, status: "new" };
  } });
  fill(h, validInput([animalInput({ animalName: "Test Biscuit" }), animalInput()]));
  const failed = await h.submitForm();
  assert.equal(successCard(failed), undefined);
  find(failed, (n) => n.type === "button" && n.props.children === "Retry this submission")[0].props.onClick();
  await tick();
  assert.equal(calls, 2);
  assert.equal(textOf(successCard(h.render())), "Request received.We received your request for Test Biscuit and Animal 2. Macon Moves Animal Care will review it.");
});

test("a v3 attempt restored after a reload names its animals when the retry succeeds", async () => {
  const storage = memoryStorage();
  attempts.beginSubmissionAttempt(storage, validInput([animalInput(), animalInput({ animalName: "Test Pepper" })]), () => submissionId);
  const h = await getHelpFormHarness({ storage, submit: async () => ({ success: true, requestId, status: "new" }) });
  assert.equal(h.form.control._formValues.animals.length, 2);
  find(h.render(), (n) => n.type === "button" && n.props.children === "Retry this submission")[0].props.onClick();
  await tick();
  assert.equal(textOf(successCard(h.render())), "Request received.We received your request for Animal 1 and Test Pepper. Macon Moves Animal Care will review it.");
});

test("after a reload once complete, the success card falls back to the existing text", async () => {
  const storage = memoryStorage();
  const pending = attempts.beginSubmissionAttempt(storage, validInput([animalInput({ animalName: "Test Biscuit" })]), () => submissionId);
  attempts.finishSubmissionAttempt(storage, pending, requestId);
  const h = await getHelpFormHarness({ storage });
  assert.equal(textOf(successCard(h.render())), `Request received.${fallback}`);
  assert.doesNotMatch(JSON.stringify([...storage.values]), /Test Biscuit/);
});
